export type Kind = {
  is: string;
  files: string[];
  imports?: string[];
  exports?: string[];
  never?: Record<string, string>;
  needs?: Record<string, string>;
  onceEach?: string;
  passesOn?: string;
  maxLines?: number;
  beside?: string[];
  text?: Record<string, string>;
  onlyNew?: boolean;
  maxBytes?: number;
};

const API = "apps/api/src";
const WEB = "apps/web/src";
const UI = "apps/{react}/src";
const ROUTER = "apps/{router}/src";
const MOBILE = "apps/mobile/src";
const SITE = "apps/marketing/src";

const MEDIA = "{woff2,woff,ttf,otf,png,jpg,jpeg,gif,webp,avif,svg,ico,txt}";

const noEvals = {
  ":matches(ImportDeclaration, ImportExpression, ExportNamedDeclaration, ExportAllDeclaration)[source.value=/(^|\\/)evals\\/|\\.evals\\./]":
    "Evals cost money and never run inside the app. Move shared code out of lib/evals.",
};

const NOW_AS_TEXT =
  "CallExpression[callee.property.name='toISOString']:matches([callee.object.callee.name='Date'][callee.object.arguments.length=0], [callee.object.callee.name='Date'][callee.object.arguments.0.callee.object.name='Date'][callee.object.arguments.0.callee.property.name='now'])";

const always = {
  ...noEvals,
  [`CallExpression[callee.property.name=/^(slice|substring)$/][arguments.0.value=0][arguments.1.value<11] > MemberExpression > ${NOW_AS_TEXT}, :matches(MemberExpression[property.value=0], VariableDeclarator[id.elements.0.type=/^(Identifier|AssignmentPattern)$/]) > CallExpression[callee.property.name='split'] > MemberExpression > ${NOW_AS_TEXT}`]:
    "This is the day in UTC, which is wrong near midnight. Get the day from #/lib/format.ts.",
  "CallExpression[callee.property.name='get'] > Literal[value=/^set-cookie$/i]":
    "This joins all cookies into one broken line. Loop over headers.getSetCookie().",
  "CallExpression[callee.property.name='setItem'] :matches(Literal[value=/token|jwt|session[-_]?id(?!le)|^(session|auth)$/i], Identifier[name=/token|jwt|session_?id(?!le)/i]), AssignmentExpression[left.object.name=/^(local|session)Storage$/]":
    "Keep the token in memory. Any script on the page can read browser storage.",
};

const settings = {
  "MemberExpression[object.name='process'][property.name='env']":
    "Read settings from #/env.ts or #/lib/env.ts, which checks them at start.",
  "MetaProperty + Identifier[name='env'], MemberExpression[object.type='MetaProperty'][property.name='env']":
    "Read settings from #/lib/env.ts, which checks them at start.",
};

const pure = {
  ...always,
  ...settings,
  "Identifier[name='Bun']":
    "Only repositories/ and lib/ may use Bun's network, file and SQL functions. Add a function there and call it.",
  "CallExpression[callee.name='fetch'], MemberExpression[object.name=/^(globalThis|window|self)$/][property.name=/^(fetch|Bun|WebSocket)$/], NewExpression[callee.name=/^(WebSocket|EventSource|XMLHttpRequest)$/]":
    "Call an outside service from #/repositories/<service>.ts in the API, and our own API through #/lib/api/client.ts in an app.",
  "MemberExpression[property.name=/^toLocale(Date|Time)?String$/], Identifier[name='Intl']":
    "Format dates and numbers in #/lib/format.ts, which fixes the language and time zone.",
  "CallExpression[callee.name=/^set(Timeout|Interval)$/]":
    "Schedule work with #/lib/timer.ts.",
  "Identifier[name=/^(localStorage|sessionStorage)$/]":
    "Use #/lib/storage.browser.ts. Never store a token there.",
};

const noServerFn = {
  "ImportSpecifier[imported.name='createServerFn']":
    "Make a server function only in #/data/<resource>/<name>-server.ts, where its input and session are checked.",
};

const inWeb = {
  ...pure,
  ...noServerFn,
  "CallExpression[callee.property.name=/^(ensureQueryData|fetchQuery|prefetchQuery)$/]":
    "Write await context.queryClient.query(<name>QueryOptions()). The other names are deprecated.",
};

