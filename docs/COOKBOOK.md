# Cookbook

Short answers to "how do I…", each one a piece you can paste into a test file. [GUIDE.md](../bloodtest/GUIDE.md) explains the calls and the little of the Blood language a test needs; [MIGRATING.md](MIGRATING.md) puts Playwright and Cypress beside bloodtest.

Every piece goes inside a test file like this one:

```blood
namespace checkout

pub fn tests(mut t: bloodtest.Suite) needs { bloodtest.Access } {
    t.test("an order is paid") { page =>
        // the piece goes here
    }
}
```

## Start

```bash
bloodtest init tests        # makes tests/specs/example.spec.blood and tests/bloodtest.json
bloodtest run tests         # compiles and runs
bloodtest watch tests       # runs again each time a file changes
bloodtest record tests/specs/sign_in.spec.blood --at /login   # write a test by doing it
```

## Find an element

Prefer what a person sees, in this order:

```blood
bloodtest.role("button", "Add")          // a role and the name a screen reader says
bloodtest.label("Email")                 // a field by its label
bloodtest.placeholder("Search")
bloodtest.text("Order placed")           // the smallest element holding the text
bloodtest.test_id("order-total")         // data-testid
bloodtest.css("#payees li")              // when nothing else will do
```

Text matches any part in any case. Narrow it:

```blood
bloodtest.role("button", "Add").exact()                       // the whole name, same case
bloodtest.text("^Order \\d+$$").regex()                        // $$ is a dollar sign in Blood
bloodtest.css("li").with_text("Turing")                       // items that hold the text
bloodtest.css("section").with(bloodtest.role("button", "Add")) // sections that hold such a button
bloodtest.css("#payees").find(bloodtest.text("Grace"))        // inside another
bloodtest.css("li").first()   // .last()   .nth(2)   .visible()
```

Not sure what to write? `bloodtest pick /orders` opens the page; click an element and it prints the locator.

## Fill a form and check the result

```blood
page.goto("/payees")
page.fill(bloodtest.label("Payee"), "Ada Lovelace")
page.choose(bloodtest.label("Currency"), "Euro")
page.set_checked(bloodtest.label("Remember"), true)
page.click(bloodtest.role("button", "Add"))
page.expect_text(bloodtest.css("#payees li").last(), "Ada Lovelace")
page.expect_url("/payees")
```

Nothing waits by hand: an action waits until its element is there, visible, still, enabled and not covered, and an expectation waits until it holds.

## Call an API

```blood
let reply = page.request("POST", "/api/orders", "{\"sku\":\"COFFEE\"}")
page.expect_status(reply, 201)
page.equal(reply.field("order.sku"), "COFFEE", "the sku")
page.equal(reply.header("content-type"), "application/json", "the type")
```

`https://` addresses work with nothing to set up, using Blood's built-in AWS-LC TLS 1.3. A certificate of your own authority is named with `BLOODTEST_CA=/path/ca.pem` (and `BLOODTEST_RELAY` remains as an optional override for proxies or TLS 1.2-only hosts). Headers for every call, such as a token, go in `BLOODTEST_HEADERS='{"authorization":"Bearer …"}'`, so they stay out of the command line and the report.

## Group tests, and run some of them

```blood
t.group("checkout @smoke") { g =>
    g.test("pays by card") { page => … }
    g.test("pays by invoice @slow") { page => … }
}
```

The title becomes `checkout @smoke › pays by card`. A word that starts with `@` is a tag, on a group or a test:

```bash
bloodtest run --tag smoke            # only these
bloodtest run --not-tag slow         # all but these
bloodtest run --grep "pays by"       # by any part of the title
```

## Do something before and after each test

Hooks go around the tests they are for, so a reader sees what applies to what:

```blood
t.each({ page => page.goto("/cart") }, { page => page.expect_no_errors() }) { g =>
    g.test("the cart is empty at first") { page => … }
    g.test("an item can be added") { page => … }
}
```

`t.before_each(before) { g => … }` and `t.after_each(after) { g => … }` take one of the two. What comes after runs even when the test failed.

A hook cannot be declared once at the top of a file and apply to everything below, as in Playwright: Blood does not let a suite keep a function for later. Put the tests inside the hook's braces instead.

## Do something once for the whole run

```blood
t.before_all("the shop is seeded", { page => page.expect_status(page.request("POST", "/seed", ""), 200) }) { g =>
    g.test("lists the seeded products") { page => … }
}
t.after_all("the seed is cleared") { page => page.expect_status(page.request("POST", "/unseed", ""), 200) }
```

`before_all` runs once however many workers there are; its tests wait for it. `after_all` runs when every test has ended.

## Sign in once and reuse it

