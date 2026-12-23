# Bug bash

Many explore sessions, each with its own charter, for a redesign or a release. The rules in [explore](explore.md) apply to every session, live data included.

1. **Start the built app once**, with the `up` flags `e2e.config.ts` uses, so the same requests stay blocked. Run about four sessions at a time against it with `EXPLORE_RUNNING=1`, each with its own `--output`.
2. **Write one charter per area.** Give the page, the exact inputs to try and its own named test records. Seed those on a day the business is open, and check them before you start: wrong test data makes false findings.
3. **Give each session time:** `--timeout 1200000`, or a smaller charter.
4. **List intended behavior in `context`**, taken from the flow files.
5. **Tell testers in `context`** to wait two seconds and look again before they report old data.
6. **Triage each finding** by its screenshot first, then prove it at once with a normal test. Only a proven finding is a bug. The rest are remarks, or questions for the owner.
7. **Stop the launcher** when the last session ends.

Exact inputs seem to matter more than personas, whose value is unproven.
