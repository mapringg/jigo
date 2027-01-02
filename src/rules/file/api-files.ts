import { CN, FOR_SCREENS, WRITTEN } from "../../same/written-files.ts";
import type { Kind } from "./kind.ts";
import { API, WRITTEN_BY_JIGO } from "./kind.ts";
import {
  HEALTH,
  inOrder,
  isLibrary,
  ownDefaults,
  rawInput,
  READY,
  sayRuns,
} from "./patterns/api.ts";
import {
  below,
  belowHelper,
  belowLibrary,
  BUN_DATABASE,
  checkedCollections,
  checkedRecords,
  inRepositories,
  oneDuplicateKey,
  oneForm,
  onlyDescribes,
  opensDatabase,
  opensOnly,
  queries,
  sharedFake,
  throughTables,
  withLimits,
} from "./patterns/database.ts";
import {
  always,
  inCommand,
  librarySettings,
  noBun,
  noOutside,
  onlyCommands,
  OWN_FOLDER,
  pure,
  readSettings,
  settings,
} from "./patterns/everywhere.ts";
import {
  answerNames,
  apiCleanUp,
  everyTestRuns,
  hasTest,
  hollow,
  hollowTable,
  inApiHelper,
  inApiTest,
  smallTitle,
  testHabits,
} from "./patterns/tests.ts";

