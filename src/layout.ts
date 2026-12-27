/** One kind of file. Every check is optional; `files` alone says where the kind may live. */
export type Kind = {
  is: string;
  files: string[];
  imports?: string[];
  exports?: string[];
  /** Syntax that may not appear: a selector and what to do instead. */
  never?: Record<string, string>;
  /** Syntax that must appear: a selector and what to add. */
  needs?: Record<string, string>;
  /** Each function calls these files at most once. Two calls belong together in a service. */
  onceEach?: string;
  maxLines?: number;
  /** Files that must exist too. */
  beside?: string[];
  /** Text that may not appear in a file that is not code. `onlyNew` leaves old files alone. */
  text?: Record<string, string>;
  onlyNew?: boolean;
  maxBytes?: number;
};

const UI = "apps/{app}/src";
const API = "apps/api/src";

const pure = {
  "MemberExpression[object.name='process'][property.name='env']":
    "Read settings from #/env.ts or #/lib/env.ts, which checks them at start.",
  "MetaProperty + Identifier[name='env'], MemberExpression[object.type='MetaProperty'][property.name='env']":
    "Read settings from #/lib/env.ts, which checks them at start.",
  "Identifier[name='Bun']":
    "Only repositories/ and lib/ may use Bun's network, file and SQL functions. Add a function there and call it.",
  "CallExpression[callee.name='fetch'], MemberExpression[object.name=/^(globalThis|window|self)$/][property.name=/^(fetch|Bun|WebSocket)$/], NewExpression[callee.name=/^(WebSocket|EventSource|XMLHttpRequest)$/]":
    "Call an outside service from #/repositories/<service>.ts in the API, and our own API through #/lib/api/client.ts in an app.",
  "MemberExpression[property.name=/^toLocale(Date|Time)?String$/], Identifier[name='Intl']":
    "Format dates and numbers in #/lib/format.ts, which fixes the language and time zone.",
  "CallExpression[callee.property.name=/^(slice|substring|split)$/][callee.object.callee.property.name='toISOString']":
    "This is the day in UTC, which is wrong near midnight. Get the day from #/lib/format.ts.",
  "CallExpression[callee.property.name='get'] > Literal[value=/^set-cookie$/i]":
    "This joins all cookies into one broken line. Loop over headers.getSetCookie().",
  "CallExpression[callee.name=/^set(Timeout|Interval)$/]":
    "Schedule work with #/lib/timer.ts.",
  "Identifier[name=/^(localStorage|sessionStorage)$/]":
    "Use #/lib/storage.browser.ts. Never store a token there.",
};

const screen = {
  ...pure,
  "ImportSpecifier[imported.name=/^(useQuery|useQueries|useInfiniteQuery)$/]":
    "Read with useSuspenseQuery(<name>QueryOptions()), which also runs on the server. Keep what a person chose, such as a filter, in the page address.",
  "ImportSpecifier[imported.name='useMutation'], ImportSpecifier[imported.name='createServerFn']":
    "Change data only in #/data/<resource>/<name>-mutation.ts, and call its use<Name>Mutation() here.",
  "CallExpression[callee.property.name='invalidate']":
    "Refresh data in the mutation file: onSuccess: async () => queryClient.invalidateQueries({ queryKey: ... }).",
  "Property[key.name=/^(queryFn|mutationFn)$/]":
    "Put it in #/data/<resource>/<name>-query.ts or <name>-mutation.ts, and import it here.",
  "ImportSpecifier[imported.name=/^use(Effect|LayoutEffect|InsertionEffect)$/]":
    "Work this out while rendering or in an event. If a library needs an effect, wrap it in #/hooks/use-<name>.ts.",
};

const checkedRecords =
  "Do not name a record's type by hand. Read it through #/lib/database.ts with the schema in #/tables, which checks every record.";

const hollow = {
  "CallExpression[callee.object.name='z'][callee.property.name=/^(any|unknown)$/], CallExpression[callee.object.name='z'][callee.property.name='custom'][arguments.length=0]":
    "This accepts every value. Describe the value with z.object, z.string and so on.",
  "TSAsExpression:not([typeAnnotation.typeName.name='const'])":
    "Do not claim a type for a schema. Let z.infer read it from the schema.",
};

