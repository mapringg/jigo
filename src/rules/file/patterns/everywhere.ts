const NOW_AS_TEXT =
  "CallExpression[callee.property.name='toISOString']:matches([callee.object.callee.name='Date'][callee.object.arguments.length=0], [callee.object.callee.name='Date'][callee.object.arguments.0.callee.object.name='Date'][callee.object.arguments.0.callee.property.name='now'])";

const NAMES_TOKEN =
  ":matches(Literal[value=/token|jwt|session[-_]?id(?!le)|^(session|auth)$/i], Identifier[name=/token|jwt|session_?id(?!le)/i])";

export const always = {
  [`CallExpression[callee.property.name=/^(slice|substring)$/][arguments.0.value=0][arguments.1.value<11] > MemberExpression > ${NOW_AS_TEXT}, :matches(MemberExpression[property.value=0], VariableDeclarator[id.elements.0.type=/^(Identifier|AssignmentPattern)$/]) > CallExpression[callee.property.name='split'] > MemberExpression > ${NOW_AS_TEXT}`]:
    "This is the day in UTC, which is wrong near midnight. Get the day from #/lib/format.ts.",
  [`CallExpression[callee.property.name='setItem'] ${NAMES_TOKEN}, CallExpression[callee.name='writeStored'] > * ~ ${NAMES_TOKEN}, CallExpression[callee.name='writeStored'] > * ~ * ${NAMES_TOKEN}, AssignmentExpression[left.object.name=/^(local|session)Storage$/]`]:
    "Keep the token in memory. Any script on the page can read browser storage.",
  "Literal[value='/api/health']":
    "Use /health. Every app answers its health check there.",
};

export const USE_JSON_HELPERS =
  "Use parseJson(schema, text), safeParseJson(schema, text) or stringifyJson(value) from #/lib/json.ts, so every value that is read is checked. jigo fix writes that file.";

export const checkedJson = {
  "MemberExpression[object.name='JSON'][property.name=/^(parse|stringify)$/]:not(CallExpression[callee.property.name=/^(evaluate|evaluateHandle|waitForFunction|addInitScript)$/] *)":
    USE_JSON_HELPERS,
};

export const oneError = {
  ":matches(NewExpression[callee.name='HTTPException'], ImportSpecifier[imported.name='HTTPException'][local.name!='HTTPException'])":
    "Refuse with new ApiError(code, { message?, issues?, details?, headers?, cause? }) from #/lib/errors.ts, and add a missing code to #/lib/error-codes.ts, so every answer has one form.",
};

export const readSettings = {
  "MemberExpression[object.name=/^(process|Bun)$/][property.name='env']":
    "Read settings from #/env.ts in an API and #/lib/env.ts in an app, which check them at start.",
  "MetaProperty + Identifier[name='env'], MemberExpression[object.type='MetaProperty'][property.name='env']":
    "Read settings from #/lib/env.ts, which checks them at start.",
};

export const settings = {
  ...readSettings,
  "ImportDeclaration[source.value=/\\/server-env(\\.ts)?$/]":
    "Read settings from #/env.ts, which checks them at start.",
};

export const librarySettings = {
  ...readSettings,
  "ImportDeclaration[source.value=/\\/server-env(\\.ts)?$/]":
    "Read settings from #/env.ts, which checks them at start. Only a command in src/commands/ has its own const env = readEnv(z.object({ ... })).",
};

export const taken = (names: string) =>
  `MemberExpression[object.name=/^(process|Bun)$/][property.name=/^(${names})$/], VariableDeclarator[init.name=/^(process|Bun)$/] > ObjectPattern > Property[key.name=/^(${names})$/], ImportDeclaration[source.value=/^(node:)?process$/] > ImportSpecifier[imported.name=/^(${names})$/]`;

export const inCommand = {
  [taken("argv")]:
    'Read the input with parseArgs from node:util: const { values } = parseArgs({ options: { name: { type: "string" } } }). It reads what a person typed, and refuses an option that it does not know. Give a program that another one starts its values in env.',
  "CallExpression[callee.object.name='process'][callee.property.name='exit'][arguments.0.value=1], AssignmentExpression[left.object.name='process'][left.property.name='exitCode'][right.value=1]":
    "Throw an Error that says what is wrong and what to type. Bun prints it and ends with code 1.",
};

export const onlyCommands = {
  [taken("argv|exit|exitCode")]:
    "Only a command reads what a person typed, or ends the program. Move this to src/commands/<name>.ts.",
};

