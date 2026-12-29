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

That installs the version `workspace.blood` pins into `~/.blood`, and fetches the packages bloodtest is built on. Put it on your path:

```bash
export PATH="$HOME/.blood/bin:$PATH"
```

You also need a browser: any Chromium or Chrome, or [Blood Browser](https://bloodbrowser.context.dev/), which is faster.

## Write tests in your own project

Keep the tests beside your code, in a folder with a file for each part of the system, and nothing else to set up:

```
tests/
  specs/orders.spec.blood     tests                       namespace orders
  specs/payees.spec.blood     tests                       namespace payees
  support/shop.blood          what the test files share   namespace support
```

```blood
namespace payees

pub fn tests(mut t: bloodtest.Suite) needs { bloodtest.Access } {
    t.test("a payee is added") { page =>
        page.goto("/payees")
        page.fill(bloodtest.label("Payee"), "Ada Lovelace")
        page.click(bloodtest.role("button", "Add"))
        page.expect_text(bloodtest.css("#payees li").last(), "Ada Lovelace")
    }
}
```

```bash
/path/to/bloodtest/bloodtest/run-suite.sh tests --browser /path/to/chromium --base-url http://localhost:3000
```

The first run compiles for about ten seconds, the next for a second or two. `--check` before the folder compiles it and names its tests without running them, and `--only specs/payees.spec.blood` takes one file. The working example is [`test/suite`](test/suite), and [`GUIDE.md`](bloodtest/GUIDE.md) is all a person or a coding agent needs to write tests: the calls, the language, and what to do when something does not compile.

## Write a suite as a program

A suite can also be a program of its own, in this repository. It is a program whose `main` states its tests one after another. Save this as `suites/payees.blood`:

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
| `--config PATH` | Take the options that are not given from a JSON file, such as `{"workers": 4}` |
| `--confirm PATH` | Repeat failures in a second browser and keep both attempts |
| `--compare PATH` | A second browser that runs every test too. Both results are kept, with the first step that differs |
| `--ws URL` | Use a browser that is already running, by its DevTools WebSocket address |
| `--base-url URL` | Where paths such as `/payees` start from |
| `--regression` | Run tests affected by changes since the last successful local regression run |
| `--since REF` | With regression mode, compare the worktree to this Git revision instead |
| `--regression-root DIR` | Top level of the Git project under test (defaults to the current directory) |
| `--requirements PATH` | Link tests to a JSON inventory and report criterion coverage |
| `--requirements-base PATH` | Compare to an earlier inventory with `--regression --since REF` |
| `--require-coverage` | Fail if this run leaves any listed requirement unverified |
| `--grep TEXT` | Run only tests whose title holds this text |
| `--cases A-1,A-2` | Run only the cases with these ids |
| `--list`, `--list --json` | Say which tests there are, and run none |
| `--workers N` | Tests at once. Without it, as many as the machine has room for |
| `--shard 2/3` | Run one part of the suite, to split it across machines |
| `--timeout MS` | The longest one test may take (30000) |
| `--action-timeout MS` | How long an action waits for its element (10000) |
| `--expect-timeout MS` | How long an expectation waits to hold (5000) |
| `--width N`, `--height N` | The window (1280 by 720) |
| `--report PATH` | Write a JSON report in Playwright's format |
| `--shots DIR` | Write a screenshot of each failure |
| `--evidence DIR` | Keep what every test did: pictures, and each call with its answer |
| `--live` | Print each step as a JSON line while the suite runs |

Set `BLOODTEST_HEADERS` to a JSON object to send those headers with every request, from the page and from `page.request`.

## Run affected tests

```bash
./payees --browser /path/to/chromium --base-url http://localhost:3000 \
  --regression --regression-root ../my-app --report report.json
```

Run this once to learn which files each test uses. Repeat after editing the app. An unchanged workspace starts no test workers. Add `--since origin/main` to compare with a Git revision. The report lists both selected and omitted tests with reasons. See [regression mode](REGRESSION.md) for automatic resource tracking, explicit dependencies and fallback rules.

## Verify business requirements

- [Trace each requirement to executed checks](REQUIREMENTS.md) with `page.check_requirement` and select tests when a rule changes.
- [Review and pin AI criteria](VISUAL.md) for a screenshot checkpoint. A changed plan needs approval before it can pass.
- [Measure which defects the suite detects](MUTATION.md) by changing one response at a time on a local fixture.
- [Run a compiled suite in a GrailTest journey](https://github.com/tonymcgarry/grailtest-client/blob/main/shell/docs/BLOODTEST.md) through the host's opt-in segment runner.

## What a test can do

**Find** an element with `role`, `label`, `text`, `placeholder`, `test_id` or `css`. Narrow it with `find`, `with_text`, `with`, `visible`, `nth`, `first` or `last`. Text matches any part, whatever its case; add `.exact()` or `.regex()`. Open shadow roots are searched too.

**Act** with `click`, `double_click`, `hover`, `drag`, `fill`, `choose`, `set_checked` and `press`. An action waits until its element is there, alone, visible, still, enabled and not covered, so tests need no sleeps.

**Expect** with `expect_text`, `expect_exact_text`, `expect_match`, `expect_value`, `expect_attr`, `expect_count`, `expect_visible`, `expect_hidden`, `expect_enabled`, `expect_checked`, `expect_url` and `expect_no_errors`. Each waits until it holds. `count`, `texts`, `attrs` and `is_visible` answer at once.

**Control the page** with `goto`, `reload`, `resize`, `js`, `wait_until`, `screenshot`, `answer_requests`, which replies in place of the network, `expect_download`, `set_files`, `expect_tab`, `use_tab` and `answer_dialogs`.

**The first failure ends the test's work.** Later actions do nothing, so there is no error handling to write. A loop that waits on the page should also stop when `page.ok()` is false.

**Say what kind of result it is.** `page.not_built("cancelling an order") { p => … }` checks behaviour that does not exist yet: its failure is marked as expected in the report. `t.accepted(title, why) { page => … }` is a known fault that is accepted, and fails the run the day it is gone. `page.block(why)` and `page.inconclusive(why)` end a test without a verdict. A case can also name the checks that have to run, `bloodtest.case("ADD-1", ["BR-001"]).checks(["the sum"])`: when one of them did not, the test is inconclusive and not a pass.

## Go further

[`tour.blood`](suites/tour.blood) has a working test for most of these.

- **Call at the same moment:** `page.at_once(40, "POST", "/seat", json)` releases up to 64 requests together, to find what goes wrong when everybody asks at once.
- **Load a system:** `page.load_at("GET", "/quote", "", [bloodtest.steady(50, 10), bloodtest.ramp(50, 200, 5)])` sends 50 requests a second for 10 seconds, then rises to 200 in 5. `page.load_by_users(…)` counts users instead. `page.expect_within(load, 95, 300)` wants 95% answered within 300 ms. A request that waits for its turn is counted from when it was due. A test may send 500 a second unless it calls `page.allow_rate`. Load only systems that are yours to load.
- **Compare rows:** `page.expect_same_rows(wanted, got, bloodtest.by_key(["id"]))` names every record that is missing, extra, repeated or different. Rows come from `page.rows(text)`, `page.rows_of_file(path)` or `page.query(sql)`, with the database client that `BLOODTEST_DB` names, such as `["psql", "--csv", "-c"]`. `page.expect_unique`, `page.expect_each`, `page.expect_links` and `page.totals` check them further.
- **Stand in for a neighbour:** `let bank = page.stand_in("the bank")` starts a small server at `bank.url`. `page.when(bank, "POST", "/charges", [bloodtest.no_answer(), bloodtest.answer(200, "{}").after(500)])` says what it answers in turn, and `page.expect_received(bank, "POST", "/charges", 2)` hands over what it got.
- **Be several people:** `page.sign_in("ada", "/login", json)` or `bloodtest.person("ada", headers)`, then `page.request_as(ada, …)` or `page.become(ada)`. `page.expect_access(people, [bloodtest.only(["ada"], "GET", "/invoices/1", "")])` tries each request as everybody.
- **Make up cases:** `page.for_all("the parts add up", 200) { p, gen => … }` with `gen.whole(0, 100)`, `gen.text(20)` and others. A failure is brought down to the smallest case that still fails. The cases are the same on every run; `BLOODTEST_SEED=7` makes others.
- **Score answers that vary**, such as an AI system's: `page.score(cases, 3) { p, case => … }` runs each case three times, `page.expect_scores(scores, 90)` holds every slice to a score, and `page.expect_no_worse(scores, baseline, 5)` compares with an earlier version. `page.judge(rubric, question, answer)` asks the program in `BLOODTEST_JUDGE`.
- **Check the API and the screen against each other:** `t.both(bloodtest.case("ADD-1", ["BR-001"]), "two and two make four", { page => … }, { page => … })` states one case twice, and the report says whether the API was wrong, the screen, or both.
- **Try every order of answers:** `page.expect_any_order(what, answers, act, check)` lets the page's requests finish in each order, and names the first order that breaks it. A search that shows the result of an older question is found this way.
- **Find the widths that break a page:** `page.expect_usable(button, 320, 1440)` says from which width to which the button cannot be pressed, and what is in front of it. `page.expect_readable` does the same for text.
- **Try a rule at its limits:** `page.expect_rule(rule, [bloodtest.vary("seconds", ["120", "119", "121"]), …], wants, does)` runs the base case, then each change alone and in pairs.
- **Catch what flashes by:** `page.watch(reads, holds)` looks at every frame, and `page.expect_always(what)` fails when the rule was broken in one of them.
- **Act as several people at one moment:** `page.act_as(ada)` goes on as Ada in a browser context of her own. `page.release_together(people, "/book", { p => … })` lets everybody's request go at once, and `page.expect_shared_out(…)` tells an oversell from a false confirmation.
- **Ask what a screen shows:** `page.expect_seen("before confirming", [("the name at the bank", "Eleanor Hart")])` sends a picture to the program in `BLOODTEST_JUDGE`, which can be a vision model. Measure it on pictures you know with `page.expect_reader` before you trust it.
- **Follow a plan written as data:** `t.plan(json)` states the tests of a plan, and `bloodtest.plan_faults(json)` says what is wrong with one.
- **Be one step of several:** `page.handed("order.id")` reads what the step before left, `page.hand_on(json)` leaves something for the next, `page.created(json)` lists test data to clear away, and `page.await_effect(what) { p => … }` waits for something to arrive in another system. The files are named by `BLOODTEST_HANDED`, `BLOODTEST_HAND_ON`, `BLOODTEST_CREATED` and `BLOODTEST_EFFECTS`.
- **Run programs:** `page.run(["npm", "test"])` gives the exit code and output. `page.start([…])` keeps one running until the test ends, with `page.expect_up(url)`, `page.printed`, `page.stop` and `page.kill`. Arguments reach the program as they are, with no shell in between.
- **Set the conditions:** `page.use_device(bloodtest.phone())`, `page.use_locale("de-DE")`, `page.use_time_zone("Asia/Tokyo")`, `page.prefer([("prefers-color-scheme", "dark")])`, `page.stand_at(52.5, 13.4)`, `page.go_offline()`, `page.go_online()`, `page.slow_network(400, 50)`, `page.set_clock("2026-04-30T12:00:00Z")`, `page.move_clock(60_000)`, `page.leave()`, `page.come_back()` and `page.tap(…)`.
- **Check what the customer can see.** `page.expect_visual("PAY-01", "The customer can see who was paid and the amount.")` derives acceptance criteria from business intent at runtime and checks the masked viewport. See [visual outcomes](VISUAL.md) for Claude Code, Codex and OpenRouter setup.
- **Compare how it looks:** `page.expect_looks_like("pictures/order.png", 0.1)` lets at most that percentage of points differ. Run once with `BLOODTEST_PICTURES=new` to make the pictures, and look at them before you keep them. Each browser and machine needs its own.
- **Check accessibility:** `page.expect_accessible()` checks names, labels, language, contrast, headings and what the keyboard reaches, each with its WCAG criterion. Rules find only part of what keeps people out, so also try the page with a keyboard and a screen reader. `page.expect_layout_fits()` finds text that is cut off.

Each test has its own cookies and storage. [`page.blood`](bloodtest/page.blood) documents every action, and [`selftest.blood`](suites/selftest.blood) shows most of them in use.

## Keep suites fast

A small suite finishes in well under a second, browser start included; [Speed](#speed) has the measurements. What keeps a growing one there:

- **Keep tests independent.** They run side by side, so a suite takes about as long as its slowest test and not the sum of them.
- **Use an API call for set-up.** `page.request` needs no page, and a suite of API tests starts no browser.
- **Answer slow third parties yourself** with `answer_requests`.
- **Wait for what you need**, with an `expect_*` or `wait_until`, never for a length of time.
- **Run Blood Browser first and Chromium second:** `--browser <Blood Browser> --confirm <Chromium>` repeats only the failures in Chromium. The JSON report keeps both attempts. A recovery counts as flaky. Use this only when repeating the test is safe.

## How many at once

The runner starts with one test for each core and looks at the machine ten times a second. While processor and memory stand idle it runs more, up to eight for each core. When the machine is overloaded it eases off, to half the cores for a busy processor and to a single test when memory runs out. Easing off only delays the next test; one that is running finishes. On macOS the number stays at one for each core.

## Evidence

With `--evidence DIR` every test, passed or failed, leaves a folder: a picture after each step that can change the page, and `evidence.json` with the steps and each API call, page request, query and program with its answer. When a picture comparison fails, it also has the picture that was wanted and the differences in red. A picture takes 2 to 7 ms on four cores.

Fields for passwords, tokens and cards are painted over, and masked in text. Put other secret values in `BLOODTEST_SECRETS`, a JSON list, and they are too. Look at a folder before you share it: a secret under an ordinary name that is not in the list is not recognised.

## Speed

The suite above, run against a small page on the same machine: 4 cores, Linux, the median of 9 runs, from starting the program to its exit.

| Browser | Time |
| --- | --- |
| Blood Browser 0.1.6 | 29 ms |
| Chromium | 285 ms |
| None: the API test alone | 5 ms |

Compiling comes first and isn't in these times. Your own site's response time will be most of what you see.

## Not there yet

- The insides of an `<iframe>`, and video of a test. It keeps pictures of its steps instead.
- Firefox and Safari.
- HTTPS calls with `page.request`. Blood's TLS isn't meant for production yet, so they are refused unless `BLOODTEST_RELAY` names a relay on your machine: it gets each call with the real address in `x-bloodtest-url`, and sends back the answer. Pages themselves load over HTTPS as usual.
- Clicking an SVG line whose stroke is transparent, in Blood Browser 0.1.6. Chromium does it.

Chromium is started with `--no-sandbox`, so point suites only at sites you trust.

## Roadmap

None of this is built yet. In the order planned:

1. **Watch mode** that reruns only the tests a change affects, aiming for under a second.
2. **Suggested fixes** when an element can no longer be found.
3. **Reasons for flaky tests**: what differed between the run that passed and the one that failed.
4. **Tests from a recorded session**, written as a suite you can edit.

## Work on bloodtest

```bash
blood check && blood test
```

```bash
node test/selftest.mjs /path/to/chromium
```

The second needs Node 20 or newer. It runs `suites/selftest.blood`, `suites/tour.blood` and the folder `test/suite` in each browser you name and checks the report, including the tests that are meant to fail.

The [visual outcome tests](VISUAL.md) and [regression tests](REGRESSION.md) run offline by default.

```bash
node --test test/*.test.mjs
node test/visual.mjs /path/to/chromium
node test/regression.mjs
node test/regression-web.mjs /path/to/chromium
node test/requirements.mjs /path/to/chromium
```