/** The API follows immich's server: folders by job, and calls that go one way only.
 *  route -> service -> repository -> table. The file name is the resource, the same word in every folder. */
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
      "hono/*",
    ],
    exports: ["{resource}Routes"],
    onceEach: "#/repositories/*",
    needs: {
      "CallExpression[callee.property.name='createApp']":
        "Build the routes as one chain: export const <resource>Routes = factory.createApp().get(...).post(...).",
    },
    never: {
      ...pure,
      "CallExpression[callee.property.name='defineHandler'] > ObjectExpression:first-child:not(:has(> Property[key.name='response']))":
        "Add response: <schema> to defineHandler, so no unchecked field leaves the API.",
      "CallExpression[callee.property.name='json'][callee.object.name='c']:not(CallExpression[callee.property.name='respondWith'] CallExpression)":
        "Return the value and name its schema in defineHandler({ response }). Set another status with .respondWith((c, value) => c.json(value, 201)).",
      "MemberExpression[object.property.name='req'][property.name=/^(json|query|queries|param|parseBody|formData|text|blob|arrayBuffer|body|raw|valid)$/]":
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
    never: pure,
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
    never: {
      ...pure,
      "FunctionDeclaration[body.body.length=1] > BlockStatement > ReturnStatement > CallExpression[callee.type='Identifier']:not(:has(> ObjectExpression, > CallExpression, > AwaitExpression, > ArrowFunctionExpression))":
        "This only passes the call on. Delete it, and let the route call the repository.",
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
      "ExportNamedDeclaration > VariableDeclaration":
        "Export only functions and types: export async function name() {}.",
      "CallExpression[callee.property.name=/^(collection|find|findOne|aggregate|project|distinct|all|get|values|unsafe)$/] > TSTypeParameterInstantiation, TaggedTemplateExpression > TSTypeParameterInstantiation":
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
      "node:diagnostics_channel",
      "#/app.ts",
      "#/schemas/*",
      "#/lib/**",
    ],
    exports: [],
    never: {
      "NewExpression[callee.name='Date'][arguments.length=0], CallExpression[callee.object.name=/^(Date|performance)$/][callee.property.name='now']":
        "Write the date out, and set the clock with vi.setSystemTime.",
      "CallExpression[callee.name=/^set(Timeout|Interval)$/], MemberExpression[object.name='Bun'][property.name=/^sleep/]":
        "Await the real event instead of a fixed time.",
      "CallExpression[callee.object.name='vi'][callee.property.name=/^(mock|doMock|stubGlobal|spyOn)$/]":
        "Run the real code. Fake only an outside service, in #/lib/<service>.fixture.ts.",
      "Identifier[name='Bun'], CallExpression[callee.name='fetch']":
        "Call the API through testClient(app).",
    },
  },
  {
    is: "The API's app file",
    files: [`${API}/app.ts`],
    exports: ["app", "type AppType"],
    needs: {
      "CallExpression[callee.property.name='use'] > Identifier[name='limitBody']":
        "Add .use(limitBody), so one large request cannot fill the memory.",
      "CallExpression[callee.property.name='use'] > Identifier[name='authenticate']":
        "Add .use(authenticate). List open addresses in #/middleware/public-routes.ts.",
      "CallExpression[callee.property.name='use'] > Identifier[name='csrf']":
        "Add .use(csrf), so another website cannot send a signed-in person's request.",
      "CallExpression[callee.property.name='use'] > Identifier[name='jsonOnly']":
        "Add .use(jsonOnly), so a request body that was not checked is refused.",
    },
    never: {
      "CallExpression[callee.property.name='route'] > Literal:first-child:not([value=/^\\/api\\/[a-z0-9-]+$/])":
        "Mount each resource at /api/<resource>.",
    },
  },
  {
    is: "The API's server file",
    files: [`${API}/server.ts`],
    exports: [],
    needs: {
      "CallExpression[callee.object.name='Bun'][callee.property.name='serve'] > ObjectExpression > Property[key.name='idleTimeout']":
        "Set idleTimeout in Bun.serve: the most seconds an answer may stay silent, such as 60. Bun's default cuts it at 10.",
    },
  },
  { is: "An API root file", files: [`${API}/{factory,env,client}.ts`] },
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
    never: pure,
  },
  { is: "An eval of AI answers", files: [`${API}/lib/evals/**`] },
  {
    is: "API library code",
    files: [`${API}/lib/**.ts`],
    never: {
      "ImportDeclaration[source.value=/^#.(routes|services|repositories|middleware|tools)\\//]:not([source.value=/fixture/])":
        "lib/ is the bottom layer. Pass the value in, or move this code up to the folder it needs.",
    },
  },
];

