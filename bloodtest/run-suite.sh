#!/usr/bin/env bash
# Kept for those who call it: the `bloodtest` command does this now, and this script hands over to it.
#
#   run-suite.sh FOLDER [options of the runner]        is   bloodtest run FOLDER [options]
#   run-suite.sh --check FOLDER                        is   bloodtest list FOLDER
#   run-suite.sh --only specs/orders.spec.blood ...    is   bloodtest run FOLDER --only specs/orders.spec.blood
#
# It will be taken away in 0.4. ./install.sh puts `bloodtest` on your PATH.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
command="$root/bin/bloodtest"
if [[ ! -x "$command" || -n "$(find "$root/command" -name '*.blood' -newer "$command" 2>/dev/null)" ]]; then
  version="$(sed -n 's/^ *toolchain: "\(.*\)"$/\1/p' "$root/workspace.blood")"
  blood="$HOME/.blood/toolchains/v$version/blood"
  [[ -x "$blood" ]] || blood="$(command -v blood || true)"
  [[ -n "$blood" ]] || { echo "run-suite: Blood is not installed; install-blood.sh installs it" >&2; exit 2; }
  mkdir -p "$root/bin"
  ( cd "$root" && BLOOD_TOOLCHAIN="$version" "$blood" build command.main -o "$command" >&2 )
fi
verb=run only=()
while (( $# )); do
  case "$1" in
    --check) verb=list; shift ;;
    --only) only+=(--only "${2:?--only needs a file}"); shift 2 ;;
    -h | --help) sed -n '2,/^set -euo/{/^set -euo/d;s/^# \{0,1\}//;p;}' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) break ;;
  esac
done
(( $# )) || { echo "run-suite: say which folder holds the tests; --help shows how" >&2; exit 2; }
folder="$1"; shift
exec "$command" "$verb" "$folder" ${only[@]+"${only[@]}"} "$@"
