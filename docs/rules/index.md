# jigo rules

Each rule links to a page with why it exists, a ❌ bad example and a ✅ good example.
The examples are also the rule's tests. See [off.md](off.md) for the built-in rules that stay off.
[guardrails.md](guardrails.md) covers the Ratchet checks `jigo rules` ships, what turns each on and the ids it retired.

## typescript layer, in every repo with package.json

- [`jigo/no-chained-assertions`](no-chained-assertions.md): Chaining `as unknown as T` silences the type checker instead of checking the value.
- [`jigo/no-comments`](no-comments.md): Comments drift from the code; names and AGENTS.md carry what lasts.
- [`jigo/no-cross-feature-imports`](no-cross-feature-imports.md): Features that import each other tangle; routes are where features meet.
- [`jigo/no-direct-ai`](no-direct-ai.md): One AI module keeps model choice, keys and limits in a single place.
- [`jigo/no-direct-console`](no-direct-console.md): One log module keeps log levels and structure the same across the app.
- [`jigo/no-direct-intl`](no-direct-intl.md): One format module keeps dates and numbers in the same locale and time zone.
- [`jigo/no-direct-json`](no-direct-json.md): One JSON module parses with a schema, so bad input fails where it enters.
- [`jigo/no-direct-timers`](no-direct-timers.md): One timer module lets tests control time and keeps cleanup in one place.
- [`jigo/no-expect-poll`](no-expect-poll.md): Polling hides slow or racy code; awaiting the real event keeps tests fast and exact.
- [`jigo/no-features-in-shared`](no-features-in-shared.md): Shared code that imports a feature drags that feature into every page that uses it.
- [`jigo/no-import-meta-env`](no-import-meta-env.md): One env module validates every variable once, so a missing one fails at startup.
- [`jigo/no-impure-tests`](no-impure-tests.md): Tests that read the clock or mock modules pass or fail by chance, not by the code.
- [`jigo/no-joined-set-cookie`](no-joined-set-cookie.md): headers.get('set-cookie') joins every cookie into one header, which browsers cannot split.
- [`jigo/no-loosened-rules`](no-loosened-rules.md): Design system rules loosened per repo let colours and spacing drift from the theme.
- [`jigo/no-process-env`](no-process-env.md): One env module validates every variable once, so a missing one fails at startup.
- [`jigo/no-return-types`](no-return-types.md): Inferred return types stay in step with the code; written ones go stale.
- [`jigo/no-snapshots`](no-snapshots.md): A snapshot passes whatever the code printed when it was taken, so it guards no behavior.
- [`jigo/no-stray-files`](no-stray-files.md): Files in known places let people and agents find code without searching.
- [`jigo/no-test-sleep`](no-test-sleep.md): A test that sleeps is slow when the wait is long and flaky when it is short.
- [`jigo/no-test-timeout`](no-test-timeout.md): A raised timeout hides a slow test; making it fast keeps the suite quick.
- [`jigo/no-typeof`](no-typeof.md): Parsing at the boundary checks a value once; typeof checks scatter the same doubt everywhere.
- [`jigo/no-unawaited-navigation`](no-unawaited-navigation.md): Reading the URL once races the navigation; a waiting assertion retries until it lands.
- [`jigo/no-unstructured-docs`](no-unstructured-docs.md): Short, sectioned AGENTS.md files give agents rules they can follow and check.
- [`jigo/no-utc-day-slice`](no-utc-day-slice.md): A day sliced from an ISO string is the UTC day, which is wrong near midnight in the app's time zone.
- [`jigo/no-wait-for`](no-wait-for.md): waitFor retries until a guess passes; findBy queries wait for the element itself.

## web layer, when React or Next is a dependency

