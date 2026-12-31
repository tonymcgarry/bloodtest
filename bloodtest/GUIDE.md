# Writing tests in Blood with bloodtest

Everything a test needs is on this page and in the list of calls after it. You do not need another library, and there is no
package manager.

## The files

```
support/client.blood        what the test files share            namespace support
specs/orders.spec.blood     tests                               namespace orders
specs/refunds.spec.blood    tests                               namespace refunds
```

Every test file has a namespace of its own, in small letters with `_` between words, and one function that states its tests.
The files under `support/` all say `namespace support`. There is no `main` and no package file to write.

```blood
/// BR-014: how many of a thing one order may hold.
namespace orders

const MOST: i64 = 50

pub fn tests(mut t: bloodtest.Suite) needs { bloodtest.Access } {
    t.test("[BR-014, SC-014-01] an order for the most allowed is taken") { page =>
        let ada = support.signed_in(mut page, "ada")
        let reply = support.order(mut page, ada, MOST)
        page.expect_status(reply, 201)
        page.equal(reply.field("order.quantity"), "50", "the quantity")
    }

    t.test("[BR-014, SC-014-02] the page says why one more is refused") { page =>
        page.goto("/orders/new")
        page.fill(bloodtest.label("Quantity"), "51")
        page.click(bloodtest.role("button", "Order"))
        page.expect_text(bloodtest.role("alert", ""), "at most 50")
    }
}
```

```blood
/// What the test files share.
namespace support

@derive(std.Json)
struct Order { sku: str, quantity: i64, gift: bool = false }

pub fn signed_in(mut page: bloodtest.Page, name: str) -> bloodtest.Person needs { bloodtest.Access } {
    page.sign_in(name, "/api/session", bloodtest.json([("user", name.clone()), ("password", "secret-${name}")]))
}

pub fn order(mut page: bloodtest.Page, who: bloodtest.Person, quantity: i64) -> bloodtest.Reply needs { bloodtest.Access } {
    page.request_as(who, "POST", "/api/orders", std.json.encode(Order { sku: "COFFEE", quantity }))
}
```

## What a test is given

- `page` is the test's own: a browser context with no cookies, and the calls to an API. Paths start at the base URL. A test
  that opens no page starts no browser.
- A test ends at its first failure. Nothing after it runs, so there is nothing to catch and no result to check yourself.
- `page.request("GET", "/api/orders?page=2", "")` sends a call; the last text is the JSON body, empty for none. Any status is
  an answer. `reply.status`, `reply.body`, `reply.header("location")`; `reply.field("lines.0.sku")` is the value at a path of
  its JSON, always as text (`"50"`, `"true"`), and `""` where the path leads nowhere.
- Calls do not share the page's cookies. `page.sign_in` gives a person, and `page.request_as(person, …)` sends as them;
  `person.with([("X-Clock", "…")])` sends headers too. `page.become(person)` makes them the one at the page.
- `page.rows(reply.field("orders"))` makes a JSON list into rows: `row.get("id")`, `page.expect_each(rows, "id", "is paid", { row => row.get("paid") == "true" })`,
  `page.expect_unique(rows, ["id"])`.
- Find an element as a person does: `bloodtest.role("button", "Order")`, `label("Quantity")`, `text("…")`, `placeholder("…")`,
  `test_id("…")`; narrow it with `.find(…)`, `.with_text("…")`, `.first()`, `.nth(2)`. `css("…")` is the last resort.
- Every `page.expect_…` about the page waits until it holds. `page.equal`, `page.check` and `page.expect_status` compare what
  the test already has. Never wait for a length of time.

## Groups, hooks and what is made once

- `t.group("checkout @smoke") { g => g.test("pays by card") { page => … } }` names its tests `checkout @smoke › pays by card`.
  A word that starts with `@`, in a group's name or a test's, is a tag: `--tag smoke`, `--not-tag slow`.
- What comes before and after each test goes around the tests: `t.each({ page => page.goto("/cart") }, { page => … }) { g => … }`,
  or `t.before_each(before) { g => … }` and `t.after_each(after) { g => … }`. What comes after runs when the test failed too.
  There is no hook stated once for a whole file: put the tests inside its braces.
- `t.before_all("the shop is seeded", { page => … }) { g => … }` runs once for the run, whatever the number of workers, before the
  tests inside it. `t.after_all("the seed is cleared") { page => … }` runs once when every test has ended.
