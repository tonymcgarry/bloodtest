# Does the screen meet the business requirement?

Use `page.expect_visual` when you know what the customer needs to understand but the design is open. It needs a requirement ID and the business intent. No baseline image or hand-written list of checks is required.

```blood
page.expect_visible(bloodtest.css("main"))
page.expect_visual("DEMO-PAYEE-01", "After adding a payee, the customer can see that the save succeeded, identify the new payee as Northwind Bakery, and find a way back to Payees.")
```

In a Chromium example, the confirmation said **Payee saved** but named **Eastside Books**. Claude Code and Codex independently produced three checks and found the same error.

| Question derived at runtime | What the customer saw | Result |
| --- | --- | --- |
| Did the save appear to succeed? | “Payee saved” | Pass |
| Which payee was saved? | “Eastside Books” in place of “Northwind Bakery” | Fail |
| Can the customer find a way back? | “Back to Payees” | Pass |

The failed name check fails the assertion. The design can change as long as the user can still identify the outcome. A visible link does not prove navigation works. Exercise it separately with `page.click` and `page.expect_url`. Verify persistence through an independent read.

## Try the example

Use the [standard build setup](README.md#set-up) plus Node.js 20 or newer. Run from the repository root. No npm install is needed. The first command uses a real browser and a simulated OpenRouter endpoint. It makes no model requests.

```bash
node test/visual.mjs /path/to/chromium
```

Choose **one** provider for live tests. Each checkpoint normally makes two requests. Usage counts against the selected account. There is no automatic switch between providers.

| Set `BLOODTEST_VISION` to | Setup | Model selection |
| --- | --- | --- |
| `claude` | Sign in to [Claude Code](https://code.claude.com/docs/en/headless) with your subscription. Check `claude auth status`. | CLI default or `BLOODTEST_VISION_MODEL` |
| `codex` | Sign in to [Codex](https://developers.openai.com/codex/cli/reference/) with ChatGPT. Check `codex login status`. | CLI default or `BLOODTEST_VISION_MODEL` |
| `openrouter` | Supply `OPENROUTER_API_KEY` through the environment or CI secret store. | Set `BLOODTEST_VISION_MODEL` to an explicit [image-capable model ID](https://openrouter.ai/docs/guides/overview/multimodal/images). |

The CLI adapters use the local CLI login. They pass a restricted environment, omit API key variables and start fresh sessions in private temporary directories. The CLI versions tested were Claude Code 2.1.346 and Codex 0.160.0. An older version may reject isolation flags. Use a CLI signed in to the intended account.

```bash
export BLOODTEST_VISION=codex
node test/visual.mjs /path/to/chromium --live
node test/visual.mjs /path/to/chromium --live --wrong
```

The second demo deliberately shows the wrong payee. The demo harness succeeds when bloodtest detects it. Each command prints the actual findings and removes the temporary fixture. To use Claude Code, change the export to `claude`. For OpenRouter, supply both settings from the table before running with `BLOODTEST_VISION=openrouter`.

## Supply a requirement from GrailTest

Compile [the example suite](suites/visual.blood) once. A caller can vary the following inputs for each run. The target must already be able to render the state under test. For a multi-step journey, put the assertion after the relevant actions in the journey suite.

```bash
blood build suites.visual.main --dev -o out-visual
export BLOODTEST_REQUIREMENT_ID=DEMO-PAYEE-01
export BLOODTEST_REQUIREMENT='After adding a payee, the customer can see that the save succeeded, identify the new payee as Northwind Bakery, and find a way back to Payees.'
export BLOODTEST_SCREEN=/payees/confirmation
export BLOODTEST_READY=main
./out-visual --browser /path/to/chromium --base-url http://localhost:3000 \
  --workers 1 --timeout 180000 --report report.json --evidence evidence
```

`BLOODTEST_SCREEN` defaults to `/`. Set `BLOODTEST_READY` to a CSS selector that only appears when the screen is ready. It defaults to `main`. The assertion captures the current viewport once. It does not scroll, wait for later data or retry a judgment. Avoid `--confirm` if you need a single observation. A second browser reruns failures.

Keep [the Node helper](tools/visual-outcome.mjs) and [its adapters](tools/vision-providers.mjs) together. When the working directory differs from the repository root, point `BLOODTEST_VISION_HELPER` at the trusted absolute path of `visual-outcome.mjs`. The helper shares the remaining test budget across both calls, up to five minutes. Checkpoints for unrelated tests require no Node process or credentials.

## How the decision works

1. **Capture the intended moment.** Blood takes a masked PNG. A navigation during capture invalidates the checkpoint.
2. **Derive criteria without seeing the UI.** The first request contains the business intent. Each of up to eight checks must quote a contiguous part of that intent. The planner separates unresolved questions and obligations that a single image cannot prove. Split broad requirements across checkpoints.
3. **Inspect the image.** A separate call receives fixed, numbered checks and the PNG. It must return one verdict, observation and screen region for each ID. The helper rejects missing, duplicate or invented IDs. When a check identifies an exact literal, the model transcribes the displayed value and the helper compares it locally after Unicode and whitespace normalization.
4. **Decide in code.** Any definite contradiction fails. Otherwise, unclear evidence, open questions, no visual criteria, missing configuration, invalid responses or a provider error yield `inconclusive`. Blood accepts a pass only when every derived check passes. Both failure and inconclusive stop the test, with distinct visual verdicts.

## Read the evidence

Look for `steps[].visual` inside `suites[].specs[].tests[].results[]` in the JSON report. The same object appears in `--live` events and the test's `evidence.json`. Treat model text as untrusted when rendering it.

| Field | Use |
| --- | --- |
| `requirementId`, `verdict`, `reason` | Attach the outcome to a requirement. Separate a product failure from an incomplete review. |
| `criteria[]` | Read each `id`, source quote, check, verdict, evidence and region. Exact values can include `literal` and `observed`. If observation failed, planned checks may have no verdict. |
| `questions`, `outside` | Surface ambiguities and route nonvisual work to another assertion. |
| `provider`, `model`, `version`, `planId` | Identify the configuration and plan. The CLI default is labeled as such. Criteria may change between runs. |
| `snapshot`, `imageSha256` | With `--evidence`, resolve the reviewed PNG beside `evidence.json`. Match it against the image hash. A later failure screenshot may differ. |

This is a bloodtest reporting interface. A GrailTest consumer can read it without parsing provider output. It does not register a GrailTest execution adapter or award coverage. Review the source quotes for omissions. A visual pass covers only the checks the model derived, and models can misread a screen.

## Privacy and limits

Use synthetic data and trusted test sites. Enabling a provider sends the masked requirement and, if criteria are derived, the viewport to that service. The helper does not submit the DOM, cookies, network logs or repository files. Provider retention and account settings still apply. Treat saved screenshots and reports as sensitive.

Bloodtest covers recognized sensitive fields and listed secrets. `BLOODTEST_SECRETS` takes a JSON array of strings of at least four characters. A masked requirement is inconclusive. Images, canvas content, custom controls or unlisted text can still contain private data. Use a separate synthetic fixture if the screen could include confidential information. The helper limits input to 12,000 characters and PNGs to 10 MiB. Providers may impose tighter limits.
