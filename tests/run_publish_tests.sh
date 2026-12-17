#!/usr/bin/env bash
# Exercise the production run block with a shell-local npm substitute. No registry or credentials.
set -euo pipefail
cd "$(dirname "$0")/.."
RUNNER_TEMP=$(mktemp -d)
RUNNER_TEMP=$(cd "$RUNNER_TEMP" && pwd -P)
cleanup() {
  [[ -d "$RUNNER_TEMP" && "$RUNNER_TEMP" == /*/tmp.* ]] || return 1
  rm -f "$RUNNER_TEMP"/{step.sh,calls,log,published,npm-integrity.json,npm-view-error.log}
  rmdir "$RUNNER_TEMP"
}
trap cleanup EXIT
node --input-type=module >"$RUNNER_TEMP/step.sh" <<'NODE'
import { readFileSync } from 'node:fs';
const yaml = readFileSync('.github/workflows/publish.yml', 'utf8').replaceAll('\r\n', '\n');
const start = yaml.split('      - name: Publish or safely resume npm publication\n');
if (start.length !== 2) throw new Error('Expected exactly one npm publish step');
const block = start[1].split('\n      - name:')[0].split('        run: |\n')[1];
if (!block?.includes('npm publish ')) throw new Error('Missing npm publish command');
console.log(block.replace(/^          /gm, '')
  .replace('${{ steps.package.outputs.package_file }}', 'fixture.tgz')
  .replace('${{ steps.package.outputs.package_integrity }}', 'sha512-expected'));
NODE
readonly fixture_name=dsh-api-detect
fixture_version=$(node -p "require('./package.json').version")
readonly fixture_version
function check_case() (
  set -euo pipefail
  scenario=$1
  PACKAGE_NAME=$fixture_name PACKAGE_VERSION=v$fixture_version REGISTRY=https://registry.invalid/
  local waits=0 views=0
  function sleep() {
    printf 'sleep(%s) ' "$*" >> "$RUNNER_TEMP/calls"
    waits=$((waits + 1))
    if (( waits > 10 )); then exit 2; fi
  }
  function lookup_error() {
    printf '{"error":{"code":"%s","detail":"%s"}}\n' "$1" "${2:-}"
    printf 'npm error code %s\n' "$1" >&2
    if [[ -n ${2:-} ]]; then printf 'npm error %s\n' "$2" >&2; fi
  }
  function npm() {
    printf '%s ' "$1" >> "$RUNNER_TEMP/calls"
    case "$1" in
      view)
        views=$((views + 1))
        [[ "$*" == "view $fixture_name@$fixture_version dist.integrity --json --registry=$REGISTRY" ]] || return 2
        case "$scenario" in
          offline) lookup_error EAI_AGAIN; return 1 ;;
          forbidden_pre) lookup_error E403 'upstream diagnostic references E404'; return 1 ;;
          malformed_pre) echo 'not-json'; echo 'npm error code E404' >&2; return 1 ;;
        esac
        if [[ "$scenario" == resume_delayed || "$scenario" == forbidden_post ]]; then
          if (( views == 2 )); then
            if [[ "$scenario" == forbidden_post ]]; then lookup_error E403 'upstream diagnostic references E404'; else lookup_error E404; fi
            return 1
          fi
        elif [[ "$scenario" != existing && "$scenario" != conflict && ! -e "$RUNNER_TEMP/published" ]]; then
          lookup_error E404; return 1
        fi
        case "$scenario" in
          delayed|timeout|late_conflict)
            if [[ "$scenario" == timeout ]] || (( waits < 2 )); then
              lookup_error E404; return 1
            fi
            if [[ "$scenario" == late_conflict ]]; then echo '"sha512-other"'; return 0; fi
            ;;
          forbidden) lookup_error E403; return 1 ;;
        esac
        if [[ "$scenario" == conflict || "$scenario" == changed ]]; then echo '"sha512-other"'; else echo '"sha512-expected"'; fi
        ;;
      publish)
        [[ "$*" == "publish $RUNNER_TEMP/npm-package/fixture.tgz --access public --provenance --registry=$REGISTRY" ]] || return 2
        [[ "$scenario" != rejected ]] || return 1
        touch "$RUNNER_TEMP/published"
        ;;
      *) return 2 ;;
    esac
  }
  source "$RUNNER_TEMP/step.sh"
)
function verify() {
  local result=0
  set +e
  check_case "$1" >"$RUNNER_TEMP/log" 2>&1
  result=$?
  set -e
  local calls
  calls=$(<"$RUNNER_TEMP/calls")
  calls=${calls% }
  if [[ $result != "$2" || "$calls" != "$3" ]]; then
    echo "FAIL $1: exit=$result calls=$calls" >&2
    cat "$RUNNER_TEMP/log" >&2
    exit 1
  fi
  if [[ $result == 0 ]] && ! grep -Fxq "Verified npm integrity for $fixture_name@$fixture_version after ${4:-0} retries." "$RUNNER_TEMP/log"; then
    echo "FAIL $1: incorrect retry count" >&2
    exit 1
  fi
  rm -f "$RUNNER_TEMP"/{calls,log,published,npm-integrity.json,npm-view-error.log}
  echo "PASS $1: $calls (exit=$result)"
}
verify missing 0 'view publish view'
verify existing 0 'view view'
verify conflict 1 'view'
verify offline 1 'view'
verify rejected 1 'view publish'
verify changed 1 'view publish view'
verify delayed 0 'view publish view sleep(30) view sleep(30) view' 2
verify late_conflict 1 'view publish view sleep(30) view sleep(30) view'
verify forbidden 1 'view publish view'
verify timeout 1 "view publish view$(printf ' sleep(30) view%.0s' {1..10})"
verify resume_delayed 0 'view view sleep(30) view' 1
verify forbidden_pre 1 'view'
verify forbidden_post 1 'view view'
verify malformed_pre 1 'view'
