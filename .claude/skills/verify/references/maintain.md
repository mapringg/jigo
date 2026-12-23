# Maintain a verify skill

Bring the skill and its flow files back in line with the app. `jigo check` already finds missing pages, flows, tests and links; this pass finds what is written but no longer true.

Edit only `.claude/skills/verify-<app>/` and its links in `.codex/skills/` and `.gemini/skills/`. Never edit product code.

1. Run `jigo check` and fix what it names.
2. Read the source behind every flow file. Note each statement that no longer holds, with the file and line that show it.
3. Run `up` and `doctor`, then drive every flow at least once, even when its source looks right. After a failed step, run `doctor` before the next one.
4. Sort each finding:
   - The text is wrong: fix the flow file.
   - The app works but the launcher or a helper cannot drive it: fix the script, then drive that flow again.
   - The app is broken: report it to the owner and leave the flow file as it is.
5. Run `down`, and check that the evidence is still there.

End with exactly one result:

- **clean:** every flow was read and driven, and nothing changed. Open no pull request.
- **changed:** one pull request with the proven corrections.
- **blocked:** name each flow you could not drive, the way you tried and what was missing.

Adapted from pstack by Lauren Tan, MIT, see [LICENSE](../LICENSE).