export const OWN_FOLDER = {
  "MemberExpression[object.type='MetaProperty'][property.name=/^(url|dir)$/]":
    'Use import.meta.dirname, such as path.resolve(import.meta.dirname, "../data"), or import.meta.filename for this file itself.',
};

export const noBun = {
  "Identifier[name='Bun']":
    "Only repositories/ and lib/ may use Bun's network, file and SQL functions. Add a function there and call it.",
};

export const noOutside = {
  "CallExpression[callee.name='fetch'], MemberExpression[object.name=/^(globalThis|window|self|Bun)$/][property.name=/^(fetch|Bun|WebSocket)$/], NewExpression[callee.name=/^(WebSocket|EventSource|XMLHttpRequest)$/], MemberExpression[property.name='sendBeacon'], :matches(ImportDeclaration[importKind!='type'], ImportExpression)[source.value=/^(node:https?|undici|openai|@ai-sdk\\/.+|@anthropic-ai\\/.+)$/]":
    "Call an outside service from #/repositories/<service>.ts in the API, and our own API through #/lib/api/client.ts in an app.",
};

export const pure = {
  ...always,
  ...settings,
  ...noBun,
  ...noOutside,
  "MemberExpression[property.name=/^toLocale(Date|Time)?String$/], Identifier[name='Intl']":
    "Format dates and numbers in #/lib/format.ts, which fixes the language and time zone.",
  "CallExpression[callee.name=/^set(Timeout|Interval)$/]":
    "Schedule work with #/lib/timer.ts.",
  "Identifier[name=/^(localStorage|sessionStorage)$/]":
    "Use #/lib/storage.browser.ts. Never store a token there.",
};

export const ownWays = {
  "Property[key.name='shouldRedactErrors']":
    "Delete this. queryClientWith decides which errors the browser may see: a RequestError, an error with a digest, and a notFound that holds only a routeId. Any other error could show something private.",
  "AssignmentExpression[left.object.name=/^(globalThis|window|self)$/][left.property.name='fetch']":
    "Give the client its own fetch: createApiClient(hc<AppType>, { address, send }). A changed global also changes other libraries, and depends on what ran first.",
  "CallExpression[callee.name='hc'], CallExpression[callee.object.name='hc']":
    "Build the client with createApiClient(hc<AppType>, { address, headers, slower }) from #/lib/api-client.ts, which encodes ids and ends a wait that takes too long. jigo fix writes that file.",
  "ImportDeclaration[source.value=/^hono\\/client/] > ImportSpecifier[imported.name=/^(parseResponse|DetailedError)$/], ExportNamedDeclaration[source.value=/^hono\\/client/] > ExportSpecifier[local.name=/^(parseResponse|DetailedError)$/]":
    "Read an answer with read(...) from #/lib/api-client.ts, and look at the RequestError that it throws, from #/lib/request-error.ts. jigo fix writes both files.",
  "ClassDeclaration[superClass.name=/Error$/], ClassExpression[superClass.name=/Error$/]":
    "Use RequestError from #/lib/request-error.ts, which has a status, a code and details, so every screen handles one kind of failure. For another end than a failure, return a value.",
  "Property[key.name='param'] CallExpression[callee.name='encodeURIComponent']":
    "Give the id as it is. createApiClient encodes it, and would do it twice.",
  "Property[key.name=/^(queryKey|mutationKey)$/] > ArrayExpression, Property[key.name=/^(queryKey|mutationKey)$/] > TSAsExpression > ArrayExpression":
    "Write the key in #/data/<resource>/keys.ts, and use <resource>Keys.<name>(...) here, so a refresh finds every read.",
  "MemberExpression[property.name='setDefaultOptions']":
    "Give the options to queryClientWith({ defaultOptions }) from #/lib/query-client.ts.",
  "NewExpression[callee.name='QueryClient']":
    "Make it with queryClientWith({ queryCache, defaultOptions }) from #/lib/query-client.ts, which knows how long data stays fresh and what may be tried again. jigo fix writes that file.",
  "Property[key.name='defaultOptions'] Property[key.name=/^(queries|mutations)$/] Property[key.name=/^(networkMode|retry|staleTime)$/]:not(Property[key.name='meta'] *, Property[key.name='defaultOptions'] :function *)":
    "Delete this. queryClientWith decides it. A read that needs another value sets it in its own query file.",
};

export const NO_GOOGLE_FONT =
  "Install the font from @fontsource-variable or @fontsource, and import it. Google then learns nothing about the people who visit.";
