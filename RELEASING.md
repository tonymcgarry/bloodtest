# Releasing bloodtest

A release is a Git tag `vX.Y.Z`. [COMPATIBILITY.md](COMPATIBILITY.md) says which number to take.

## Before the tag

1. Set the version in three places: `VERSION` in [`command/main.blood`](command/main.blood), and `version` in each `package.blood`.
2. In [`CHANGELOG.md`](CHANGELOG.md), turn the heading into `## X.Y.Z (YYYY-MM-DD)` and read it as somebody upgrading would: every break is under **Breaking** with the change to make.
3. Replace the version in the examples of [`docs/CI.md`](docs/CI.md).
4. Run everything, on Linux and on macOS:

   ```bash
   ./install.sh --here
   blood check && blood test
   node --test test/mutation-cli.mjs
   node test/selftest.mjs "$CHROME" && node test/structure.mjs "$CHROME" && node test/authoring.mjs "$CHROME"
   node test/regression.mjs && node test/regression-web.mjs "$CHROME" && node test/requirements.mjs "$CHROME" && node test/visual.mjs "$CHROME"
   node test/visual-plans-native.mjs "$CHROME"
   docker build -t bloodtest:next . && docker run --rm bloodtest:next doctor
   ```

5. Merge to `main` and wait for CI.

## The tag

```bash
git tag -a vX.Y.Z -m "bloodtest X.Y.Z" && git push origin vX.Y.Z
```

[`release.yml`](.github/workflows/release.yml) then checks that the tag is the version in the code and the changelog, builds the command on Linux (x86-64, arm64) and macOS (arm64), attaches the archives with their SHA-256 sums to a GitHub release whose notes are that version's part of the changelog, and pushes the Docker image `ghcr.io/tonymcgarry/bloodtest` as `X.Y.Z`, `X.Y` and `latest`.

An archive holds what `install.sh` installs: `bin/bloodtest`, the library and the helpers. It still needs Blood on the machine, which `install-blood.sh` inside it installs: bloodtest compiles each suite, so it cannot be one file with nothing beside it.

## A new Blood version

1. Change `toolchain` in [`workspace.blood`](workspace.blood), and the installer digest in [`install-blood.sh`](install-blood.sh), as its comment says.
2. `blood pkg fetch`, then fix what no longer compiles. Blood's own `share/migrations/UPGRADE.md` lists what changed.
3. If a change reaches test code, show the line before and after under **Breaking**, and make the release a minor one.

## Not yet done

The release workflow has not run: there is no tag yet. Expect to fix it on the first release, and delete this section once it has worked.
