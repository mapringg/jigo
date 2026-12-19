# Check script

Put the root checks in `.github/check.sh`. Given a base branch it tests only the packages that differ from it,
and without one it tests everything. Each lane runs in parallel and prints its log when it ends.

```bash
#!/usr/bin/env bash
set -euo pipefail

base=${1:-}
logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT
names=() pids=()

lane() {
  local name=$1
  shift
  ("$@") > "$logs/$name" 2>&1 &
  names+=("$name") pids+=($!)
}

checks() {
  pnpm format:check
  pnpm lint
  pnpm knip
  pnpm dupes
}

tests() {
  if [ -n "$base" ]; then pnpm --filter "...[$base]" --if-present test; else pnpm test; fi
}

lane Checks checks
lane Tests tests

failed=0
for i in "${!pids[@]}"; do
  result=passed
  wait "${pids[$i]}" || { result=failed failed=1; }
  echo "::group::${names[$i]} $result"
  cat "$logs/${names[$i]}"
  echo "::endgroup::"
done
exit "$failed"
```
