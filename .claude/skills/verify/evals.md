# Evals

An eval asks an AI feature real questions. It costs money, so agree on the budget with the owner first.

1. From `apps/api`, run `bun run evals:<name> --spend`, or only some questions with `--only <id>,<id>`. With the same model, `--changed` runs only questions that are new, edited or never approved, so it misses the effect of a changed prompt. With another model, it runs them all. When results look worse than approved, jigo may repeat those questions by itself.
2. Read the answers in `node_modules/.evals/`, not only the scores.
3. In the pull request, give each eval's approved and new pass rate, the number of answers, the cost and every question that got worse. **A question that got worse blocks the merge.** If jigo did not repeat it, run it again with `--only`, and judge both runs together. Still worse: fix the change, or ask the owner.
4. Approve with `--approve <results file>` alone, and commit. With a new model, run every question first: approving drops the old model's results.

- A refused call or a judge that fails is a setup error: repeat only the questions with failed or missing answers, on the same commit. A wrong, empty or slow answer is a bad answer, and it counts. Never repeat a run in the hope of a better result.
- Never loosen a check, drop a question or approve a lower result. To compare two versions, commit the rule for passing first.
- Prove an improvement with new questions from someone who has not seen the change.
- Prompts and tool descriptions never name anything from the test data.

The settings of an eval file are in [testing/evals-types.ts](../../../testing/evals-types.ts).
