# Coming from Playwright or Cypress

bloodtest is a test runner for Blood apps. If your app is written in Blood and its tests were started in Playwright or Cypress, the ideas are the same: locators that say what a person sees, actions that wait, expectations that retry. What differs is the language, and three habits. This page puts the two side by side; the [cookbook](COOKBOOK.md) has more of each.

## Three habits to change

1. **Nothing is awaited.** A call on `page` returns when it is done. There is no `await`, and no promise to forget.
2. **The first failure ends the test's work.** Later calls on `page` do nothing, so a test has no `try` and no `if (!ok) return`. Use `page.soft { … }` for checks that should all be reported.
3. **Expectations are calls on `page`, with the locator as the first argument.** `expect(locator).toHaveText("x")` is `page.expect_text(locator, "x")`.

## A test

<table>
<tr><th>Playwright</th><th>bloodtest</th></tr>
<tr><td>

```ts
import { test, expect } from "@playwright/test";

test("a payee is added", async ({ page }) => {
  await page.goto("/payees");
  await page.getByLabel("Payee").fill("Ada Lovelace");
  await page.getByRole("button", { name: "Add" }).click();
  await expect(page.locator("#payees li").last())
    .toHaveText("Ada Lovelace");
});
```

</td><td>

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

</td></tr>
<tr><th>Cypress</th><th>bloodtest</th></tr>
<tr><td>

```js
it("a payee is added", () => {
  cy.visit("/payees");
  cy.findByLabelText("Payee").type("Ada Lovelace");
  cy.contains("button", "Add").click();
  cy.get("#payees li").last()
    .should("have.text", "Ada Lovelace");
});
```

</td><td>

The same test as above. `cy.` chains become calls on `page`; `.should(…)` becomes `page.expect_…`.

</td></tr>
</table>

## Locators

| Playwright | Cypress | bloodtest |
| --- | --- | --- |
| `page.getByRole("button", { name: "Add" })` | `cy.findByRole("button", { name: "Add" })` | `bloodtest.role("button", "Add")` |
| `page.getByLabel("Email")` | `cy.findByLabelText("Email")` | `bloodtest.label("Email")` |
| `page.getByPlaceholder("Search")` | `cy.get("[placeholder=Search]")` | `bloodtest.placeholder("Search")` |
| `page.getByText("Order placed")` | `cy.contains("Order placed")` | `bloodtest.text("Order placed")` |
| `page.getByTestId("total")` | `cy.get("[data-testid=total]")` | `bloodtest.test_id("total")` |
| `page.locator("#payees li")` | `cy.get("#payees li")` | `bloodtest.css("#payees li")` |
| `{ exact: true }` | | `.exact()` |
| `getByText(/^Order \d+$/)` | `cy.contains(/^Order \d+$/)` | `bloodtest.text("^Order \\d+$$").regex()` |
| `a.locator(b)` | `a.find(b)` | `a.find(b)` |
| `a.filter({ hasText: "x" })` | `a.filter(":contains(x)")` | `a.with_text("x")` |
| `a.filter({ has: b })` | `a.has(b)` | `a.with(b)` |
| `.first()` `.last()` `.nth(2)` | `.first()` `.last()` `.eq(2)` | `.first()` `.last()` `.nth(2)` |
| `page.frameLocator("iframe").getByLabel("Card")` | plugin | `page.in_frame(bloodtest.css("iframe")) { f => f.fill(bloodtest.label("Card"), "…") }` |

A locator is a value. It is built with `bloodtest.…` and handed to a call on `page`; it does nothing by itself.

## Actions

| Playwright | Cypress | bloodtest |
| --- | --- | --- |
| `await page.goto("/x")` | `cy.visit("/x")` | `page.goto("/x")` |
| `await l.click()` | `.click()` | `page.click(l)` |
| `await l.dblclick()` | `.dblclick()` | `page.double_click(l)` |
| `await l.hover()` | `.trigger("mouseover")` | `page.hover(l)` |
| `await l.fill("x")` | `.clear().type("x")` | `page.fill(l, "x")` |
| `await l.selectOption("Euro")` | `.select("Euro")` | `page.choose(l, "Euro")` |
| `await l.check()` / `uncheck()` | `.check()` / `.uncheck()` | `page.set_checked(l, true)` / `false` |
| `await page.keyboard.press("Enter")` | `.type("{enter}")` | `page.press("Enter")` |
| `await l.setInputFiles("a.pdf")` | `.selectFile("a.pdf")` | `page.set_files(l, ["a.pdf"])` |
| `await page.reload()` | `cy.reload()` | `page.reload()` |
| `await page.setViewportSize({ width, height })` | `cy.viewport(w, h)` | `page.resize(w, h)` |
| `await page.evaluate("document.title")` | `cy.window().then(…)` | `page.js("document.title")` |
| `await page.waitForTimeout(500)` | `cy.wait(500)` | `page.pause(500)`, and nearly never needed |
| `await page.pause()` | `cy.pause()` | `page.breakpoint()` with `--debug` |

## Expectations

