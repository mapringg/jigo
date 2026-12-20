#!/bin/sh
event="$1"
here="$(cd "$(dirname "$(readlink -f "$0" 2>/dev/null || echo "$0")")" && pwd)"
jigo="$(cd "$here/../.." && pwd)"
version="$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' "$jigo/ratchet/release.json" 2>/dev/null)"
bin="${XDG_CACHE_HOME:-$HOME/.cache}/mapringg-jigo/ratchet-$version/ratchet"
[ -n "$version" ] && [ -x "$bin" ] || bin="$(command -v ratchet 2>/dev/null)"
root="$(git rev-parse --show-toplevel 2>/dev/null)"
if [ -n "$root" ] && [ "$jigo" != "$root" ]; then
  checks="$root/.ratchet/checks.yaml"
  stale=
  [ "$event" = SessionStart ] || [ ! -f "$checks" ] || [ "$jigo/.ratchet/checks.yaml" -nt "$checks" ] ||
    [ "$root/package.json" -nt "$checks" ] && stale=1
  for legacy in "$root"/.claude/rules/jigo-*.md "$root"/.claude/rules/standard-*.md; do
    [ -e "$legacy" ] && stale=1
  done
  if [ -n "$stale" ]; then
    node "$here/rules.mjs" --copy </dev/null >/dev/null 2>&1
  fi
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
if [ "$event" = PreToolUse ]; then
  case "$payload" in
    *'"command"'*'|'*)
      deny="$(printf '%s' "$payload" | node "$here/masked.mjs" "$bin" 2>/dev/null)"
      if [ -n "$deny" ]; then
        printf '%s\n' "$deny"
        exit 0
      fi
      ;;
  esac
  printf '%s' "$payload" | "$bin" hook "$@"
  exit $?
fi
if [ "$event" = Stop ] && [ -n "$root" ] && tmp="$(mktemp -d 2>/dev/null)"; then
  "$bin" hook "$@" >"$tmp/out" 2>"$tmp/err"
  code=$?
  if grep -q 'Fix:' "$tmp/out" "$tmp/err" 2>/dev/null && node "$here/stop.mjs" "$root" "$tmp/out" "$tmp/err"; then
    :
  else
    cat "$tmp/out"
    cat "$tmp/err" >&2
  fi
  rm -rf "$tmp"
  exit $code
fi
exec "$bin" hook "$@"