- [`jigo/async-parent-children`](async-parent-children.md): An async parent can delay its children while it waits for data.
- [`jigo/no-action-as-prop`](no-action-as-prop.md): Client components import actions directly so server parents have fewer props to pass.
- [`jigo/no-alias-skeleton`](no-alias-skeleton.md): Rendering the existing skeleton directly keeps the loading layout in one place.
- [`jigo/no-astro-env`](no-astro-env.md): Reading env vars in one module validates them once and keeps them typed.
- [`jigo/no-async-pages`](no-async-pages.md): Synchronous pages stream each section on its own instead of blocking the whole route.
- [`jigo/no-client-refresh`](no-client-refresh.md): Refreshing from the client refetches everything; the action should update only its cache.
- [`jigo/no-client-server-import`](no-client-server-import.md): Client code receives server data through props so server modules stay out of the browser.
- [`jigo/no-controlled-inputs`](no-controlled-inputs.md): A controlled input re-renders on every keystroke and drops characters on slow devices.
- [`jigo/no-custom-params`](no-custom-params.md): One kebab-case vocabulary for search params keeps URLs and filters the same in every app.
- [`jigo/no-detached-skeleton`](no-detached-skeleton.md): A skeleton in a -skeleton file beside its component changes with it, so loading states keep the same shape.
- [`jigo/no-direct-fetch`](no-direct-fetch.md): One typed API client keeps every call checked against the server's routes.
- [`jigo/no-direct-query`](no-direct-query.md): One query module sets the client defaults every feature shares.
- [`jigo/no-document-cookie`](no-document-cookie.md): Cookie parsing and attributes are easy to get wrong, so one helper owns them.
- [`jigo/no-double-invalidation`](no-double-invalidation.md): Invalidating a tag already updates the affected data, so the action can skip a full refresh.
- [`jigo/no-error-boundary-package`](no-error-boundary-package.md): Next's catchError keeps retry and redirects working, so Section owns error handling.
- [`jigo/no-explicit-prefetch-auto`](no-explicit-prefetch-auto.md): Links already prefetch automatically by default.
- [`jigo/no-expo-params`](no-expo-params.md): Route params parsed by one schema stay typed and consistent across screens.
- [`jigo/no-external-store`](no-external-store.md): A store hook belongs next to its store in src/lib, not in every component.
- [`jigo/no-flatlist`](no-flatlist.md): FlashList recycles rows, so long lists stay smooth where FlatList re-renders and drops frames.
- [`jigo/no-focus-effect`](no-focus-effect.md): TanStack Query already refetches on focus, so focus effects duplicate that work.
- [`jigo/no-forward-ref`](no-forward-ref.md): React 19 passes ref as a prop, so forwardRef only adds a wrapper.
- [`jigo/no-gate-in-use-cache`](no-gate-in-use-cache.md): Waiting for navigation outside the cached read keeps request timing out of the cache.
- [`jigo/no-inline-actions`](no-inline-actions.md): Server Actions are public endpoints, so they live in one named file per feature.
- [`jigo/no-keyboard-listener`](no-keyboard-listener.md): Keyboard listeners drift out of sync; the keyboard controller handles it natively.
- [`jigo/no-legacy-next-config`](no-legacy-next-config.md): Cache Components replaces the experimental caching flags.
- [`jigo/no-literal-revalidate-path`](no-literal-revalidate-path.md): Shared routes keep invalidation paths in sync with links.
- [`jigo/no-multiple-reducers`](no-multiple-reducers.md): One reducer per component keeps every state change in one tested union.
- [`jigo/no-non-suspense-query`](no-non-suspense-query.md): Suspense queries keep loading and error states in boundaries, not in every component.
- [`jigo/no-null-fallback`](no-null-fallback.md): Visible content needs a skeleton while it loads.
- [`jigo/no-page-read-imports`](no-page-read-imports.md): Section components own reads so route shells can render immediately.
- [`jigo/no-plain-action-props`](no-plain-action-props.md): An Action suffix tells callers a prop is async, so they run it in a transition.
- [`jigo/no-raw-primitives`](no-raw-primitives.md): Features use the design system's components, not the primitives beneath them.
- [`jigo/no-raw-suspense`](no-raw-suspense.md): One Section boundary gives every streamed part the same fallback and error handling.
- [`jigo/no-rn-safe-area-view`](no-rn-safe-area-view.md): React Native's SafeAreaView only works on iOS; the context version works everywhere.
- [`jigo/no-route-data`](no-route-data.md): Routes compose features; data loading lives in the feature component that shows it.
- [`jigo/no-route-headers`](no-route-headers.md): Reading headers in a route makes the whole page dynamic; a section can stream it.
- [`jigo/no-route-props-in-features`](no-route-props-in-features.md): Passing individual values keeps feature components independent of the route.
- [`jigo/no-router-refresh`](no-router-refresh.md): Server Actions update the cache, so client code never refetches the whole route.
- [`jigo/no-search-params`](no-search-params.md): Search params parsed by one schema stay typed and consistent across the app.
- [`jigo/no-section-in-features`](no-section-in-features.md): Routes own loading boundaries so features can stream independently.
- [`jigo/no-set-cookie`](no-set-cookie.md): Forwarding session cookies in one place keeps auth handling auditable.
- [`jigo/no-ssr-false-pages`](no-ssr-false-pages.md): Keeping browser-only widgets in separate client files lets the server render the rest of the page.
- [`jigo/no-stored-liff-token`](no-stored-liff-token.md): Browser storage outlives the LIFF session and any script on the page can read it.
- [`jigo/no-stray-query-options`](no-stray-query-options.md): Keeping query keys in one -queries.ts file per feature makes invalidation findable.
- [`jigo/no-stylesheet`](no-stylesheet.md): Uniwind classes keep mobile styling in the same token system as the web.
- [`jigo/no-swallowed-navigation`](no-swallowed-navigation.md): redirect and notFound work by throwing, so a catch must rethrow them before handling its own error.
- [`jigo/no-toast-in-actions`](no-toast-in-actions.md): The client shows feedback after the server returns the action result.
- [`jigo/no-url-search-params`](no-url-search-params.md): Search params parsed by one schema stay typed and consistent across the app.
- [`jigo/no-use-effect`](no-use-effect.md): Effects that sync state cause extra renders; derive values while rendering instead.
- [`jigo/no-use-search`](no-use-search.md): Search params parsed by one schema stay typed and consistent across the app.
- [`jigo/no-use-search-params`](no-use-search-params.md): Reading search params on the server avoids client bailouts and keeps pages static.
- [`jigo/no-use-state`](no-use-state.md): One reducer per component keeps state changes in one tested place instead of scattered setters.
- [`jigo/promise-prop-suffix`](promise-prop-suffix.md): A Promise suffix tells callers which props still need to resolve.

