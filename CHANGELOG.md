# Changelog

What changed in each release, newest first. [COMPATIBILITY.md](COMPATIBILITY.md) says what a version number promises.

## Unreleased

- bloodtest is a test runner for Blood apps — tests written in Blood beside the Blood code they check. The README, the command's help and the GitHub Action now say so plainly.
- No Node.js at runtime any more. Regression selection, requirement coverage and the visual checks are built into the compiled program, and mutation testing is `bloodtest mutation`. Node remains only for this repository's development test harnesses and provider fixtures.
- Visual plan inspection and acceptance use `bloodtest visual-plans history|show|accept`. Existing visual plan histories retain their format.
- Split public API documentation in `COMPATIBILITY.md` into the stable core surface and experimental extensions.
- Split `bloodtest/page.blood` into `page.blood`, `actions.blood`, and `expectations.blood`.
- Moved all regression selection, requirements, and Git edge-case unit tests into native `blood test` (`bloodtest/regression_tests.blood` and `bloodtest/regression_git_tests.blood`), and removed the retired JavaScript reference helpers under `test/reference/`.
- Added `SECURITY.md` and GitHub issue templates under `.github/ISSUE_TEMPLATE/`.

- Redesigned the offline HTML report with a test explorer, clearer failure and locator details, separate trace and network views, larger expandable snapshots, and a responsive layout. Refreshed the README screenshots and added a link to an interactive example report ([docs/report-preview.html](docs/report-preview.html)).

## 0.2.0 (2027-01-01)

Built on Blood 0.0.28.

### Breaking

- **Chromium's sandbox is on.** It used to be started with `--no-sandbox` always. A container that runs as root, and most CI machines, now need `--no-sandbox` or `BLOODTEST_NO_SANDBOX=1`; without it Chromium does not start there. The Docker image and the GitHub Action set it.
- **`BLOODTEST_RELAY` is no longer required.** HTTPS calls from `page.request` use Blood's built-in AWS-LC TLS 1.3 directly; `BLOODTEST_RELAY` remains only as an optional override (for example, for an HTTP proxy or a TLS 1.2-only host).

### Deprecated

- `bloodtest/run-suite.sh`. It hands over to `bloodtest run` and `bloodtest list`, and will be removed in 0.4.0.

### Added

- **The `bloodtest` command**: `init`, `run`, `list`, `watch`, `record`, `pick`, `editor`, `doctor`, `version`. `./install.sh` installs it. It finds a browser by itself, reads `bloodtest.json` from the folder of tests, and keeps what it compiled in your cache folder.
- **An HTML report**, `--html report.html`: one self-contained file with every test's timeline, a picture of each step, its network calls, and the failing locator with how many elements each part of it found.
- **JUnit XML**, `--junit`, with flaky attempts, case ids as `test_key` and `test_id`, and attachments. **Allure results**, `--allure`.
- **Retries and flaky tests**: `--retries N`. A test that passes on a retry is flaky, not passed, and the report says what differed between the run that failed and the one that passed: steps, call answers and timings, page errors.
- **Quarantine**, `--quarantine FILE`: listed tests run and are reported but do not fail the run, each with a reason and a date it ends.
- **Iframes**: `page.in_frame(locator) { frame => … }`, for frames of the same site, of other sites, and frames inside frames.
- **HTTPS API calls** with nothing to set up: `page.request` speaks TLS 1.3 directly through Blood's `tls.awslc` (AWS-LC) backend. `BLOODTEST_CA` names a certificate authority of your own (merged with the system store), and `BLOODTEST_RELAY` remains as an optional override.
- **Groups, hooks and tags**: `t.group`, `t.each`, `t.before_each`, `t.after_each`, `t.before_all`, `t.after_all`; `@tag` words in titles with `--tag` and `--not-tag`.
- **Shared fixtures**: `page.once`, `page.sign_in_once`, `page.save_state`, `page.use_state`.
- **Named steps and soft expectations**: `page.step`, `page.soft`.
- **Authoring**: `bloodtest record` writes what you do in a browser as a test; `bloodtest pick` prints the locator of an element you click; `--debug` shows the window and waits at each step; `page.breakpoint()`; `--headed`; `bloodtest watch`.
- **Compile errors in a test writer's words**, with what to write in place of a Playwright or Cypress call.
- **Editor support**: `bloodtest editor` makes a folder of tests a workspace that Blood's language server understands; snippets in `editor/`.
- **CI**: a GitHub Action (`action.yml`), a Docker image with Blood and Chromium (`Dockerfile`), this repository's own CI, and recipes for GitLab, Jenkins, Azure DevOps, TestRail, Xray and Allure in [docs/CI.md](docs/CI.md).
- **Docs**: a [cookbook](docs/COOKBOOK.md), a [migration guide](docs/MIGRATING.md) from Playwright and Cypress, [editor setup](docs/EDITOR.md).
- A licence (MIT), this changelog, a [compatibility policy](COMPATIBILITY.md) and a [release process](RELEASING.md).
- `bloodtest.json` may also hold `retries`, `html`, `junit`, `allure`, `quarantine`, `tag` and `not-tag`.

### Changed

- The JSON report has `bloodtest.flaky` and `bloodtest.quarantined`, a `startedAt` for each test, the time of each step, and the locator's trail on a failure. No field was removed.
- A failed step's evidence names the locator that found nothing.
- A page's first request is recorded even when Chromium announces only its answer.

### Not in this release

- Firefox and Safari. bloodtest drives a browser over the Chrome DevTools Protocol, which neither speaks; both need a second driver (WebDriver BiDi), which is not started.
- Windows without WSL or Docker: Blood's Windows support is experimental.

## 0.1.0

The first version: the runner, the locators and actions, API calls, load, data comparison, stand-ins, people, properties, scores, visual and accessibility checks, regression selection and requirement coverage, with a JSON report and evidence folders. It was not tagged.