/** The apps follow Supabase Studio: pages only put parts together, and every read and change is a file in data/. */
const web: Kind[] = [
  {
    is: "The frame around every page",
    files: [`${UI}/routes/__root.tsx`],
    exports: ["Route"],
    never: screen,
  },
  {
    is: "A page",
    files: [`${UI}/routes/**.tsx`],
    imports: [
      "@tanstack/react-router",
      "react",
      "#/components/**",
      "#/data/**",
      "#/lib/**",
      "@repo/shared/**",
    ],
    exports: ["Route"],
    never: {
      ...screen,
      "ImportSpecifier[imported.name=/^use/]":
        "A page only puts parts together. Move this into #/components/interfaces.",
    },
  },
  {
    is: "A keys file",
    files: [`${UI}/data/{resource}/keys.ts`],
    imports: [],
    exports: ["{resource}Keys"],
  },
  {
    is: "A query file",
    files: [`${UI}/data/{resource}/{name}-query.ts`],
    beside: ["keys.ts"],
    imports: [
      "@tanstack/react-query",
      "#/data/{resource}/keys.ts",
      "#/lib/**",
      "@repo/shared/**",
      "api/**",
    ],
    exports: ["{name}QueryOptions"],
    needs: {
      "CallExpression[callee.name='queryOptions'] Property[key.name='queryFn']":
        "Return queryOptions({ queryKey: <resource>Keys..., queryFn }) from <name>QueryOptions().",
    },
    never: pure,
  },
  {
    is: "A mutation file",
    files: [`${UI}/data/{resource}/{name}-mutation.ts`],
    beside: ["keys.ts"],
    imports: [
      "@tanstack/react-query",
      "#/data/*/keys.ts",
      "#/lib/**",
      "@repo/shared/**",
      "api/**",
    ],
    exports: ["use{Name}Mutation"],
    needs: {
      "CallExpression[callee.name='useMutation'] Property[key.name='mutationKey']":
        "Return useMutation({ mutationKey, mutationFn, onSuccess }) from use<Name>Mutation().",
      "CallExpression[callee.name='useMutation'] Property[key.name=/^on(Success|Settled)$/]":
        "Refresh what changed: onSuccess: async () => queryClient.invalidateQueries({ queryKey: ... }).",
    },
    never: pure,
  },
  {
    is: "A screen part",
    files: [`${UI}/components/interfaces/{resource}/{name}.tsx`],
    imports: [
      "react",
      "@tanstack/react-query",
      "@tanstack/react-router",
      "#/components/interfaces/{resource}/*",
      "#/components/ui/*",
      "#/data/**",
      "#/hooks/*",
      "#/lib/**",
      "@repo/shared/**",
      "api/**",
    ],
    exports: ["{Name}"],
    never: screen,
    maxLines: 200,
  },
  {
    is: "A layout",
    files: [`${UI}/components/layouts/{name}.tsx`],
    exports: ["{Name}"],
    never: {
      ...screen,
      "ImportDeclaration[source.value=/^#.routes/]":
        "A layout cannot import a page. Pass the page in as children.",
    },
    maxLines: 200,
  },
  {
    is: "A shared part",
    files: [`${UI}/components/ui/{name}.tsx`],
    exports: ["{Name}"],
    never: {
      ...pure,
      "ImportDeclaration[source.value=/^#.(data|routes|components.(interfaces|layouts))/]":
        "Shared parts know nothing about a screen. Pass the data in as props.",
    },
    maxLines: 200,
  },
  {
    is: "A server function",
    files: [`${UI}/data/{resource}/{name}-server.ts`],
    imports: [
      "@tanstack/react-start",
      "@tanstack/react-start/**",
      "zod",
      "#/lib/**",
      "api/**",
    ],
    exports: ["{name}Server"],
    needs: {
      "CallExpression[callee.property.name='validator']":
        "Check the input: createServerFn(...).validator(schema). Anyone can call a server function.",
      "CallExpression[callee.property.name='middleware']":
        "Check who asks: createServerFn(...).middleware([requireSession]). Anyone can call a server function.",
    },
  },
  {
    is: "A hook",
    files: [`${UI}/hooks/use-{name}.ts`],
    exports: ["use{Name}"],
    never: pure,
  },
  {
    is: "App library code",
    files: [`${UI}/lib/**.ts`],
    never: {
      "ImportDeclaration[source.value=/^#.(data|routes|components|hooks)/]":
        "lib/ is the bottom layer. Pass the value in, or move this code up to the folder it needs.",
    },
  },
  {
    is: "An app root file",
    files: [
      `${UI}/{main.tsx,router.tsx,start.ts,globals.css,route-tree.gen.ts,vite-env.d.ts}`,
    ],
  },
];

