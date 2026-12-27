# jigo from a clean slate, on Bun 1.5

**You maintain one lint rule of our own, in about 1,740 lines, instead of 98 rules in about 14,800 lines.** That one rule, `jigo/shape`, reads one file, [src/layout.ts](src/layout.ts) (639 lines). The file lists 44 kinds of files. For each kind it says where the file lives, what it may import and export, and which code it may not contain. That adds up to 74 separate checks, each with a message that says what to do instead. Everything else comes from Bun, and we follow the official Hono and TanStack Start guides without rules of our own.

- **Three steps for a project:** install jigo, write `"check": "jigo check"`, write `"test": "jigo test"`. A project holds no rules.
- **No approval step, no protected files, no Ratchet.** Agents may change everything.
- **The owner approved the layout** and decided five points about how code looks. They are at the end.
- The decision on every old rule, with evidence, is in [RULES.md](RULES.md).
- Not in the line counts: tests, and the testing tools and skills. Those also got much shorter; see "Skills and testing tools".

## The layout

The API sorts files by job, like [immich](https://github.com/immich-app/immich) (`server/`, commit `9fb8ce76`). The web app does the same, like [Supabase Studio](https://github.com/supabase/supabase) (`apps/studio`, commit `c1d2de3`). A resource, such as `notes`, has the same name everywhere.

```
apps/api/src/
  routes/notes.ts                      addresses
  routes/notes.test.ts                 their tests
  services/sessions.ts                 decisions, and work with several steps
  repositories/notes.ts                database, or an outside service
  schemas/notes.ts                     input and answers
  tables/notes.ts                      stored records
  middleware/, lib/                    shared code

apps/<app>/src/
  routes/_app/notes.tsx                page: only puts parts together
  data/notes/keys.ts                   names in the cache
  data/notes/notes-query.ts            one read
  data/notes/note-create-mutation.ts   one change
  components/interfaces/notes/         parts of this screen
  components/ui/, components/layouts/  shared parts
  hooks/, lib/                         helpers
```

What differs from the two sources: our tables check every record, our answers go through a schema, and a route may call the database file directly when it needs only one call.

### Route

```ts
export const notesRoutes = factory
  .createApp()
  .get("/", factory.defineHandler({ response: noteListSchema })(async (c) => listNotes(c.var.auth.user.id)));
```

### Database file

```ts
export async function listNotes(ownerId: string) {
  const rows = notesTable.all("SELECT * FROM notes WHERE owner_id = $ownerId ORDER BY rowid DESC", { ownerId });
  return { items: rows.map((row) => ({ id: row.id, title: row.title, createdAt: row.created_at })) };
}
```

`notesTable` comes from `tables/notes.ts`, which holds the schema. Every row is checked as it is read.

### Component

```tsx
export function NoteList() {
  const { data } = useSuspenseQuery(notesQueryOptions());
  return <NoteCards notes={data.items} emptyLabel={t("notes.empty")} />;
}
```

### Test

```ts
test("refuses requests without a session", async () => {
  const response = await client.api.notes.$get();
  expect(response.status).toBe(401);
});
```

### "List and add notes", today and new

| | Today | New |
|---|---|---|
| API | 3 files, 57 lines | 4 files, 84 lines |
| LIFF app, without the page | 4 files, 64 lines | 5 files, 96 lines |
| API test | 1 file, 106 lines | 1 file, 137 lines |

**The new layout is longer for one feature, not shorter.** Part of the growth is the shorter line width. The rest is real: the table and the cache keys have their own files, and the form checks its input with the API's own schema. The saving is in jigo, not in the apps.

### Is it easy to work in and to search?

- **Finding things:** an agent that had only seen the layout file placed 12 of 12 things correctly. It also named the right files from an address down to the database code.
- **Same result from two agents:** both built sign-in from one description. They wrote the same 15 files with the same exported names, except one schema name. They differed in function bodies, test wording, and which layer makes the token. Both were the same model, so this is a weak test.

## Data in the web app

There is one way to read and one way to change.

1. **Read:** a `...QueryOptions()` function in `data/`. The page's loader fills the cache on the server, and the component reads it with `useSuspenseQuery`. So the first answer already holds the data, without a skeleton.
2. **Change:** a `use...Mutation()` in `data/`, which then refreshes the matching reads.
3. **Slow, less important data:** the loader starts the read and does not wait. The page streams it later.

**How the session cookie reaches the API.** In the browser, the cookie travels by itself to `/api` on the same address. While the page renders on the server, `lib/api/client.ts` passes on the visitor's own cookie. Each request gets a new cache, so visitors never share data. A 401 sends the visitor to sign-in, in both places.

**Access is checked in the API**, not in the page. A server function must have a schema and a session check, because anyone can call it.

**Next.js:** I wrote no rules for it. For the same effect without a skeleton it would need three things: fill the cache in the page and pass it on with `HydrationBoundary`; one client that works on the server and in the browser; and no server actions for changes. If we choose Next.js, 24 old rules need a new decision. Until then, the web, mobile and marketing apps get Bun's rules and the protections, but no layout.

## Hono's advice

We already follow it: one file per resource, `app.route()`, chained routes, `factory.defineHandler`, and an exported app type. Hono also suggests moving large handlers to their own file. We do not need that: a handler stays small, because work with several steps sits in a service.

**When does a route need a service?** With one database call, the route calls the repository. With two or more, it calls a service. Both sides are checked, so an agent has no choice to make. In immich, 317 of 321 endpoints call exactly one service method. That is more uniform, but 43 of its 519 service methods only pass a call on. Three of our five projects mix both ways today.

## Decisions I made

| Question | Decision |
|---|---|
| Linter, formatter, type check | Bun's own. Every rule is an error, except 54 that I turned off, with reasons |
| Rules in projects | None. jigo passes its own settings and ignores "disable" comments. The check refuses lint, format, knip and strictness settings in a project. This is a simpler answer to the holes that the other thread listed in `RULES-GATE.md` |
| Test import | `vitest`. Bun has it built in, tests keep their imports, and Bun's test rules apply to it. `bun:test` is refused |
| Unused code | Keep knip. I planted three kinds; Bun found none, knip found all |
| Copied code | jscpd goes, with no replacement |
| Ratchet | Goes. Only its database-change check prevents harm, and that is now one line in the layout file |
| Tests and real services | Three layers, the same in every project and without options. See "Tests stay on this machine" |
| Component size | At most 200 lines a file. Private helpers may stay in it |
| Database file size | At most 1,000 lines, so one resource's SQL stays together |
| New project | Copy the monorepo. `create-jigo` goes |
| CI | One shared workflow: install, check, test, scan for secrets |
| `jigo pr` | Goes. It is neither protection nor about code |
| `@shadcn/lint` | Goes, with its six rules about colours and classes |
| Testing tools and skills | Shorter. Three skills of one page each. The parity and capture skills go |

**Upgrading Bun.** One jigo release fits one exact Bun version. A new Bun brings new rules, which are errors at once. We first try them on the monorepo, before the jigo release. A useful rule stays, and a harmful one gets a one-line exception in jigo. A project then raises both versions, runs `jigo fix`, and repairs what is left.

## Tests stay on this machine

1. **Clean settings.** A test sees a short list of system variables and the project's `test-settings.json`. The operating system hides every `.env` file from it, also from a preload file or a program that the test starts. Only `.env.example` can be read. Every address must be on this machine, and a database is always one address in its own setting: a separate `PGHOST` or `PGDATABASE`, a list of addresses, and a database in a file are refused. `jigo test` also refuses when it cannot search every folder for `.env` files.
2. **One shared fake.** `fake("GET https://api.test/users/:id", ...)` from `@mapringg/jigo/fake` answers calls made with `fetch`. A call without a fake is written to a file at once, and `jigo test` fails the run when that file has a line or is missing. The fake loads before the project's own preload files for tests, so none of them can keep the real `fetch`. MSW goes, because it catches nothing on Bun.
3. **A closed network.** The operating system lets a test reach only the databases in its settings. On Linux, if the network or the `.env` files cannot be closed off, no test starts. Some teammates use a Mac, where only the first two layers work; CI runs the same tests on Linux with all three.

**Why the third layer is needed.** We tried 14 ways to make a call past a guard inside the test process. Seven got through: `Bun.fetch`, `fetch` imported from `bun`, Bun's Postgres, Redis and S3 clients, a worker, and a child process. With the network closed, none does.

## Only Bun

Projects install with Bun, and jigo needs neither Node nor pnpm. The mobile app may pin Node in `apps/mobile/mise.toml`, because Expo needs it.

- **Security updates:** Dependabot opens version updates for Bun, but no security updates. So a second shared workflow runs `bun audit` every day and fails on a high or critical problem. Each project calls it from its own file, so it never blocks other work and never deploys. The check refuses a schedule in a workflow that deploys.
- **Packages from a web address** are refused in `bun.lock`. Bun itself allows them.
- **Blocked install scripts** are not reported. Bun does not run them, so they do no harm.

## Skills and testing tools

| | Lines before | Lines now |
|---|--:|--:|
| Skills and their guides | 739 | 181 |
| Checks and tools behind them | 6,035 | 1,170 |

- **`parity` goes.** No project uses it.
- **`capture` is now part of `pr`.** `pr`, `verify` and `e2e` are one page each.
- **An eval starts only with `--spend`.** So no script or workflow starts a paid run by accident.
- **The evals guide sits beside its code,** in [testing/EVALS.md](testing/EVALS.md). Judge trials, calibration and held-out sets go: no project uses them.
- **Feature maps are no longer needed.** We compared six maps, from repo-a and repo-b, with their tests and code:

| Facts in the six maps | In the test or its data | Only in the code | Only in the map | Wrong |
|--:|--:|--:|--:|--:|
| 302 | 186 | 97 | 12 | 7 |

Only 4% of the facts are found nowhere but in the map, and two wrong ones claim test coverage that does not exist. Facts that matter, such as "this control does nothing on purpose", move into a comment in the test. What we lose is a quick overview: the 97 facts in the code take longer to find. One agent read each group of three, so the counts are close, not exact.

## What Bun finds in the five projects

| Found | Repaired by `--fix` | Old folders | Noise, now off | Real |
|--:|--:|--:|--:|--:|
| 14,325 | 11,130 | 1,374 | 1,086 | 735 |

Moving to the new folders is the real cost: 1,374 files. Lint and types together took 0.5 to 4.7 seconds a project on a quiet machine. Counts for each rule and project are in [RULES.md](RULES.md).

## Protections we lose

- **An agent can weaken jigo itself, or remove the check from CI.** Nothing asks a person first. You chose this.
- **Proof in a pull request.** Nobody checks for before and after pictures. The old check caught 34 missing proofs.
- **Releases of jigo itself.** Ratchet refused a manual publish or version tag. GitHub still protects the tags, but a person who is signed in to npm could publish by hand.
- **Weak tests.** The check refuses a file without a test, and a skipped test. It no longer finds an empty test, an early return, or a tool or job that has no test.
- **Settings of the end-to-end tests.** The check keeps five: no retries, no saved results, no telemetry, no AI steps, and no explorers but the shared ones. The rest are free.
- **Code in `lib/` is trusted.** It may use the database and the network, so a reviewer should read a change to `lib/database.ts` with care.
- **Copied code.** jscpd failed 10 CI runs, mostly for repeats of 5 to 11 lines.
- **Next.js:** two protections wait with the other Next.js rules: server code in the browser, which its own build mostly stops, and server actions written inside a component.
- **Cookies set in the web app, and Astro settings,** are no longer checked by us.
- **Dockerfiles** are only checked for the Bun version.
- **Evals of AI answers:** nobody checks their layout, question ids or approved files, except the runner when it starts.
- **Every feature has an end-to-end test:** no longer checked. Each API route file still needs its test beside it.
- **Colours and classes** outside the design are no longer refused.
- **Shape of the verify skill and feature maps:** nothing checks them any more.

**What `jigo test` cannot stop.** A program that listens on this machine and passes data on, such as a tunnel to production, looks like a local database. So the settings may name only databases with "test" in the name, but a tunnel to a shared test database would still work, and Redis has no names to check. A socket file outside `/run` and `/tmp`, such as one in the project folder, can still be opened. A test that writes another database name in its own code can open it on a port that the settings opened. A `preload` at the top of `bunfig.toml`, outside `[test]`, runs in every Bun program, so it runs before `jigo test` closes anything. A `.env` file made after the start, or inside `node_modules`, is not hidden. `jigo test` does not work inside another sandbox. On a Mac the third layer is missing, and `jigo test` says so in one line. There, a test can read a `.env` file on purpose, and so can a Bun program that it starts with its own `env` and without `BUN_OPTIONS`.

These stay: stored records checked by a schema, database code in one place, checked input and answers, a limit on request size, a time limit for silent answers, sign-in on every route unless listed, no direct network or file calls outside their layer, no tokens in browser storage, no destructive database changes, and one exact Bun version.

## Official pages behind the shapes

Read on 27 December 2026.

| Topic | Page | Version |
|---|---|---|
| Hono best practices | `hono.dev/docs/guides/best-practices` | hono 5.0.5 |
| Query and Router together | `tanstack.com/router/latest/docs/integrations/query` | react-router 1.172.1, react-router-ssr-query 1.167.4 |
| Changing data | `tanstack.com/router/latest/docs/framework/react/guide/data-mutations` | react-router 1.172.1, react-query 5.108.9 |
| What runs where | `tanstack.com/start/latest/docs/framework/react/guide/execution-model` | react-start 1.170.3 |
| Server functions | `tanstack.com/start/latest/docs/framework/react/guide/server-functions` | react-start 1.170.3 |
| Setup | `tanstack.com/start/latest/docs/framework/react/build-from-scratch` | react-start 1.170.3 |

One difference: the setup page advises against `verbatimModuleSyntax`. We keep it, and the example builds and runs.

## How code looks: the owner's decisions

Decided on 27 December 2026.

| Question | Decision |
|---|---|
| Line length | 80 characters, Bun's default |
| Braces around short checks | Always. `jigo fix` adds them |
| Small helper components | In the same file, not exported, in a file of at most 200 lines |
| A route with one database call | Calls the repository directly. No service that only passes a call on |
| Name of a change | Thing first: `booking-cancel-mutation.ts`, `useBookingCancelMutation()` |

## Proof on the monorepo

A copy of the monorepo at `711d689`, with the API on Bun, moved to the new jigo. "Before" was measured one commit earlier, with the API on Node, on a busy machine:

| | Before | After |
|---|--:|--:|
| All checks | 12 to 35 s, one after another | 1.3 to 3.4 s, at the same time |
| API tests | 1.5 to 5.2 s | 0.1 to 0.3 s |
| Installed packages | 1,188 | 1,065 |

- **Checks and tests pass.** So do 15 browser tests: 5 for the TanStack Start example, 4 for LIFF, 5 for web, 1 for marketing. The mobile tests were not run.
- **Planted mistakes are caught.** The check found all seven, also one behind a "disable" comment and a rule override in `bunfig.toml`. More than 40 other planted mistakes run in jigo's own tests.
- **A real test suite runs without a network.** The API tests of repo-a ran on `bun test` inside the block: 1,729 of 1,746 pass, in 88 seconds. Bun words some errors differently, which explains most of the 17 failures. Its mocking library does not work on Bun without a stand-in.
- **`bun:sqlite` works in the database layer.** Its types come from `bun-types` in the app's `tsconfig.json`.
- **`jigo test` replaces the settings in the API's `test` script.** It sets `NODE_ENV=test`, which picks the in-memory database.
- **Not tested:** the shared workflows on GitHub, and a real project on a Mac.
