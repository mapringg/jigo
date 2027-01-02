# jigo

One strict setup for Bun projects: every check on, one declared layout, and tests that never see your real settings.

## Use it in a project

1. Add `@mapringg/jigo` and `bun-types`. The root `tsconfig.json` extends `@mapringg/jigo/tsconfig.json`, and each app and package extends the one for its kind.
2. Run `bunx jigo fix`. It writes what is [the same in every project](#the-same-in-every-project).
3. Write the settings your tests need in `test-settings.json`, such as `{ "DATABASE_URL": "postgres://127.0.0.1:5432/test" }`. `jigo test` uses only these, never your shell or a `.env` file, and does not start without this file. Run every jigo command from the root of the project. Every address must be on this machine, and a database name must contain "test", because a tunnel to production also looks local.
   Answer calls to outside services with `fake("GET https://api.test/users/:id", (request, { id }) => Response.json({ id }))` from `@mapringg/jigo/fake`. A call without a fake fails the run.
   Limits: the fake sees only `fetch`, not `Bun.fetch`, `node:http`, a database client, a worker, another program, or a redirect from a local server. A test can still read a `.env` file on purpose, and a Bun program that it starts with its own `env` can load one. A bare `bun test` in a subfolder also loads the `.env` file there, because Bun reads `bunfig.toml` only from the current folder.
4. Add `preload = ["@mapringg/jigo/sealed"]` under `[test]` in `bunfig.toml`, at the root and in the folder of each API. It stops a bare `bun test`, which would use your real settings.

## The same in every project

`jigo check` finds what differs, and `jigo fix` writes what is missing. It never replaces a script, a setting or a file that a project wrote itself:

- **Root scripts:** `app`, `check`, `fix` and `test`, and with end-to-end tests also `e2e` and `e2e:report`.
- **App scripts:** `dev`, `build`, `start`, `preview`, `prepare`, `e2e` and `e2e:report`, with the same command for the same kind of app. Any other script is `<area>:<verb>`, such as `db:migrate`. An app can put more steps before or after the standard command, joined with `&&`.
- **Settings of an API:** `dev` starts the server with `NODE_ENV=development bun --watch src/server.ts`, and `start` sets nothing, because production is the usual value. A second API names its own port in `src/env.ts`, with `PORT: serverEnv.PORT.prefault(4100)` after `...serverEnv`. The shell and `.env` can still name another port. `dev` may add only `SHUTDOWN_TIMEOUT_MS=1` before `bun` and `--no-clear-screen` after `--watch`. An API with a starter of its own, such as `src/commands/dev.ts`, writes `dev` as it needs, but without a port.
- **Package files:** `"private": true`, and `#/*` as the way to import. `jigo fix` also puts the keys in one order.
- **Settings:** `bunfig.toml`, `.gitignore`, `.vscode/` and `t3.json`. A project can add its own lines to the first two. Only a mobile app has a `.gitignore` of its own.
- **README.md:** the project's name, one sentence that says what it is, and this, with nothing after it:

  ````md
  ## Quick start

  ```sh
  mise install
  bun install
  bun run app up
  ```
  ````

- **Shared code:** `api-answer.ts`, `api-client.ts`, `api-door.ts`, `api-limits.ts`, `collection.ts`, `create-once.ts`, `errors.ts`, `json-only.ts`, `json.ts`, `keep-place.ts`, `liff-config.ts`, `log.ts`, `mongo.ts`, `never-kept.ts`, `open-redis.ts`, `other-sites.ts`, `outside.ts`, `own-address.ts`, `page-jumps.ts`, `page-person.ts`, `page-search.ts`, `person-check.ts`, `public-path.ts`, `public-web.ts`, `query-client.ts`, `random-token.ts`, `react-scan.ts`, `reads.ts`, `request-error.ts`, `request-log.ts`, `root-head.ts`, `safe-headers.ts`, `serve.ts`, `server-env.ts`, `settings-file.ts`, `signed-out.ts`, `start-guards.ts`, `stop.ts`, `storage.browser.ts`, `store.ts`, `stored-record-error.ts`, `test.fixture.ts`, `time-limit.ts`, `timer.ts`, `web-config.ts` and `web-port.ts` in `apps/<app>/src/lib`. jigo is not there when an app runs, so `jigo fix` writes a copy into each app that has or imports one. It replaces a changed copy, unlike the files above, and prints its name. The files are in [src/shared](src/shared).
- **How an app talks to its API:** `createApiClient` makes the one typed client, and `read(...)` turns every failure into a `RequestError`. Its `status` is missing when no answer came that can be read, so nobody knows if a change was saved. Its `answer` says what is missing: `"none"` if no answer came, also when the door had to say so with 502 or 504, `"partial"` if the answer stopped halfway, and `"unreadable"` if it is no data. It is undefined if the API or the door refused. Its `reason`, `issues`, `details`, `requestId` and `cause` can hold personal data, so a printed error leaves them out. Only JSON and plain text count as an answer, so a sign-in page is a failure. A read may take 15 seconds and a change 25. Name a slower address in `slower`, such as `{ "GET /api/exports/*": 60_000 }`. Write a space in such an address as `%20`. The browser never stores an answer that comes through this client, so Back can't show the last person's data from there. Once an answer starts, a download may go on for as long as bytes come. A change is never sent again, so it fails if the API answers it with a redirect.
- **The data on a screen:** `queryClientWith` makes the one cache. Data stays fresh for 30 seconds. Only a read is tried again, and only once. A save waits until the screen shows the new data, or until a read fails for the first time; the second try then runs by itself. A query that a list asks for in its `queryFn` counts as a part of that list. A save does not wait for a read that has no connection. If the next save stops the read to change the list by hand, as TanStack advises, the first save waits for the read that comes after it, or asks for one itself after at most 30 seconds. For this, make both saves with `useMutation`, and change the list in `onMutate`. If you change a list by hand outside a save while another save runs, a waiting save may read the list again and replace your change. With `throwOnError`, a refresh waits as TanStack does: also for the second try, and for as long as there is no connection. Return the refresh in `onSuccess`. In `onError`, write it with `void`, so the person hears of the refusal at once. A read that is still running when a save refreshes it starts anew, so an answer from before the save never reaches the screen. Don't call `cancelQueries` for that. A query that needs another one asks for it with `client.query(sessionQueryOptions())` in its `queryFn`, so the cache asks the API only once.
- **The door to the API:** `openDoor` in `lib/api/forward.ts` passes a request on to the API. Only the addresses, cookies and headers that you name get through, and no answer may be stored, except a picture for as long as the API says, and only by this person's browser. Let a cookie name end with `*` if its end changes each time, such as `sign_in_*`. An answer that comes in parts reaches the screen at once if the API sends `X-Accel-Buffering: no` and `no-transform`. It refuses a change that comes from another website, unless you name the address in `openToOtherSites`, such as a webhook. It also refuses an answer of the API that asks to send a change again (307 or 308). If an answer stops halfway, the door ends it when no bytes came for as long as `slower` or the usual limit allows, plus one second. An event stream has no such limit. A proxy in front of the app must keep `Host` or set `x-forwarded-host`. If that header has a list, any name in it counts as the app's own. It writes one warning for each name that it refuses. Of a refused address it writes only the parts that `allowed` names, and `*` for the others, because they can hold a person's name. It writes none for a header that every browser or Cloudflare sends. So if your API reads `user-agent`, `referer`, `accept-language` or `cf-connecting-ip`, name it in `headersToApi`.
- **TypeScript settings:** each app and package only extends `@mapringg/jigo/tsconfig.<kind>.json`, where the kind is `api`, `web` (also a LINE app), `mobile`, `website` or `package`. It may add `exclude` for a file or a folder in `src`, and `compilerOptions` that the files of jigo do not set. A list of `types` must keep the ones it replaces. `jigo fix` writes a missing file. If `typedRoutes` is on in the `app.json` of a phone app, `jigo fix` also writes the `include` that Expo adds when the app starts, so starting it changes nothing.
- **How a web app is built:** `vite.config.ts` is `export default webConfig({ ... })`, and `liffConfig({ ... })` in a LINE app. Give only what differs, such as `routeRules` or one more plugin. Install the packages that it imports, and `babel-plugin-react-compiler`. With `webConfig`, the app listens on `PORT`, or on 3000, and never picks another port by itself. An empty `PORT` counts as none, and a wrong one, such as `abc`, stops the start, also of the built app. Only a file that exists in `/assets`, and is not HTML, gets the header that lets browsers keep it for a year, unless a rule for `/assets`, or for an address in it, sets `cache-control` in `routeRules`. So give a file that you put there yourself, in `public/assets`, a new name when it changes. `liffConfig` leaves the port to Vite. It puts the same script into the page as `rootHead`, and writes the file `_headers`: each built file in `/assets` is kept for a year, and every other address sends `private, no-store`. It names at most 90 files, because some hosts read only 100 rules, so in a larger app the browser asks for the others each time. The host must read that file, as Railway does. Without that header, Back can show the last person's page for a moment before it is loaded anew. So don't write a `public/_headers` of your own.
- **How a web app starts:** the first `requestMiddleware` in `start.ts` is `refuseOtherSites()`, which refuses a change that comes from another website. `/api/*` is left to the door to the API. Name any other address with a check of its own in `haveOwnDoor`. Write it as the browser shows it, such as `/@you`, and a `%` as `%25`. The check reads the address in the same way as the router, so an app has no base path and no `rewrite`. When it is not sure, it checks. A proxy in front of the app must keep `Host` or set `x-forwarded-host`, also for this check. Without that, it refuses every change, also signing in, from a browser that sends no `Sec-Fetch-Site`, such as an old one or any browser over plain HTTP. The last adapter is `hideErrorDetails`, so the data that a page sends to the browser never holds the message of an error. To help a person report a failure, give the error a random ID as `digest`, write the same ID to the log, and show it on the error page. For a read, do both in `onError` of the `QueryCache`, before any `await`, because the error is sent right after that. The adapter passes on an ID of at most 64 letters, digits, `-` and `_`.
- **Protection headers:** `webConfig` sends `x-frame-options: DENY`, `x-content-type-options: nosniff` and `referrer-policy: strict-origin-when-cross-origin` with every answer of the built app: pages, redirects, errors, files and what the API answers. `liffConfig` writes them into each rule of `_headers`, for a host that applies only the first rule that fits. A host that joins all rules that fit sends a value twice for a file, such as `DENY, DENY`, and browsers read that as one. So write none of them yourself. If the answer of a route has a value of its own, that one stays, such as `no-referrer` on a page with a secret in its address. Two cases differ: a rule in `routeRules` wins over the route, and a page with `prerender` loses the headers of its route, so give that address its value in `routeRules`. An app that another site shows in a frame sends a `Content-Security-Policy` with `frame-ancestors` and that site's address, and browsers then ignore `x-frame-options`. A header that only your app needs goes into `routeRules`, under `"/**"`. It reaches every answer, except the 400 for an address that can't be read.
- **The root page:** `head: () => rootHead({ title, styles, icons, fonts })` writes the tags that every page needs. The page sends `"cache-control": "private, no-store"`, so no browser stores one person's page for the next. `webConfig` sends the same with every HTML answer of the built app, also for a page that fails and whatever `routeRules` says. It also does so for data, such as the answer of a server function, unless that sets `cache-control` itself. Chrome can still keep such a page in memory and show it again with Back. So `rootHead` puts a small script into each page, which changes a cookie of its own when the page is left, also before the app runs. Chrome then drops the page, and Back loads it anew. The script also keeps the browser from putting typed text back into a form, so a reload empties the form too. It can't do that for a field in a frame, or for a custom element that saves its own value. If the app sends a `Content-Security-Policy`, let it allow this script, such as with a nonce, or nothing of this works. If the page needs one more script, keep the `scripts` that `rootHead` returns. Delete the session cookie at sign-out and set a new one at each sign-in all the same: it protects a page whose `head` failed, and a browser without JavaScript.
- **Fonts:** install each font from `@fontsource-variable` or `@fontsource`. A page never asks Google for one.
- **Class names:** `cn` from `#/lib/cn.ts`, in each app and in `packages/ui`, joins class names, and a later one replaces an earlier one that clashes. `jigo fix` writes that file with the style names that the app's `globals.css` and its imports declare in `@theme` and `@utility`. In `packages/ui`, it knows the names of every app that shows a shared component. Run it again after you add a name; until then, `jigo check` fails. The app needs `clsx` and `tailwind-merge`.
- **No AGENTS.md or CLAUDE.md:** turn each fact into a check, a clear name in the code, or a line in the skill it belongs to.
- **Skills:** each `SKILL.md` has at most 4000 bytes, with links in `.codex/skills` and `.gemini/skills` to each skill in `.claude/skills`. A project's `verify` skill may have two more pages: `deploy.md` and `evals.md`.
- **jigo:** the installed version is the one in `bun.lock`.

## Launcher

`bun run app up`, `status`, `doctor` and `down` start, show, check and stop the app on made-up data. `down` also stops a service whose first process was killed, as long as a process that `up` saw in it still runs. It never stops a process that it cannot prove to be its own. `runApp` from `@mapringg/jigo/e2e/app` does all four, so a project writes only what it starts. An app gets only basics from the shell, such as `PATH` and `HOME`. Its service names every other setting in `env` or `inherit`. Bun and `loadSettingsFile` read no `.env` in such a run. A tool that reads the file by itself, such as Vite or Next, still does, so name each setting that must not come from there in `env`. Astro reports nothing about a build that the launcher starts.

A service is one of these:

- **An app:** `{ command, build, dev }`. `up` runs `build` and then `command`, so tests meet what users get. `up --dev` runs `dev` instead, which is faster and follows your edits. A service without `dev` is built as usual.
- **A fake outside service:** `{ answers: file }`. The file exports `answers = { "POST /users/:id": (request, { id }) => Response.json({ id }) }`. The first match answers, so write `/users/me` before `/users/:id`. Any other request gets 501 and a line in the log.
- **A door to your own API, for browser tests:** `apiDoor: ({ at }) => ({ answers: API_DOOR, env: { API_URL: at("api") } })`, with `API_DOOR` from `@mapringg/jigo/e2e/app`. Give it a port, and give the web server `API_URL: at("apiDoor")`. It passes everything on, except a read that a test answers itself with `answerApi`.
- **The signed-in address:** `{ signedIn: file, target: at("web") }`. The file exports `signedIn = { signIn, signOut: "POST /signout" }`, and `signIn` returns `{ cookies }` or `{ token }`. Every request through this address is signed in, again when the session has ended, and the address of `signOut` is refused for every method and in every spelling. Only a sign-out with `DELETE` leaves the other methods open, because they read or start the session. A request that gets 401 is sent once more with a new session. A write that is sent to the sign-in page is not. A test of signing out opens `/__proxy/sign-in` there: it gets a session of its own at the real address of the app. This needs a sign-in with cookies. After a test changes what the account may do, a request to `/__proxy/new-session` gives the signed-in address a new session: `await request.get("/__proxy/new-session")`.

Two options are for the data and for many workers:

- **Copies:** with `copies: ["api", "web", "signedIn"]`, `up --copies=4` starts these four times, each with its own ports, `run.copy` and data, so four test workers do not meet each other. The apps are built once, with the settings of the first copy: an app must read the address of another service when it starts, not while it is built.
- **Data:** `prepare` makes the data before the first service starts, and `cleanup` removes it. Both run once for each copy.

All options are in [testing/app-types.ts](testing/app-types.ts). Tests that run on Node, such as those of a mobile app, get the same code as JavaScript.

## Apps

jigo knows an app by what it is built with, not by its name. The `dependencies` in `apps/<app>/package.json` name exactly one of these: `hono` for an API, `expo` for a mobile app, `astro` for a website, and `@tanstack/react-router` or `@tanstack/react-start` for a web app. Any of the other three may also name `hono`, for its client. A website also needs `@astrojs/check` and `typescript`, which check the types in its `.astro` files.

## Pages of a web app

A page file says only what belongs to its address. Each part of the address is a folder, and a layout is `route.tsx` in the folder that it holds. A value in the address has the same name as in the code, such as `audience/$templateId.tsx`.

```tsx
export const Route = createFileRoute("/_app/notes/")({
  validateSearch: pageSearch({ q: z.string() }),
  loaderDeps: ({ search }) => ({ q: search.q }),
  loader: ({ context, deps }) =>
    startReads(context.queryClient, notesQueryOptions(deps)),
  head: pageHead("Notes"),
  pendingComponent: NoteListSkeleton,
  component: NoteList,
});
```

- **Reads:** `startReads` starts every read at once and waits for none, so the frame of the page shows first. A part reads its data with `useRead(<name>QueryOptions())`. If a read that may be asked again still fails on the server after its second try, the browser starts it anew, so no page needs an error boundary of its own for that. Let a failure through, and never put an `Error` of your own in its place, because the browser then can't start the read anew. A read that catches it and gives back `null` stays without its value. A part that shows the failure itself must not do so on the server when the error has `mayRepeat`: call `use(browser("why"))` there, with `browser` from `react-dom`, inside a `<Suspense>`. Otherwise the browser draws something else than the server sent, and React reports error 418. Error 419 is normal: React reports it once for each part that failed on the server and is drawn in the browser. If a list can fail or load on its own, put it in `index.tsx` and what stays on the screen, such as a form, in `route.tsx`. The `client` that a `queryFn` gets is a stand-in for the query client, not the client itself. So never compare it, and never use it as the key of a `WeakMap` or `WeakSet`: use `client.getQueryCache()` for that.
- **When a page has failed:** the button "Try again" of an error page calls `globalThis.location.reload()`. Everything is read anew, so no wrong answer and no data of another person stays in memory. A part with an error boundary of its own uses `useQueryErrorResetBoundary`, so the rest of the page stays.
- **Values in the address:** `pageSearch` leaves out a value that is wrong. A name that is in the address once also counts as a list of one. A name that the page did not ask for stays in the address, so name each value in `loaderDeps`. The values are plain text, such as `?q=1`, so use `z.coerce.number()` for a number.
- **Titles:** write `pageHead` once in `lib/page-head.ts`: `` (title: string) => () => ({ meta: [{ title: `${title} | Notes` }] }) ``, with the name of the product. For an address that no page has, `routes/$.tsx` gives the title: `beforeLoad: () => notFound({ throw: true })`, `head: pageHead("Not found")` and `notFoundComponent`. The answer is still a 404. A read that finds nothing throws `notFound({ throw: true })`, with a `routeId` if a layout above the page shows it. The status is then 200, unless the loader waits for the read. Give it no `data` and no `headers`: they can reach the browser. Never throw a `redirect` in a read: use `beforeLoad`, or `leaveWhenSignedOut` for a session that has ended. If the title is a name that comes from a read, keep a general title in the route, and draw `<title>{pageTitle(note.name)}</title>` in the part that calls `useRead`. Write `pageTitle` in `lib/page-head.ts` too: it adds the name of the product, and `pageHead` uses it. Give `<title>` one string, because React leaves the tab empty for `{first} {last}`. The tab shows the general title until the read ends, and never the name of the last page. Draw it in a part of the page itself, only once. A layout that stays while its child pages have titles of their own would lose the name when the person goes from one child page to another. A title also stays in the browser's history, so keep a private name, such as a patient's, out of it.
- **The place on the page:** `router.tsx` calls `keepPlace(router)`. After a reload or Back, it goes to the place where the person was as soon as the lists are there. A page may open at a place of its own, such as the current hour. After a reload or Back, the place where the person was wins, but a person at the end of a chat comes to its new end if the page goes there itself, without a smooth scroll. It also waits for the mark of an address such as `/notes#7`. It stops when the person scrolls, touches, clicks or types, but not for a shortcut such as F5. Once the page has started, it also stops when something else moves the page. It ends after ten seconds. A page that opens at a place of its own must do that in a box of its own: the router moves the window, and a box with `data-page-box`, to the top. A new page opens at its top, also when pages scroll in a box. For that, `router.tsx` gives `createRouter` the line `defaultRemountDeps: ({ params }) => params`, so a page for another id starts fresh. If one box holds every page, give it `data-page-box`.
- **When a session has ended:** `router.tsx` calls `leaveWhenSignedOut(queryClient, { signInAddress, person: personInPage })`. A 401 then loads the sign-in page in full, so nothing of the last person is shown. Data stays on the screen until `signInAddress` answers. A person is sent there at most three times in five minutes, so nobody goes round in circles. After that they see the error page, so give it a link to the sign-in page. The times are counted in `sessionStorage`, or in a cookie if the browser refuses that. The door never passes that cookie on. If it refuses both, no sign-in can work and nobody is sent. When the page can't be left, when the person stops it, or when the sign-in page takes longer than 10 seconds, the page shows its error and no data that it had read. If a listener of the app on the query cache throws, so that old data can't be taken off the screen, the page stays blank instead. The page is blank from the moment it leaves until the sign-in page shows. Meanwhile no "Leave site?" question of the app is asked, so unsaved text is lost. If the page stays, its questions work again. A page that comes back from the browser's memory, such as with the Back button, is loaded anew, so text in a form is lost. If the person stops that load, the page stays blank until they load it again. Until then `fetch` sends nothing, so no save that uses it goes out as the next person. `XMLHttpRequest`, `sendBeacon`, a WebSocket and code that kept its own `fetch` can still send. If the page doesn't send `"private, no-store"`, the browser can still show its last picture for a moment. The page can't hide what is kept elsewhere: `initialData`, the answer of a save, or text in a form. If one person's page stays open and another person signs in in a second tab, the first tab still shows its data until it hears of that person or asks the API again. Use `forget` to delete what the browser keeps about the person. If our own API answers 401 to a request outside TanStack Query, such as a chat stream, call `reportSignedOut()` where the app sends that request. The page then leaves in the same way. Write `void reportSignedOut()` there: with `await`, the request would hang. A screen that checks the session can use `await reportSignedOut()` and then offer "Try again". It ends when the page shows its error: at once if it can't be left, or after 10 seconds if the sign-in page is slow. It never ends if the page leaves before that. While it waits in `startTransition` or `useActionState`, React holds back other changes of the screen, so do that only under a screen that covers the whole page. Ask `isSignedOut(error)` anywhere else.
- **After a log-out:** the app calls `tellLoggedOut()`, so that every other open tab leaves at once too. Those tabs don't ask the API first, so they leave also while it is down, if `signInAddress` and the sign-in page don't need it. A log-out doesn't count towards the three departures in five minutes. The tab that makes the call doesn't leave by itself. A page without a person's code, or with `person: null`, stays until its next read that the API answers. Without the call, all of them do.

  ```ts
  await endSession();
  tellLoggedOut();
  await reportSignedOut();
  ```

  Call it only after the API has confirmed the end of the session, and then at once: a late call also sends away a tab in which the person has signed in again, and text typed there is lost. If the log-out fails, the other tabs stay. If the tab closes before the log-out is answered, nobody tells the other tabs. Don't call it when a session has run out by itself: text in the other tabs would be lost, though the same person may sign in again and go on. And if the sign-in page sends the person straight back, the page would go round in circles without end. A log-out that ends the session only on another site can't use it, because the page has left by then.
- **When someone else signs in in another tab:** a page is drawn for one person, and says so in its HTML with a code of their IDs. `createApiFetch` sends the code with each change to the page's own address. If the session now belongs to someone else, the API refuses with `forbidden` and saves nothing, and the start page opens for the person who is signed in. Text in a form is then lost. The page also refuses a read that belongs to someone else, before anything of it is drawn. So in the browser, read the session through `createApiFetch` too, not through a server function. Other open tabs read their active lists again, and follow by themselves. A new sign-in of the same person changes nothing. After three such loads in five minutes, or if one takes longer than 20 seconds, the page shows an error with status 401 and no data, so the app offers "Sign in" and "Try again", as for a session that has ended. If the app then says that the session has ended, let it ask `isOtherPerson(error)` first, and say "Couldn't check your sign-in" instead.
  - **The API:** `authenticate` calls `checkPerson(c, accountId, userId)` as soon as it knows the session, but only for a route that needs one. Otherwise it can refuse a sign-in. The answer about the session holds `person: personCode(accountId, userId)`, with the same IDs in the same order.
  - **The page:** the root route reads the session on the web server, and returns the code from `beforeLoad`. It is the root, because a person can go on by a link from every page, also from "Not found". If the web server reads the session anyway, use the same read. `router.tsx` gives `leaveWhenSignedOut` the line `person: personInPage`. An app without sign-in writes `person: null`.

    ```tsx
    beforeLoad: async ({ location }) => ({
      person:
        location.pathname === "/signin" ? undefined : await personOfSession(),
    }),
    head: ({ match }) =>
      rootHead({ title, styles, icons, meta: personMeta(match.context.person) }),
    ```

    ```ts
    export const personOfSession = createIsomorphicFn()
      .server(async () => {
        if (!hasSession()) {
          return undefined;
        }
        try {
          const { person } = await read(
            apiClient().api.sessions.current.$get(),
          );
          return person;
        } catch (error) {
          if (isSignedOut(error)) {
            return undefined;
          }
          log.error("the session could not be read", { error });
          throw error;
        }
      })
      .client(() => undefined);
    ```

    `hasSession()` looks for the session's cookie, and `apiClient()` sends that cookie to the API: without it, no page gets a code. If the read fails or takes too long, let the error go on: the person sees the error page of the root route, with "Try again", because without the session the page can't show data in a safe way. The page waits for this answer, at most the usual 15 seconds for a read. An app may wait for less, with `within`. The sign-in page skips this read, so that a person whose session can't be read may still sign in anew. Give each link from such a page into the app `reloadDocument`, or the next page has no code either and loads twice. In the browser there is nothing to read: a page takes its person once, from the HTML that it came with. So load a page in full after a sign-in.
  - **A page without a code:** nobody was signed in when it was drawn, or the root route skipped the read, as for the sign-in page, or a log-out page that must open while the API is down. As soon as an answer names a person, the page loads anew and shows nothing of that answer. `forget` runs before that, also for the same person. So a page that skips the read must ask the API for nothing that needs a session, or it loads anew three times and then shows the error. Two things are not checked: a read with a `cache` value of its own, and what the web server has already drawn into the HTML. No type error tells you that the root route forgot the code, so test one save in the browser.
  - **Build once:** the root route imports the file with `personOfSession`. If that file also holds code for the web server only, put `createServerOnlyFn` around it, or the build stops. Development and `jigo check` don't show it.
  - **Unfinished work:** put the person's code into the key of unfinished work that the app keeps in `sessionStorage` or `localStorage`. Read the code once, when the app starts, because the tag leaves the page after the first click on a link. Without a code, keep and offer nothing.
  - **The sentence:** after such a load, `wasLoadedForOtherPerson()` is true once. Call it in an effect and say so, such as "This page was loaded again. Unsaved text was not kept." Don't write that someone else signed in: the same person sees it too if their page had no code.
  - **What the API refuses:** a change without a code, if the browser says in `sec-fetch-mode` that a page's own code sent it. So send every change through `createApiFetch`, not with a plain `fetch` or `sendBeacon`. A page that was open before the release with this check can't save until it is loaded again. A program with its own Bearer key, a form that the browser sends itself, and a page on plain `http` other than `localhost` are not checked. Node's `fetch` sends `sec-fetch-mode` too, but Bun's doesn't. The door must not add a Bearer key of its own to the requests of people.
  - **Release:** the API first, then the web app. To go back, do it the other way round. If your door already passes `sec-fetch-mode` on, release both together at a quiet time, and ask people to load open tabs again. If that isn't possible, first let the API's session answer give `person`, then release the web app, and add `checkPerson` last.
  - **Files:** let the browser store a picture only if its address is different for each person, or if everyone may see it. An API that hands out a file on another host answers with the address as data, and the page then reads that address. After a redirect, the page can't tell whose file it is.
  - **Headers:** in a middleware, set a header after `next()`, and only if the route has none. `checkPerson` needs this: once it has run, a header that a middleware sets before `next()`, such as `cache-control`, wins over the one of a route that returns its own `Response`, or that gives it as an argument, as in `c.json(data, 200, headers)`. Only a route that calls `c.header()` still wins.
- **Saving:** a hook in `data/` takes nothing, and gets every value when it saves. Name the save, as in `const { mutateAsync: addNote } = useAddNoteMutation()`, and show the message where the person pressed the button. To write a list by hand, use `setQueryData` in a callback of the save, such as `onSuccess`, and refresh the list there. After an `await` of `addNote`, the session may have ended, and a write could bring back data that the page has hidden.
- **Shared values:** `createStore(initial)` keeps a value that several parts of the screen use. A part reads it with `sidebar.useValue()`. It cannot be set on a server, which serves everyone at once.

## Commands and scripts

- `apps/<app>/src/commands/<name>.ts` holds what a person or a job starts, such as `bun src/commands/migrate.ts`. A command exports nothing. It reads its own settings, and its input with `parseArgs` from `node:util`. To report wrong input, it throws an `Error`.
- `scripts/` at the root holds what belongs to no single app.
- Both, and the launcher, are TypeScript, so the strictest checks cover them. They have no first line such as `#!/usr/bin/env bun`: start them with `bun`.

## End-to-end tests

An app with tests in `e2e/` lists `@mapringg/jigo` and `@e2e-dev/html-reporter` in its own `devDependencies`. Its `e2e.config.ts` says only what is special to it:

```ts
import { e2eConfig } from "@mapringg/jigo/e2e/config";
import { web } from "@mapringg/jigo/e2e/web";

export default e2eConfig({ engine: web() });
```

It starts the app with `bun run app up <app>` and opens its `signedIn` address. `up`, `origin`, `home` and `services` change that. For a website, `website: {}` builds it and opens the build. `app` replaces all of it. When the test run ends, the app is stopped too, also after Ctrl-C or when the run is killed. That can take some seconds, so a new run may say in that time that the launcher is already up.

Tests take `test` from `@mapringg/jigo/e2e/browser`:

```ts
test("adds a note", async ({ allowWrites, app, screen }) => {
  allowWrites("POST /api/notes", "DELETE /api/notes/:id");
```

- **`allowWrites`** names each `POST`, `PUT`, `PATCH` and `DELETE` that the page may send. Any other is stopped and fails the test. A write from a shared worker, or one that a page sends while it closes, is not seen. It takes a path on this computer, without an address. Requests that the test sends itself, and a redirect that the server gives to a planned write, are not checked.
- **No page leaves this computer.** The browser reaches `localhost`, `*.localhost`, `127.0.0.1` and `[::1]` only. A request to any other address, from any tab, frame or worker, is stopped and fails the test, which names its host. What a page sends as the test ends is stopped too, but may only show in the log. Keep fonts, pictures and scripts in the app, or answer the address in the test with `browser.route`. A route does not see where a server's redirect leads: set a local address for that in the launcher. There is no exception, and calls with WebRTC do not exist. It works with Bun and the Chromium that `web()` starts; with any other browser no test runs. With a visible window (`--headed`), a page that moves to an address the test answers may still count as asking outside.
- **The browser has the name of a normal Chrome**, not `HeadlessChrome`. TanStack Start takes that one for a search engine, and sends it the page only when it is complete. So tests see placeholders and a page that arrives in parts, as a person does. `web({ userAgent })` gives another name.
- **`answerApi("GET /api/notes/:id", (request, pass) => new Response(null, { status: 503 }))`** answers a read of your own API, also one that the web server sends, which `browser.route` can't reach. To answer late, wait before you return `pass()`, which gives the real answer. The newest answer for an address counts, and all end with the test. They hold for everyone who uses this copy of the app. With `copies`, override the fixture `apiDoor` once with the address of the test's own copy.
- **`openKeptPage(origin)`** opens a page in a second browser that keeps pages in memory, as a person's browser does and the test browser does not. Use it to prove what Back shows after a sign-out, or to the next person. It gives a page of Playwright. `html[data-kept=true]` says that the page came back from memory, and `false` that it was loaded, so first prove once that this browser keeps pages. No page of a web or LINE app is ever kept, so use a file of the app: open `/favicon.svg` with `page.goto`, then a page, and call `await pressBack(page, { to: "/favicon.svg", kept: true })`. Playwright's own `goBack` and `waitForURL` never notice a page that comes back from memory. `pressBack` is for Back to another document, not for a step inside a single-page app. `allowWrites` and the block on outside addresses hold there too. Every WebSocket is closed at once, because a page with an open one is never kept. It has no window, also with `--headed`. It needs the full Chromium: `bun x --no-install e2e-web install chromium`.
- **`waitUntilStill(browser)`** waits until nothing on the page moves. Use it after a scroll or an opening menu, before you measure or press. It does not look inside an SVG drawing, because many never stop: for a chart, wait for its last text or number. Never wait for a fixed time.
- **`launcherStatus(schema)`** from `@mapringg/jigo/e2e/launcher` gives the addresses of the running app. It finds the launcher itself.

## Health checks

Every API answers these in `app.ts`, before `.use(authenticate)`, so they need no sign-in and look up no session. Test them in `routes/health.test.ts`, which needs no route file.

- `GET /health` says that the app runs. It answers 200 with `{"status":"ok"}` at once and checks nothing else, so a slow database never restarts the app.
- `GET /ready` is optional and says that the app can work. It checks what the app cannot work without, usually the database, and answers the same, or an empty 503. The check returns `false` when it fails: an error that it throws goes to the app's error handler, which usually answers 500.

```ts
.get("/health", factory.defineHandler(() => ({ status: "ok" })))
.get(
  "/ready",
  factory.defineHandler(async (c) =>
    (await databaseAnswers()) ? { status: "ok" } : c.body(null, 503),
  ),
)
```

## Database code

- `repositories/<resource>.ts` holds every read and write.
- `tables/<name>.ts` describes one table or collection: its fields, its name and its indexes.
- `lib/database.ts` opens the database and has `isDuplicateKey(error)`. `open-database.ts`, `migrate-database.ts`, `open-redis.ts` and `containers.ts`, which starts a local one, may also open one.
- A command in `commands/` may call a service or a repository. A test helper, `lib/*.fixture.ts`, may also call one. From `services/`, it may import only `jobs.ts` and `*-job.ts`, to start a job in a test.
- A field whose form nobody can know has a name that says so: `const uncheckedPayload = z.unknown()`. Check it where it is read, and write `uncheckedPayload.optional()` if it can be absent.

The server calls `openDatabase()` when it starts. It returns the database and `close`, and the server calls `close()` last when it stops. For MongoDB, `jigo fix` writes `lib/mongo.ts`:

```ts
const mongo = defineDatabase({
  url: () => env.MONGODB_URI,
  connectTimeoutMS: 5000,
  serverSelectionTimeoutMS: 5000,
  waitQueueTimeoutMS: 10_000,
  socketTimeoutMS: 30_000,
});
export const openDatabase = mongo.open;
export const appDatabase = mongo.database;
```

- All four limits are required. `socketTimeoutMS: 0` means no limit. The limit for a query is `QUERY_LIMIT`, below.
- `openDatabase()` checks the form of the address, and that the name has no dot. So a server with a wrong or missing address, or such a name, stops at the start. The error never shows the address, because it can hold a password. With `optional: true`, the server starts, and only the queries of that database fail.
- The first query connects. To connect before the server listens, call `await mongo.client().connect()`.
- If the first connection fails, the next query tries again. So always ask for `appDatabase()` and never keep what it returns.
- `name: () => env.MONGODB_NAME` chooses the database, if the address does not. Other options of the driver may follow.
- A test calls `openDatabase()` too, after it sets the address, or the database throws.

With Postgres, `openDatabase(url)` in `lib/open-database.ts` gives `new SQL` a `connectionTimeout`, and in `connection` a `statement_timeout` and an `idle_in_transaction_session_timeout`. A client for one task, with `max: 1`, needs none. Bun has no limit for a server that stops answering.

With MongoDB, `lib/database.ts` also exports `appDatabase()` and `QUERY_LIMIT`, such as `{ maxTimeMS: 25_000 }`, or `{}` for no limit. `jigo fix` writes `lib/collection.ts`, which uses both:

```ts
export const notes = defineCollection("notes", noteSchema, {
  indexes: [{ key: { ownerId: 1 }, name: "owner" }],
});
```

- The name can be a function, for a name that is chosen when it is used.
- `database` beside `indexes` names another database. For one that is handed in at run time, export a function: `(database: () => Db) => defineCollection(...)`. It takes `Db` from `#/lib/database.ts` and needs `indexesOnDemand: true`, or each call adds its indexes to `buildAllIndexes()` again.
- `buildAllIndexes()` makes all indexes in the background, and logs a failure. It leaves out a collection with `indexesOnDemand: true`.
- `notes.buildIndexes()` makes those of one collection, exactly as written, and throws. `{ maxTimeMS: 5000 }` limits the time for each index.
- `notes()` writes. `notes.findOne()` throws for a broken record, and `nullIfBroken(notes.findOne(...))` gives `null`. `findReadable()` leaves it out. A read logs one line, with the number of broken records and the first ID. The error has the `id` as it is stored, and `fields`.
- `notes.findPage(where, { limit, cursor, sort })` gives at most `limit` records, and in `next` the cursor of the last one. A record with a broken cursor is left out and logged, like a broken record. `limit` is a whole number above 0. End `sort` with `_id`, and put `_id` in the cursor too, so records with equal values are not repeated or missed. It takes no `skip`, `batchSize` or `singleBatch`.
- `notes.only(shape)` reads only the fields of that shape. `notes.only(shape, projection)` names another part, such as `{ replies: { $elemMatch: { ownerId } } }`. The options of a read cannot change it.

Changing the name or an option of an index that exists can make MongoDB refuse it.

## API tests

What an app calls is tested on the screen, in `apps/<app>/e2e/`, so its route has no API test. An API test is for what no app calls, such as LINE messages, background jobs, MCP tools and health. Tests that protect a person's data stand in `routes/privacy.test.ts`, also for a route that an app calls. That file needs no route file.

`jigo fix` writes `lib/test.fixture.ts`. Its `test` gives every API test the same helpers, and puts back what they changed after all other clean-ups:

- `clock(at)` sets the time. Each test starts at `now`, which is `2026-01-01T00:00:00Z`.
- `stubEnv({ NAME: value })` changes settings in `env`, and `undefined` removes one that may be absent. A fixture with `{ scope: "file" }` takes `stubEnvForFile` instead, which lasts until the file ends. If both change a setting, the test has its own value. For a program that the test starts, use `vi.stubEnv` in a fixture.
- `recordErrors()` and `recordLog()` give a list with each line that the API writes from then on.

Add what is special to the app in `lib/app.fixture.ts`, and take `test` from there:

```ts
import { test as base } from "#/lib/test.fixture.ts";

async function signIn(name: string) {
  return clientOf(await tokenOf(name));
}

export const test = base.extend<{ now: string; signIn: typeof signIn }>({
  now: "2026-06-15T03:00:00Z",
  signIn: async ({ clock: _set }, provide) => provide(signIn),
});
```

```ts
test("refuses a late order", async ({ signIn, clock }) => {
  const ada = await signIn("ada");
  clock("2026-06-15T17:00:00Z");
  expect(await ada.order()).toBe("closed");
});
```

To hold another timer too, call `vi.useFakeTimers({ toFake: ["Date", "setTimeout"] })`. It is still held while the test cleans up, so a clean-up that waits for a timer calls `vi.useRealTimers()` first, such as right after `await provide(...)` in a fixture.

`signIn(person)` gives back a client for that person. If an app signs in two kinds of people, call the second one `signInAdmin`, for example. A test file never imports these helpers; a helper file may.

## Outside services and Redis

- **A service we know:** `askOutside(url, { timeoutMs, json, ... })` from `#/lib/outside.ts`, only in `repositories/<service>.ts`. It fails as `fetch` does, so a repository decides what to try again. A redirect is refused, unless you write `redirect: "follow"`: a followed one can take your own key header to another website. `outsideError(error)` makes a failure into `upstream_timeout` or `upstream_error`, and `readOutside(schema, response)` reads and checks the answer. Both need `upstream_timeout` (504) and `upstream_error` (502) in the app's `lib/error-codes.ts`.
- **An address from a person or another website:** `askPublic(url, { headers, signal, maxBytes }, read)` from `#/lib/public-web.ts`, also only in `repositories/`. Make its `signal` with `timeLimit(ms)` from `#/lib/time-limit.ts`, which follows the fake timers of a test. `AbortSignal.timeout` does not when `vi` comes from `vitest`. `askOutside` uses the same one. It checks the address of the first call and of each redirect, and never uses a proxy. An answer has at most 1 MB, unless you give another `maxBytes`. When a redirect goes to another website, only harmless headers go along, such as `accept` and `user-agent`.
- **Redis:** `openRedis({ name, host, port, password, keyPrefix, timeoutMs })` from `#/lib/open-redis.ts` gives `run((redis) => redis.get(key))`. A command fails `timeoutMs` after it is sent. When the connection breaks, new commands wait for it to come back, together at most 250 ms and never longer than `timeoutMs`. After that they fail at once, until Redis is back. A command is never sent again. A command that already reached Redis can still have run. When an answer is due and nothing at all arrives for twice `timeoutMs`, the connection is closed and opened again. An idle one stays open. A command that waits, such as `BLPOP`, also ends at `timeoutMs`, so give it its own `openRedis` with a longer time.
- **Something to make once:** `createOnce(create)` from `#/lib/create-once.ts` keeps the result, and forgets a failure.
- **A secret or short ID:** `randomToken(bytes)` from `#/lib/random-token.ts`. Any other new ID is `crypto.randomUUID()`.

## GitHub

`.github/workflows/ci.yml` calls `mapringg/jigo/.github/workflows/check.yml@<commit of the release>` for pull requests and pushes. A company with its own runner adds `with: { runner: <its label> }`. It also runs every `build` script, so a project needs no build job of its own. `with: { after-build: <command> }` checks what was built.

`.github/workflows/audit.yml` holds only this. It looks for known security faults every Monday at 08:00 Thai time, because Dependabot has no security updates for Bun. Dependabot still sends its weekly version updates.

```yaml
name: Audit
on:
  schedule:
    - cron: "0 1 * * 1"
  workflow_dispatch:
permissions:
  contents: read
jobs:
  audit:
    uses: mapringg/jigo/.github/workflows/audit.yml@<commit of the release>
```

A company with its own runner adds `with: { runner: <its label> }` here too.

`.github/dependabot.yml` lists `package-ecosystem: bun` and `package-ecosystem: github-actions`, both for `directory: /`.

## Repair and upgrade

`jigo fix` repairs what a tool can repair. The layout is in [src/layout.ts](src/layout.ts), the small habits of screens in [src/screen.ts](src/screen.ts), those of an API in [src/api.ts](src/api.ts), and what is the same everywhere in [src/same.ts](src/same.ts).

Before you add a rule to jigo, check Oxlint's built-in rules and use one if it covers the case. Name a new rule with one word, such as `comment`.

One release of jigo fits one exact version of Bun, so raise both together, run `jigo fix`, and repair what is left.

## Evals

An eval asks an AI feature real questions and costs money, so it starts only with `--spend`. Check the answers in `node_modules/.evals/`, then approve them with `--approve <results file>`. The options are in [testing/evals-types.ts](testing/evals-types.ts).
