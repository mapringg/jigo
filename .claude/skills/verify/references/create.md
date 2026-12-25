# Create a verify skill

Done when `jigo check` reports nothing for the skill and every flow has been driven end to end with its own instructions. Write it for an agent that has never seen the app.

## 1. Answer from the repo

Ask the owner only what the code cannot show.

- **Run:** the documented dev command, ports, env, seed data. If the checkout does not start, fix that first.
- **Sign in:** how the server can sign in a test account, so the proxy adds the session.
- **Observe:** which rows, files, messages or logs prove a side effect.
- **Isolate:** whether two runs fit side by side. If not, `up` must refuse the second.

## 2. Write the skill

Create `.claude/skills/verify-<app>/` in the [shape](shape.md) `jigo check` enforces, which also describes what the launcher must print. Link it from `AGENTS.md`, saying when to use it, and list its scripts, `scripts/project/` too, as entries in the knip config. Put each note and helper where the shape's [folders](shape.md#folders) say from the start; make a file only when it has something to say. Each section holds only what is specific to this app:

- **Launch:** what `up` starts, seeds and signs in, and the origins it prints. It works from an empty data folder. Ready means usable, not only that a port answers.
- **Doctor:** what each check means and what to do when it fails.
- **Drive:** origins, viewport, and the app's traps, such as repeated names or dialogs. Link `features/index.md`.
- **Evidence:** side effects to read, and how. Check what a test mode really skips; do not trust its name.
- **Cleanup:** what `down` stops and removes. Stop only what `up` started, never by process name, and never delete evidence.

## 3. Map the flows

Run `jigo check`; it names every page without a flow file and every flow without a test. Add them until it names none. Give every sub-feature a step under `## Driving it` that proves it, and every side effect the exact query that shows it. When seed data lacks what a flow needs, say so in `## Gotchas`; never weaken the flow.

## 4. Prove it

Follow the skill's own text: `up`, `doctor`, drive every flow, save evidence, `down`. Do it twice, each time from an empty data folder. The second time, record every step until `pnpm exec jigo steps <artifactDir>` leaves nothing open. After each `down`, list the processes and open ports yourself, and check that the evidence is still there. Run `down` after each failed try too.

Adapted from pstack by Lauren Tan, MIT, see [LICENSE](../LICENSE).
