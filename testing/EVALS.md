# Evals

An eval asks an AI feature real questions several times and compares the answers with approved results. It costs money, so it never runs as part of a test, another script, CI or a Git hook. Keep its folder out of the production build, and agree on a budget with the owner before the first full run.

```
apps/api/src/lib/evals/
  <name>.evals.ts           starts one eval
  questions/<name>.json     { "cases": [{ "id": "c01", ... }] }
  approved/<name>.json      the last approved results, committed
apps/api/package.json       "evals:<name>": "bun src/lib/evals/<name>.evals.ts"
```

```ts
import { runEvals } from "@mapringg/jigo/evals";

await runEvals(import.meta.url, {
  model: "the model that answers",
  trials: 3,
  budget: 5,
  parse: (item) => questionSchema.parse(item),
  task: async (question, { signal, spend }) => {
    const { text, cost } = await ask(question.question, signal);
    spend(cost);
    return text;
  },
  checks: (question, answer) => ({ "names the total": answer.includes(question.total) }),
});
```

- `budget` is the most a run may spend, in any unit. Report each call's cost with `spend`, or `spend(0)` when it is free. Going over stops the run; calls under way may still add their cost. A second run counts too, so allow for twice the cost of one.
- `checks` are facts checked in code, and every eval needs them. Keep an AI verdict out of them, because the same answer must always give the same result.
- `judge`, optional, scores open-ended prose from 0 to 1. It costs money on every trial, so never use it for what code can check. `baseline`, optional, compares two versions side by side. Neither changes the pass rate, but one that crashes is a failed trial. A judge can miss most faults and still sound sure: in one project, a strong model passed 8 of 11 faulty texts as clean. Try it on answers whose faults you know before you trust it.
- Pass `signal` on to every call, so that a stopped run stops paying.

A run starts only with `--spend`, so that no script, workflow or install starts one by accident: `bun run evals:<name> --spend`. Never write it into a script or a workflow. `--changed` runs only questions without current approved results, and `--only c01,c02` runs those. Check the answers in `node_modules/.evals/`, then run `--approve <results file>`. That is a decision: review a change to an approved file like code.

A run fails on a failed trial, on the spending limit, when a question that always passed now never passes, or when the total fell by more than chance explains. The last two count only after a second run agrees. A steady loss of about 5% goes unseen, so now and then compare with an older approved file in Git. After changing a prompt, a tool or the model, run every question again.
