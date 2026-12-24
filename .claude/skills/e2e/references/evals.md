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

## Running

- Check facts with code before asking an AI judge.
- Count a crash, a timeout, a missing answer and a failed judge as losses, and exit with an error.
- One run can lean either way by luck. Call a question worse only when its facts get clearly worse and a second run confirms it.
- Approve on purpose, never as a side effect of a run.

## Upgrade

`jigo check` lists every change in one message. In order:

1. Give each eval its own `<name>.evals.ts`. Split a script that picks an eval from a variable. Rewrite an eval written as a Vitest test as a plain script, even where `jigo check` says to move the test.
2. Move the questions to `questions/<name>.json`. Keep checks that JSON cannot hold in code, found by `id`.
3. Rename each command to `evals:<name>` and start it with `node`, not `tsx` or a test runner. Give tools that are not evals, such as an importer, another name.
4. Delete tests in the folder. Move code that the app also uses out of it.
5. Remove `evalite`, with its config, patch and commands.
6. Run each eval in full, check the results and commit `approved/<name>.json`. This step costs money, so agree on a budget first.
