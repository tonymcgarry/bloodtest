# bloodtest

A browser and API test runner written in [Blood](https://github.com/anomalyco/blood). A suite compiles to one program, which starts the browser, runs the tests side by side and writes the report.

It is early: version 0.1, on Blood 0.0.23. See [what it can't do yet](#not-there-yet).

## Set up

Blood runs on Linux (x86-64 and arm64) and on macOS 15 on Apple silicon. Compiling needs Clang 16 or newer.

```bash
git clone https://github.com/tonymcgarry/bloodtest
```

```bash
cd bloodtest && ./install-blood.sh
```

That installs the version `workspace.blood` pins into `~/.blood`. Put it on your path:

```bash
export PATH="$HOME/.blood/bin:$PATH"
```

You also need a browser: any Chromium or Chrome, or [Blood Browser](https://bloodbrowser.context.dev/), which is faster.

## Write a suite

A suite is a program whose `main` states its tests one after another. Save this as `suites/payees.blood`:

```blood
namespace suites.payees

pub fn main() -> u8 {
    provide { bloodtest.Host } {
        bloodtest.run() { t =>
            t.test("adds a payee") { page =>
                page.goto("/payees")
                page.fill(bloodtest.label("Payee"), "Ada Lovelace")
                page.click(bloodtest.role("button", "Add"))
                page.expect_text(bloodtest.css("#payees li").last(), "Ada Lovelace")
                page.expect_no_errors()
            }
            t.test("creates an order through the API") { page =>
                let reply = page.request("POST", "/api/orders", "{\"sku\": \"COFFEE\"}")
                page.equal(reply.status, 201u16, "the status")
                page.equal(reply.field("order.sku"), "COFFEE", "the sku")
            }
            t.skip("refunds a payee", "waiting for the refunds page")
        }
    }
}
```

## Run it

```bash
blood build suites.payees.main --dev -o payees
```

```bash
./payees --browser /path/to/chromium --base-url http://localhost:3000
```

| Option | What it does |
| --- | --- |
| `--browser PATH` | The browser to start. A suite that opens no page needs none |
| `--confirm PATH` | A second browser that repeats what failed. Its result counts |
| `--ws URL` | Use a browser that is already running, by its DevTools WebSocket address |
| `--base-url URL` | Where paths such as `/payees` start from |
| `--grep TEXT` | Run only tests whose title holds this text |
| `--workers N` | Tests at once (4) |
| `--timeout MS` | The longest one test may take (30000) |
| `--action-timeout MS` | How long an action waits for its element (10000) |
| `--expect-timeout MS` | How long an expectation waits to hold (5000) |
| `--width N`, `--height N` | The window (1280 by 720) |
| `--report PATH` | Write a JSON report in Playwright's format |
| `--shots DIR` | Write a screenshot of each failure |
| `--live` | Print each step as a JSON line while the suite runs |

Set `BLOODTEST_HEADERS` to a JSON object to send those headers with every request, from the page and from `page.request`.

## What a test can do

**Find** an element with `role`, `label`, `text`, `placeholder`, `test_id` or `css`. Narrow it with `find`, `with_text`, `with`, `visible`, `nth`, `first` or `last`. Text matches any part, whatever its case; add `.exact()` or `.regex()`. Open shadow roots are searched too.

**Act** with `click`, `double_click`, `hover`, `drag`, `fill`, `choose`, `set_checked` and `press`. An action waits until its element is there, alone, visible, still, enabled and not covered, so tests need no sleeps.

**Expect** with `expect_text`, `expect_exact_text`, `expect_match`, `expect_value`, `expect_attr`, `expect_count`, `expect_visible`, `expect_hidden`, `expect_enabled`, `expect_checked`, `expect_url` and `expect_no_errors`. Each waits until it holds. `count`, `texts`, `attrs` and `is_visible` answer at once.

**Control the page** with `goto`, `reload`, `resize`, `js`, `wait_until`, `screenshot`, and `answer_requests`, which replies in place of the network.

**The first failure ends the test's work.** Later actions do nothing, so there is no error handling to write. A loop that waits on the page should also stop when `page.ok()` is false.

Each test has its own cookies and storage. [`page.blood`](bloodtest/page.blood) documents every action, and [`selftest.blood`](suites/selftest.blood) shows most of them in use.

## Keep suites fast

A small suite finishes in well under a second, browser start included; [Speed](#speed) has the measurements. What keeps a growing one there:

- **Keep tests independent.** They run side by side, so a suite takes about as long as its slowest test and not the sum of them.
- **Use an API call for set-up.** `page.request` needs no page, and a suite of API tests starts no browser.
- **Answer slow third parties yourself** with `answer_requests`.
- **Wait for what you need**, with an `expect_*` or `wait_until`, never for a length of time.
- **Run Blood Browser first and Chromium second:** `--browser <Blood Browser> --confirm <Chromium>` repeats only the failures in Chromium. Don't use `--confirm` for tests that must not run twice.

## Speed

The suite above, run against a small page on the same machine: 4 cores, Linux, the median of 9 runs, from starting the program to its exit.

| Browser | Time |
| --- | --- |
| Blood Browser 0.1.6 | 29 ms |
| Chromium | 285 ms |
| None: the API test alone | 5 ms |

Compiling comes first and isn't in these times. Your own site's response time will be most of what you see.

## Not there yet

- Frames, pop-up windows, downloads, uploads and video.
- Firefox and Safari.
- HTTPS calls with `page.request`. Blood's TLS isn't meant for production yet, so they are refused unless `BLOODTEST_RELAY` names a relay on your machine: it gets each call with the real address in `x-bloodtest-url`, and sends back the answer. Pages themselves load over HTTPS as usual.
- Clicking an SVG line whose stroke is transparent, in Blood Browser 0.1.6. Chromium does it.

Chromium is started with `--no-sandbox`, so point suites only at sites you trust.

## Roadmap

None of this is built yet. In the order planned:

1. **Failure recordings** you can step through, with the page, network and console at each step.
2. **Watch mode** that reruns only the tests a change affects, aiming for under a second.
3. **Suggested fixes** when an element can no longer be found.
4. **Reasons for flaky tests**: what differed between the run that passed and the one that failed.
5. **Accessibility and speed checks** built in.
6. **Tests from a recorded session**, written as a suite you can edit.

## Work on bloodtest

```bash
blood check && blood test
```

```bash
node test/selftest.mjs /path/to/chromium
```

The second needs Node 20 or newer. It runs `suites/selftest.blood` in each browser you name and checks the report, including the tests that are meant to fail.