const screen = {
  ...inWeb,
  "ImportSpecifier[imported.name=/^(useQuery|useQueries|useInfiniteQuery)$/]":
    "Read with useSuspenseQuery(<name>QueryOptions()), which also runs on the server. Keep what a person chose, such as a filter, in the page address.",
  "ImportSpecifier[imported.name='useMutation']":
    "Change data only in #/data/<resource>/<name>-mutation.ts, and call its use<Name>Mutation() here.",
  "CallExpression[callee.property.name='invalidate']":
    "Refresh data in the mutation file: onSuccess: async () => queryClient.invalidateQueries({ queryKey: ... }).",
  "Property[key.name=/^(queryFn|mutationFn)$/]":
    "Put it in #/data/<resource>/<name>-query.ts or <name>-mutation.ts, and import it here.",
  "NewExpression[callee.name='URLSearchParams'], MemberExpression[object.name='location'][property.name='search']":
    "Read it with the router: validateSearch and useSearch(), or useLocalSearchParams() in Expo.",
  "ImportSpecifier[imported.name=/^use(Effect|LayoutEffect|InsertionEffect)$/]":
    "Work this out while rendering or in an event. If a library needs an effect, wrap it in #/hooks/use-<name>.ts.",
};

const onlyParts = {
  "ImportSpecifier[imported.name=/^use([A-Z]|$)/]":
    "A page only puts parts together. Move this into #/components/interfaces.",
};

const noHandlers = {
  "Property[key.name='handlers']":
    "Answer raw requests only in #/routes/api/$.ts and #/routes/signin.tsx. Read and change data through #/data.",
};

const rawInput =
  "MemberExpression[object.property.name=/^(req|raw)$/][property.name=/^(json|query|queries|param|parseBody|formData|text|blob|arrayBuffer|body|valid)$/]";

const throughTables = {
  "ImportDeclaration[source.value='#/lib/database.ts']":
    "Read and write records through #/repositories/<resource>.ts, where a schema checks each one.",
};

const everyTestRuns = {
  "MemberExpression[object.name=/^(test|describe)$/][property.name='concurrent']":
    "Run tests one after another. They share the fakes and the clock.",
  "MemberExpression[object.name=/^(test|describe)$/][property.name=/^(skip|skipIf|runIf|if|only|todo|fails|failing|fixme)$/]":
    "A test always runs. Repair it or delete it.",
};

const sharedFake = {
  "ImportDeclaration[source.value=/^(msw|nock|undici)(\\/|$)/]":
    'It catches nothing on Bun. Use fake("GET https://api.test/users", () => Response.json([])) from @mapringg/jigo/fake.',
};

const hasTest = {
  "CallExpression[callee.name='test'], CallExpression[callee.callee.object.name='test']":
    'Add a test: test("does something", async () => {}).',
};

const checkedRecords =
  "Do not name a record's type by hand. Read it through #/lib/database.ts with the schema in #/tables, which checks every record.";

const hollow = {
  "CallExpression[callee.object.name='z'][callee.property.name=/^(any|unknown)$/], CallExpression[callee.object.name='z'][callee.property.name='custom'][arguments.length=0]":
    "This accepts every value. Describe the value with z.object, z.string and so on.",
  "TSAsExpression:not([typeAnnotation.typeName.name='const'])":
    "Do not claim a type for a schema. Let z.infer read it from the schema.",
};

