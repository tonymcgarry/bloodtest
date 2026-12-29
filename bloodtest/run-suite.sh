#!/usr/bin/env bash
# Compiles a folder of tests and runs it.
#
#   run-suite.sh FOLDER [options of the runner]        compile, and run every test
#   run-suite.sh --check FOLDER                        compile only, and name the tests
#   run-suite.sh --only specs/orders.spec.blood ...    take this test file and leave the others out; may be repeated
#
# FOLDER holds test files, specs/<name>.spec.blood, each with a namespace of its own and a
# `pub fn tests(mut t: bloodtest.Suite) needs { bloodtest.Access }`, and beside them the .blood files they share, such as
# support/client.blood. The runner's options are those of every suite: --base-url, --browser, --config, --report, --grep.
# A browser is taken from --browser, or else from CHROME; tests that open no page need none.
#
# What is compiled is kept in a folder of your own under the temporary folder, so the next run takes a second or two.
set -euo pipefail
library="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(dirname "$library")"

stop() { echo "run-suite: $*" >&2; exit 2; }
check=0 folder="" only=()
while (( $# )); do
  case "$1" in
    --check) check=1; shift ;;
    --only) only+=("${2:?--only needs a file}"); shift 2 ;;
    -h | --help) sed -n '2,/^set -euo/{/^set -euo/d;s/^# \{0,1\}//;p;}' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) folder="$1"; shift; break ;;
  esac
done
[[ -n "$folder" ]] || stop "say which folder holds the tests; --help shows how"
[[ -d "$folder" ]] || stop "there is no folder $folder"
folder="$(cd "$folder" && pwd)"

blood="$(command -v blood || true)"
[[ -n "$blood" ]] || blood="$HOME/.blood/bin/blood"
[[ -x "$blood" ]] || stop "Blood is not installed; install-blood.sh installs it"

# A place of our own that nobody else can write to, one for each folder and version of the library.
place="${TMPDIR:-/tmp}/bloodtest-$(id -u)"
mkdir -p -m 700 "$place"
[[ -O "$place" && ! -L "$place" ]] || stop "$place belongs to somebody else"
work="$place/$(printf '%s\n%s' "$root" "$folder" | cksum | tr -d ' ')"
# One at a time for each folder: the compiler refuses a second on the same store. The link names the run that has the folder.
turn=0
for _ in $(seq 1 1200); do
  ln -s "$$" "$work.busy" 2>/dev/null && { turn=1; break; }
  has="$(readlink "$work.busy" 2>/dev/null || true)"
  [[ -z "$has" ]] || kill -0 "$has" 2>/dev/null || rm -f "$work.busy"
  sleep 0.1
done
(( turn )) || stop "another run of this folder does not end"
trap 'rm -f "$work.busy"' EXIT
rm -rf "$work/tree"
mkdir -p "$work/tree/suite"

sed 's/^\( *members: \).*/\1["bloodtest", "suite"]/' "$root/workspace.blood" > "$work/tree/workspace.blood"
cp "$root/package.lock" "$work/tree/"
cp -R "$library" "$work/tree/bloodtest"
cat > "$work/tree/suite/package.blood" <<'END'
Package {
    name: "suite"
    version: "0.1.0"
    deps: [
        Dep { name: "bloodtest", caps: [.Clock, .Env, .Fs, .Net, .Process, .Random, .Scheduler, .Stdio, .Tty] }
    ]
}
END

calls="" spaces=" suite support "
while IFS= read -r file; do
  file="${file#./}"
  case "$file" in
    main.blood | package.blood | workspace.blood) continue ;;
    *.spec.blood)
      if (( ${#only[@]} )); then
        wanted=0; for one in "${only[@]}"; do [[ "$file" == "${one#./}" || "$folder/$file" == "$one" ]] && wanted=1; done
        (( wanted )) || continue
      fi
      space="$(sed -n 's/^namespace  *\([A-Za-z0-9_.]*\).*/\1/p' "$folder/$file" | head -1)"
      [[ -n "$space" ]] || stop "$file names no namespace"
      grep -q '^pub fn tests(mut [A-Za-z0-9_]*: bloodtest\.Suite)' "$folder/$file" || stop "$file has no \"pub fn tests(mut t: bloodtest.Suite) needs { bloodtest.Access }\" to state its tests in"
      [[ "$spaces" != *" $space "* ]] || stop "$file has the namespace $space, which another file has: every test file needs its own"
      spaces="$spaces$space "
      calls+="            t.in_file(\"$file\")"$'\n'"            $space.tests(mut t)"$'\n' ;;
  esac
  mkdir -p "$work/tree/suite/$(dirname "$file")"
  cp "$folder/$file" "$work/tree/suite/$file"
done < <(cd "$folder" && find . \( -name '.?*' -o -name node_modules \) -prune -o -type f -name '*.blood' ! -name '*_tests.blood' -print | LC_ALL=C sort)
[[ -n "$calls" ]] || stop "there are no test files (specs/<name>.spec.blood) in $folder"
{
  printf '/// Runs the tests of these files.\nnamespace suite\n\npub fn main() -> u8 {\n    provide { bloodtest.Host } {\n        bloodtest.run() { t =>\n'
  printf '%s' "$calls"
  printf '        }\n    }\n}\n'
} > "$work/tree/suite/main.blood"

build() { ( cd "$work/tree" && "$blood" --db "$work/store" build suite.main --dev -o "$work/program" 2>&1 ); }
if ! said="$(build)"; then
  # The first compile on a machine lacks the packages the library is built on; they come from Blood's own repository, by digest.
  if [[ "$said" == *"blood pkg fetch"* ]]; then ( cd "$work/tree" && "$blood" pkg fetch >&2 ); said="$(build)" && said=""; fi
  # Said of the files as they are where they were written.
  if [[ -n "$said" ]]; then printf '%s\n' "$said" | sed 's#suite/\([A-Za-z0-9_./-]*\.blood\)#\1#g' >&2; exit 2; fi
fi

# The suite runs in its own directory. Resolve bundled helpers against the library.
export BLOODTEST_REGRESSION_HELPER="${BLOODTEST_REGRESSION_HELPER:-$root/tools/regression.mjs}"
export BLOODTEST_VISION_HELPER="${BLOODTEST_VISION_HELPER:-$root/tools/visual-outcome.mjs}"
cd "$folder"
if (( check )); then exec_with=(--list "$@"); else exec_with=("$@"); fi
if [[ -n "${CHROME:-}" && " $* " != *" --browser "* ]]; then exec_with+=(--browser "$CHROME"); fi
"$work/program" ${exec_with[@]+"${exec_with[@]}"}
