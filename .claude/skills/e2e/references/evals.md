# AI evals

An eval asks a real AI model fixed questions several times and scores the answers. Answers vary and each run costs money, so an eval is not a test: it is a plain Node script that a person or agent starts on purpose.

## Layout

```
apps/<app>/src/lib/evals/
  <name>.evals.ts           starts one eval
  questions/<name>.json     { "cases": [{ "id": "c01", ... }] }
  approved/<name>.json      the last approved results, committed
apps/<app>/package.json     "evals:<name>": "node src/lib/evals/<name>.evals.ts"
```

Helpers may sit beside them. Keep the folder out of the production build. The command may set variables or run something before `node`.

```json
{
  "name": "answers",
  "model": "the model that answered",
  "questions": {
    "c01": { "hash": "<sha256>", "passRate": 0.67, "trials": 3, "approvedAt": "2026-01-31" }
  }
}
```

- `hash`: `createHash("sha256").update(JSON.stringify(item)).digest("hex")`, where `item` is the question's object in the parsed `cases`. After editing a question, run and approve only that one.
- `passRate`: the share of trials, from 0 to 1, whose facts pass a check written in code. A crash, a timeout or a missing answer is a failed trial. An AI judge's score may sit beside it under another name.
- When two versions are compared, the file describes only the version you approve. Its facts give `passRate`; wins and losses are extra.

## What jigo checks

- The layout, the command names, unique question ids, and the approved file's shape and hashes, with at least 2 trials for each question.
- Eval files use no test runner, nothing outside the folder imports from it, and no other script, workflow or Git hook runs an eval.
- `evalite` and `vitest-evals` are not installed.

## What jigo cannot check

- That anyone ran the evals. The approved file is only what someone committed, so review a change to it like code.
- That every question has a check in code. Without one, any answer passes, so give each question at least one.
- That the results fit today's prompt, tools or model, or data outside a question's object. Run every question again after changing those.
- That an app that uses AI, or serves an MCP, has evals at all. Add them yourself.

## Runner

`runEvals` takes the name and the questions from the file that calls it, and works with any model or provider:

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

- `budget` is the most a run may spend, in any unit, such as dollars. Report each call's cost with `spend`, or `spend(0)` when it is free. Going over stops the run; the few calls under way may still add their cost.
- `checks` are facts checked in code. A trial passes when all are true.
- `judge`, optional, gives a score from 0 to 1. It never changes the pass rate of an answer, but a judge that fails is a failed trial.
- `baseline: { model, task, judge }`, optional, compares two versions side by side. The judge gets `{ first, second }` in random order and gives `"first"`, `"second"` or `"same"`. Only the new version can be approved.
- Pass `signal` on to every call. A trial over `timeLimitMs`, 10 minutes by default, is told to stop.

The command fails on any failed trial, on the spending limit, and when a question's pass rate is at least 50 points below the approved one, such as 40% instead of 90%, and an automatic second run confirms it. A smaller fall only shows in the table, so read it.

Add `--changed` to run only questions without current approved results, or `--only c01,c02`. Each run saves its answers in `node_modules/.evals/`. Check them, then approve that file on purpose; this asks no model:

```sh
pnpm evals:<name> --approve <results file>
```

It approves only questions that finished every trial without a failure.

## Upgrade

`jigo check` lists every change in one message. In order:

1. Give each eval its own `<name>.evals.ts`. Split a script that picks an eval from a variable. Rewrite an eval written as a Vitest test as a plain script, even where `jigo check` says to move the test.
2. Move the questions to `questions/<name>.json`. Keep checks that JSON cannot hold in code, found by `id`.
3. Rename each command to `evals:<name>` and start it with `node`, not `tsx` or a test runner. Give tools that are not evals, such as an importer, another name.
4. Delete tests in the folder. Move code that the app also uses out of it.
5. Remove `evalite`, with its config, patch and commands.
6. Call `runEvals`, run each eval in full, approve the results and commit `approved/<name>.json`. This step costs money, so agree on a budget first.
