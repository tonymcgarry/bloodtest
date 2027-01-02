# Contributing to bloodtest

bloodtest is a test runner for Blood apps. Changes to browser and API testing, useful failure evidence, and reliable CI runs are especially welcome. For a large new feature, open an issue describing the problem and an example suite before implementing it.

## Set up

Run `./install.sh --here` to install the pinned Blood toolchain and build `bin/bloodtest`. You need Clang 16 or newer and Chrome or Chromium for browser tests. The repository's JavaScript test harnesses need Node 20 or newer; installed bloodtest users do not need Node.

## Make and verify a change

Keep changes focused, and include a test that demonstrates a behavioral fix. Use existing `.blood` files as examples for the pinned compiler's syntax. Run `blood test` while developing. Before submitting, run `blood check`, `blood lint`, and `./install.sh --here`.

Run the relevant integration harness for changes that cross the process or browser boundary:

```sh
node --test test/mutation-cli.mjs
node test/selftest.mjs /path/to/chromium
node test/structure.mjs /path/to/chromium
node test/authoring.mjs /path/to/chromium
node test/regression.mjs
node test/regression-web.mjs /path/to/chromium
node test/requirements.mjs /path/to/chromium
node test/visual.mjs /path/to/chromium
node test/visual-plans-native.mjs /path/to/chromium
```

The visual harness uses offline fixtures; contributing does not require a paid model account. Tests intentionally produce some failing reports: judge success by the harness exit status.

## Send a change

Explain the observable problem, the resulting behavior, and the checks you ran in your pull request. Mention any checks you could not run. Update the relevant guide and `CHANGELOG.md` when a public command or behavior changes. See `COMPATIBILITY.md` for the supported API and deprecation policy.

For bug reports, include the bloodtest and Blood versions, operating system, browser version, command, and a minimal suite. Redact credentials and personal data from reports and screenshots before attaching them.
