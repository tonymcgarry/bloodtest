# Regression mode

Run a compiled suite against the application’s Git worktree. With `--regression`, bloodtest finds changed files and [business requirements](REQUIREMENTS.md), selects the tests that depend on them and explains every inclusion and omission. Selection runs before the browser, test bodies or visual AI requests start. Normal runs are unchanged.

## Local use

From the bloodtest checkout, use the [usual build setup](README.md#set-up), Git and Node.js 20 or newer. No npm install is needed. To see selection on a temporary application with no other setup, run either demo.

```bash
node test/regression.mjs
node test/regression-web.mjs /path/to/chromium
```

For your own application, use the [example payees suite](README.md#write-a-suite) or substitute your suite. Point `--regression-root` at the top level of the application repository. It defaults to the current directory.

```bash
blood build suites.payees.main --dev -o payees
./payees --regression --regression-root ../my-app \
  --browser /path/to/chromium --base-url http://localhost:3000 \
  --report report.json
```

Repeat the command after editing the app. The first local run exercises the whole suite. A successful run remembers the file contents it tested, including uncommitted edits. Repeating it with the same inputs runs zero tests unless you configured an always-run case. Rebuild the suite when its Blood source changes.

Keep the [tools directory](tools/) together. When running the executable from another directory, set `BLOODTEST_REGRESSION_HELPER` to the absolute path of the trusted `regression.mjs` file.

## How bloodtest finds dependencies

Existing `t.test` cases can learn local dependencies without source edits. Bloodtest observes browser network events, page navigations and API calls under the base URL. It maps static URL paths to files beneath the project root or a configured `staticRoot`. Directory URLs resolve to `index.html`. A shared script can select multiple pages.

Declare additional inputs when a URL does not reveal the source file. This is useful for compiled applications, backend code, fixtures, database schemas and business requirements.

```blood
t.test_for("adds a payee", ["src/payees/", "schemas/payee.json", "rules/PAY-01.md"]) { page =>
    page.goto("/payees")
    page.expect_visible(bloodtest.role("button", "Add"))
}
```

Alternatively, place an optional `bloodtest.regression.json` at the application repository root. This example uses the test titles from the [browser fixture](suites/regression_web.blood).

```json
{
  "staticRoot": "public",
  "routes": {
    "/api/inventory": ["server/inventory/", "schema/stock.sql"]
  },
  "tests": {
    "payees": ["src/payees/", "rules/PAY-01.md"],
    "orders": ["src/orders/", "src/checkout/"]
  },
  "shared": ["config/auth.json", "src/session/"],
  "ignore": ["docs/"],
  "always": []
}
```

- Paths are literal, repository-relative names. A trailing slash includes descendants. Globs are rejected.
- `routes` connects a request path to source files during local learning. A trailing slash matches a URL prefix. Query strings and fragments are discarded.
- `tests` adds dependencies by exact title. Repeated titles all receive that mapping. Unknown titles or invalid configuration fail the run.
- `shared` selects the whole suite. `ignore` applies only to otherwise unowned changes. Keep it limited to files that cannot affect execution.
- `always` names critical tests that run even when nothing changed. It is empty by default.

### What runs after a change?

The [Chromium integration test](test/regression-web.mjs) exercises three ordinary tests with a static root and an API route mapping.

| Change | Tests executed |
| --- | --- |
| First successful run | Payees, Orders and inventory API |
| No edits | None |
| Orders stylesheet | Orders |
| JavaScript loaded by both pages | Payees and Orders |
| Source behind the inventory endpoint | Inventory API |
| Unmapped file or changed dependency configuration | Whole suite |

A test with no known dependencies is included whenever an actionable file changes. An unknown changed file widens selection to the whole suite. Changes to the suite executable, declaration inventory, browser target, viewport or unmapped runtime visual requirement also trigger a fresh local baseline. Use `BLOODTEST_REGRESSION_KEY` for additional external inputs such as the deployed service revision or fixture version.

**Limits.** Resource observation covers requests seen in the tested journeys. It cannot infer all imports, server internals, late requests or remote deployments. Declare shared and indirect dependencies explicitly. Keep a periodic full run to check the map. The caller is responsible for serving the build that corresponds to the worktree.

## CI and GrailTest

```bash
./payees --regression --regression-root ../my-app --since origin/main \
  --browser /path/to/chromium --base-url http://localhost:3000 \
  --report report.json --live
```

`--since REF` compares the worktree directly with that revision, including staged, unstaged and nonignored untracked files. Both sides of a rename count. For a branch comparison from a common ancestor, supply the output of `git merge-base HEAD origin/main` from the application repository. The revision must exist locally. Explicit comparisons use declared dependencies and the JSON map without reading or updating local learning. Map backend and bundled app sources in `tests` or `test_for` for predictable CI selection.

Use `--requirements PATH` to track intent, criteria, links and visual plans. Add `--requirements-base PATH` to compare inventories in CI. An empty Git diff still selects tests affected by external requirements. [See the selection rules and example](REQUIREMENTS.md#select-tests-when-the-business-changes).

The top-level `regression` field of the JSON report includes `base`, `mode`, `changed`, `changedRequirements`, `ignored`, `selected` and `omitted`. Each decision gives the original zero-based index, title and reason. The ordinary test results contain only selected declarations. A GrailTest reader should treat a selection of zero as **no tests executed**. Omitted cases provide no new pass evidence. The same plan appears as a `regression` event with `--live`.

Selection precedes `--grep` and `--cases`, then `--shard` splits the remaining ordered list. Workers preserve original test numbers for evidence and `--confirm` retries only selected failures. Keep test declarations deterministic and put actions inside test bodies. The controller enumerates the declarations once before starting workers.

When a second browser runs, `tests[].results` retains retry 0 and retry 1. The second attempt stores its files under `confirm/` inside the evidence and screenshot directories. A successful retry is flaky and leaves the previous regression baseline intact. The final attempt determines the normal exit status. Strict requirement coverage treats recovery as inconclusive.

## Baseline rules

Each local suite executable path has a baseline in the worktree’s Git directory under `bloodtest/`. The baseline stores fingerprints and learned repository paths. It does not store screenshots, request bodies, raw URLs, headers or requirement text. File names and test titles can appear in reports.

A successful, unfiltered regression run advances its own baseline. A failed run, invalid selection, explicit Git comparison, filtered run, shard, or changed worktree during execution leaves the prior baseline intact. A missing or damaged baseline triggers a full run. To reset local learning, remove the suite’s cache file under `$(git rev-parse --absolute-git-dir)/bloodtest/` in the application repository.

The current executable, report, requirement manifests, shots folder and evidence folder are excluded from change detection. Keep these separate from source files. Git-ignored untracked files are outside the snapshot. Invalid Git roots, missing refs, invalid maps and helper errors return exit code 2. A failed selected test returns 1. A successful or empty selection returns 0.