const api: Kind[] = [
  {
    is: "A route file",
    files: [`${API}/routes/{resource}.ts`],
    beside: ["{resource}.test.ts"],
    imports: [
      "#/factory.ts",
      "#/schemas/*",
      "#/{services,repositories}/{resource}.ts",
      "#/middleware/*",
      "#/lib/**",
      "hono/{cookie,http-exception,streaming}",
    ],
    exports: ["{resource}Routes"],
    onceEach: "#/repositories/*",
    needs: {
      "CallExpression[callee.property.name='createApp']":
        "Build the routes as one chain: export const <resource>Routes = factory.createApp().get(...).post(...).",
    },
    never: {
      ...pure,
      ...throughTables,
      "CallExpression[callee.property.name='defineHandler'] > ObjectExpression:first-child:not(:has(> Property[key.name='response']))":
        "Add response: <schema> to defineHandler, so no unchecked field leaves the API.",
      "CallExpression[callee.property.name='defineHandler'] > ObjectExpression:first-child > Property[key.name='body']":
        "Use json, or form for an upload. body also accepts a form that another website sends.",
      "CallExpression[callee.property.name=/^(get|post|patch|delete)$/] > Literal:first-child[value=/\\/:/] ~ :matches(CallExpression, Identifier):last-child:not(:has(ObjectExpression > Property[key.name='param']))":
        "Add param: <schema> to defineHandler here in the route, so that the part of the address is checked.",
      "CallExpression[callee.property.name=/^(get|post|patch|delete)$/] > :matches(ArrowFunctionExpression, FunctionExpression)":
        "Wrap it: factory.defineHandler({ response })(async (c) => ...).",
      "CallExpression[callee.property.name='respondWith'] > ArrowFunctionExpression[body.type='BlockStatement']":
        "Write .respondWith((c, value) => c.json(value, 201)). Do the rest in the handler, before the answer is checked.",
      "CallExpression[callee.property.name='respondWith'] > ArrowFunctionExpression[params.length<2] CallExpression[callee.property.name=/^(json|text|html|body)$/]:not([arguments.0.raw='null'])":
        "Send the checked value: .respondWith((c, value) => c.json(value, 201)).",
      "CallExpression[callee.property.name='respondWith'] CallExpression[callee.property.name='json']:not([arguments.0.type='Identifier'])":
        "Send the checked value as it is. Add a field to the response schema instead.",
      "CallExpression[callee.property.name=/^(json|text|html|body|newResponse)$/][callee.object.type='Identifier'][arguments.length>0]:not([arguments.0.raw='null']):not(CallExpression[callee.property.name='respondWith'] CallExpression)":
        "Return the value and name its schema in defineHandler({ response }). Set another status with .respondWith((c, value) => c.json(value, 201)).",
      "MemberExpression[object.property.name='req'][property.name='raw']":
        "Name the input's schema in defineHandler, which reads the request for you.",
      [rawInput]:
        "Name the input's schema in defineHandler({ param, query, json, form }) and read the second argument: async (c, { json }) => ...",
      "CallExpression[callee.object.name='Response'], NewExpression[callee.name='Response'], CallExpression[callee.object.name='JSON']":
        "Return the value and let defineHandler({ response }) check and send it.",
      "CallExpression[callee.property.name=/^(put|all|on|head|options)$/] > Literal:first-child[value=/^\\//]":
        "Use only get, post, patch and delete.",
      "CallExpression[callee.property.name=/^(get|post|patch|delete)$/] > Literal:first-child[value=/^\\/.+\\/.+\\/./]":
        "Use at most two path parts, or make a new resource.",
    },
  },
  {
    is: "An MCP tools file",
    files: [`${API}/tools/{resource}.ts`],
    beside: ["{resource}.test.ts"],
    imports: [
      "#/schemas/*",
      "#/{services,repositories}/{resource}.ts",
      "#/lib/**",
      "zod",
    ],
    exports: ["{resource}Tools"],
    onceEach: "#/repositories/*",
    never: { ...pure, ...throughTables },
  },
  {
    is: "A service file",
    files: [`${API}/services/{resource}.ts`],
    imports: [
      "#/repositories/*",
      "#/services/*",
      "#/schemas/*",
      "#/lib/**",
      "#/env.ts",
      "node:crypto",
    ],
    passesOn: "#/repositories/*",
    never: {
      ...pure,
      ...throughTables,
      "ExportNamedDeclaration > VariableDeclaration":
        "Export only functions and types: export async function name() {}.",
    },
  },
  {
    is: "A repository file",
    files: [`${API}/repositories/{resource}.ts`],
    imports: [
      "#/tables/*",
      "#/schemas/*",
      "#/lib/**",
      "#/env.ts",
      "node:crypto",
      "zod",
      "drizzle-orm",
      "drizzle-orm/**",
    ],
    never: {
      ...always,
      ...settings,
      "ExportNamedDeclaration > VariableDeclaration":
        "Export only functions and types: export async function name() {}.",
      "CallExpression[callee.property.name=/^(collection|find|findOne|aggregate|project|distinct|query|prepare|execute|all|get|values|unsafe)$/] > TSTypeParameterInstantiation, TaggedTemplateExpression > TSTypeParameterInstantiation":
        checkedRecords,
      "TSAsExpression:not([typeAnnotation.typeName.name='const'])":
        checkedRecords,
    },
  },
  {
    is: "A schema file",
    files: [`${API}/schemas/{resource}.ts`],
    imports: ["zod", "#/schemas/*", "#/lib/**"],
    exports: ["*Schema", "type *"],
    never: { ...pure, ...hollow },
  },
  {
    is: "A table file",
    files: [`${API}/tables/{resource}.ts`],
    imports: [
      "zod",
      "drizzle-orm",
      "drizzle-orm/**",
      "#/lib/database.ts",
      "#/tables/*",
    ],
    never: { ...pure, ...hollow },
  },
  {
    is: "An API test",
    files: [`${API}/{routes,tools}/{resource}.test.ts`],
    imports: [
      "vitest",
      "hono/testing",
      "@mapringg/jigo/fake",
      "node:diagnostics_channel",
      "#/app.ts",
      "#/schemas/*",
      "#/lib/**",
    ],
    exports: [],
    needs: hasTest,
    never: {
      ...everyTestRuns,
      ...sharedFake,
      ...noEvals,
      "Program:not(:has(MemberExpression[property.name='setSystemTime'])) :matches(NewExpression[callee.name='Date'][arguments.length=0], CallExpression[callee.object.name=/^(Date|performance)$/][callee.property.name='now'])":
        "Write the date out, and set the clock with vi.setSystemTime.",
      "CallExpression[callee.name=/^set(Timeout|Interval)$/], MemberExpression[object.name='Bun'][property.name=/^sleep/]":
        "Await the real event instead of a fixed time.",
      "CallExpression[callee.object.name='vi'][callee.property.name=/^(mock|doMock|stubGlobal|spyOn)$/]":
        "Run the real code. Fake only an outside service, in #/lib/<service>.fixture.ts.",
      "Identifier[name='Bun'], CallExpression[callee.name='fetch'], CallExpression[callee.object.name='app'][callee.property.name='request'] > Literal[value=/^\\/api/]":
        "Call the API through testClient(app).",
    },
  },
  {
    is: "The API's app file",
    files: [`${API}/app.ts`],
    exports: ["app", "type AppType"],
    needs: {
      "CallExpression[callee.property.name='use'][arguments.length=1] > Identifier[name='limitBody']":
        "Add .use(limitBody), so one large request cannot fill the memory.",
      "CallExpression[callee.property.name='use'][arguments.length=1] > Identifier[name='authenticate']":
        "Add .use(authenticate). List open addresses in #/middleware/public-routes.ts.",
      "CallExpression[callee.property.name='use'][arguments.length=1] > Identifier[name='csrf']":
        "Add .use(csrf), so another website cannot send a signed-in person's request.",
      "CallExpression[callee.property.name='use'][arguments.length=1] > Identifier[name='jsonOnly']":
        "Add .use(jsonOnly), so a request body that was not checked is refused.",
    },
    never: {
      ...noEvals,
      "CallExpression[callee.property.name='route'] > Literal:first-child:not([value=/^\\/api\\/[a-z0-9-]+$/])":
        "Mount each resource at /api/<resource>.",
      "CallExpression[callee.property.name='use'] CallExpression[callee.property.name='route'], ExpressionStatement > CallExpression[callee.property.name=/^(use|route)$/]":
        "Build the app in one chain, with every .use(...) before the first .route(...). Later ones do not protect earlier routes.",
      "CallExpression[callee.property.name=/^(get|post|put|patch|delete|all|on)$/] > Literal:first-child[value=/^\\//]:not([value='/health'])":
        "Put this address in #/routes/<resource>.ts, beside its test.",
    },
  },
  {
    is: "The API's server file",
    files: [`${API}/server.ts`],
    never: noEvals,
    exports: [],
    needs: {
      "CallExpression[callee.object.name='Bun'][callee.property.name='serve'] > ObjectExpression > Property[key.name='idleTimeout']:not([value.value=0])":
        "Set idleTimeout in Bun.serve: the most seconds an answer may stay silent, such as 60. Bun's default cuts it at 10.",
    },
  },
  {
    is: "An API root file",
    files: [`${API}/{factory,env,client}.ts`, `${API}/lib/env.ts`],
    never: noEvals,
  },
  {
    is: "The list of open addresses",
    files: [`${API}/middleware/public-routes.ts`],
    exports: ["publicRoutes"],
  },
  {
    is: "Middleware",
    files: [`${API}/middleware/{name}.ts`],
    imports: [
      "hono/**",
      "@hono/**",
      "#/factory.ts",
      "#/env.ts",
      "#/services/*",
      "#/repositories/*",
      "#/middleware/*",
      "#/lib/**",
    ],
    never: {
      ...pure,
      ...throughTables,
      "ImportDeclaration[source.value='hono/validator']":
        "Check input in the route: factory.defineHandler({ json: <schema> }).",
      "ArrayExpression > Literal[value=/^\\//]":
        "List open addresses in #/middleware/public-routes.ts, so that one list shows them all.",
      [rawInput]:
        "No schema has checked this yet. Read input only in a route's handler.",
    },
  },
  { is: "An eval of AI answers", files: [`${API}/lib/evals/**`] },
  {
    is: "API library code",
    files: [`${API}/lib/**.ts`],
    never: {
      ...sharedFake,
      ...always,
      ...settings,
      "ImportDeclaration[source.value=/^#.(routes|services|repositories|middleware|tools)\\//]:not([source.value=/fixture/])":
        "lib/ is the bottom layer. Pass the value in, or move this code up to the folder it needs.",
    },
  },
];

