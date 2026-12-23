# Notes verification map

The maintained recipes for verifying Notes. The shared `verify` skill holds the browser, proof and feature file rules; this index holds what is specific to Notes. Read it, then the matching feature file.

## Baseline

- `node .claude/skills/verify-notes/scripts/app.mjs up` exited `0` with `"ok": true`, serving Notes at `origins.web` with a disposable data directory.
- The data directory holds the seed notes `Quarterly plan` and `Grocery list`.
- The `notes` CLI from this checkout is on `PATH` and reads the same data directory.

## Conventions

- Start every recipe from the baseline unless its preconditions say otherwise.
- A recipe that creates or deletes a note changes the baseline. Run the read-only recipes first, or run `down` and `up` between recipes.
- CLI proof includes the command, stdout, stderr and exit code.

## Features

- [Create a note](./web/create-note.md) covers browser and CLI creation, cancellation, persistence, and cleanup.
- [Search notes](./web/search.md) covers toolbar, keyboard, and CLI search with matching, empty, and clear states.