| Playwright | Cypress | bloodtest |
| --- | --- | --- |
| `await expect(l).toContainText("x")` | `.should("contain.text", "x")` | `page.expect_text(l, "x")` |
| `await expect(l).toHaveText("x")` | `.should("have.text", "x")` | `page.expect_exact_text(l, "x")` |
| `await expect(l).toHaveText(/x\d/)` | `.invoke("text").should("match", /x\d/)` | `page.expect_match(l, "x\\d")` |
| `await expect(l).toHaveValue("x")` | `.should("have.value", "x")` | `page.expect_value(l, "x")` |
| `await expect(l).toHaveAttribute("href", "/x")` | `.should("have.attr", "href", "/x")` | `page.expect_attr(l, "href", "/x")` |
| `await expect(l).toHaveCount(3)` | `.should("have.length", 3)` | `page.expect_count(l, 3)` |
| `await expect(l).toBeVisible()` / `toBeHidden()` | `.should("be.visible")` / `"not.exist"` | `page.expect_visible(l)` / `page.expect_hidden(l)` |
| `await expect(l).toBeEnabled()` / `toBeChecked()` | `.should("be.enabled")` / `"be.checked"` | `page.expect_enabled(l, true)` / `page.expect_checked(l, true)` |
| `await expect(page).toHaveURL(/orders/)` | `cy.url().should("include", "/orders")` | `page.expect_url("/orders")` |
| `expect(a).toBe(b)` | `expect(a).to.equal(b)` | `page.equal(a, b, "what it is")` |
| `expect.soft(l).toHaveText("x")` | | `page.soft { p => p.expect_text(l, "x") }` |

## Structure

| Playwright | Cypress | bloodtest |
| --- | --- | --- |
| `test.describe("checkout", () => { … })` | `describe("checkout", () => { … })` | `t.group("checkout") { g => … }` |
| `test.beforeEach(fn)` / `afterEach(fn)` | `beforeEach(fn)` / `afterEach(fn)` | `t.each(before, after) { g => … }` around the tests |
| `test.beforeAll(fn)` / `afterAll(fn)` | `before(fn)` / `after(fn)` | `t.before_all("what", make) { g => … }` / `t.after_all("what") { page => … }` |
| `test("… @smoke", …)`, `--grep @smoke` | `{ tags: "@smoke" }` with a plugin | `t.test("… @smoke")`, `--tag smoke` |
| `test.step("pay", async () => { … })` | | `page.step("pay") { p => … }` |
| `test.skip(…)` | `it.skip(…)` | `t.skip("title", "why")` |
| `test.fixme(…)` / `test.fail(…)` | | `t.accepted("title", "why") { page => … }`: a known fault, which fails the run the day it is gone |
| `storageState` and a global setup project | `cy.session(…)` | `page.sign_in_once(…)`, or `page.once(…)` with `page.save_state()` and `page.use_state(…)` |
| `playwright.config.ts` | `cypress.config.js` | `bloodtest.json` beside the tests |

Hooks are the one thing that reads differently. Playwright declares a hook at the top of a block and it applies to what follows. In bloodtest the tests go inside the hook's braces. The effect is the same and the nesting shows what applies to what, but a file cannot be converted line by line.

## Network

| Playwright | Cypress | bloodtest |
| --- | --- | --- |
| `await request.post("/api/orders", { data })` | `cy.request("POST", "/api/orders", data)` | `page.request("POST", "/api/orders", json)` |
| `expect(res.status()).toBe(201)` | `.its("status").should("eq", 201)` | `page.expect_status(reply, 201)` |
| `(await res.json()).order.sku` | `.its("body.order.sku")` | `reply.field("order.sku")` |
| `await page.route("**/api/rates", r => r.fulfill({ json }))` | `cy.intercept("/api/rates", json)` | `page.answer_requests("/api/rates", 200, "application/json", json)` |

## Running

| Playwright | Cypress | bloodtest |
| --- | --- | --- |
| `npx playwright test` | `npx cypress run` | `bloodtest run` |
| `npx playwright test --list` | | `bloodtest list` |
| `npx playwright test --ui` (watch) | `npx cypress open` | `bloodtest watch` |
| `npx playwright codegen URL` | Cypress Studio | `bloodtest record specs/x.spec.blood --at URL` |
| `npx playwright test --debug` | `cy.pause()` | `bloodtest run --debug` |
| `--headed` | `--headed` | `--headed` |
| `--retries 2` | `retries: 2` | `--retries 2`, with the reasons a test was flaky |
| `--shard 2/3` | Cypress Cloud | `--shard 2/3` |
| `--reporter html` | plugin | `--html report.html` |
| `--reporter junit` | `--reporter junit` | `--junit junit.xml` |
| `npx playwright show-trace` | | open the HTML report: every test has its timeline, pictures and calls |

## What bloodtest does not have

Say so early in an evaluation:

- **Firefox and Safari.** Chromium, Chrome, Edge and Blood Browser only.
- **Windows without WSL or Docker.** Blood's Windows support is experimental.
- **Video.** There is a picture of each step instead.
- **Component tests** and anything that runs inside your bundler.
- **A UI mode.** Watch mode and the HTML report cover part of it.
- **An ecosystem.** There are no plugins; what is there is in the box.

And what it has that the others leave to plugins or do not do: API, load, database, accessibility and visual checks in the same test, a second browser that confirms or compares, why a test was flaky, tests selected by what a change affects, and a suite that starts in milliseconds.

## Converting a suite

There is no converter. What works in practice:

1. `bloodtest init tests`, and put the base address into `tests/bloodtest.json`.
2. Take one spec file. Make a test file with a namespace of its own, and move each test across with the tables above. Start with the locators, which convert one for one.
3. `bloodtest list tests` after each file. A compile error names the file and line, and for a Playwright or Cypress call written from habit it says what bloodtest has instead.
4. Run both suites side by side in CI until the new one has earned its place.

A coding agent given [GUIDE.md](../bloodtest/GUIDE.md), this page and one spec file converts it well; check its expectations, not only that it compiles.
