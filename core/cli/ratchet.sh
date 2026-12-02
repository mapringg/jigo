#!/bin/sh
event="$1"
here="$(cd "$(dirname "$(readlink -f "$0" 2>/dev/null || echo "$0")")" && pwd)"
jigo="$(cd "$here/../.." && pwd)"
version="$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' "$jigo/ratchet/release.json" 2>/dev/null)"
bin="${XDG_CACHE_HOME:-$HOME/.cache}/mapringg-jigo/ratchet-$version/ratchet"
[ -n "$version" ] && [ -x "$bin" ] || bin="$(command -v ratchet 2>/dev/null)"
root="$(git rev-parse --show-toplevel 2>/dev/null)"
if [ -n "$root" ] && [ "$jigo" != "$root" ]; then
  rules="$root/.claude/rules"
  rm -f "$rules/standard-workflow.md" "$rules/standard-checks.md" 2>/dev/null
  if ! cmp -s "$jigo/.claude/rules/workflow.md" "$rules/jigo-workflow.md" 2>/dev/null; then
    mkdir -p "$rules" 2>/dev/null
    cp "$jigo/.claude/rules/workflow.md" "$rules/jigo-workflow.md" 2>/dev/null
  fi
  if grep -q '"lint"' "$root/package.json" 2>/dev/null && grep -q '"test"' "$root/package.json" 2>/dev/null; then
    cmp -s "$jigo/.claude/rules/checks.md" "$rules/jigo-checks.md" 2>/dev/null ||
      cp "$jigo/.claude/rules/checks.md" "$rules/jigo-checks.md" 2>/dev/null
  else
    rm -f "$rules/jigo-checks.md" 2>/dev/null
  fi
  exclude="$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)/info/exclude"
  grep -qx '/.claude/rules/jigo-\*.md' "$exclude" 2>/dev/null ||
    { mkdir -p "$(dirname "$exclude")" && echo '/.claude/rules/jigo-*.md' >> "$exclude"; } 2>/dev/null
fi
if [ "$event" = PreToolUse ]; then
  payload="$(cat)"
  case "$payload" in
    *git*push*)
      deny="$(printf '%s' "$payload" | node "$here/push.mjs" 2>/dev/null)"
      if [ -n "$deny" ]; then
        printf '%s\n' "$deny"
        exit 0
      fi
      ;;
  esac
fi
if [ -z "$bin" ]; then
  [ "$event" = PreToolUse ] || cat >/dev/null
  [ "$event" = SessionStart ] &&
    echo '{"systemMessage":"Ratchet is not installed, so this repo'"'"'s agent guardrails are off. Run pnpm install to fetch it."}'
  exit 0
fi
[ "$event" = PreToolUse ] && { printf '%s' "$payload" | "$bin" hook "$@"; exit $?; }
exec "$bin" hook "$@"
