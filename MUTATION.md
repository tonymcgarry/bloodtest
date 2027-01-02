# Does the suite detect a known defect?

The `bloodtest mutation` command runs one compiled bloodtest suite against a clean HTTP fixture, then against one deliberately changed version at a time. It records which failures caught each defect. This helps distinguish a requirement the tests exercise from one they can actually defend.

## Run the included example

Use [the standard build setup](README.md#set-up) and Node.js 20 or newer. Run these commands in the repository root.

```bash
blood build suites.regression_web.main --dev -o out-web
bloodtest mutation test/mutation-fixture/mutations.json \
  --suite ./out-web --browser /path/to/chromium --report mutations.json
```

The demo deliberately exits **1**. All three [baseline cases](suites/regression_web.blood) pass, but only one of two defects is caught.

| Requirement | Controlled change | Result | Why |
| --- | --- | --- | --- |
| PAY-01 | Heading changes from Payees to Refunds | Killed | The payees test checks the heading text. |
| STOCK-01 | Inventory count changes from 8 to 0 | Survived | The inventory test checks HTTP 200. Both versions return 200. |

To catch the surviving defect, add the following assertion after the existing inventory status check, rebuild and rerun.

```blood
page.check_requirement("STOCK-01", "count", answer.field("count") == "8", "The stock count must be eight.")
```

The inventory case now checks the value users depend on. The expected mutation score rises from 50% to 100% for these two seeded defects.

The [requirements suite](suites/requirements.blood) already includes that check. Try it against the same defects.

```bash
blood build suites.requirements.main --dev -o check-shop
bloodtest mutation test/mutation-fixture/mutations.json \
  --suite ./check-shop --browser /path/to/chromium --report checked-mutations.json
```

## Make a fixture

Place the [manifest](test/mutation-fixture/mutations.json) beside a small, trusted fixture directory. Supply the suite executable separately on the command line.

```json
{
  "root": "site",
  "mutations": [
    {
      "id": "wrong-currency",
      "requirementId": "PAY-02",
      "file": "api/quote",
      "find": "\"currency\":\"EUR\"",
      "replace": "\"currency\":\"USD\""
    }
  ]
}
```

- `root` must be a real directory beneath the manifest directory. File paths are relative to this root. Hidden names, traversal, symlinks, hard links and special files are refused. The snapshot supports up to 2,048 files and 32 MiB.
- Give each mutation a unique ID and a requirement ID. Use letters, digits, dots, underscores or hyphens. Each literal `find` string must occur exactly once in the UTF-8 target. A missing, repeated or unchanged substitution is invalid.
- The runner snapshots the files once, makes a private in-memory copy per change, and listens on a fresh loopback port. Original files remain untouched. Use relative paths like `page.goto("/payees.html")` or `page.request("GET", "/api/quote", "")` so requests reach this fixture. Directory URLs resolve to `index.html`. Extensionless files are served as JSON.
- The fixture can contain static pages, browser scripts, stylesheets and canned responses. It does not launch a backend or edit deployed services. Use trusted test software and synthetic data. A local fixture does not sandbox browser scripts or suite executables.
- Each run uses a single worker, a 1.5-second browser expectation timeout and a private temporary report. Set `--timeout-ms 180000` to increase the default 60-second deadline per suite invocation. Omit `--browser` for API-only suites. Visual checkpoints can incur model requests on every run. For repeatable comparisons, [lock the approved plan](VISUAL.md) with `BLOODTEST_VISUAL_PLAN_MODE=locked`.

## Interpret the report

The runner refuses to score a campaign unless the clean suite passes with at least one executed case. It compares each mutant's test inventory and named checks with that baseline. A failing test may stop early. The checks it did run must agree with the corresponding baseline sequence.

| Outcome | Meaning |
| --- | --- |
| `killed` | The changed file was requested and a new assertion failed with observed and expected values, a named criterion, or a visual failure against the same plan. `killedBy` lists the failing tests. |
| `survived` | The suite passed despite the change. If `reached` is false the changed file was never requested. A request alone cannot prove a modified code path executed. |
| `invalid` | The substitution could not create the intended mutant. |
| `inconclusive` | The comparison is unreliable. This includes an unhealthy baseline, timeout, empty or skipped tests, retries, changed plans, unstructured failures, another requirement failing or missing assertion evidence. |

Generic assertions such as `page.equal` use the mutation's requirement label. Prefer `page.check_requirement` or a named visual checkpoint when attribution matters. Review surviving mutations for equivalent behavior or a bad fixture before treating them as test gaps.

The JSON report contains `baseline`, `mutants`, `summary` and `requirements`. Both aggregate and per-requirement scores are percentages of killed mutants among killed plus survived mutants. An empty denominator yields `null`. Invalid and inconclusive cases never improve a score and cause an error exit. Omit `--report` to read JSON from stdout.

- Exit **0** means every mutant was killed.
- Exit **1** means at least one survived and all comparisons were valid.
- Exit **2** means a configuration, baseline, execution or evidence problem needs attention.

Run `blood test bloodtest/mutation_tests.blood` for substitution and verdict checks, and `node --test test/mutation-native.test.mjs` for offline checks of the compiled command's isolation, fixture server and failure handling. Node is used only by the test harness and its fake suite program.
