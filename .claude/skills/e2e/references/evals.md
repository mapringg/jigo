# AI evals

An eval asks a real AI model fixed questions several times and scores the answers. Answers vary and each run costs money, so an eval is not a test: it is a plain Node script that a person or agent starts on purpose.

## The standard

- **Every eval, in every project, follows this guide.** That means this layout, jigo's own runner, checks in code before any judge, and approved results in the repo.
- **An AI judge is optional.** "When to use a judge" says when an eval needs one.
- **jigo is the only source.** A project uses the runner from the jigo version it has installed and keeps no copy. When the standard changes, the pull request that upgrades jigo fails `jigo check` and `jigo pr` until the project's evals match. Never patch jigo in a project; change the standard in jigo.

## Layout

```
apps/<app>/src/lib/evals/
  <name>.evals.ts           starts one eval
  questions/<name>.json     { "cases": [{ "id": "c01", ... }] }
  approved/<name>.json      the last approved results, committed
  judge/<name>.json         optional: known faults to try the judge on
  judge/<name>.labels.json  optional: answers that people judged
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

- The layout, the command names, unique question ids, and the approved file's shape and hashes, with at least 3 trials for each question.
- Each `<name>.evals.ts` imports `runEvals` by name from `@mapringg/jigo/evals` and calls it with `import.meta.url` itself, and the settings written there include `checks`.
- Eval files use no test runner, nothing outside the folder imports from it, and no other script, workflow or Git hook runs an eval.
- `evalite` and `vitest-evals` are not installed.
- Only in a project that uses them: a held-out set stands beside its eval and shares no question with it, and a judge with labels from people agrees with those labels.

## What jigo cannot check

- That anyone ran the evals. The approved file is only what someone committed, so review a change to it like code.
- That `checks` test something real, or are code at all. An AI judge's verdict passed on to `checks` looks the same to jigo.
- That a judge is used only where this guide says so, or that people have checked it. An eval whose judge has no labels still passes.
- That people labelled the answers without seeing the judge's scores, or that nobody tuned a prompt to a held-out question.
- That the results fit today's prompt, tools or model, or data outside a question's object. Run every question again after changing those.
- That an app that uses AI, or serves an MCP, has evals at all. Add them yourself.
- That a project has the newest jigo. A project that does not upgrade keeps its old standard, so do not leave jigo's upgrade pull request open. A patch to the installed jigo also goes unseen.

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

- `budget` is the most a run may spend, in any unit, such as dollars. Report each call's cost with `spend`, or `spend(0)` when it is free. Going over stops the run; calls under way may still add their cost.
- `checks` are facts checked in code, and every eval needs them. The same answer must always give the same result, so keep an AI verdict out of them. A trial passes when all are true. The runner does not start without `checks`. A question for which they return nothing fails every trial, after its cost.
- `judge`, optional, gives a score from 0 to 1. It never changes the pass rate of an answer, but a judge that fails is a failed trial. See "When to use a judge".
- `baseline: { model, task, judge }`, optional, compares two versions side by side. The judge gets `{ first, second }` in random order and gives `"first"`, `"second"` or `"same"`. Only the new version can be approved.
- Pass `signal` on to every call. A trial over `timeLimitMs`, 10 minutes by default, is told to stop.

Add `--changed` to run only questions without current approved results, or `--only c01,c02`. Each run saves its answers in `node_modules/.evals/`. Check them, then approve that file on purpose; this asks no model:

```sh
pnpm evals:<name> --approve <results file>
```

It approves only questions that finished every trial without a failure, and warns when a result is worse than the one it replaces.

## When to use a judge

Start with `checks` alone. Add a judge only when one of these is true:

- **Open-ended prose:** the quality that matters is in free text, such as tone, clarity or whether an argument holds, and code cannot measure it. Use `judge`.
- **Side by side:** you must choose between two versions, such as two models or prompts, and both pass the same checks. Use `baseline`.

Use no judge for what code can check: a number, a name, a date, a format, a choice from a list, a tool call, or words that must or must not appear. A judge costs money on every trial, varies, and can be wrong.

A judge adds to `checks` and never replaces them. Its score and its preferences are shown in the results, but never fail a run.

## Try a judge before you trust it

A judge can miss most faults and still sound sure. In one project, a strong model passed 8 of 11 faulty texts as clean. So before you use a judge, try it on answers whose faults you know. Save them in `judge/<name>.json`, beside `questions/`:

```json
{
  "cases": [
    { "id": "j01", "question": "c01", "good": "The total is 4.", "faulty": "The total is 5.", "fault": "wrong total" }
  ]
}
```

- `question` is the id of a question. `good` and `faulty` are two answers to it, in the shape your task returns.
- `fault` is the kind of fault. Use the same text for the same kind, because the result is counted by kind: a judge can be good at one kind and blind to another.
- Write several pairs for each kind, because the judge can get one right by luck.
- Use faults from real answers where you can. You may also plant faults, but catching clear planted faults does not prove that the judge sees subtle ones.

Set `judgeSetup` to the judge's model and instructions as text, such as `` `${JUDGE_MODEL}\n${INSTRUCTIONS}` ``. If the suite has two judges, include both. Then run:

```sh
pnpm evals:<name> --try-judge
```

This runs no task. It asks each judge twice for each pair, within the same `budget`. `judge` must score the good answer higher. `baseline.judge` must pick the good answer in both orders. The output counts the faults caught for each kind, such as `wrong total: 3 of 4 caught`, and lists each miss. The command fails if the judge missed any, but nothing else does.

If the judge misses faults that matter, improve its instructions, try another model, or check that fault in code. A good result shows that the judge can tell good from faulty, not that a score such as 0.7 is the right pass mark.

A finished try is saved in `judge/<name>.tried.json`; commit it. If the pairs were never tried, or `judgeSetup` differs from the last try, a normal run prints one line about it first and then goes on. It cannot notice a change that `judgeSetup` leaves out. `jigo check` does not ask for these files.

## Check a judge against people

Optional. Do this before a decision rests on a judge's scores. `--try-judge` shows that a judge sees faults you already know; this shows how often it agrees with people on ordinary answers.

1. Collect 20 to 30 real answers to questions of this eval, such as those in `node_modules/.evals/`. About half should fail. jigo needs at least 20, with at least 5 that pass and 5 that fail.
2. Let a person who knows the subject mark each one pass or fail, without seeing the judge's scores. If two people do it, let them work apart, then settle the differences.
3. Save the labels in `judge/<name>.labels.json`. Commit the file only when it is complete, because from then on `jigo check` fails until the judge agrees with it.

```json
{ "cases": [{ "id": "l01", "question": "c01", "answer": "The total is 4.", "pass": true }] }
```

Set `judgeSetup`, and set `judgePassMark` to the lowest score that counts as a pass, such as `0.5`. Then run:

```sh
pnpm evals:<name> --calibrate-judge
```

This asks `judge` once about each answer, within the same `budget`, and never shows it the label. The judge must agree with people on at least 80% of the failures and 80% of the passes. They count apart, because a judge that passes everything would otherwise look good when most answers are good. The output lists each answer where the judge was too lenient or too strict.

Commit the result, `judge/<name>.calibrated.json`. `jigo check` fails while it is missing, too low, or older than the labels or their questions. If `judgeSetup` or `judgePassMark` changed since then, a normal run prints one line about it and goes on; `jigo check` cannot see that.

- **The limits are a first choice.** The 80%, the 20 labels and the 5 of each kind will be looked at again after the first real labels.
- **It is a rough check.** Agreement on 8 of 10 failures can mean anything from about half to nearly all of them. More labels tell you more.
- **Do not tune the judge until it fits these labels.** After many changes, label new answers.
- It covers `judge`, not `baseline.judge`, which chooses between two answers.

## Keep some questions held out

Optional. After a while, a prompt fits the questions you tune it with. A held-out set shows whether it also works on others. It is a second eval beside the first, with its own command, questions and approved results:

```
chat.evals.ts             questions/chat.json             about 80%, for daily work
chat-held-out.evals.ts    questions/chat-held-out.json    about 20%
```

- **Split each kind of question 80/20,** so that both sets hold the same mix of topics, languages and difficulty.
- **Prefer new questions.** One you already tuned with is no longer held out. To move one anyway, move its result in `approved/` too, unchanged; then it needs no new paid run. If files in `judge/` use the question, take out its known faults and labels, add new labels if too few remain, and calibrate the judge again.
- **Run it seldom:** before a large merge or a change of model, not while you tune.
- **Never tune to one held-out question.** When the set gets worse, name the kind of mistake, add new questions of that kind to the first set, and work on those. If you must fix a held-out question itself, move it to the first set and write a new one.
- **A small set shows only large losses.** With 10 questions, a small loss looks like luck.

`jigo check` requires the first eval and refuses a question that is in both sets: one with the same id, or with the same fields and values under another id. It cannot see that two questions mean the same, and it does not check the 80/20 split.

## When a run fails

A run fails on a failed trial, on the spending limit, or when it is worse than the approved results in one of two ways:

- **One question breaks:** it passed every trial when approved, and now passes none.
- **The whole set falls:** the total is lower by more than chance explains.

Either way, the questions that got worse run once more, or only the broken ones if the whole set did not fall. The runner first prints how many questions that is and what it expects them to cost, which is what they cost the first time. The run fails only if the second run agrees; for the whole set, both runs count together. Smaller losses pass, but the output lists every question that got worse, so read it.

The second run counts towards `budget`, so allow for up to twice the cost of one run. If the rest of the budget cannot cover the expected cost, the second run does not start. The command then fails with `NOT CONFIRMED` and says what the second run would cost.

**Why this fits a few trials:** with 3 trials, one unlucky answer moves a question by 33 points, which says little. Many that fall together say a lot. For each question, the runner mixes approved and new trials and works out exactly how often dealing them out at random would give a total this low. The limit is 2.5%, or once in 40 runs: a lower limit misses more real losses, and a higher one pays for more needless second runs. With every question at 100% when approved and as many new trials as approved ones, 5 single losses in 5 questions happen by luck once in 32 runs, so they pass; 6 happen once in 64, so they start a second run.

**Why only the questions that got worse run again:** it costs less, about 20 to 60% of a full second run in simulated runs of 20 and 40 questions. The whole set still counts in the end: the other questions keep their first result. Comparing only the repeated questions would be wrong, because they were picked for their bad luck, so the second run would confirm far too many false falls, in some cases all of them.

**Why the final limit is 5%:** the first run must already pass the 2.5% limit, so luck can never fail more than about 1 run in 40; in the simulated runs it was at most 1 in 50. Counting only a partial second run hides some real losses, and the wider limit brings many of them back. Compared with a full second run, it found real losses about as often when questions normally pass 85 to 95% of the time. When every question normally passes, it missed up to 17 points more of the small losses.

**What it misses:** a loss of about 5% across the set, or a question that still passes sometimes. Small losses add up when each is approved, so now and then compare with an older approved file in Git. The runner needs 3 trials; 5 catch more.

## Upgrade

`jigo check` lists every change in one message. In order:

1. Give each eval its own `<name>.evals.ts`. Split a script that picks an eval from a variable. Rewrite an eval written as a Vitest test as a plain script, even where `jigo check` says to move the test.
2. Move the questions to `questions/<name>.json`. Keep checks that JSON cannot hold in code, found by `id`.
3. Rename each command to `evals:<name>` and start it with `node`, not `tsx` or a test runner. Give tools that are not evals, such as an importer, another name.
4. Delete tests in the folder. Move code that the app also uses out of it.
5. Remove `evalite`, with its config, patch and commands.
6. Call `runEvals`, run each eval in full, approve the results and commit `approved/<name>.json`. This step costs money, so agree on a budget first.