export const api: Kind[] = [
  {
    is: "A route file",
    files: [`${API}/routes/{resource}.ts`],
    imports: [
      "#/factory.ts",
      "#/schemas/*",
      "#/{services,repositories}/{resource}.ts",
      "#/middleware/*",
      "#/lib/**",
      "@repo/shared/**",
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
      ...oneForm,
      "CallExpression[callee.property.name='defineHandler'] > ObjectExpression:first-child:not(:has(> Property[key.name='response']))":
        "Add response: <schema> to defineHandler, so no unchecked field leaves the API.",
      "CallExpression[callee.property.name='defineHandler'] > ObjectExpression:first-child > Property[key.name='body']":
        "Use json, or form for an upload. body also accepts a form that another website sends.",
      "CallExpression[callee.property.name=/^(get|post|patch|delete)$/] > Literal:first-child[value=/\\/:/] ~ :matches(CallExpression, Identifier):last-child:not(:has(ObjectExpression > Property[key.name='param']))":
        "Add param: <schema> to defineHandler here in the route, so that the part of the address is checked.",
      "CallExpression[callee.property.name=/^(get|post|patch|delete)$/] > :matches(ArrowFunctionExpression, FunctionExpression)":
        "Wrap it: factory.defineHandler({ response })(async (c) => ...).",
      "CallExpression[callee.property.name='respondWith'] > ArrowFunctionExpression[body.type='BlockStatement'], CallExpression[callee.property.name='respondWith'] > ArrowFunctionExpression[params.length<2] CallExpression[callee.property.name=/^(json|text|html|body)$/]:not([arguments.0.raw='null']), CallExpression[callee.property.name='respondWith'] CallExpression[callee.property.name='json']:not([arguments.0.type='Identifier']), CallExpression[callee.property.name=/^(json|text|html|body|newResponse)$/][callee.object.type='Identifier'][arguments.length>0]:not([arguments.0.raw='null']):not(CallExpression[callee.property.name='respondWith'] CallExpression)":
        "Return the value and name its schema in defineHandler({ response }). For another status, send the checked value as it is: .respondWith((c, value) => c.json(value, 201)).",
      "MemberExpression[object.property.name='req'][property.name='raw']":
        "Name the input's schema in defineHandler, which reads the request for you.",
      [rawInput]:
        "Name the input's schema in defineHandler({ param, query, json, form }) and read the second argument: async (c, { json }) => ...",
      "CallExpression[callee.object.name='Response'], NewExpression[callee.name='Response'], CallExpression[callee.object.name='JSON']":
        "Return the value and let defineHandler({ response }) check and send it.",
      "CallExpression[callee.property.name=/^(put|all|on|head|options)$/] > Literal:first-child[value=/^[*/]/]":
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
      "@repo/shared/**",
      "zod",
    ],
    exports: ["{resource}Tools"],
    onceEach: "#/repositories/*",
    never: { ...pure, ...throughTables, ...oneForm },
  },
  {
    is: "A service file",
    files: [`${API}/services/{resource}.ts`],
    imports: [
      "#/repositories/*",
      "#/services/**",
      "#/schemas/*",
      "#/tables/*",
      "#/lib/**",
      "@repo/shared/**",
      "#/env.ts",
      "node:crypto",
    ],
    never: {
      ...pure,
      ...throughTables,
      ...inRepositories,
      "ExportNamedDeclaration > VariableDeclaration":
        "Export only functions and types: export async function name() {}.",
    },
  },
  {
    is: "A part of a service",
    files: [`${API}/services/{resource}/{name}.ts`],
    never: {
      ...always,
      ...settings,
      ...noBun,
      ...noOutside,
      ...throughTables,
      ...inRepositories,
      ...below("routes|middleware|tools"),
    },
  },
  {
    is: "A repository file",
    files: [`${API}/repositories/{resource}.ts`],
    never: {
      ...always,
      ...settings,
      ...oneForm,
      ...below("routes|services|middleware|tools"),
      [`:matches(ImportDeclaration[importKind!='type'], ImportExpression)[source.value=/^(bun:sqlite|node:sqlite|better-sqlite3|mongodb|mongoose|pg|postgres|mysql2?|mariadb|redis|ioredis)(\\/|$)/], ${BUN_DATABASE}`]:
        "Open the database in #/lib/database.ts, and read it through a table, where a schema checks each record.",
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
    imports: ["zod", "#/schemas/*", "#/lib/**", "@repo/shared/**"],
    exports: ["*Schema", "type *"],
    never: {
      ...pure,
      ...hollow("any|unknown"),
      ...checkedCollections,
      ...oneDuplicateKey,
      ...queries,
    },
  },
  {
    is: "A table file",
    files: [`${API}/tables/{resource}.ts`],
    imports: [
      "zod",
      "drizzle-orm",
      "drizzle-orm/**",
      "#/env.ts",
      "#/lib/**",
      "#/schemas/*",
      "#/tables/*",
      "@repo/shared/**",
    ],
    never: { ...pure, ...hollowTable, ...onlyDescribes },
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
      "@repo/shared/**",
    ],
    exports: [],
    needs: hasTest,
    never: {
      ...everyTestRuns,
      ...testHabits,
      ...apiCleanUp,
      ...smallTitle,
      ...sharedFake,
      ...inApiTest,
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
      "ImportDeclaration[source.value='#/lib/request-log.ts'] > ImportSpecifier[imported.name='accessLog']":
        "Import accessLog and requestId from #/lib/request-log.ts, so every request leaves one line of the same form. jigo fix writes that file.",
      "CallExpression[callee.property.name='use'][arguments.length=1] > Identifier[name='requestId']":
        "Add .use(requestId) first, so an answer and its log line share an ID.",
      "CallExpression[callee.property.name='use'][arguments.length=1] > Identifier[name='accessLog']":
        "Add .use(accessLog) before .use(limitBody), so every request leaves one line.",
      "ImportDeclaration[source.value='#/lib/json-only.ts'] > ImportSpecifier[imported.name='jsonOnly']":
        "Import jsonOnly from #/lib/json-only.ts. jigo fix writes that file.",
      "CallExpression[callee.property.name='use'][arguments.length=1] > Identifier[name='limitBody']":
        "Add .use(limitBody), so one large request cannot fill the memory.",
      "CallExpression[callee.property.name='use'][arguments.length=1] > Identifier[name='authenticate']":
        "Add .use(authenticate). List open addresses in #/middleware/public-routes.ts.",
      "CallExpression[callee.property.name='use'][arguments.length=1] > Identifier[name='csrf']":
        "Add .use(csrf), so another website cannot send a signed-in person's request.",
      "CallExpression[callee.property.name='use'][arguments.length=1] > Identifier[name='jsonOnly']":
        "Add .use(jsonOnly), so a request body that was not checked is refused.",
      "CallExpression[callee.property.name='get'][arguments.0.value='/health']":
        sayRuns,
      "CallExpression[callee.property.name='onError']":
        "Add .onError(onError) after the last .route(...), so every refusal has one form.",
      "CallExpression[callee.property.name='notFound']":
        "End the chain with .notFound(onNotFound), so an unknown address is refused in the same form.",
    },
    never: {
      ...settings,
      ...inRepositories,
      ...inOrder,
      "CallExpression[callee.property.name=/^(use|get|route)$/] > MemberExpression CallExpression[callee.property.name=/^(onError|notFound)$/], CallExpression[callee.property.name='onError'] > MemberExpression CallExpression[callee.property.name='notFound']":
        "Put .onError(...) and then .notFound(...) last, after every .route(...).",
      "CallExpression[callee.property.name='route'] > Literal:first-child:not([value=/^\\/api\\/[a-z0-9-]+$/])":
        "Mount each resource at /api/<resource>.",
      "CallExpression[callee.property.name='route']:not(VariableDeclarator[id.name='app'] *), CallExpression[callee.property.name='use'] CallExpression[callee.property.name='route'], ExpressionStatement > CallExpression[callee.property.name=/^(use|route|onError|notFound)$/]":
        "Build the app in one chain, with every .use(...) before the first .route(...). Later ones do not protect earlier routes.",
      "CallExpression[callee.property.name=/^(get|post|put|patch|delete|all|on)$/] > Literal:first-child[value=/^[*/]/]:not([value=/^\\/(health|ready)$/])":
        "Put this address in #/routes/<resource>.ts, beside its test.",
      [`CallExpression[callee.property.name='get'][arguments.0.value='/health']:not(${HEALTH})`]:
        sayRuns,
      [`CallExpression[callee.property.name='get'][arguments.0.value='/ready']:not(${READY})`]:
        'Say whether the app can work, and nothing more. Before .use(authenticate), add .get("/ready", factory.defineHandler(async (c) => (await databaseAnswers()) ? { status: "ok" } : c.body(null, 503))).',
    },
  },
  {
    is: "The API's server file",
    files: [`${API}/server.ts`],
    beside: ["../bunfig.toml", "env.ts"],
    exports: [],
    needs: {
      "CallExpression[callee.name='serve']":
        "Start the server with serve({ fetch, hostname, port }) from #/lib/serve.ts, so every server waits and fails the same way. jigo fix writes that file.",
      "CallExpression[callee.name='stopOnSignals']":
        "Stop the server with stopOnSignals(ms, stop) from #/lib/stop.ts, so it finishes its work first. jigo fix writes that file.",
    },
    never: {
      ...settings,
      ...inRepositories,
      "CallExpression[callee.object.name='Bun'][callee.property.name='serve']":
        "Start the server with serve({ fetch, hostname, port }) from #/lib/serve.ts.",
      "CallExpression[callee.object.name='process'][callee.property.name=/^(on|once|exit)$/]":
        "Stop the server with stopOnSignals(ms, stop) from #/lib/stop.ts.",
    },
  },
  {
    is: "The server's settings",
    files: [`${API}/env.ts`],
    exports: ["env"],
    needs: {
      "ExportNamedDeclaration > VariableDeclaration > VariableDeclarator[id.name='env'] > CallExpression[callee.name='readEnv']":
        "Export one checked object: export const env = readEnv(z.object({ ...serverEnv, ... })), from #/lib/server-env.ts, so a wrong setting stops the start and not one person's request. jigo fix writes that file.",
      "VariableDeclarator[id.name='env'] > CallExpression[callee.name='readEnv'] SpreadElement[argument.name='serverEnv']":
        "Start the object with ...serverEnv from #/lib/server-env.ts, so NODE_ENV, HOST, PORT and SHUTDOWN_TIMEOUT_MS follow the same rules in every server.",
    },
    never: {
      "MemberExpression[object.name=/^(process|Bun)$/][property.name='env']":
        "Add the setting to the object in readEnv(...), which reads and checks it.",
      ...ownDefaults,
      "ObjectExpression > Property[key.name='NODE_ENV']":
        "Delete this. ...serverEnv has it, with the same rule in every server.",
    },
  },
  {
    is: "An API root file",
    files: [`${API}/{factory,client}.ts`],
    never: {
      ...settings,
      "ImportDeclaration[importKind!='type'][source.value=/^hono\\/client/] > ImportSpecifier[importKind!='type']":
        "Export only types here. An app builds its client with createApiClient(hc<AppType>, ...) from #/lib/api-client.ts, which encodes ids and ends a wait that takes too long.",
    },
  },
  {
    is: "The list of open addresses",
    files: [`${API}/middleware/public-routes.ts`],
    exports: ["publicRoutes"],
    needs: {
      "VariableDeclarator[id.name='publicRoutes'] > ArrayExpression":
        "Export publicRoutes as a list of exact addresses. End one with /* to open everything below it.",
    },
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
      "@repo/shared/**",
    ],
    never: {
      ...pure,
      ...throughTables,
      ...oneForm,
      "ImportDeclaration[source.value='hono/csrf']":
        "Build csrf with refuseOtherSites(origin) from #/lib/other-sites.ts. jigo fix writes that file.",
      "CallExpression[callee.object.name='publicRoutes']":
        "Use needsSignIn(c, publicRoutes) from #/lib/public-path.ts. jigo fix writes that file.",
      "ArrayExpression > Literal[value=/^\\//]":
        "List open addresses in #/middleware/public-routes.ts, so that one list shows them all.",
      [rawInput]:
        "No schema has checked this yet. Read input only in a route's handler.",
    },
  },
  {
    is: WRITTEN_BY_JIGO,
    files: [
      ...WRITTEN.map((name) =>
        name === CN || FOR_SCREENS.has(name)
          ? `apps/{web,mobile,marketing}/src/lib/${name}`
          : `apps/{app}/src/lib/${name}`,
      ),
      "packages/ui/src/lib/cn.ts",
    ],
  },
  { is: "An eval of AI answers", files: [`${API}/lib/evals/**`] },
  {
    is: "An API test helper",
    files: [`${API}/lib/{name}.fixture.ts`],
    never: {
      ...answerNames,
      ...sharedFake,
      ...inApiHelper,
      ...always,
      ...settings,
      ...belowHelper,
      "ImportDeclaration[source.value=/^@mapringg\\/jigo\\/e2e\\//]":
        "Move this to apps/<app>/e2e/shared/. An API's helpers do not know the launcher.",
    },
  },
  {
    is: "A command of an API",
    files: [`${API}/commands/{name}.ts`],
    exports: [],
    never: {
      ...always,
      ...readSettings,
      ...inCommand,
      ...OWN_FOLDER,
      ...noOutside,
      ...inRepositories,
    },
  },
  {
    is: "The file that opens the database",
    files: [`${API}/lib/database.ts`],
    never: { ...opensDatabase, ...withLimits },
  },
  {
    is: "A file that opens a database",
    files: [`${API}/lib/{open-database,migrate-database}.ts`],
    never: { ...opensDatabase, ...withLimits, ...oneDuplicateKey },
  },
  {
    is: "The file that starts a local database",
    files: [`${API}/lib/containers.ts`],
    never: { ...opensDatabase, ...oneDuplicateKey },
  },
  {
    is: "Types of a package",
    files: [`${API}/lib/{name}.d.ts`],
    never: always,
  },
  {
    is: "API library code",
    files: [`${API}/lib/{name}.ts`],
    needs: isLibrary,
    never: {
      ...sharedFake,
      ...always,
      ...librarySettings,
      ...onlyCommands,
      ...noOutside,
      ...inRepositories,
      ...opensOnly,
      ...belowLibrary,
    },
  },
];