```blood
t.test("ada sees her invoices") { page =>
    let ada = page.sign_in_once("ada", "/login", "{\"user\":\"ada\",\"password\":\"${std.sys.Env.var("ADA_PASSWORD") ?? ""}\"}")
    page.become(ada)                 // the browser has her cookies
    page.goto("/invoices")
    page.expect_visible(bloodtest.role("heading", "Invoices"))
}
```

The first test to ask signs in; every other test, in any worker, gets the same session without another call. For a sign-in that goes through pages (SSO, a consent screen), do it once and keep the browser's state:

```blood
let state = page.once("signed in through the pages") { p =>
    p.goto("/login")
    p.fill(bloodtest.label("Email"), "ada@example.com")
    p.click(bloodtest.role("button", "Continue"))
    p.expect_url("/home")
    p.save_state()                   // cookies and local storage, as text
}
page.use_state(state)
page.goto("/home")
```

`page.once(what) { p => … }` works for anything costly that gives a text: an account made through the API, a token.

## Work inside an iframe

```blood
page.in_frame(bloodtest.css("iframe[title=\"Card details\"]")) { card =>
    card.fill(bloodtest.label("Card number"), "4242 4242 4242 4242")
    card.click(bloodtest.role("button", "Pay"))
}
page.expect_text(bloodtest.role("status", ""), "Paid")
```

Frames of other sites (a payment provider, an SSO page) and frames inside frames work the same way. `page.goto` belongs outside the braces.

## Name the steps of a long test

```blood
page.step("add two items") { p =>
    p.click(bloodtest.role("button", "Add coffee"))
    p.click(bloodtest.role("button", "Add tea"))
}
page.step("pay") { p => p.click(bloodtest.role("button", "Pay")) }
```

The reports show the named step with its own steps under it.

## Check several things and hear about all of them

```blood
page.soft { p => p.expect_text(bloodtest.css("#subtotal"), "12.00") }
page.soft { p => p.expect_text(bloodtest.css("#tax"), "2.40") }
page.soft { p => p.expect_text(bloodtest.css("#total"), "14.40") }
```

A soft expectation that fails does not stop the test. At its end the test fails once, naming each one.

## Answer in place of the network

```blood
page.answer_requests("/api/rates", 200, "application/json", "{\"eur\":0.9}")
page.goto("/convert")

page.hold_requests("/api/search")        // let them wait…
page.fill(bloodtest.label("Search"), "ada")
page.expect_visible(bloodtest.text("Searching"))
page.release_requests("/api/search")     // …and go
```

## Deal with flaky tests

```bash
bloodtest run --retries 2 --html report.html
```

A test that fails and then passes is reported as **flaky**, not passed, and does not fail the run. The report says what differed between the run that failed and the one that passed: the first step that went another way, a call that answered 503 and then 200, an answer that came later, a page error.

A test that is known to fail and is being worked on goes into quarantine, a JSON file with a reason and a date:

```json
[{ "title": "pays by invoice", "reason": "the invoice service is being replaced, SHOP-812", "until": "2027-03-01" }]
```

```bash
bloodtest run --quarantine quarantine.json
```

It still runs and is still reported, but its failure does not fail the run. After `until`, it does again.

## See what happened

```bash
bloodtest run --html report.html      # one file: timeline, a picture of each step, calls, the failing locator
bloodtest run --junit junit.xml       # Jenkins, Azure DevOps, GitLab, TestRail, Xray
bloodtest run --allure allure-results
bloodtest run --report report.json    # Playwright's JSON format
```

When a locator finds nothing, the failure names the part of it that stopped matching: `form` found 1, `button "Refund"` found 0.

## Step through a test

```bash
bloodtest run --debug --grep "pays by card"
```

The window is shown and the test waits after each step: Enter goes on, `c` runs to the next `page.breakpoint()` or failure, `p` lets you click an element and prints its locator, `q` stops asking. `page.breakpoint()` in a test does nothing outside `--debug`, so it may stay.

`--headed` only shows the window.

## Keep settings out of the command line

`tests/bloodtest.json` is read by itself:

```json
{ "base-url": "http://127.0.0.1:3000", "retries": 1, "html": "report.html", "junit": "junit.xml", "workers": 4 }
```

What is given on the command line wins. It may hold `base-url`, `browser`, `workers`, `timeout`, `action-timeout`, `expect-timeout`, `width`, `height`, `report`, `shots`, `evidence`, `retries`, `html`, `junit`, `allure`, `quarantine`, `tag` and `not-tag`.

## Share helpers between test files

`tests/support/shop.blood`:

```blood
namespace support

pub fn order(mut page: bloodtest.Page, sku: str) -> bloodtest.Reply needs { bloodtest.Access } {
    page.request("POST", "/api/orders", "{\"sku\":\"${sku}\"}")
}
```

In a test: `let reply = support.order(mut page, "COFFEE")`. A helper that uses `page` says `needs { bloodtest.Access }`, takes it as `mut page: bloodtest.Page`, and is called with `mut page`.
