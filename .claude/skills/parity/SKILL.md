---
name: parity
description: "Shared rules for a repo's parity-<app> skill, which compares a new app with the old one it replaces. Use when porting a page or route from an old app, when old and new differ, when a difference is accepted, or when ending a migration."
---

<!-- ratchet: advice -->

# Parity

While a repo replaces an old app, `"jigo": { "parity": true }` in `package.json` requires one `parity-<app>` skill. `jigo check` enforces its shape and its list; `runParity` compares the apps and gives the result. Nobody judges a match by eye.

## The list

`parity.json` holds every page and route, and every decision:

```json
{
  "stage": "porting",
  "old": { "old-shop": "<full commit sha>" },
  "apps": ["web", "api"],
  "outside": {},
  "items": [
    {
      "id": "orders",
      "status": "ported",
      "app": "web",
      "old": "/order-list",
      "new": "/orders",
      "parts": { "table": ["dash-for-missing"] },
      "controls": { "Export menu": "ported", "Print link": "no-print" }
    },
    { "id": "refunds", "status": "pending", "app": "web", "old": "/refunds" }
  ],
  "decisions": {
    "dash-for-missing": {
      "kind": "old-bug",
      "reason": "The old app shows 0 for a missing total.",
      "decided": "2026-01-31",
      "source": "old-shop:src/orders.tsx:40-44",
      "text": { "side": "old", "find": "Total 0 baht", "replace": "Total - baht" }
    },
    "no-print": {
      "kind": "owner",
      "reason": "Nobody prints orders.",
      "decided": "2026-01-31",
      "source": "Owner, in chat"
    }
  },
  "keep": { "Order totals include refunds": null }
}
```

- **Items:** `ported`, `pending`, `cut` (old only) or `new` (new only). The last two name a `decision`. List every old page and route from the pinned code first; jigo knows the new pages, but cannot see an old one you leave out.
- **Controls:** every button, menu, link and pop-up of the old page. Small ones get lost first.
- **Decisions:** `design` needs a Figma link with its node, `old-bug` a line of old code, `owner` who said it and where, `no-data` the inputs you tried. Matching the old app is not always right, but only the owner accepts a difference without a design or an old bug. Ask; never guess. A `text` is exact, in whole words; only `{number}` and `{word}` stand for one number or word, and `replace` may reuse them. With `side` `both`, it must reuse them all.
- **Keep:** results that must outlive the comparison, each `null` until a test holds it.

## The run

`scripts/parity.mjs` calls `runParity(import.meta.dirname, { start, read })` from `@mapringg/jigo/parity`:

- `start({ launch, now })` starts both apps with `launch("old" | "new", command, args, { cwd, env })` and returns `{ old, new }`, their origins on this machine.
- `read({ side, item, path, origin, now, browserArgs })` returns the text of every part. Start any browser with `browserArgs`.

It reads old, new, then old again. A part is `same`, `accepted`, `empty`, `different`, `unreliable` or `failed`; the last three fail the run. Empty in both apps is never a match: find an input with data, or record a `no-data` decision. For `unreliable`, fix the clock with `now`, or the input.

## Safety

`launch` makes each Node process, and every Node process it starts, refuse all outside addresses not in `outside`, listen on this machine only, and prove both before its own code runs. The run stops unless a guarded process serves each origin. Both apps need Node 20 or later. The guard cannot see other programs, so start none that can reach out. Before the first run, find where each write, payment, message and AI call goes. Point databases and caches at local copies: `outside` lets writes through too, so never list a shared database.

## The end

1. Write each `keep` result as an API or end-to-end test with fixed inputs, and prove it with planted bugs as the `e2e` skill says. Run each planted bug under `timeout`, one at a time.
2. Check that the new app builds, starts and passes its tests without the old one.
3. Set `stage` to `done` and merge. `jigo check` refuses it while anything is pending or not kept.
4. In a later pull request, delete the skill and the setting. `jigo pr` refuses that before step 3.

## Shape

- `SKILL.md` has exactly `## Run`, `## Safety` and `## Records`, links `parity.json` and this skill at `../../../node_modules/@mapringg/jigo/.claude/skills/parity/SKILL.md`, and shows `node .claude/skills/parity-<app>/scripts/parity.mjs`.
- Beside it sit only `parity.json`, `references/` and `scripts/`. `jigo check` names the Codex and Gemini links it needs.