## api layer, when Hono is a dependency

- [`jigo/no-app-request`](no-app-request.md): Tests call the API through the typed client so they break when routes change.
- [`jigo/no-direct-db`](no-direct-db.md): Each feature's queries live in its db.ts, so data access has one place to test.
- [`jigo/no-hono-factory`](no-hono-factory.md): One factory module defines the app's environment types for every router.
- [`jigo/no-implicit-status`](no-implicit-status.md): An explicit status on every response keeps the typed client's status unions exact.
- [`jigo/no-loose-handlers`](no-loose-handlers.md): Routers are one chain of small inline handlers.
- [`jigo/no-nested-paths`](no-nested-paths.md): Flat paths keep every resource at /api/<name> with at most one sub-resource.
- [`jigo/no-not-found`](no-not-found.md): Missing records throw one error type so every 404 has the same shape.
- [`jigo/no-on-error`](no-on-error.md): One error handler in src/app.ts maps every error to the same response shape.
- [`jigo/no-openapi-validator`](no-openapi-validator.md): One validate helper formats every input error the same way.
- [`jigo/no-public-openapi`](no-public-openapi.md): The API spec and docs stay private, served only in development.
- [`jigo/no-public-routes`](no-public-routes.md): One list of public routes makes every unauthenticated endpoint easy to audit.
- [`jigo/no-raw-hono`](no-raw-hono.md): Every router comes from one factory so middleware types stay shared.
- [`jigo/no-raw-validator`](no-raw-validator.md): One validate helper formats every input error the same way.
- [`jigo/no-stray-mounts`](no-stray-mounts.md): Every router mounts at /api/<name>, so URLs map straight to features.
- [`jigo/no-thin-services`](no-thin-services.md): A service.ts exists only for work a handler cannot do in one db.ts call.
- [`jigo/no-undescribed-routes`](no-undescribed-routes.md): Every route documents its responses, so the OpenAPI spec and client stay complete.
- [`jigo/no-unknown-methods`](no-unknown-methods.md): Routes use GET, POST, PATCH and DELETE only, so every API reads the same way.
- [`jigo/no-unlimited-bodies`](no-unlimited-bodies.md): A size limit on every upload stops one request from exhausting the server.
- [`jigo/no-unvalidated-input`](no-unvalidated-input.md): Handlers read only validated input, so bad requests fail before any logic runs.
- [`jigo/no-upstream-fetch`](no-upstream-fetch.md): Calls to outside services go through one module with a timeout per vendor.
