# Ending a migration

1. Write each `keep` result as an API or end-to-end test with fixed inputs, and prove it with planted bugs as the `e2e` skill says. Run each planted bug under `timeout`, one at a time.
2. Check that the new app builds, starts and passes its tests without the old one.
3. Run the whole comparison, set `stage` to `done`, commit `proof.json` and merge. `jigo check` refuses it while anything is pending, not kept or not proven.
4. In a later pull request, delete the skill and the setting. `jigo pr` refuses that before step 3.
