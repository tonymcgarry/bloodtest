#!/usr/bin/env bash
# Installs the `bloodtest` command, with the Blood compiler it needs if that is not there yet.
#
#   ./install.sh                 into ~/.bloodtest, with the command at ~/.bloodtest/bin/bloodtest
#   ./install.sh --prefix DIR    into DIR
#   ./install.sh --here          builds bin/bloodtest in this checkout and copies nothing: for work on bloodtest itself
#
# Safe to run again: it replaces what an earlier run installed. Compiling needs Clang 16 or newer.
set -euo pipefail
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
prefix="$HOME/.bloodtest" here=0
while (( $# )); do
  case "$1" in
    --prefix) prefix="${2:?--prefix needs a folder}"; shift 2 ;;
    --here) here=1; shift ;;
    -h | --help) sed -n '2,/^set -euo/{/^set -euo/d;s/^# \{0,1\}//;p;}' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "install: there is no option $1" >&2; exit 2 ;;
  esac
done
version="$(sed -n 's/^ *toolchain: "\(.*\)"$/\1/p' "$repo/workspace.blood")"
blood="$HOME/.blood/toolchains/v$version/blood"
[[ -x "$blood" ]] || "$repo/install-blood.sh"
[[ -x "$blood" ]] || { echo "install: Blood $version is not at $blood after installing it" >&2; exit 1; }

if (( here )); then
  mkdir -p "$repo/bin"
  ( cd "$repo" && BLOOD_TOOLCHAIN="$version" "$blood" build command.main -o "$repo/bin/bloodtest" )
  echo "Built $repo/bin/bloodtest. Put $repo/bin on your PATH, or call it by its path."
  exit 0
fi

mkdir -p "$prefix/bin"
( cd "$repo" && BLOOD_TOOLCHAIN="$version" "$blood" build command.main -o "$prefix/bin/bloodtest" )
# The library the command compiles tests with, and the helpers it names to them.
for part in bloodtest tools; do
  staged="$prefix/$part.new"
  [[ ! -e "$staged" ]] || { echo "install: $staged is in the way; move it and run this again" >&2; exit 1; }
  cp -R "$repo/$part" "$staged"
  if [[ -e "$prefix/$part" ]]; then mv "$prefix/$part" "$prefix/$part.old.$$"; echo "The earlier $part is kept as $prefix/$part.old.$$; it is yours to delete."; fi
  mv "$staged" "$prefix/$part"
done
cp "$repo/workspace.blood" "$repo/package.lock" "$repo/install-blood.sh" "$repo/LICENSE" "$prefix/"
"$prefix/bin/bloodtest" doctor || true
case ":$PATH:" in
  *":$prefix/bin:"*) ;;
  *) echo; echo "Put the command on your PATH:  export PATH=\"$prefix/bin:\$PATH\"" ;;
esac