const rest: Kind[] = [
  {
    is: "An end-to-end test",
    files: ["apps/{app}/e2e/{file}.test.ts"],
    exports: [],
  },
  { is: "A test helper", files: ["apps/{app}/e2e/{file}.fixture.ts"] },
  {
    is: "Code two apps share",
    files: ["packages/{package}/src/**.{ts,tsx,css}"],
  },
  {
    is: "Settings",
    text: {
      '^\\s*\\[+(?:lint|fmt)\\b|"(?:knip|eslintConfig|oxlint|prettier)":\\s*\\{|"(?:strict\\w*|noImplicit\\w+|noUnchecked\\w+|exactOptional\\w+)":':
        "Delete this. The rules come from jigo and are the same in every project.",
    },
    files: [
      "{apps,packages}/{name}/{file}.config.{ts,js,mjs}",
      "{apps,packages}/{name}/{package,app,tsconfig,components,tsr.config}.json",
      "apps/{app}/{index.html,Dockerfile,bunfig.toml,wrangler.jsonc,.env.example,.dev.vars.example,.gitignore}",
      "apps/{app}/public/**",
      "apps/{app}/assets/**",
      "{.github,scripts,infra}/**",
      "{package,tsconfig,knip,.mcp,t3}.json",
      "{bunfig,mise,.gitleaks}.toml",
      "{bun.lock,.gitignore,.gitattributes,.dockerignore,compose.yaml,LICENSE,.env.example}",
      "{.vscode,.claude,.codex}/{settings,extensions,hooks,config}.{json,toml}",
    ],
  },
  {
    is: "A database change",
    files: ["apps/api/migrations/**"],
    onlyNew: true,
    text: {
      "\\bdrop\\s+table\\b|\\balter\\s+table\\s+\\S+\\s+(?:drop|rename)\\b|__new_":
        "Add a column or table and stop using the old one. The old version still runs while this change is applied.",
    },
  },
  {
    is: "Notes for agents",
    files: ["AGENTS.md", "apps/{app}/AGENTS.md"],
    maxBytes: 1000,
  },
  { is: "The readme", files: ["README.md"], maxBytes: 6000 },
  { is: "A skill", files: ["{.claude,.codex,.gemini}/skills/**"] },
];

/** Apps whose framework is not chosen yet: only the protections apply. Delete this list once they follow `web`. */
const undecided: Kind[] = [
  {
    is: "Library code or a test in an app without a declared layout",
    files: [
      "apps/{web,mobile,marketing}/src/lib/**",
      "apps/{web,mobile,marketing}/e2e/**",
    ],
  },
  {
    is: "An app without a declared layout",
    files: ["apps/{web,mobile,marketing}/src/**"],
    never: pure,
  },
];

export const layout: Kind[] = [...api, ...undecided, ...web, ...rest];
