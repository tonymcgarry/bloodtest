# Versions and compatibility

bloodtest is built on Blood, a language that is still pre-alpha and changes in ways that break code. This page says what a bloodtest version promises, so a team can plan an upgrade instead of discovering one.

## Version numbers

bloodtest uses [semantic versioning](https://semver.org). Before 1.0:

| Release | What may change |
| --- | --- |
| Patch, `0.2.x` | Fixes only. A suite that compiled and passed on `0.2.0` still compiles and passes. Report formats keep every field they had |
| Minor, `0.x.0` | May break a suite. Every break is listed under **Breaking** in the [changelog](CHANGELOG.md), with the change to make |

From 1.0, only a major release breaks a suite.

## Blood versions

Each bloodtest release pins exactly one Blood toolchain in [`workspace.blood`](workspace.blood), and is tested only on that one. `bloodtest doctor` says which it needs. `install-blood.sh` and the Docker image install that version, so upgrading bloodtest upgrades Blood with it, and nothing else on the machine has to change.

- **A new Blood release** gets a bloodtest release that pins it, normally within two weeks. Until then, stay on the bloodtest release you have.
- **When Blood's language changes**, bloodtest takes the change, not your suite, wherever it can: the calls in [`GUIDE.md`](bloodtest/GUIDE.md) keep their names and meaning. When a Blood change does reach test code (new syntax for closures, say), the changelog shows the line before and after, and that bloodtest release is a minor one.
- **Older Blood versions** are not supported by newer bloodtest releases. Pin both together.

## What counts as the public interface

### Core surface (1.0 stability track)

The following are tracked with 1.0 stability: breaking changes are only released as major `1.x.0` updates. This surface is frozen toward 1.0 except when a Blood compiler upgrade forces a change.

**Suite:** `test`, `skip`, `group`, hooks, tags

**Page:** locators, actions, waiting expectations, `in_frame`, `request`, `answer_requests`, tabs, downloads, dialogs, `once`, `sign_in_once`, `step`, `soft`

**Runner:** `bloodtest.run`

**CLI:** `init`, `run`, `list`, `watch`, `record`, `pick`, `editor`, `doctor`, `version`

**Reports:** JSON, JUnit, Allure, and `evidence.json` fields

**Exit codes:** 0 (passed), 1 (test failed), 2 (suite could not run)

### Experimental extensions (evolving in `0.x` minor releases)

These modules are opt-in and their APIs may evolve in minor `0.x.0` releases. Breaking changes to them are still listed under **Breaking** in [CHANGELOG.md](CHANGELOG.md).

| Feature | Description |
| --- | --- |
| `--regression` and `--requirements` / `--require-coverage` | Change-based test selection and requirement coverage |
| `page.expect_visual` and `bloodtest visual-plans` | Runtime AI visual outcome checks and plan review |
| `bloodtest mutation` | Mutation testing against local fixtures |
| Load generation: `load_at`, `load_by_users` | HTTP load testing |
| AI judging/scoring: `score`, `judge`, `expect_seen` | AI-based evaluation |
| Property generation: `for_all` | Property-based testing |
| Multi-actor/order exploration: `release_together`, `expect_any_order` | Concurrent and order exploration |

Not covered, and free to change in any release: anything in the `bloodtest` namespace that the guide does not document, the HTML report's look, the order of lines in human output, and the options marked "Used by the runner".

### Deprecation

A call or option that is going away keeps working for at least one minor release after it is marked deprecated in the changelog and the guide. `bloodtest/run-suite.sh` is deprecated in 0.2.0 in favour of `bloodtest run` and will be removed in 0.4.0.

### Releases

Releases are tagged `vX.Y.Z` on GitHub. A tag builds the `bloodtest` command for each platform Blood supports, attaches the archives with their SHA-256 sums, and publishes the Docker image `ghcr.io/tonymcgarry/bloodtest:X.Y.Z`, alongside `X.Y` and `latest`. See [RELEASING.md](RELEASING.md).
