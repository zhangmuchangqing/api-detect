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
function check_case() (
  set -euo pipefail
  scenario=$1
  PACKAGE_NAME=dsh-api-detect PACKAGE_VERSION=v1.2.1 REGISTRY=https://registry.invalid/
  function npm() {
    printf '%s ' "$1" >> "$RUNNER_TEMP/calls"
    case "$1" in
      view)
        [[ "$*" == "view $PACKAGE_NAME@1.2.1 dist.integrity --json --registry=$REGISTRY" ]] || return 2
        if [[ "$scenario" == offline ]]; then echo 'EAI_AGAIN' >&2; return 1; fi
        if [[ "$scenario" == missing || "$scenario" == changed || "$scenario" == rejected ]]; then
          if [[ ! -e "$RUNNER_TEMP/published" ]]; then echo 'E404' >&2; return 1; fi
        fi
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
  rm -f "$RUNNER_TEMP"/{calls,log,published,npm-integrity.json,npm-view-error.log}
  echo "PASS $1: $calls (exit=$result)"
}
verify missing 0 'view publish view'
verify existing 0 'view view'
verify conflict 1 'view'
verify offline 1 'view'
verify rejected 1 'view publish'
verify changed 1 'view publish view'
