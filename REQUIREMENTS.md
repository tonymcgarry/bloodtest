# Which requirements did this run verify?

A passing HTTP request can still return the wrong stock count. Give the count its own criterion so the report can distinguish service availability from a correct answer.

## Try the working example

Install [Blood](README.md#set-up), Node.js 20 or newer and Chromium. From the checkout, run the following command. It builds the [example suite](suites/requirements.blood), starts a temporary local site and exercises a wrong count, missing checks and changed requirements.

```bash
node test/requirements.mjs /path/to/chromium
```

To run the suite against your own equivalent site, serve a Payees heading at `/payees.html` and JSON `{"count":8}` at `/api/inventory`.

```bash
blood build suites.requirements.main --dev -o check-shop
./check-shop --base-url http://localhost:3000 --browser /path/to/chromium \
  --requirements test/requirements.json --require-coverage --report report.json
```

Coverage alone works outside Git. Keep the `tools/` directory together. When running elsewhere, set `BLOODTEST_REGRESSION_HELPER` to the absolute path of [regression.mjs](tools/regression.mjs).

## Connect an assertion to a rule

The [example inventory](test/requirements.json) names the tests that should run when a business rule changes. Use stable, unique requirement IDs and criterion IDs unique within each requirement. Use exact test titles. An empty `tests` array keeps an unimplemented rule visible as untested. A misspelled title stops the run before workers start.

```json
{
  "version": 1,
  "requirements": [{
    "id": "STOCK-01",
    "intent": "The inventory service returns the current item count.",
    "tests": ["inventory API"],
    "criteria": [
      { "id": "available", "text": "The inventory request succeeds." },
      { "id": "count", "text": "The seeded inventory has eight items." }
    ]
  }]
}
```

Reference each criterion from the test that actually observes it.

```blood
t.test("inventory API") { page =>
    let response = page.request("GET", "/api/inventory", "")
    page.check_requirement("STOCK-01", "available", response.status == 200, "Inventory request failed.")
    page.check_requirement("STOCK-01", "count", response.field("count") == "8", "Expected eight items in stock.")
}
```

Changing a criterion's wording triggers a rerun. Review the corresponding assertion when the business rule changes. The runner trusts the condition you write. Use [controlled mutations](MUTATION.md) to check that it detects wrong results.

For a visible outcome, set `"kind": "visual"` on one criterion and call `page.expect_visual(id, intent)` in a linked test. The exact intent must match the manifest. Every check in the [runtime visual plan](VISUAL.md) must pass. Each requirement can have one visual checkpoint and any number of ordinary assertions. Use a separate ID for a second screen.

## Read the report

The top-level `coverage` object contains `complete`, `summary` and `requirements`. Each criterion points to its executed test, index, attempt, step and visual plan ID when present. Use `--live` for a final coverage event.

| Status | Meaning |
| --- | --- |
| `verified` | Every criterion has passing evidence from a linked test. |
| `partial` | At least one criterion passed and others have no evidence. |
| `failed` | A named assertion or a matching visual check failed. |
| `inconclusive` | Evidence is uncertain, such as a different screenshot intent, an incomplete AI assessment or a recovered retry. |
| `untested` | No linked criterion ran. |

`--require-coverage` returns exit code 1 for any incomplete requirement. Runner or configuration errors return 2. Use this gate for a full run. A filtered, sharded or affected-only run reports evidence from that invocation alone. Skips and omissions earn no credit, even after a previous green run.

## Select tests when the business changes

For local [regression runs](REGRESSION.md), add `--regression --regression-root ../shop`. Bloodtest tracks requirement intent, criteria, linked titles and active visual plan revisions alongside file dependencies. Moving a rule selects its previous and current tests. A changed rule with no known owner runs the whole suite.

For CI, supply the manifest that went with the application revision as a separate file.

```bash
./check-shop --browser /path/to/chromium --base-url http://localhost:3000 \
  --regression --regression-root ../shop --since origin/main \
  --requirements test/requirements.json --requirements-base /tmp/previous-requirements.json \
  --report affected.json
```

Without `--requirements-base`, CI selects all listed rules. Git cannot compare external visual plans or runtime intent. Even with an empty diff, `--since` schedules visual checkpoints and tests linked to `BLOODTEST_REQUIREMENT_ID`. Supplying an unknown ID or `BLOODTEST_REQUIREMENT` alone widens selection to the full suite. The report explains these decisions in `regression.changedRequirements` and `regression.selected`.

## Verify the GrailTest connection

With the [native segment runner](https://github.com/tonymcgarry/grailtest-client/blob/feature/bloodtest-runner/shell/docs/BLOODTEST.md) checked out and its dependencies installed, use a Node version that runs GrailTest TypeScript directly.

```bash
node test/grailtest.mjs ../grailtest-client /path/to/chromium
```

This builds a real suite and registers it against a temporary local shop. A count of eight verifies the requirement. Two zeroes fail it. A zero followed by eight leaves it inconclusive and the journey step fails. The example starts a fresh instance of the same Chromium for confirmation.
