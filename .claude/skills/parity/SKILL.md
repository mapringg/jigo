---
name: parity
description: "Shared rules for a repo's parity-<app> skill, which compares a new app with the old one it replaces. Use when porting a page or route from an old app, when old and new differ, when a difference is accepted, or when ending a migration."
---

<!-- ratchet: advice -->

# Parity

While a repo replaces an old app, `"jigo": { "parity": true }` in `package.json` requires one `parity-<app>` skill. Set it, then run `pnpm exec jigo rules`, which links this skill. `jigo check` enforces the skill's shape and its list; `runParity` compares the apps and gives the result. Nobody judges a match by eye.

Parity covers what a page or route shows. Out of scope: looks (compare screenshots with the design), and saving, other actions and sign-in flows (write end-to-end and API tests). To read a signed-in page, make a session with invented secrets.

## The list

`parity.json` holds every page and route, and every decision:

```json
{
  "stage": "porting",
  "old": { "old-shop": "<full commit sha>" },
  "apps": ["web", "api"],
  "outside": {},
  "refused": { "telemetry.example.com": "Usage counts of the framework; no page shows them." },
  "errors": ["Could not load orders"],
  "items": [
    {
      "id": "orders",
      "status": "ported",
      "app": "web",
      "old": "/order-list/:shop",
      "new": "/orders/[shop]",
      "inputs": { "busy shop": { "old": "/order-list/7", "new": "/orders/7" } },
      "parts": { "heading": [], "table": ["dash-for-missing"] },
      "controls": { "Export": "ported", "Print": "no-print" }
    },
    { "id": "refunds", "status": "pending", "app": "web", "old": "/refunds" }
  ],
  "decisions": {
    "dash-for-missing": {
      "kind": "old-bug",
      "reason": "The old app shows 0 for a missing total.",
      "decided": "2026-01-31",
      "source": "old-shop:src/orders.tsx:40-44",
      "text": { "side": "old", "find": "Lamp | 0 |", "replace": "Lamp | - |" }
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

- **Old pages:** generate the list of old pages and routes from the pinned code, and have the owner confirm it. Nothing else can find a forgotten page. jigo compares only the new pages and API routes with the code, and `jigo check` prints a note for routes it cannot read.
- **Items:** `ported`, `pending`, `cut` (old only) or `new` (new only). The last two name a `decision`. `jigo pr` refuses an old page that leaves the list.
- **Inputs:** real addresses for a page with an id. Give several when one does not show everything.
- **Controls:** every button, menu, link and pop-up of the old page, as `ported`, `pending` or a decision; the run compares them with what `read` saw. A page without any has only `"none": "ported"`.
- **Errors:** every text either app shows when something fails. A part that shows one fails, even when both apps show it.
- **Decisions:** `design` needs a Figma link with its node, `old-bug` a line of old code, `owner` who said it and where, `no-data` the inputs you tried. Matching the old app is not always right, but only the owner accepts a difference without a design or an old bug. Ask; never guess. A `text` is exact, in whole words; only `{number}` and `{word}` stand for one number or word, and `replace` may reuse them. With `side` `both`, it must reuse them all. It applies everywhere in its part, so include enough text to match only what was decided.
- **Keep:** results that must outlive the comparison, each `null` until a test holds it.

## The run

`scripts/parity.mjs` calls `runParity(import.meta.dirname, { start, read })` from `@mapringg/jigo/parity`:

- `start({ launch, now })` starts both apps with `launch("old" | "new", command, args, { cwd, env })` and returns `{ old, new }`, one origin on this machine for each side. When the web app and its API are separate, launch both and return the one that serves the items.
- `read({ side, item, input, path, origin, now, browserArgs })` returns `{ parts, controls }`: each part as text, or as rows of cells for a table, and the name of every control seen. An API route returns only `parts`. The run judges only what `read` returns, so follow [writing read](references/read.md).

For every input it reads old, new, then old again. A result is `same`, `accepted`, `empty`, `pending`, `different`, `unreliable` or `failed`; the last three fail the run. Empty in both apps is never a match: find an input with data, or record a `no-data` decision. For `unreliable`, fix the clock with `now`, or the input.

A full run that passes writes `proof.json`; commit it. Changing the list or the scripts makes it invalid. Changing an app does not, so run again after that.

## Safety

- `launch` gives the apps only `PATH`, `HOME`, `TMPDIR`, `LANG`, `TZ` and what you pass in `env`, never the rest of your shell. An app still reads its own `.env` files, so start it from a copy without them.
- Each Node process, and every Node process it starts, refuses all outside addresses not in `outside`, listens on this machine only, and proves both before its own code runs. The run stops unless a guarded process serves each origin.
- A refused address fails the run. Name it in `refused` only if no result needs it. What the browser refuses is not reported.
- Both apps need Node 20.6 or later; `launch` stops for an older one. The guard cannot see other programs, so start none that can reach out.
- Before the first run, find where each write, payment, message and AI call goes. Point databases and caches at local copies: `outside` lets writes through too, so never list a shared database.
- A failed run names the folder with the apps' own output. Delete it when you are done.

To finish the migration, follow [ending](references/end.md).

## Shape

- `SKILL.md` has exactly `## Run`, `## Safety` and `## Records`, links `parity.json` and this skill at `../../../node_modules/@mapringg/jigo/.claude/skills/parity/SKILL.md`, and shows `node .claude/skills/parity-<app>/scripts/parity.mjs`.
- Beside it sit only `parity.json`, `proof.json`, `references/` and `scripts/`. `jigo check` names the Codex and Gemini links it needs.
