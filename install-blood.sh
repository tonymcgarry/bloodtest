#!/usr/bin/env bash
# Installs the Blood compiler that workspace.blood pins, into ~/.blood. Safe to run again.
#
#   ./install-blood.sh
#
# Blood's own installer is taken from the tag and checked against the digest below before it runs; it then
# checks the compiler against the release's checksums. Compiling needs Clang 16 or newer.
set -euo pipefail
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
version="$(sed -n 's/^ *toolchain: "\(.*\)"$/\1/p' "$repo/workspace.blood")"
# The installer of v0.0.28. A new pin needs the digest of its own tag's tools/install/install.sh.
digest=29e42b571c5a519500dd65a94a285d20ade25f9a953f78c935f139309b526251

installer="$(mktemp)"
trap 'rm -f "$installer"' EXIT
curl -fsSL -o "$installer" "https://raw.githubusercontent.com/anomalyco/blood/v$version/tools/install/install.sh"
if command -v sha256sum >/dev/null 2>&1; then found="$(sha256sum "$installer")"; else found="$(shasum -a 256 "$installer")"; fi
if [[ "${found%% *}" != "$digest" ]]; then
  echo "blood: the installer of v$version is not the one this repo checked (${found%% *}); not running it." >&2
  exit 1
fi
sh "$installer" --version "$version"
# The packages bloodtest is built on, by the digests in package.lock, so the first suite compiles offline.
( cd "$repo" && "$HOME/.blood/toolchains/v$version/blood" pkg fetch )
command -v clang >/dev/null 2>&1 || echo "blood: Clang is not on PATH; compiling a suite needs Clang 16 or newer." >&2