- `page.once("an account") { p => … a text … }` gives the same text to every test that asks, and makes it once.
  `page.sign_in_once("ada", "/login", json)` is `page.sign_in` made once. `page.save_state()` gives the browser's cookies and
  local storage as a text, and `page.use_state(text)` puts them back: with `page.once`, a sign-in through pages happens once.
- `page.in_frame(bloodtest.css("iframe")) { frame => frame.fill(bloodtest.label("Card number"), "…") }` works inside an
  iframe, of another site too, and of a frame inside a frame. `goto` belongs outside it.
- `page.step("pay") { p => … }` names a part of a test in the reports. `page.soft { p => p.expect_text(…) }` is an
  expectation whose failure lets the test go on; the test fails at its end, naming each.
- `page.breakpoint()` stops a test there under `bloodtest run --debug`, and does nothing in any other run.

## A rule over a range: a property

```blood
t.test("[BR-014] property: no quantity over the most is taken") { page =>
    page.for_all("a quantity over the most", 20) { p, gen =>
        let quantity = gen.whole(51, 100_000)
        p.expect_status(support.order(mut p, support.signed_in(mut p, "ada"), quantity), 400)
    }
}
```

Use `p` inside, not `page`. A failure is brought down to the smallest case that still fails.

## Behaviour that is not built yet

```blood
t.test("[BR-020, SC-020-01] an order can be cancelled") { page =>
    let ada = support.signed_in(mut page, "ada")
    let id = support.order(mut page, ada, 1).field("order.id")
    page.not_built("cancelling an order") { p =>
        p.expect_status(p.request_as(ada, "DELETE", "/api/orders/${id}", ""), 204)
    }
}
```

Only what exercises the missing behaviour goes inside. A failure in there is expected until it is built; one outside is a fault.

`t.accepted("[BR-031] …", "why it is accepted") { page => … }` states a test of something known to be wrong and accepted: it is
written as the rule says, has to fail, and is reported the day it passes.

## The language, as far as tests need it

- `let` makes a name, and it may be given a new value: `total = total + 1`, `total += 1`. Types: `str`, `bool`, `i64`, `u64`,
  `f64`, `Vec<str>`, `(str, i64)`. Both sides of an operation have the same type; there is no `as`. `n.to_text()` does not
  exist: write `"${n}"`.
- Text: `"${name} has ${n}"`. A dollar sign is `$$`, so a pattern's end is `"^\\d+$$"`. Texts have no `+`. Useful:
  `.contains("…")`, `.starts_with("…")`, `.replace("a", "b")`, `.trim()`, `.lower()`, `.len()`, `.is_empty()`, `.split(",")`,
  `std.text.join(parts, ", ")`, `std.text.parse_i64(text) ?? 0`.
- `if … { … } else { … }` and `match x { "a" => 1, _ => 2 }` give a value. `for one in list { … }`, `for i in 0..3 { … }`
  (without 3). `and`, `or` and `not` are `&&`, `||` and `!`.
- Lists: `["a", "b"]`, `list.push("c")`, `list.len()`, `list[0]`, `list.contains("a")`, `list.map({ x => … })`,
  `list.filter({ x => … })`, `list.any({ x => … })`. An empty one says its type: `let ids: Vec<str> = []`.
- The last line of a function is what it gives; there is no `return` at the end. One statement to a line, no semicolons needed.
- Whoever may change a value says `mut`, in the function and at the call: `fn add(mut page: bloodtest.Page)`,
  `add(mut page)`. `page.click(…)` needs no word.
- A function that uses `page` says `needs { bloodtest.Access }`.
- What a function is given is only lent to it. To keep it or put it into a list or struct, take a copy: `name.clone()`.
- Money and dates are texts in JSON. Compare them as texts, or count in the smallest unit as whole numbers, never in `f64`.
- Comments are `//`, and `///` above a declaration. There is no `/* */`.
- `test`, `match`, `type`, `where`, `in`, `mut`, `needs` and `fails` are words of the language and cannot name a thing.
- `(name: str) => …` is not a function. Write a named one: `fn shown(name: str) -> str { … }`.

## Check it

```bash
bloodtest list FOLDER
```

compiles the suite and names its tests; it runs nothing. The first time takes about ten seconds and the next about one. An error names
the file, the line and often what to write instead. `--only specs/orders.spec.blood` leaves the other test files out.
`bloodtest run FOLDER --base-url http://…` runs the tests, and `bloodtest watch FOLDER` runs them again on every save.
