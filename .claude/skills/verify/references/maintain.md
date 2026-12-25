# Maintain a verify skill

Bring the skill and its flow files back in line with the app. `jigo check` already finds missing pages, flows, tests and links; this pass finds what is written but no longer true.

Edit only `.claude/skills/verify-<app>/`, the places that name a file you move, and its links in `.codex/skills/` and `.gemini/skills/`. Never edit product code. Keep scratch scripts and logs in `artifactDir`, never directly in `/tmp`.

1. Run `jigo check` and fix what it names. Move a misplaced file with `git mv` to where the [folders](shape.md#folders) say. Update its relative imports and paths, and every link and mention: in the skill, `package.json`, workflows, the knip config, test fixtures and the repo's own scripts.
2. Read the source behind every flow file. Note each statement that no longer holds, with the file and line that show it.
3. Run `up` and `doctor`, then `pnpm exec jigo steps <artifactDir>`. It lists every step in `steps.json` there.
4. Drive every step, even when its source looks right. Do exactly what it says, and nothing it leaves out. An action or a name you had to add, change or guess is a finding, even when the flow then works. After a failed step, run `doctor` before the next one.
5. In `steps.json`, give each step `evidence`, its own file in `artifactDir` that shows the result, or `skipped`, the reason you did not drive it. A step whose text you change must be driven again. Run `jigo steps` until nothing is open.
6. Sort each finding:
   - The text is wrong: fix the flow file.
   - The app works but the launcher or a helper cannot drive it: fix the script, then drive that flow again.
   - The app is broken: report it to the owner and leave the flow file as it is.
7. Run `down`, and check that the evidence is still there.

Start the report with one word, then give the last line of `jigo steps` and every step not driven, with the way you tried and what was missing. Never say that a flow was driven while one of its steps was not.

- **clean:** nothing changed.
- **changed:** proven corrections. Open one pull request only if the owner asked for it; otherwise leave the edits uncommitted and say so.
- **blocked:** nothing could be driven.

Adapted from pstack by Lauren Tan, MIT, see [LICENSE](../LICENSE).