const inScreen = [
  "react",
  "@tanstack/react-query",
  "@tanstack/react-router",
  "expo-router",
  "react-native",
  "astro:*",
  "#/components/interfaces/{resource}/*",
  "#/components/ui/*",
  "@repo/ui/**",
  "#/data/**",
  "#/hooks/*",
  "#/lib/**",
  "#/assets/**",
  "@repo/shared/**",
  "api/**",
];

const screens: Kind[] = [
  {
    is: "The door to the API",
    files: [`${WEB}/routes/api/$.ts`],
    imports: ["@tanstack/react-router", "#/lib/api/forward.ts"],
    exports: ["Route"],
    never: inWeb,
  },
  {
    is: "The sign-in page",
    files: [`${WEB}/routes/signin.tsx`],
    imports: [
      "@tanstack/react-router",
      "#/components/**",
      "@repo/ui/**",
      "#/lib/api/session.ts",
    ],
    exports: ["Route"],
    never: screen,
  },
  {
    is: "The web app's root page",
    files: [`${WEB}/routes/__root.tsx`],
    exports: ["Route"],
    needs: {
      "Property[key.name='headers'] Property[key.value=/^cache-control$/i][value.value=/no-store/i]":
        'Send "cache-control": "private, no-store" in headers of the root page. Without it, Back can show the last person\'s page.',
    },
    never: { ...screen, ...noHandlers },
  },
  {
    is: "A session mutation",
    files: [`${UI}/data/sessions/{name}-mutation.ts`],
    beside: ["keys.ts"],
    imports: [
      "@tanstack/react-query",
      "#/data/*/keys.ts",
      "#/data/sessions/*-server.ts",
      "#/lib/**",
      "@repo/shared/**",
    ],
    exports: ["use{Name}Mutation"],
    needs: {
      "CallExpression[callee.name='useMutation'] Property[key.name='mutationKey']":
        "Return useMutation({ mutationKey, mutationFn }) from use<Name>Mutation(), and load a new page afterwards.",
    },
    never: inWeb,
  },
  {
    is: "The start file",
    files: [`${WEB}/start.ts`],
    exports: ["startInstance"],
    never: {
      ...inWeb,
      "Property[key.name='toSerializable'] MemberExpression[property.name=/^(message|stack)$/]":
        "Send a fixed text. The real message can hold internal addresses.",
    },
    needs: {
      "Property[key.name='requestMiddleware']":
        "Name the check against other websites in requestMiddleware: [...].",
      "Property[key.name='serializationAdapters']":
        "Name the adapter that hides error messages in serializationAdapters: [...].",
      "CallExpression[callee.name='createCsrfMiddleware']":
        "Add createCsrfMiddleware(...) to requestMiddleware. Start stops adding it once this file exists.",
      "CallExpression[callee.name='createSerializationAdapter'] Property[key.name='test'] BinaryExpression[operator='instanceof'][right.name='Error']":
        "Add a serialization adapter for Error that hides its message. Start sends the real one, with internal addresses, to the browser.",
    },
  },
  {
    is: "A page",
    files: [`${ROUTER}/routes/**.tsx`],
    imports: [
      "@tanstack/react-router",
      "react",
      "#/components/**",
      "@repo/ui/**",
      "#/data/**",
      "#/lib/**",
      "@repo/shared/**",
    ],
    exports: ["Route"],
    never: {
      ...screen,
      ...noHandlers,
      ...onlyParts,
    },
  },
  {
    is: "The mobile app's root page",
    files: [`${MOBILE}/app/_layout.tsx`],
    exports: ["default", "ErrorBoundary"],
    never: screen,
  },
  {
    is: "A mobile page",
    files: [`${MOBILE}/app/**.tsx`],
    imports: [
      "expo-router",
      "react",
      "react-native",
      "#/components/**",
      "@repo/ui/**",
      "#/data/**",
      "#/lib/**",
      "@repo/shared/**",
    ],
    exports: ["default", "ErrorBoundary"],
    never: { ...screen, ...onlyParts },
  },
  {
    is: "A page of the website",
    files: [`${SITE}/pages/**.{astro,ts}`],
    imports: [
      "astro",
      "astro:*",
      "#/components/**",
      "@repo/ui/**",
      "#/lib/**",
      "#/assets/**",
      "@repo/shared/**",
    ],
    exports: ["getStaticPaths", "prerender", "GET"],
    never: screen,
  },
  {
    is: "A keys file",
    files: [`${UI}/data/{resource}/keys.ts`],
    imports: [],
    exports: ["{resource}Keys"],
    never: inWeb,
  },
  {
    is: "A query file",
    files: [`${UI}/data/{resource}/{name}-query.ts`],
    beside: ["keys.ts"],
    imports: [
      "@tanstack/react-query",
      "#/data/{resource}/keys.ts",
      "#/data/{resource}/*-server.ts",
      "#/lib/**",
      "@repo/shared/**",
      "api/**",
    ],
    exports: ["{name}QueryOptions"],
    needs: {
      "CallExpression[callee.name='queryOptions'] Property[key.name='queryFn']":
        "Return queryOptions({ queryKey: <resource>Keys..., queryFn }) from <name>QueryOptions().",
    },
    never: inWeb,
  },
  {
    is: "A mutation file",
    files: [`${UI}/data/{resource}/{name}-mutation.ts`],
    beside: ["keys.ts"],
    imports: [
      "@tanstack/react-query",
      "#/data/*/keys.ts",
      "#/data/{resource}/*-server.ts",
      "#/lib/**",
      "@repo/shared/**",
      "api/**",
    ],
    exports: ["use{Name}Mutation"],
    needs: {
      "CallExpression[callee.name='useMutation'] Property[key.name='mutationKey']":
        "Return useMutation({ mutationKey, mutationFn, onSuccess }) from use<Name>Mutation().",
      "CallExpression[callee.name='useMutation'] Property[key.name=/^on(Success|Settled)$/] CallExpression[callee.property.name=/^((invalidate|refetch|remove|reset)Queries|set(Query|Queries)Data|invalidate|clear)$/]":
        "Refresh what changed: onSuccess: async () => queryClient.invalidateQueries({ queryKey: ... }).",
    },
    never: inWeb,
  },
  {
    is: "Functions that open a sheet or dialog",
    files: [`${UI}/components/interfaces/{resource}/{name}-open.tsx`],
    imports: inScreen,
    exports: ["open*"],
    never: screen,
    maxLines: 200,
  },
  {
    is: "A screen part",
    files: [
      `${UI}/components/interfaces/{resource}/{name}.tsx`,
      `${SITE}/components/interfaces/{resource}/{name}.astro`,
    ],
    imports: inScreen,
    exports: ["{Name}"],
    never: screen,
    maxLines: 200,
  },
  {
    is: "A layout",
    files: [
      `${UI}/components/layouts/{name}.tsx`,
      `${SITE}/components/layouts/{name}.astro`,
    ],
    exports: ["{Name}"],
    never: {
      ...screen,
      "ImportDeclaration[source.value=/^#.(routes|app|pages)\\//]":
        "A layout cannot import a page. Pass the page in as children.",
    },
    maxLines: 200,
  },
  {
    is: "A shared part",
    files: [
      `${UI}/components/ui/{name}.tsx`,
      `${SITE}/components/ui/{name}.astro`,
    ],
    exports: ["{Name}"],
    never: {
      ...inWeb,
      "ImportDeclaration[source.value=/^#.(data|routes|app|pages|components.(interfaces|layouts))\\//]":
        "Shared parts know nothing about a screen. Pass the data in as props.",
    },
    maxLines: 200,
  },
  {
    is: "A server function",
    files: [`${WEB}/data/{resource}/{name}-server.ts`],
    imports: [
      "@tanstack/react-start",
      "@tanstack/react-start/**",
      "zod",
      "#/lib/**",
      "api/**",
    ],
    exports: ["{name}Server"],
    never: {
      ...pure,
      "CallExpression[callee.property.name='handler']:not(:has(CallExpression[callee.property.name='validator']:not([arguments.0.type=/Function/])))":
        "Check the input: createServerFn(...).validator(schema). Anyone can call a server function.",
      "CallExpression[callee.property.name='handler']:not(:has(CallExpression[callee.property.name='middleware'] > ArrayExpression > Identifier[name='requireSession']))":
        "Check who asks: createServerFn(...).middleware([requireSession]). Anyone can call a server function.",
    },
  },
  {
    is: "The app's settings",
    files: [`${UI}/lib/env.ts`, `${SITE}/lib/env.ts`],
    never: { ...always, ...noServerFn },
  },
  {
    is: "A hook",
    files: [`${UI}/hooks/use-{name}.ts`],
    exports: ["use{Name}"],
    never: inWeb,
  },
  {
    is: "App library code",
    files: [`${UI}/lib/**.ts`, `${SITE}/lib/**.ts`],
    never: {
      ...always,
      ...noServerFn,
      ...settings,
      "ImportDeclaration[source.value=/^#.(data|routes|app|pages|components|hooks)\\//]":
        "lib/ is the bottom layer. Pass the value in, or move this code up to the folder it needs.",
    },
  },
  {
    is: "Images and fonts that the app imports",
    files: [`apps/{screens}/src/assets/**.${MEDIA}`],
  },
  {
    is: "An app root file",
    files: [
      `${ROUTER}/{router.tsx,main.tsx,route-tree.gen.ts,vite-env.d.ts}`,
      "apps/{screens}/src/globals.css",
    ],
    never: inWeb,
  },
];

const rest: Kind[] = [
  {
    is: "An end-to-end test",
    files: ["apps/{app}/e2e/{file}.test.ts"],
    exports: [],
    needs: hasTest,
    never: {
      ...everyTestRuns,
      "ObjectPattern > Property[key.name='agent'], MemberExpression[property.name='agent']":
        "A saved test has no AI steps. Use screen and expect, and explore with e2e explore.",
    },
  },
  {
    is: "The end-to-end tests' settings",
    files: ["apps/{app}/e2e.config.ts"],
    needs: {
      "Property[key.name='retries'][value.value=0]":
        "Set retries: 0. A test that passes the second time hides a bug.",
      "Property[key.name='cache'][value.value='off']":
        'Set cache: "off". A saved result is not a test run.',
    },
    never: {
      "Property[key.name='agents']:not([value.callee.name='explorers'])":
        "Use explorers({ context }) from @mapringg/jigo/e2e/explorers, which pins what it runs.",
    },
  },
  { is: "A test helper", files: ["apps/{app}/e2e/{file}.fixture.ts"] },
  {
    is: "Code two apps share",
    files: ["packages/{package}/src/**.{ts,tsx,css}"],
  },
  {
    is: "Fonts and images two apps share",
    files: [`packages/{package}/assets/**.${MEDIA}`],
  },
  {
    is: "Bun's settings",
    files: ["bunfig.toml", "apps/{app}/bunfig.toml"],
    text: {
      "^\\s*\\[+(?:lint|fmt)\\b":
        "Delete this. The rules come from jigo and are the same in every project.",
      "^\\s*(?:root|pathIgnorePatterns)\\s*=":
        "Delete this. jigo test finds every API test, and leaves out e2e/.",
    },
  },
  {
    is: "A workflow",
    files: [".github/workflows/*.{yml,yaml}"],
    text: {
      "(?<!^[\\s-]*name:.*)\\b(?:(?:run|pnpm|npm|bunx?) e2e|e2e run)\\b":
        "Run this by hand. End-to-end tests run only on a person's own machine.",
      "^\\s*schedule:[^]*deploy|deploy[^]*^\\s*schedule:":
        "Move the schedule to its own workflow, such as audit.yml, or this one deploys every time it runs.",
    },
  },
  {
    is: "The list of tools",
    files: ["mise.toml"],
    text: {
      '^\\s*"?(?:node|pnpm)"?\\s*=':
        "Delete this. Everything runs on Bun; only the mobile app needs Node, in apps/mobile/mise.toml.",
    },
  },
  {
    is: "The lockfile",
    files: ["bun.lock"],
    text: {
      '^\\s*"[^"]+": \\["[^"]+@(?:https?:|git|ssh:|file:)':
        "Install this package from the npm registry. Nobody checks a package from a web address, and it can change.",
    },
  },
  {
    is: "Settings",
    text: {
      '":\\s*"(?!E2E_TELEMETRY_DISABLED=1 )[^"]*\\be2e (?:run|explore)\\b':
        "Start the command with E2E_TELEMETRY_DISABLED=1, so nothing about the run leaves this machine.",
      '\\be2e run[^"]* --(?:retries|cache)\\b':
        "Delete this option. A test that passes the second time hides a bug.",
      '"(?:knip|eslintConfig|oxlint|prettier)":\\s*\\{|"(?:noCheck|strict\\w*|noImplicit\\w+|noUnchecked\\w+|exactOptional\\w+)":':
        "Delete this. The rules come from jigo and are the same in every project.",
    },
    files: [
      "{apps,packages}/{name}/{file}.config.{ts,js,mjs}",
      "{apps,packages}/{name}/{package,app,tsconfig,components,tsr.config}.json",
      "apps/{app}/{index.html,Dockerfile,wrangler.jsonc,.env.example,.dev.vars.example,.gitignore}",
      "apps/{app}/public/**",
      "apps/{app}/assets/**",
      "{.github,scripts,infra}/**",
      "{package,tsconfig,knip,test-settings,.mcp,t3}.json",
      ".gitleaks.toml",
      "apps/mobile/mise.toml",
      "{.gitignore,.gitattributes,.dockerignore,compose.yaml,LICENSE,.env.example}",
      "{.vscode,.claude,.codex}/{settings,extensions,hooks,config}.{json,toml}",
    ],
  },
  {
    is: "A database change",
    files: ["apps/api/migrations/**"],
    onlyNew: true,
    text: {
      "\\bdrop\\s+table\\b|\\balter\\s+table\\b[^;]*\\b(?:drop(?!\\s+(?:not|default|expression|identity)\\b)|rename)\\b|__new_":
        "Add a column or table and stop using the old one. The old version still runs while this change is applied.",
    },
  },
  {
    is: "Notes for agents",
    files: ["AGENTS.md", "apps/{app}/AGENTS.md"],
    maxBytes: 1000,
  },
  { is: "The readme", files: ["README.md"], maxBytes: 6000 },
  {
    is: "A skill's main page",
    files: ["{.claude,.codex,.gemini}/skills/{name}/SKILL.md"],
    maxBytes: 6000,
  },
  { is: "A skill", files: ["{.claude,.codex,.gemini}/skills/**"] },
];

const services: Kind[] = [
  {
    is: "An app's settings, or a part of its end-to-end tests",
    files: ["apps/{service}/src/lib/env.ts", "apps/{service}/e2e/**"],
  },
  {
    is: "A service's library code",
    files: ["apps/{service}/src/lib/**"],
    never: { ...always, ...settings },
  },
  {
    is: "A service's code",
    files: ["apps/{service}/src/**"],
    never: pure,
  },
];

export const layout: Kind[] = [...api, ...screens, ...rest, ...services];
