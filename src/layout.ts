export type Kind = {
  is: string;
  files: string[];
  imports?: string[];
  exports?: string[];
  never?: Record<string, string>;
  needs?: Record<string, string>;
  onceEach?: string;
  beside?: string[];
  text?: Record<string, string>;
  onlyNew?: boolean;
  byRoute?: boolean;
  maxBytes?: number;
};

export const builtWith: Record<string, string[]> = {
  api: ["hono"],
  mobile: ["expo"],
  website: ["astro"],
  web: ["@tanstack/react-router", "@tanstack/react-start"],
};

const API = "apps/{api}/src";
const WEB = "apps/{start}/src";
const UI = "apps/{web,mobile}/src";
const SCROLLS = String.raw`Literal[value=/\boverflow(-y)?-(auto|scroll)/]`;
const ROUTER = "apps/{web}/src";
const MOBILE = "apps/{mobile}/src";
const SITE = "apps/{website}/src";

const MEDIA = "{woff2,woff,ttf,otf,png,jpg,jpeg,gif,webp,avif,svg,ico,txt}";

const NOW_AS_TEXT =
  "CallExpression[callee.property.name='toISOString']:matches([callee.object.callee.name='Date'][callee.object.arguments.length=0], [callee.object.callee.name='Date'][callee.object.arguments.0.callee.object.name='Date'][callee.object.arguments.0.callee.property.name='now'])";

const NAMES_TOKEN =
  ":matches(Literal[value=/token|jwt|session[-_]?id(?!le)|^(session|auth)$/i], Identifier[name=/token|jwt|session_?id(?!le)/i])";

const always = {
  [`CallExpression[callee.property.name=/^(slice|substring)$/][arguments.0.value=0][arguments.1.value<11] > MemberExpression > ${NOW_AS_TEXT}, :matches(MemberExpression[property.value=0], VariableDeclarator[id.elements.0.type=/^(Identifier|AssignmentPattern)$/]) > CallExpression[callee.property.name='split'] > MemberExpression > ${NOW_AS_TEXT}`]:
    "This is the day in UTC, which is wrong near midnight. Get the day from #/lib/format.ts.",
  [`CallExpression[callee.property.name='setItem'] ${NAMES_TOKEN}, CallExpression[callee.name='writeStored'] > * ~ ${NAMES_TOKEN}, CallExpression[callee.name='writeStored'] > * ~ * ${NAMES_TOKEN}, AssignmentExpression[left.object.name=/^(local|session)Storage$/]`]:
    "Keep the token in memory. Any script on the page can read browser storage.",
  "Literal[value='/api/health']":
    "Use /health. Every app answers its health check there.",
};

const WRITTEN_BY_JIGO = "Code that jigo writes";

const USE_JSON_HELPERS =
  "Use parseJson(schema, text), safeParseJson(schema, text) or stringifyJson(value) from #/lib/json.ts, so every value that is read is checked. jigo fix writes that file.";

const checkedJson = {
  "MemberExpression[object.name='JSON'][property.name=/^(parse|stringify)$/]:not(CallExpression[callee.property.name=/^(evaluate|evaluateHandle|waitForFunction|addInitScript)$/] *)":
    USE_JSON_HELPERS,
};

const oneError = {
  ":matches(NewExpression[callee.name='HTTPException'], ImportSpecifier[imported.name='HTTPException'][local.name!='HTTPException'])":
    "Refuse with new ApiError(code, { message?, issues?, details?, headers?, cause? }) from #/lib/errors.ts, and add a missing code to #/lib/error-codes.ts, so every answer has one form.",
};

const readSettings = {
  "MemberExpression[object.name=/^(process|Bun)$/][property.name='env']":
    "Read settings from #/env.ts in an API and #/lib/env.ts in an app, which check them at start.",
  "MetaProperty + Identifier[name='env'], MemberExpression[object.type='MetaProperty'][property.name='env']":
    "Read settings from #/lib/env.ts, which checks them at start.",
};

const settings = {
  ...readSettings,
  "ImportDeclaration[source.value=/\\/server-env(\\.ts)?$/]":
    "Read settings from #/env.ts, which checks them at start.",
};

const librarySettings = {
  ...readSettings,
  "ImportDeclaration[source.value=/\\/server-env(\\.ts)?$/]":
    "Read settings from #/env.ts, which checks them at start. Only a command in src/commands/ has its own const env = readEnv(z.object({ ... })).",
};

const taken = (names: string) =>
  `MemberExpression[object.name=/^(process|Bun)$/][property.name=/^(${names})$/], VariableDeclarator[init.name=/^(process|Bun)$/] > ObjectPattern > Property[key.name=/^(${names})$/], ImportDeclaration[source.value=/^(node:)?process$/] > ImportSpecifier[imported.name=/^(${names})$/]`;

const inCommand = {
  [taken("argv")]:
    'Read the input with parseArgs from node:util: const { values } = parseArgs({ options: { name: { type: "string" } } }). It reads what a person typed, and refuses an option that it does not know. Give a program that another one starts its values in env.',
  "CallExpression[callee.object.name='process'][callee.property.name='exit'][arguments.0.value=1], AssignmentExpression[left.object.name='process'][left.property.name='exitCode'][right.value=1]":
    "Throw an Error that says what is wrong and what to type. Bun prints it and ends with code 1.",
};

const onlyCommands = {
  [taken("argv|exit|exitCode")]:
    "Only a command reads what a person typed, or ends the program. Move this to src/commands/<name>.ts.",
};

const OWN_FOLDER = {
  "MemberExpression[object.type='MetaProperty'][property.name=/^(url|dir)$/]":
    'Use import.meta.dirname, such as path.resolve(import.meta.dirname, "../data"), or import.meta.filename for this file itself.',
};

const LAUNCHER_OPTION =
  "Property:matches([key.name=/^(build|built|dev|copies|lanes)$/], [key.value=/^(build|built|dev|copies|lanes)$/]):has(Property[key.name='type'])";
const LISTS = [
  "CallExpression[callee.name='runApp'] > ObjectExpression > Property[key.name='options']",
  "VariableDeclarator[id.name='options']",
].flatMap((place) => [
  place,
  `${place} > TSAsExpression`,
  `${place} > TSSatisfiesExpression`,
]);

const noOwnLauncher = {
  "ImportSpecifier[imported.name='runCommands']":
    "Use runApp. It starts, checks and stops the services by itself.",
  [LISTS.map(
    (place) => `${place} > ObjectExpression > ${LAUNCHER_OPTION}`,
  ).join(", ")]:
    "Delete this option. runApp builds by default, and knows --dev and --copies. Give a service build and dev beside its command.",
};

const renamed = (modules: string, usual: string) =>
  `Program:has(ImportDeclaration[importKind!='type'][source.value=/^${modules}$/] > :matches(ImportDefaultSpecifier, ImportNamespaceSpecifier):not([local.name=/^${usual}$/]))`;

const RENAMED_HTTP = renamed(
  "(node:)?(https?|http2|net)",
  "(https?|http2|net)",
);

const noOwnServer = (message: string) => ({
  [`${RENAMED_HTTP} CallExpression[callee.property.name=/^create(Secure)?Server$/], ${RENAMED_HTTP} NewExpression[callee.property.name='Server'], ${renamed("bun", "Bun")} CallExpression[callee.property.name=/^(serve|listen)$/]`]:
    message,
  "ImportDeclaration[importKind!='type'][source.value=/^(bun|@hono\\/node-server|(node:)?(https?|http2|net))$/] > ImportSpecifier[importKind!='type'][imported.name=/^(createServer|createSecureServer|serve|listen|Server)$/], CallExpression[callee.object.name=/^(https?|http2|net)$/][callee.property.name=/^create(Secure)?Server$/], NewExpression[callee.object.name=/^(https?|http2|net)$/][callee.property.name='Server'], CallExpression[callee.object.name='Bun'][callee.property.name=/^(serve|listen)$/]":
    message,
});

const noOwnProcess = {
  "ImportDeclaration[source.value=/^(bun|(node:)?child_process)$/] > ImportSpecifier[imported.name=/^(spawn|fork)$/], CallExpression[callee.property.name=/^(spawn|fork)$/]:not(MemberExpression[property.name=/^(exited|stdout)$/] > CallExpression)":
    "Name this program as a service of runApp, so that down stops it.",
};

const exported = (name: string) =>
  `ExportNamedDeclaration > VariableDeclaration > VariableDeclarator[id.name='${name}'], ExportSpecifier[exported.name='${name}']`;

const SIGNED_IN =
  "Export const signedIn = { signIn, signOut }, and name this file in the launcher as signedIn. jigo runs the server.";
const ANSWERS =
  'Export const answers = { "POST /users/:id": (request, { id }) => Response.json({ id }) }, and name this file in the launcher as answers. jigo runs the server.';

const inScript = {
  ...inCommand,
  ...OWN_FOLDER,
  "ImportDeclaration[source.value=/^(node:)?(fs|path)$/][importKind!='type'] > ImportSpecifier[importKind!='type']":
    'Import it whole: import fs from "node:fs" and import path from "node:path".',
};

const noBun = {
  "Identifier[name='Bun']":
    "Only repositories/ and lib/ may use Bun's network, file and SQL functions. Add a function there and call it.",
};

const noOutside = {
  "CallExpression[callee.name='fetch'], MemberExpression[object.name=/^(globalThis|window|self|Bun)$/][property.name=/^(fetch|Bun|WebSocket)$/], NewExpression[callee.name=/^(WebSocket|EventSource|XMLHttpRequest)$/], :matches(ImportDeclaration[importKind!='type'], ImportExpression)[source.value=/^(node:https?|undici|openai|@ai-sdk\\/.+|@anthropic-ai\\/.+)$/]":
    "Call an outside service from #/repositories/<service>.ts in the API, and our own API through #/lib/api/client.ts in an app.",
};

const pure = {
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

const noServerFn = {
  "ImportSpecifier[imported.name='createServerFn']":
    "Make a server function only in #/data/<resource>/<name>-server.ts, where its input and session are checked.",
};

const CALLS_API = String.raw`CallExpression[callee.property.name=/^\$(get|post|patch|put|delete)$/]`;

const asksInSite = {
  [CALLS_API]:
    "Ask the API only in #/lib/api/, and import the function that asks here.",
};

const asksInData = {
  [CALLS_API]:
    "Ask the API only in #/data/<resource>/<name>-query.ts or <name>-mutation.ts.",
};

const leavesInARead = {
  "CallExpression[callee.name='redirect']":
    "Never throw a redirect in a read. Once the page is on its way, the web server can't send one, so the person sees a general error. Redirect in beforeLoad of the page. When the session has ended, leaveWhenSignedOut in #/router.tsx leads to the sign-in page.",
  "CallExpression[callee.name='notFound'] > ObjectExpression > Property[key.name=/^(data|headers)$/]":
    "Delete this. The browser can get it as it is, with anything private in it. A notFound in a read may only hold a routeId.",
};

const ownWays = {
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

const queryParts = {
  "Property[key.name=/^(queryFn|mutationFn)$/], CallExpression[callee.name=/^(queryOptions|infiniteQueryOptions)$/]":
    "Put it in #/data/<resource>/<name>-query.ts or <name>-mutation.ts, where every read and change is.",
};

const onlyInData = {
  ...queryParts,
  ...asksInData,
};

const typedAddress = {
  ":matches(Literal[value=/^\\/api\\//], TemplateElement[value.raw=/^\\/api\\//])":
    'Name the address through the typed client: client.api.notes[":id"].$get({ param: { id } }). A wrong address or answer then fails the type check. Use .$path(...) where a link needs it.',
};

const readsAnswers = {
  ...typedAddress,
  [`${CALLS_API}:not(CallExpression[callee.name='read'] > *)`]:
    "Put read(...) from #/lib/api-client.ts around it, which throws a RequestError when the API refuses. An answer that is no JSON or text, such as a stream or a file, belongs in #/lib/api/.",
};

const asksInOnePlace = {
  "CallExpression[callee.name='fetch'], CallExpression[callee.object.name=/^(globalThis|window|self)$/][callee.property.name='fetch']":
    "Ask our API through the client in #/lib/api/client.ts. Any other request belongs in #/lib/api/ too.",
};

const SAVE =
  ":matches(CallExpression[callee.name=/^(useMutation|mutationOptions)$/], CallExpression[callee.name=/^(useMutation|mutationOptions)$/] > TSSatisfiesExpression) > ObjectExpression";

const EXPORTED = "ExportNamedDeclaration >";

const savesOnce = {
  [`${EXPORTED} FunctionDeclaration[params.length>0], ${EXPORTED} VariableDeclaration > VariableDeclarator > :function[params.length>0]`]:
    "The hook takes nothing. Give every value when saving, as one object: mutationFn: async ({ id, ...json }) => .... One hook then works for every row.",
  "Property[key.name='mutationFn'] > :function > Identifier.params[typeAnnotation.typeAnnotation.type='TSObjectKeyword']":
    "Name the fields, such as { id: string; name: string }. object lets a wrong value through the type check.",
  [`${SAVE}:has(> Property[key.name='onMutate']:has(CallExpression[callee.property.name=/^set(Query|Queries)Data$/])):not(:has(> Property[key.name='onError']))`]:
    "Add onError, and put back what onMutate changed. Otherwise the screen shows a change that was never saved.",
  "ImportDeclaration[source.value=/^(sonner|@repo\\/ui\\/toaster|#\\/lib\\/(say|toast|toaster)\\.tsx?)$/]":
    "Show the message where the person pressed the button, after await. The same change may need other words elsewhere.",
  [`${SAVE} > Property[key.name='retry']`]:
    "Delete this. A change that is sent again can be saved twice. Let the person press the button again.",
  "UnaryExpression[operator='void'] > CallExpression[callee.property.name=/^(invalidate|refetch|reset)Queries$/]:not(Property[key.name=/^on(Error|Settled)$/] *)":
    "Return it: onSuccess: async () => queryClient.invalidateQueries({ queryKey: ... }). A save is done when the screen shows the new data.",
  [`${SAVE} > Property[key.name='onError'] CallExpression[callee.property.name=/^(invalidate|refetch|reset)Queries$/]:not(UnaryExpression[operator='void'] *, Property[key.name='onError'] > :function :function *)`]:
    "Don't wait here: onError: () => { void queryClient.invalidateQueries({ queryKey: ... }); }. The person hears of the refusal only when onError ends.",
  [`${SAVE} > Property[key.name=/^on(Error|Settled)$/] > :matches(Identifier, MemberExpression).value`]:
    "Write the function here: onError: (error) => { showError(error); }. Put void before a refresh. The person hears of the refusal only when onError ends.",
  [`${SAVE} > Property[key.name='onSettled'] CallExpression[callee.property.name=/^(invalidate|refetch|reset)Queries$/]`]:
    "Return the refresh in onSuccess, so a save is done when the screen shows the new data. If a refusal needs one too, write it in onError with void, so the person hears of the refusal at once.",
};

const ONLY_NO_STORE = "private, no-store";

const keepsNothing = {
  "Literal[value=/^(?=.*\\bno-store\\b)(?=.*\\b(no-cache|max-age|must-revalidate)\\b)/i]": `Write "${ONLY_NO_STORE}". no-store already says that nobody may keep the answer.`,
};

const sharedHelper = (names: string, file: string) => ({
  [`FunctionDeclaration[id.name=/^(${names})$/], VariableDeclarator[id.name=/^(${names})$/]`]: `Take it from #/lib/${file}, so the name means the same in every project. jigo fix writes that file.`,
});

const oneHelper = {
  ...sharedHelper("useRead|startReads?", "reads.ts"),
  ...sharedHelper("createStore|valueStore", "store.ts"),
  ...sharedHelper("useTryAgain", "try-again.ts"),
  ...sharedHelper("parseSearch|stringifySearch|pageSearch", "page-search.ts"),
  ":not(ThrowStatement) > CallExpression[callee.name=/^(notFound|redirect)$/]:not(:has(> ObjectExpression:has(> Property[key.name='throw'][value.value=true])))":
    "Write notFound({ throw: true }) or redirect({ to, throw: true }). If TypeScript must know that the code stops there, write throw notFound() instead. A call that nobody throws does nothing.",
};

const signedOutInOnePlace = {
  ":matches(BinaryExpression, SwitchCase) > Literal[value=401], :matches(BinaryExpression, SwitchCase) > Literal[value='unauthenticated']":
    "Ask isSignedOut(error) from #/lib/signed-out.ts. The page is left for the sign-in page only in #/router.tsx, with leaveWhenSignedOut. A request outside TanStack Query calls reportSignedOut() from the same file. jigo fix writes that file.",
};

const storesInOnePlace = {
  "ImportSpecifier[imported.name='useSyncExternalStore']":
    "Keep a shared value with createStore(initial) from #/lib/store.ts. To watch the browser or a library, write #/hooks/use-<name>.ts. jigo fix writes the first file.",
};

const NO_GOOGLE_FONT =
  "Install the font from @fontsource-variable or @fontsource, and import it. Google then learns nothing about the people who visit.";

const noGoogleFont = {
  "Literal[value=/\\bfonts\\.(googleapis|gstatic)\\.com\\b/], TemplateElement[value.raw=/\\bfonts\\.(googleapis|gstatic)\\.com\\b/]":
    NO_GOOGLE_FONT,
};

const triesAgain = {
  "CallExpression[callee.property.name='invalidate']:matches([callee.object.name='router'], [callee.object.callee.name='useRouter'])":
    "On an error page, try again with useTryAgain(reset) from #/lib/try-again.ts, which also forgets the failed reads. Without that, some of them are never asked for again. After a save, refresh the data with invalidateQueries. jigo fix writes that file.",
  "Program:has(ImportSpecifier[imported.name='ErrorComponentProps']):has(:matches(ObjectPattern > Property[key.name='reset'], MemberExpression[object.name='props'][property.name='reset'])):not(:has(ImportSpecifier[imported.name=/^(useTryAgain|useQueryErrorResetBoundary)$/]))":
    "Try again with useTryAgain(reset) from #/lib/try-again.ts. Without it, some reads that failed are never asked for again, however often a person presses the button. jigo fix writes that file.",
};

const refreshesOnce = {
  "ExpressionStatement:has(CallExpression[callee.property.name='cancelQueries']) + :matches(ExpressionStatement, ReturnStatement, VariableDeclaration):has(CallExpression[callee.property.name='invalidateQueries'])":
    "Leave out cancelQueries before invalidateQueries, which stops the running reads by itself. With it, a list that waits for such a read can stay loading forever.",
};

const inWeb = {
  ...triesAgain,
  ...refreshesOnce,
  ...noGoogleFont,
  ...pure,
  ...oneHelper,
  ...keepsNothing,
  ...noServerFn,
};

const inLibrary = {
  ...noGoogleFont,
  ...onlyCommands,
  ...always,
  ...oneHelper,
  ...storesInOnePlace,
  ...keepsNothing,
  ...noServerFn,
  ...settings,
  "Identifier[name=/^(localStorage|sessionStorage)$/]":
    "Use readStored, writeStored and removeStored from #/lib/storage.browser.ts, which also work when the browser refuses storage. Never store a token there. jigo fix writes that file.",
  "CallExpression[callee.name=/^set(Timeout|Interval)$/], CallExpression[callee.object.name=/^(globalThis|window|self)$/][callee.property.name=/^set(Timeout|Interval)$/]":
    "Schedule work with runAfter, runEvery or sleep from #/lib/timer.ts. jigo fix writes that file.",
  "ImportDeclaration[source.value=/^#.(data|routes|app|pages|components|hooks)\\//]":
    "lib/ is the bottom layer. Pass the value in, or move this code up to the folder it needs.",
};

const headInOnePlace = {
  "JSXOpeningElement[name.name=/^(meta|link)$/]":
    "Put it in head of #/routes/__root.tsx: rootHead({ title, styles, icons, fonts, meta, links }) from #/lib/root-head.ts. jigo fix writes that file.",
  "JSXOpeningElement[name.name='script']:not(:has(JSXAttribute[name.name=/^(src|type)$/]))":
    "Use <ScriptOnce> from @tanstack/react-router. It runs before the page is drawn and is not sent a second time.",
};

const readsOneWay = {
  "VariableDeclarator[init.callee.name='useSuspenseQuery'] > ObjectPattern[properties.length=1] > Property[key.name='data'], MemberExpression[property.name='data'] > CallExpression[callee.name='useSuspenseQuery']":
    "Read with useRead(<name>QueryOptions()) from #/lib/reads.ts, which returns the data. useSuspenseQuery is only for a screen that also needs refetch or isFetching. jigo fix writes that file.",
  "ObjectPattern > Property[key.name='mutateAsync'][value.name='mutateAsync']":
    "Give it a name that says what is saved: const { mutateAsync: addNote } = useAddNoteMutation().",
  "ObjectPattern > Property[key.name='mutate'], MemberExpression[property.name='mutate']":
    "Use mutateAsync with a name that says what is saved, and handle its failure here. The code can then wait for the save.",
};

const FIXED_WORDS =
  "Show fixed words, chosen by error.status or error.code. The text of an error is for the log, as in report(error). A server also draws it into the page, with internal addresses. Call a problem with a field an issue, not an error.";

const hidesErrorText = {
  "MemberExpression[property.name=/^(message|stack)$/]:matches([object.name='error'], [object.property.name='error']), VariableDeclarator[init.name='error'] > ObjectPattern > Property[key.name=/^(message|stack)$/]":
    FIXED_WORDS,
  "JSXExpressionContainer MemberExpression[property.name=/^(reason|cause)$/]:matches([object.name='error'], [object.property.name='error']), VariableDeclarator[init.name='error'] > ObjectPattern > Property[key.name=/^(reason|cause)$/], JSXExpressionContainer TemplateLiteral > Identifier[name='error'], JSXExpressionContainer > CallExpression[callee.name='String']:matches([arguments.0.name='error'], [arguments.0.property.name='error']), JSXExpressionContainer :not(NewExpression) > CallExpression[callee.name='String']:matches([arguments.0.name='error'], [arguments.0.property.name='error']), JSXExpressionContainer CallExpression[callee.property.name='toString']:matches([callee.object.name='error'], [callee.object.property.name='error'])":
    FIXED_WORDS,
};

const WHEN_RUNNING = "JSXSpreadAttribute[argument.name='whenRunning']";

const givesBackEarlyInput = {
  [[
    `JSXOpeningElement[name.name='html']:not(:has(${WHEN_RUNNING}))`,
    `JSXOpeningElement[name.name='html'] > ${WHEN_RUNNING} ~ :matches(JSXSpreadAttribute, JSXAttribute[name.name=/^on(DragEnd|Encrypted)Capture$/])`,
    "ImportDeclaration[source.value!='#/lib/early-input.ts'] ImportSpecifier[imported.name='whenRunning']",
  ].join(", ")]:
    'Write <html lang="en" {...whenRunning}>, with whenRunning from #/lib/early-input.ts and nothing after it that may replace its handlers. Without it, what a person types before the page runs is lost. jigo fix writes that file.',
};

const TITLE =
  "JSXElement[openingElement.name.name='title']:not(JSXElement[openingElement.name.name='svg'] *)";
const TITLE_VALUE = "JSXExpressionContainer";
const FIXED_OR_IN_PARTS = [
  String.raw`JSXText[value=/\S|^[^\n]+$/]`,
  `${TITLE_VALUE} ~ ${TITLE_VALUE}`,
  `${TITLE_VALUE} > Literal`,
  `${TITLE_VALUE} > TemplateLiteral[expressions.length=0]`,
  `${TITLE_VALUE} > MemberExpression[computed=false] Identifier.object[name=/copy$/i]`,
  `${TITLE_VALUE} > CallExpression[arguments.length=1]:matches([callee.type='Identifier'], [callee.property.name='t']) > :matches(Literal, TemplateLiteral[expressions.length=0])`,
  `${TITLE_VALUE} > CallExpression[arguments.length=1] > MemberExpression.arguments[computed=false] Identifier.object[name=/copy$/i]`,
].join(", ");
const PAGE_TITLES = `Program:not(:has(CallExpression[callee.name=/^use(Read|Suspense(Query|Queries|InfiniteQuery))$/])) ${TITLE}, ${TITLE}:has(${FIXED_OR_IN_PARTS})`;

const screen = {
  ...givesBackEarlyInput,
  ...hidesErrorText,
  ...inWeb,
  ...headInOnePlace,
  ...readsOneWay,
  ...signedOutInOnePlace,
  ...storesInOnePlace,
  [PAGE_TITLES]:
    "Give the page its title in the route: head: pageHead(title). Write pageHead once in #/lib/page-head.ts, with the name of the product. Only a title that comes from a read, such as a name, stands in a component: <title>{pageTitle(profile.name)}</title>, in the file that calls useRead. Write pageTitle beside pageHead. Give it one string, because React leaves the tab empty if a title has several parts. The route keeps a general title, which shows until the read ends.",
  "ImportSpecifier[imported.name=/^(useQuery|useQueries|useInfiniteQuery)$/]":
    "Read with useRead(<name>QueryOptions()) from #/lib/reads.ts, which also runs on the server. Keep what a person chose, such as a filter, in the page address.",
  "ImportSpecifier[imported.name='useMutation']":
    "Change data only in #/data/<resource>/<name>-mutation.ts, and call its use<Name>Mutation() here.",
  "CallExpression[callee.property.name='invalidate']:not([callee.object.name='router'], [callee.object.callee.name='useRouter'])":
    "Refresh data in the mutation file: onSuccess: async () => queryClient.invalidateQueries({ queryKey: ... }).",
  "Property[key.name=/^(queryFn|mutationFn)$/]":
    "Put it in #/data/<resource>/<name>-query.ts or <name>-mutation.ts, and import it here.",
  "NewExpression[callee.name='URLSearchParams'], MemberExpression[object.name='location'][property.name='search']":
    "Read it with the router: validateSearch and useSearch(), or useLocalSearchParams() in Expo.",
  ...asksInData,
  "ImportSpecifier[imported.name=/^use(Effect|LayoutEffect|InsertionEffect)$/]":
    "Work this out while rendering or in an event. If a library needs an effect, wrap it in #/hooks/use-<name>.ts.",
};

const onlyParts = {
  "ImportSpecifier[imported.name=/^use([A-Z]|$)/]":
    "A page only puts parts together. Move this into #/components/interfaces.",
};

const pageOptions = {
  "Property[key.name=/^(component|pendingComponent|errorComponent|notFoundComponent|shellComponent)$/] > :function:not([body.raw='null'])":
    "Import the component, from #/components/interfaces/<resource>/ or #/components/layouts/. A page file only says what belongs to its address.",
  "Property[key.name='validateSearch']:not([value.callee.name='pageSearch']):not([value.name=/(?<!^page)Search$/])":
    "Write validateSearch: pageSearch({ q: z.string() }) with pageSearch from #/lib/page-search.ts, or a const that it made, whose name ends in Search. A wrong value in the address is then left out, and never breaks the page. jigo fix writes that file.",
  "Property[key.name='loader'] > :function[async=true], Property[key.name='loader'] CallExpression[callee.object.name='queryClient'][callee.property.name=/[qQ]uery/], Property[key.name='loader'] CallExpression[callee.object.property.name='queryClient'][callee.property.name=/[qQ]uery/]":
    "Only start the reads: loader: ({ context }) => startReads(context.queryClient, <name>QueryOptions()), from #/lib/reads.ts. The frame of the page then shows at once, and each part shows its own loading. jigo fix writes that file.",
  "Property[key.name=/^(loader|beforeLoad)$/] > :function > ObjectPattern.params > Property[key.name='context'] > ObjectPattern":
    "Take { context }, and write context.queryClient, as in every page.",
};

const titledPage = {
  "Property[key.name='head']:not([value.callee.name='pageHead']):not([value.name=/Head$/])":
    "Write head: pageHead(title), or a const that it made, whose name ends in Head. Write pageHead once in #/lib/page-head.ts, with the name of the product.",
};

const noHandlers = {
  "Property[key.name='handlers']":
    "Answer raw requests only in #/routes/api/$.ts and #/routes/signin.tsx. Read and change data through #/data.",
};

const rawInput =
  "MemberExpression[object.property.name=/^(req|raw)$/][property.name=/^(json|query|queries|param|parseBody|formData|text|blob|arrayBuffer|body|valid)$/]";

const anyImport =
  ":matches(ImportDeclaration, ImportExpression, ExportNamedDeclaration, ExportAllDeclaration)";

const throughTables = {
  [`${anyImport}[source.value=/^(#|[.\\/]+)\\/?lib\\/(collection|mongo|database|open-database|migrate-database|containers)\\.ts$/]`]:
    "Read and write records through #/repositories/<resource>.ts, where a schema checks each one. Pass an id as text, and make an ObjectId of it there.",
};

const below = (folders: string) => ({
  [`${anyImport}[source.value=/^(#.|[.\\/]+)(${folders})\\//]`]:
    "This folder is below the one it imports. Pass the value in, or move this code up to the folder it needs.",
});

const DEFINES =
  "CallExpression[callee.name=/^(defineCollection|defineTable|(pg|sqlite|mysql)Table)$/]";

const checkedCollections = {
  "CallExpression[callee.property.name='collection']":
    "Read and write a collection through #/tables/<name>.ts, where defineCollection from #/lib/collection.ts checks each record. jigo fix writes that file.",
  "CallExpression[callee.property.name=/^createIndex(es)?$/]":
    "List the indexes in defineCollection(name, schema, { indexes: [...] }) in #/tables/<name>.ts, with the same names and options. Make them with buildAllIndexes() or <collection>.buildIndexes(), at the same moment as before.",
};

const oneDuplicateKey = {
  "Literal[value=11000], Literal[value='23505']":
    "Use isDuplicateKey(error) from #/lib/database.ts, so one place knows the database's code for a record that exists already. If this number means something else, write it another way, such as 11 * 1000.",
};

const oneForm = {
  [DEFINES]:
    "Describe each table or collection in #/tables/<name>.ts, with its fields, its name and its indexes, and import it here.",
  ...checkedCollections,
  ...oneDuplicateKey,
};

const queries = {
  "CallExpression[callee.property.name=/^(insertOne|insertMany|updateOne|deleteOne|replaceOne|bulkWrite|findOneAnd(Update|Delete|Replace)|countDocuments)$/], CallExpression[callee.property.name=/^(findOne|updateMany|deleteMany)$/][callee.object.name!='adapter'][callee.object.property.name!='adapter']":
    "Move the code that reads or writes the database to #/repositories/<resource>.ts.",
};

const BUN_DATABASE =
  "ImportDeclaration[source.value='bun'][importKind!='type'] > :matches(ImportNamespaceSpecifier, ImportSpecifier[importKind!='type'][imported.name=/^(sql|redis|RedisClient)$/i]), MemberExpression[object.name='Bun'][property.name=/^(sql|redis|RedisClient)$/i], VariableDeclarator[init.name='Bun'] > ObjectPattern > Property[key.name=/^(sql|redis|RedisClient)$/i]";

const inRepositories = {
  ...oneForm,
  ...queries,
  "CallExpression[callee.property.name='command'][arguments.0.type=/^(ObjectExpression|Identifier)$/]":
    "Move the code that reads or writes the database to #/repositories/<resource>.ts.",
  [`:matches(ImportDeclaration[importKind!='type'], ImportExpression, ExportNamedDeclaration[exportKind!='type'], ExportAllDeclaration)[source.value=/^((bun:sqlite|node:sqlite|better-sqlite3|mongodb|mongoose|pg|postgres|mysql2?|mariadb|redis|ioredis|drizzle-orm)(\\/|$)|better-auth\\/adapters\\/(?!memory)|(#.|[.\\/]+)tables\\/)/], ${BUN_DATABASE}`]:
    "Move the code that reads or writes the database to #/repositories/<resource>.ts. Only #/lib/database.ts, open-database.ts, migrate-database.ts, open-redis.ts and containers.ts open a database. In lib/ and repositories/, get a value of the driver, such as ObjectId, from #/lib/database.ts.",
};

const DATABASE_FILE = String.raw`[source.value=/^(#\/lib|\.)\/(mongo|database|open-database|migrate-database)\.ts$/]`;

const opensOnly = {
  [`ImportDeclaration[importKind!='type']${DATABASE_FILE} > :matches(ImportNamespaceSpecifier, ImportSpecifier[importKind!='type'][imported.name!=/^(ObjectId|isDuplicateKey|\\w+Error|(open|close|connect|disconnect|check|migrate)[A-Z]\\w*)$/]), ImportExpression${DATABASE_FILE}, ExportNamedDeclaration[exportKind!='type']${DATABASE_FILE}, ExportAllDeclaration${DATABASE_FILE}`]:
    "Code in lib/ does not read or write the database. Move it to #/repositories/<resource>.ts. It may import ObjectId, isDuplicateKey, an error, or a function that opens, checks or closes the database, such as openDatabase().",
};

const onlyDescribes = {
  "ImportDeclaration[source.value!='#/lib/collection.ts'] > ImportSpecifier[imported.name='defineCollection']":
    "Import defineCollection from #/lib/collection.ts. jigo fix writes that file, the same in every project with MongoDB.",
  [`:matches(${DEFINES}, :has(${DEFINES})) ~ :matches(${DEFINES}, :has(${DEFINES}))`]:
    "Describe one table or collection in each file. Move this one to its own #/tables/<name>.ts.",
  ":function[async=true], CallExpression[callee.property.name=/^(findEvery|findReadable|findPage|aggregate)$/], CallExpression[callee.property.name='from'][callee.object.callee.property.name=/^select/]:not(CallExpression[callee.property.name='as'] *)":
    "A table file only describes. Move the code that reads or writes the database to #/repositories/<resource>.ts.",
  ...checkedCollections,
  ...oneDuplicateKey,
  ...queries,
};

const belowHelper = {
  ...below("routes|middleware|tools"),
  [`${anyImport}[source.value=/^(?!#.services\\/(jobs|[a-z0-9-]+-job)\\.ts$)(#.|[.\\/]+)services\\//]`]:
    "This folder is below the one it imports. From services/, a test helper may import only jobs: #/services/jobs.ts and #/services/<name>-job.ts.",
};

const belowLibrary = {
  ...below("routes|services|repositories|middleware|tools|commands"),
};

const everyTestRuns = {
  "MemberExpression[object.name=/^(test|describe)$/][property.name='concurrent'], CallExpression[callee.name='test'] > ObjectExpression > Property[value.raw!='false']:matches([key.name='concurrent'], [key.value='concurrent']), CallExpression[callee.callee.object.name='test'] > ObjectExpression > Property[value.raw!='false']:matches([key.name='concurrent'], [key.value='concurrent'])":
    "Run tests one after another. They share the fakes and the clock.",
  "MemberExpression[object.name=/^(test|describe)$/][property.name=/^(skip|skipIf|runIf|if|only|todo|fails|failing|fixme)$/]":
    "A test always runs. Repair it or delete it.",
};

const isLibrary = {
  "ExportNamedDeclaration, ExportDefaultDeclaration, ExportAllDeclaration, Identifier[name=/^(onmessage|postMessage|parentPort)$/]":
    "Move this to src/commands/<name>.ts. A file that exports nothing is a command, and a library file only offers things to others.",
};

const answerNames = {
  "CallExpression[callee.name=/^(parseJson|safeParseJson)$/] > MemberExpression[object.name='response'][property.name='body']":
    "This was already read into { status, body }, so call it answer. An HTTP response is called response.",
};

const testHabits = {
  "CallExpression[callee.name='describe'], MemberExpression[object.name='describe'], MemberExpression[object.name=/^(test|it)$/][property.name='describe'], ImportSpecifier[imported.name=/^(describe|suite)$/][local.name!='describe']":
    "Write the tests without describe. If the name of the group says something, put it into the name of each test. Tests that share set-up, such as test.override or beforeEach, go in a file of their own, with that set-up at the top.",
  "ImportSpecifier[imported.name='test'][local.name!='test'], ImportSpecifier[local.name='it'], CallExpression[callee.object.name=/^(test|it|base)$/][callee.property.name='extend']":
    "Use one test in each file, and call it test. Write a fixture of its own in a .fixture.ts file, and import test from there. Move tests that need another test to their own file.",
  ...answerNames,
};

const TEST_HELPERS = "#/lib/test.fixture.ts";

const oneTest = {
  "ImportDeclaration[source.value=/^(vitest|bun:test)$/] > ImportSpecifier[imported.name=/^(test|it)$/]": `Take test from #/lib/app.fixture.ts, which extends the test of ${TEST_HELPERS}, or from that file itself. Every test then starts at a fixed time and puts back what it changed. jigo fix writes test.fixture.ts.`,
};

const functionNamed = (name: string) =>
  `:matches(FunctionDeclaration[id.name=${name}] > Identifier.id, VariableDeclarator[id.name=${name}][init.type=/Function/] > Identifier.id, Property[key.name=${name}][value.type=/Function/] > Identifier.key, CallExpression[callee.property.name='extend'] > ObjectExpression > Property[key.name=${name}]:matches([value.elements.0.type=/Function/], [value.elements.0.type='Identifier'][value.elements.0.name!='undefined'], [value.type='Identifier'][value.name!='undefined']) > Identifier.key)`;

const ownSignIn = functionNamed(
  String.raw`/^((signed|log(ged)?)In(As|With|User|Admin)?|signInAs|login(As)?)$/`,
);

const oneHelperEach = (from: string) => ({
  "CallExpression[callee.object.name='vi'][callee.property.name='setSystemTime'], CallExpression[callee.object.name='vi'][callee.property.name='useFakeTimers']:not(:has(Property[key.name='toFake'] > ArrayExpression:has(> Literal[value='Date']) > Literal[value!='Date']))": `Set the time with clock("2026-01-31T00:00:00Z") ${from}. The real time comes back after the last clean-up. To fake another timer too, name both: vi.useFakeTimers({ toFake: ["Date", "setTimeout"] }). Without "Date", the test runs at the real time. A clean-up that waits for a timer calls vi.useRealTimers() first.`,
  "CallExpression:matches([callee.name=/^(subscribe|channel)$/], [callee.property.name=/^(subscribe|channel)$/]) > Literal[value=/^console\\.(error|log)$/]": `Read what the API logged with recordErrors() or recordLog() ${from}. Both give a list of lines that grows, and stop after the test.`,
});

const FROM_FILE = `from ${TEST_HELPERS}`;
const GIVEN =
  "that the test gets, as in async ({ clock, stubEnv, recordErrors, recordLog }) => {}";

const STUBS_SHELL =
  "CallExpression[callee.object.name='vi'][callee.property.name=/^(stubEnv|unstubAllEnvs)$/]";

const changesSettings =
  ":matches(AssignmentExpression[left.object.name='env'], AssignmentExpression[left.object.expression.name='env'], UnaryExpression[operator='delete'][argument.object.name='env'], CallExpression[callee.object.name=/^(Object|Reflect)$/][callee.property.name=/^(assign|set|deleteProperty|defineProperty)$/][arguments.0.name='env'])";

const changeSettings = (from: string) =>
  `Change a setting with stubEnv({ NAME: value }) ${from}. It puts the old value back after the test. For every test, call it in a fixture with { auto: true }. A fixture with { scope: "file" } takes stubEnvForFile instead.`;

const FROM_TEST =
  "/^(signIn|clock|stubEnv|stubEnvForFile|recordErrors|recordLog)$/";

const inApiTest = {
  "CallExpression[callee.name='test'] > ObjectExpression > Property[key.name='retry'], CallExpression[callee.type='CallExpression'][callee.callee.object.name='test'] > ObjectExpression > Property[key.name='retry']":
    "Delete retry, and repair what makes the test fail now and then. What is left of a failed try can change the next test, and the run still passes.",
  ...oneTest,
  ...oneHelperEach(GIVEN),
  [ownSignIn]:
    "Move it to #/lib/app.fixture.ts, and add it to the test there as signIn: signIn(person) signs one person in and gives back a client for that person. Then take it from the test: async ({ signIn }) => {}. A second kind of person gets signIn<Kind>, such as signInAdmin.",
  [changesSettings]: changeSettings(GIVEN),
  [STUBS_SHELL]: `This changes the shell's settings, which env does not read again. Change env with stubEnv({ NAME: value }) ${GIVEN}. If the test starts another program that needs the setting, call vi.stubEnv in a .fixture.ts file.`,
  [`ImportSpecifier[imported.name=${FROM_TEST}], ${functionNamed(FROM_TEST)}`]:
    'Take it from the test: test("does something", async ({ signIn, clock, stubEnv, recordErrors, recordLog }) => {}). Write signIn in #/lib/app.fixture.ts and add it to the test there.',
};

const inHelper = {
  ":matches(ExportNamedDeclaration, ExportAllDeclaration)[source]":
    "Delete this. Import it from the file that owns it.",
  "CallExpression[callee.property.name='extend'][arguments.length>1] > Literal:first-child":
    "Write all fixtures in one object: base.extend<{ name: Type }>({ name: async ({ other }, provide) => { await provide(value); } }). Options go beside the function: [async (...) => {}, { auto: true }].",
  ":function > ObjectPattern.params + Identifier[name='use']":
    "Call it provide, as in every project.",
  "CallExpression[callee.property.name='onCleanup']":
    "Clean up on the lines after await provide(...).",
};

const inApiHelper = {
  ...oneTest,
  ...oneHelperEach(FROM_FILE),
  [ownSignIn]:
    "Call it signIn: signIn(person) signs one person in and gives back a client for that person. If an app signs in two kinds of people, name the second one signIn<Kind>, such as signInAdmin.",
  ...inHelper,
  [`:function ${changesSettings}`]: changeSettings(FROM_FILE),
  "ArrayExpression:has(> ObjectExpression:has(> Property[key.name='scope'][value.value='file'])) > :function CallExpression[callee.name='stubEnv']:not(ArrayExpression > :function :function CallExpression)":
    "Take stubEnvForFile from the fixture's first parameter: async ({ stubEnvForFile }, provide) => {}. What stubEnv changes ends with the first test, but this fixture lives until the file ends.",
  "CallExpression[callee.object.name='vi'][callee.property.name=/^(mock|doMock|stubGlobal|spyOn)$/]":
    "Run the real code. Fake only an outside service, with fake() from @mapringg/jigo/fake. Read the log with recordErrors() or recordLog().",
};

const AFTER_EACH =
  "CallExpression:matches([callee.name='afterEach'], [callee.property.name='afterEach'])";

const apiCleanUp = {
  [AFTER_EACH]:
    "Clean up in the fixture that made it, or call onTestFinished where the test makes it.",
};

const screenCleanUp = {
  [AFTER_EACH]:
    "Clean up in the fixture that made it, after its call to provide.",
};

const title = (start: string) =>
  `CallExpression:matches([callee.name='test'], [callee.callee.object.name='test'][callee.callee.property.name=/^(each|for)$/]) > :matches(Literal[value=/^${start}/], TemplateLiteral:has(> TemplateElement:first-child[value.raw=/^${start}/])):first-child`;

const smallTitle = {
  [title("[A-Z][a-z]")]:
    "Start the name of an API test with a small letter. If it starts with a name, put another word first.",
};

const capitalTitle = {
  [title("[a-z]")]: "Start the name of an end-to-end test with a capital.",
};

const hasGone = {
  "MemberExpression[property.name='toBeHidden'][object.property.name='not']":
    "Use toBeVisible().",
  "MemberExpression[property.name='toBeHidden']:not([object.property.name='not'])":
    "Use toHaveCount(0), which proves that it has gone. Use not.toBeVisible() only for something that stays in the page while it is hidden.",
};

const CLOSES = String.raw`[^"']*["'](?= ?[is]?\])`;
const UNQUOTED = String.raw`^(${CLOSES}|(?!${CLOSES}))([^"']|"[^"]*"|'[^']*')*?`;
const HAS_ROLE = String.raw`((?<![^])|[ >+~,(])(a|article|aside|button|dd|dialog|div|dl|dt|footer|form|h[1-6]|header|input(?![^ >+~,]*\[type=.?file)|label|li|main|nav|ol|option|p|section|select|span|table|tbody|td|textarea|th|thead|tr|ul)(?=[ >+~,:.#)]|\[|$)`;
const SEEN_NAME = String.raw`[.#][a-z][\w-]*|\[(alt|aria-label|href|placeholder|role|title)(?![\w-]|=.?(none|presentation))`;
const seen = `/${UNQUOTED}(${HAS_ROLE}|${SEEN_NAME})/i`;

const IN_PAGE =
  "CallExpression[callee.property.name=/^(evaluate|evaluateHandle|waitForFunction|addInitScript)$/]";

const stopsWrites = {
  "ImportDeclaration[source.value=/^(e2e|@e2e-dev\\/web)$/] > ImportSpecifier[imported.name='test']":
    "Take test from @mapringg/jigo/e2e/browser. It stops every write that the test did not plan with allowWrites(...), and every request that would leave this computer.",
};

const inScreenTest = {
  [`ImportDeclaration[source.value=/^((node:)?timers(\\/promises)?|#\\/lib\\/timer\\.ts)$/], ${taken("sleep|sleepSync")}, ImportDeclaration[source.value='bun'] > ImportSpecifier[imported.name=/^sleep(Sync)?$/], CallExpression:matches([callee.name=/^set(Timeout|Interval)$/], [callee.object.name=/^(globalThis|window)$/][callee.property.name=/^set(Timeout|Interval)$/]):not(${IN_PAGE} *)`]:
    "Do not wait for a fixed time. Wait for what must happen with expect(...) or expect.poll(...). Wait until nothing moves with waitUntilStill(browser) from @mapringg/jigo/e2e/browser. To answer late, hold the answer back with Promise.withResolvers() until the page shows what it must show.",
  "Literal[value=/skills\\/verify-.+\\/app\\.(mjs|ts)$/], TemplateElement[value.raw=/skills\\/verify-.+\\/app\\.(mjs|ts)$/]":
    "Ask the launcher with launcherStatus(schema) from @mapringg/jigo/e2e/launcher, which finds it by itself.",
  "ImportSpecifier[imported.name='serveDoor']":
    "Delete this. e2eConfig from @mapringg/jigo/e2e/config opens the app at the right address.",
  "ImportDeclaration[source.value=/^zod(\\/v4)?$/]":
    'Import it from "zod/mini", as in every end-to-end test.',
  "CallExpression[callee.property.name='goto'][arguments.length=1] > :matches(Literal[value=/^\\//], TemplateLiteral:has(> TemplateElement:first-child[value.raw=/^\\//])):first-child":
    "Open a page of the app itself with app.open(...).",
  [`CallExpression[callee.property.name='locator'] > :matches(Literal[value=${seen}], TemplateLiteral:has(> TemplateElement[value.raw=${seen}])):first-child`]:
    'Find it as a person does, with getByRole("row"), getByRole("main"), getByLabel(...) or getByText(...). Only what has no role and no text, such as video or [data-region="posts"], takes locator(...), inside what was found by its role.',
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

const hollow = (names: string) => ({
  [`CallExpression[callee.object.name='z'][callee.property.name=/^(${names})$/], CallExpression[callee.object.name='z'][callee.property.name='custom'][arguments.length=0]`]:
    "This accepts every value. Describe the value with z.object, z.string and so on.",
  "TSAsExpression:not([typeAnnotation.typeName.name='const'])":
    "Do not claim a type for a schema. Let z.infer read it from the schema.",
});

const hollowTable = {
  ...hollow("any"),
  "CallExpression[callee.object.name='z'][callee.property.name='unknown']:not(VariableDeclarator[id.name=/^unchecked[A-Z]/] > CallExpression)":
    "Describe the value with z.object, z.string and so on. If nobody can know its form, say so in a name, const uncheckedPayload = z.unknown(), and check it where it is read.",
};

const beforeSignIn =
  "CallExpression[callee.property.name='use'][arguments.0.name='authenticate']";
const handler = "arguments.1.arguments.0";
const answers = (address: string) =>
  `${beforeSignIn} CallExpression[callee.property.name='get'][arguments.length=2][arguments.0.value='${address}'][arguments.1.callee.property.name='defineHandler'][arguments.1.arguments.length=1]`;
const saysOk = (value: string) =>
  `[${value}.properties.length=1][${value}.properties.0.key.name='status'][${value}.properties.0.value.value='ok']`;
const no = `${handler}.body.alternate`;
const HEALTH = `${answers("/health")}[${handler}.params.length=0]${saysOk(`${handler}.body`)}`;
const READY = `${answers("/ready")}[${handler}.body.type='ConditionalExpression']${saysOk(`${handler}.body.consequent`)}[${no}.callee.property.name='body'][${no}.arguments.length=2][${no}.arguments.0.raw='null'][${no}.arguments.1.value=503]`;
const sayRuns =
  'Say that the app runs, and check nothing else. Before .use(authenticate), add .get("/health", factory.defineHandler(() => ({ status: "ok" }))).';

const used = (name: string) =>
  `CallExpression[callee.property.name='use'][arguments.length=1][arguments.0.name='${name}']`;

const HEALTH_ROUTE =
  "CallExpression[callee.property.name='get'][arguments.0.value='/health']";

const IN_ORDER: [string, string][] = [
  [".use(requestId)", used("requestId")],
  [".use(accessLog)", used("accessLog")],
  [".use(limitBody)", used("limitBody")],
  [".use(csrf)", used("csrf")],
  ['.get("/health", ...)', HEALTH_ROUTE],
  [".use(authenticate)", used("authenticate")],
  [".use(jsonOnly)", used("jsonOnly")],
];

const inOrder = Object.fromEntries(
  IN_ORDER.slice(0, -1).map(([name, call], index) => {
    const later = IN_ORDER.slice(index + 1).map(([, each]) => each);
    return [
      `${call} > MemberExpression :matches(${later.join(", ")})`,
      `Put ${name} earlier. Every API checks a request in this order: ${IN_ORDER.map(([each]) => each).join(" ")}. So a refused request costs little, and is still logged.`,
    ];
  }),
);

const ownDefaults = Object.fromEntries(
  ["HOST", "PORT", "SHUTDOWN_TIMEOUT_MS"].map((name) => [
    `ObjectExpression > Property[key.name='${name}']:not([value.callee.property.name='prefault'][value.callee.object.object.name='serverEnv'][value.callee.object.property.name='${name}'])`,
    `Delete this. ...serverEnv has it. A server with another usual value, such as a second API with its own port, writes ${name}: serverEnv.${name}.prefault(...), which keeps the check.`,
  ]),
);

const keyed = (name: string) =>
  `Property:matches([key.name='${name}'], [key.value='${name}'])`;

const inConnection = (name: string) =>
  `:has(${keyed("connection")}:matches([value.type='Identifier'], :has(:matches(SpreadElement, ${keyed(name)}))))`;

const unlimitedSql = [
  `:has(${keyed("connectionTimeout")})`,
  inConnection("statement_timeout"),
  inConnection("idle_in_transaction_session_timeout"),
]
  .map((limit) => `:not(${limit})`)
  .join(", ");

const withLimits = {
  "ImportDeclaration[importKind!='type'][source.value='mongodb'] > ImportSpecifier[importKind!='type'][imported.name='MongoClient'], MemberExpression[property.name='MongoClient']":
    "Describe the database with defineDatabase({ url, ...limits }) from #/lib/mongo.ts, and call its open() when the server starts. Then a request does not wait without end, and requests work again after a first connection that failed. jigo fix writes that file.",
  "ImportDeclaration[importKind!='type'][source.value='bun'] > ImportSpecifier[importKind!='type'][imported.name=/^sql$/i][local.name!='SQL'], MemberExpression[object.name='Bun'][property.name='sql']":
    "Open Postgres with new SQL({ url, ...limits }), under that name. Bun's ready-made sql has no limits.",
  [`:matches(NewExpression, CallExpression):matches([callee.name='SQL'], [callee.property.name='SQL']):not(:has(> ObjectExpression:has(> SpreadElement))):not(:has(${keyed("max")}[value.value=1])):matches(${unlimitedSql})`]:
    "Give this database its limits: connectionTimeout, and in connection: statement_timeout and idle_in_transaction_session_timeout. Then a slow database does not hold requests without end. A client for one task, with max: 1, needs none.",
};

const opensDatabase = {
  ...sharedFake,
  ...always,
  ...librarySettings,
  ...noOutside,
  ...below("routes|services|repositories|middleware|tools"),
  [DEFINES]: oneForm[DEFINES],
  ...checkedCollections,
  ...queries,
};

const withoutPages = {
  "ImportDeclaration[source.value=/^#.(routes|app|pages)\\//]":
    "A layout cannot import a page. Pass the page in as children.",
};

const onSite = { ...screen, ...asksInSite };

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
      "apps/{app}/src/lib/{collection,errors,json,log,mongo,open-redis,outside,public-web,serve,server-env,settings-file,stop,timer}.ts",
      "apps/{web,mobile,website}/src/lib/{api-answer,api-client,api-door,api-limits,cn,liff-config,never-kept,own-address,page-search,query-client,react-scan,reads,request-error,root-head,signed-out,start-guards,storage.browser,store,web-config,web-port}.ts",
      "packages/ui/src/lib/cn.ts",
      `${API}/lib/test.fixture.ts`,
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

const inSite = [
  "astro",
  "astro:**",
  "#/components/**",
  "@repo/ui/**",
  "#/lib/**",
  "#/assets/**",
  "#/globals.css",
  "@repo/shared/**",
];

const inScreen = [
  "react",
  "@tanstack/react-query",
  "@tanstack/react-router",
  "expo-router",
  "react-native",
  "#/components/interfaces/{resource}/*",
  "#/components/ui/*",
  "@repo/ui/**",
  "#/data/**",
  "#/hooks/*",
  "#/lib/**",
  "#/assets/**",
  "@repo/shared/**",
  "{api}/**",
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
      "@tanstack/react-query",
      "@tanstack/react-router",
      "zod",
      "zod/mini",
      "#/components/**",
      "@repo/ui/**",
      "#/lib/**",
    ],
    exports: ["Route"],
    never: { ...screen, ...pageOptions, ...titledPage },
  },
  {
    is: "The web app's root page",
    files: [`${WEB}/routes/__root.tsx`],
    beside: ["../start.ts"],
    exports: ["Route"],
    needs: {
      [`Property[key.name='headers'] Property[key.value=/^cache-control$/i][value.value='${ONLY_NO_STORE}']`]: `Send "cache-control": "${ONLY_NO_STORE}" in headers of the root page. Without it, Back can show the last person's page.`,
      "Property[key.name='shellComponent']":
        "Give the page around every page, with <html>, <head> and <body>, as shellComponent. It is then drawn even if a page fails.",
      "Property[key.name='head'] CallExpression[callee.name='rootHead']":
        "Write head: () => rootHead({ title, styles, icons, fonts }) with rootHead from #/lib/root-head.ts. jigo fix writes that file.",
    },
    never: {
      ...screen,
      ...pageOptions,
      ...noHandlers,
      "SpreadElement[argument.callee.name='rootHead'] ~ Property[key.name='scripts']":
        "Leave out scripts. It replaces the two scripts of rootHead, which keep early input and keep Back from showing the last person's page. Use <ScriptOnce> from @tanstack/react-router for one more.",
      "ImportDeclaration[source.value=/\\.css$/]":
        'Import the address of the styles, import styles from "#/globals.css?url", and give it to rootHead({ styles }).',
    },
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
      "{api}/**",
    ],
    exports: ["use{Name}Mutation"],
    needs: {
      "CallExpression[callee.name='useMutation'] Property[key.name='mutationKey']":
        "Return useMutation({ mutationKey, mutationFn }) from use<Name>Mutation(), and load a new page afterwards.",
    },
    never: { ...inWeb, ...readsAnswers, ...savesOnce },
  },
  {
    is: "The start file",
    files: [`${WEB}/start.ts`],
    exports: ["startInstance"],
    never: {
      ...inWeb,
      "Property[key.name='toSerializable'] MemberExpression[property.name=/^(message|stack)$/]":
        "Send a fixed text. The real message can hold internal addresses.",
      "CallExpression[callee.name='createCsrfMiddleware']":
        "Use refuseOtherSites() from #/lib/start-guards.ts, so every app refuses the same requests. An address with a door of its own, such as /mcp, goes in haveOwnDoor.",
      "Property[key.name='haveOwnDoor'] Literal[value=/^\\/?\\*/]":
        "Name each address that checks for other websites itself, such as /mcp. This turns the check off for every page.",
    },
    needs: {
      "Property[key.name='requestMiddleware'] > ArrayExpression > CallExpression:first-child[callee.name='refuseOtherSites']":
        "Start the list with the check against other websites: requestMiddleware: [refuseOtherSites()], from #/lib/start-guards.ts. Start stops adding its own check once this file exists. jigo fix writes that file.",
      "Property[key.name='serializationAdapters'] > ArrayExpression > Identifier:last-child[name='hideErrorDetails']":
        "End the list with the adapter that hides error messages: serializationAdapters: [hideErrorDetails], from #/lib/start-guards.ts. Start sends the real message, with internal addresses, to the browser.",
    },
  },
  {
    is: "A page",
    files: [`${ROUTER}/routes/**.tsx`],
    imports: [
      "@tanstack/react-query",
      "@tanstack/react-router",
      "react",
      "zod",
      "zod/mini",
      "#/components/**",
      "@repo/ui/**",
      "#/data/**",
      "#/lib/**",
      "@repo/shared/**",
    ],
    exports: ["Route"],
    never: {
      ...screen,
      ...pageOptions,
      ...titledPage,
      ...noHandlers,
      ...onlyParts,
    },
  },
  {
    is: "The mobile app's root page",
    files: [`${MOBILE}/app/_layout.tsx`],
    exports: ["default", "ErrorBoundary", "unstable_settings"],
    never: screen,
  },
  {
    is: "A mobile page",
    files: [`${MOBILE}/app/**.tsx`],
    imports: [
      "@tanstack/react-query",
      "expo-router",
      "react",
      "react-native",
      "#/components/**",
      "@repo/ui/**",
      "#/data/**",
      "#/lib/**",
      "@repo/shared/**",
    ],
    exports: ["default", "ErrorBoundary", "unstable_settings"],
    never: { ...screen, ...onlyParts },
  },
  {
    is: "A page of the website",
    files: [`${SITE}/pages/**.{astro,ts}`],
    imports: inSite,
    exports: ["getStaticPaths", "prerender", "GET"],
    never: onSite,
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
      "#/data/*/*-query.ts",
      "#/data/{resource}/*-server.ts",
      "#/lib/**",
      "@repo/shared/**",
      "{api}/**",
    ],
    exports: ["{name}QueryOptions"],
    needs: {
      "CallExpression[callee.name=/^(queryOptions|infiniteQueryOptions)$/] Property[key.name='queryFn']":
        "Return queryOptions({ queryKey: <resource>Keys..., queryFn }) or infiniteQueryOptions({ ... }) from <name>QueryOptions().",
    },
    never: {
      ...inWeb,
      ...readsAnswers,
      "ThrowStatement > NewExpression[callee.name=/^(Error|TypeError|RangeError)$/]":
        'Pass on the failure that you got, such as throw totals.error, so the browser may start the read anew. If the answer came but can\'t be used: throw new RequestError({ code: "upstream_error", answer: "unreadable" }), from #/lib/request-error.ts. The browser gets any other error of the web server only as a general one.',
      ...leavesInARead,
    },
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
      "{api}/**",
    ],
    exports: ["use{Name}Mutation"],
    needs: {
      "CallExpression[callee.name='useMutation'] Property[key.name='mutationKey']":
        "Return useMutation({ mutationKey, mutationFn, onSuccess }) from use<Name>Mutation().",
      "CallExpression[callee.name='useMutation'] Property[key.name=/^on(Success|Settled)$/] CallExpression[callee.property.name=/^((invalidate|refetch|remove|reset)Queries|set(Query|Queries)Data|invalidate|clear)$/], CallExpression[callee.name='useMutation'] > ObjectExpression > Property[key.name='meta'] > ObjectExpression > Property[key.name='refreshes'] > ArrayExpression[elements.length=0]":
        "Refresh what changed: onSuccess: async () => queryClient.invalidateQueries({ queryKey: ... }).",
    },
    never: { ...inWeb, ...readsAnswers, ...savesOnce },
  },
  {
    is: "Functions that open a sheet or dialog",
    files: [`${UI}/components/interfaces/{resource}/{name}-open.tsx`],
    imports: inScreen,
    exports: ["open*"],
    never: screen,
  },
  {
    is: "A screen part",
    files: [`${UI}/components/interfaces/{resource}/{name}.tsx`],
    imports: inScreen,
    exports: ["{Name}"],
    never: screen,
  },
  {
    is: "A part of the website",
    files: [`${SITE}/components/interfaces/{resource}/{name}.astro`],
    imports: inSite,
    never: onSite,
  },
  {
    is: "A layout",
    files: [`${ROUTER}/components/layouts/{name}.tsx`],
    exports: ["{Name}"],
    never: {
      ...screen,
      ...withoutPages,
      [`JSXElement:has(> JSXOpeningElement:has(> JSXAttribute[name.name='className']:has(${SCROLLS})):not(:has(> JSXAttribute[name.name='data-page-box']))):has(:matches(JSXExpressionContainer[expression.name='children'], JSXExpressionContainer[expression.object.name='props'][expression.property.name='children'], JSXExpressionContainer[expression.consequent.name='children'], JSXExpressionContainer[expression.alternate.name='children'], JSXExpressionContainer[expression.right.name='children'], JSXExpressionContainer[expression.left.name='children'], JSXOpeningElement[name.name='Outlet'])):not(:has(JSXAttribute[name.name='data-page-box']))`]:
        "Add data-page-box to this element if it holds every page. It stays when the page changes, so keepPlace in #/router.tsx must know it to open a new page at its top. If it holds only a part, such as a menu or a dialog, move the component to #/components/ui/.",
    },
  },
  {
    is: "A layout of a phone app",
    files: [`${MOBILE}/components/layouts/{name}.tsx`],
    exports: ["{Name}"],
    never: { ...screen, ...withoutPages },
  },
  {
    is: "A layout of the website",
    files: [`${SITE}/components/layouts/{name}.astro`],
    exports: ["{Name}"],
    never: { ...onSite, ...withoutPages },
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
      ...hidesErrorText,
      ...signedOutInOnePlace,
      "ImportDeclaration[source.value=/^#.(data|routes|app|pages|components.(interfaces|layouts))\\//]":
        "Shared parts know nothing about a screen. Pass the data in as props.",
    },
  },
  {
    is: "A server function",
    files: [`${WEB}/data/{resource}/{name}-server.ts`],
    imports: [
      "@tanstack/react-query",
      "@tanstack/react-start",
      "@tanstack/react-start/**",
      "zod",
      "#/lib/**",
      "{api}/**",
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
    never: {
      ...inWeb,
      ...readsOneWay,
      ...signedOutInOnePlace,
      ...onlyInData,
      ...typedAddress,
    },
  },
  {
    is: "What the door to the API lets through",
    files: [`${WEB}/lib/api/forward.ts`],
    exports: ["forwardTo*"],
    needs: {
      "CallExpression[callee.name='openDoor'] Property[key.name='allowed'] > ArrayExpression, CallExpression[callee.name='openDoor'] Property[key.name='allowed'] > TSAsExpression > ArrayExpression":
        'Export const forwardToApi = openDoor({ apiUrl, allowed: ["/api/notes/*"], cookies: ["session"] }) from #/lib/api-door.ts, so every app has the same safe door. jigo fix writes that file.',
    },
    never: {
      ...inLibrary,
      ...asksInOnePlace,
      "ImportDeclaration[source.value='hono/proxy']":
        "Use openDoor(...) from #/lib/api-door.ts, which passes only what is named.",
      "Property[key.name=/^(allowed|openToOtherSites)$/] :matches(Literal[value=/^\\/(api\\/)?\\*/], TemplateElement[value.raw=/^\\/(api\\/)?\\*/])":
        "Name each resource, such as /api/notes/*. This opens every address of the API, also a new one that nobody thought of.",
      "CallExpression[callee.name='openDoor'] Property[key.name='cookies'] :matches(Literal[value=/^(__(Host|Secure|Http|Host-Http)-)?\\*|\\*./i], TemplateElement[value.raw=/^(__(Host|Secure|Http|Host-Http)-)?\\*|\\*./i])":
        "Name each cookie. If the end of a name changes each time, write its fixed start and one * at the end, such as sign_in_*.",
    },
  },
  {
    is: "Code that talks to the API",
    files: [`${UI}/lib/api/**.ts`],
    never: {
      ...inLibrary,
      ...queryParts,
      "CallExpression[callee.name='redirect']":
        "Let the RequestError through. #/router.tsx leaves for the sign-in page with leaveWhenSignedOut, and a page asks for a session in beforeLoad. Code on the server uses this file too, and must never be sent to another page.",
    },
  },
  {
    is: "Code of the website that asks for data",
    files: [`${SITE}/lib/api/**.ts`],
    never: inLibrary,
  },
  {
    is: "Library code of the website",
    files: [`${SITE}/lib/**.ts`],
    never: { ...inLibrary, ...asksInSite, ...asksInOnePlace },
  },
  {
    is: "A command of an app",
    files: [`${UI}/commands/{name}.ts`, `${SITE}/commands/{name}.ts`],
    exports: [],
    never: { ...always, ...inCommand, ...OWN_FOLDER },
  },
  {
    is: "App library code",
    files: [`${UI}/lib/**.ts`],
    never: {
      ...inLibrary,
      ...refreshesOnce,
      ...signedOutInOnePlace,
      ...onlyInData,
      ...asksInOnePlace,
    },
  },
  {
    is: "Images and fonts that the app imports",
    files: [`apps/{web,mobile,website}/src/assets/**.${MEDIA}`],
  },
  {
    is: "The router of a web app",
    files: [`${WEB}/router.tsx`],
    exports: ["getRouter"],
    needs: {
      "CallExpression[callee.name='createRouter'] > ObjectExpression > Property[key.name='defaultErrorComponent']":
        "Add defaultErrorComponent to createRouter, so no page can miss it.",
      "CallExpression[callee.name='createRouter'] > ObjectExpression > Property[key.name='defaultNotFoundComponent']":
        "Add defaultNotFoundComponent to createRouter, so no page can miss it.",
      "CallExpression[callee.name='createRouter'] > ObjectExpression > Property[key.name='scrollRestoration'][value.value=true]":
        "Add scrollRestoration: true to createRouter, so Back leads to the place where the person was.",
      "CallExpression[callee.name='createRouter'] > ObjectExpression > Property[key.name='defaultRemountDeps']":
        "Add defaultRemountDeps: ({ params }) => params to createRouter, so a page for another id starts fresh: at its top, and without what the person typed for the one before. A page that must keep its state sets its own remountDeps.",
      "CallExpression[callee.name='createRouter'] > ObjectExpression > Property[key.name='parseSearch'][value.name='parseSearch'] ~ Property[key.name='stringifySearch'][value.name='stringifySearch']":
        "Add parseSearch and stringifySearch from #/lib/page-search.ts to createRouter, in this order, so an address has plain text, such as ?q=1. jigo fix writes that file.",
      "CallExpression[callee.name='keepPlace']":
        "Call keepPlace(router) from #/lib/keep-place.ts. A page shows its frame before its lists, so the router alone goes back to a place that is not there yet. jigo fix writes that file.",
      "CallExpression[callee.name='leaveWhenSignedOut']":
        "Call leaveWhenSignedOut(queryClient, { signInAddress }) from #/lib/signed-out.ts, so every page is left in the same way when the session has ended, and never in circles. jigo fix writes that file.",
    },
    never: {
      ...inWeb,
      "CallExpression[callee.name='createRouter'] > ObjectExpression > Property[key.name=/^(basepath|rewrite)$/]":
        "Give each page the address that the browser asks for. refuseOtherSites() reads the address before the router changes it, so it could check another page than the one that runs.",
    },
  },
  {
    is: "An app root file",
    files: [
      `${ROUTER}/{router.tsx,main.tsx,route-tree.gen.ts,vite-env.d.ts}`,
      "apps/{web,mobile,website}/src/globals.css",
      `${SITE}/content.config.ts`,
    ],
    never: inWeb,
  },
];

const noSpend = {
  "--spend\\b":
    "Delete this option. It pays for AI answers, so a person types it each time.",
};

const onlyTypeScript = {
  "(?<![^])":
    "Write this in TypeScript, in a file that ends in .ts. Bun runs it as it is, and the strictest rules do not look at JavaScript.",
};

const noFirstLine = {
  "(?<![^])#!.*\\b(bun|node)\\b":
    "Delete the first line. Everything starts with bun run <script> or bun <file>.",
};

const lines = (...starts: string[]) =>
  Object.fromEntries(
    starts.map((start) => [
      String.raw`(?<![^])(?![^]*^[\s-]*${RegExp.escape(start)})`,
      `Add a line that starts with ${start}`,
    ]),
  );

const MARKUP = String.raw`<!--|\{\s*\/\*|^\s*\/\*`;
const WHOLE_LINE = String.raw`^\s*#(?!!)`;

const noComment = (sign: string) => ({
  [sign]: "Delete the comments, and say it with a name in the code.",
});

const setting = (name: string) => ({
  [String.raw`(?<![^])(?![^]*^ENV .*\b${name}(?!\S))`]: `Add ${name} to a line that starts with ENV`,
});

const inImage = {
  ...noComment(WHOLE_LINE),
  ...lines("FROM oven/bun:", "COPY bun.lock bunfig.toml package.json ./"),
  ...lines("USER bun"),
  ...setting("NODE_ENV=production"),
  ...setting("TZ=UTC"),
  "^\\s*HEALTHCHECK\\b":
    "Delete this. Kubernetes and Railway ask /health or /ready themselves.",
  "\\badd(?:user|group)\\b|^USER (?!bun$)":
    "Use the user bun, which the image already has.",
  "^COPY (?!--from)(?:\\S+ )*(?:\\.|(?:apps|packages)(?:/\\S*)?(?<!/package\\.json)) \\S+\\n[^]*\\bbun install\\b":
    "Copy only package files before bun install, and the code after it. Otherwise each change of code installs everything again.",
};

const inWorkflow = {
  "(?<!^[\\s-]*name:.*)\\b(?:(?:run|pnpm|npm|bunx?) e2e|e2e run)\\b":
    "Run this by hand. End-to-end tests run only on a person's own machine.",
  "^[\\s-]*uses: (?!\\.|\\S+@[0-9a-f]{40}(?:\\s|$))":
    "Name the action by its full commit, with the version after it: uses: actions/checkout@<40 characters> # v7.0.1. A version can be moved to other code.",
  "^( +)runs-on:.*\\n(?!\\1timeout-minutes: \\d)":
    "Add timeout-minutes under runs-on, so a job that hangs is stopped.",
  ...noSpend,
};

const inBunfig = {
  "^\\s*\\[+(?:lint|fmt)\\b":
    "Delete this. The rules come from jigo and are the same in every project.",
  "^\\s*(?:root|pathIgnorePatterns)\\s*=":
    "Delete this. jigo test finds every API test, and leaves out e2e/.",
};

const inSettings = {
  '":\\s*"(?!E2E_TELEMETRY_DISABLED=1 )[^"]*\\be2e run\\b':
    "Start the command with E2E_TELEMETRY_DISABLED=1, so nothing about the run leaves this machine.",
  '\\be2e run[^"]* --(?:retries|cache)\\b':
    "Delete this option. A test that passes the second time hides a bug.",
  ...noSpend,
  '"(?:knip|eslintConfig|oxlint|prettier)":\\s*\\{|"(?:noCheck|alwaysStrict|strict\\w*|noImplicit\\w+|noUnchecked\\w+|useUnknown\\w+|exactOptional\\w+)":':
    "Delete this. The rules come from jigo and are the same in every project.",
};

const README = String.raw`(?<![\s\S])(?!# [^\n]+\n\n[^\n]{1,160}\n\n## Quick start\n\n\x60{3}sh\nmise install\nbun install\nbun run app up\n\x60{3}\n(?![\s\S]))`;

const viteSettings = (config: string) => ({
  needs: {
    [`CallExpression[callee.name='${config}']`]: `Write export default ${config}({ ... }) with ${config} from #/lib/${config.replace("Config", "-config")}.ts, and give it only what is special here. jigo fix writes that file.`,
  },
  never: {
    "ImportDeclaration[source.value=/^(nitro|@tailwindcss\\/vite|@vitejs\\/plugin-react|@rolldown\\/plugin-babel|@tanstack\\/(react-start|router-plugin))(\\/|$)/]": `Delete this. ${config} has it, in the right order.`,
  },
});

const endToEnd = (
  kinds: string,
  more: Readonly<Record<string, string>>,
): Kind[] => [
  {
    is: "An end-to-end test",
    files: [`apps/{${kinds}}/e2e/{route}/{file}.test.ts`],
    byRoute: true,
    exports: [],
    needs: hasTest,
    never: {
      ...everyTestRuns,
      ...testHabits,
      ...screenCleanUp,
      ...capitalTitle,
      ...hasGone,
      ...inScreenTest,
      ...more,
      "ObjectPattern > Property[key.name='agent'], MemberExpression[property.name='agent']":
        "A saved test has no AI steps. Use screen and expect.",
    },
  },
  {
    is: "A test helper",
    files: [`apps/{${kinds}}/e2e/{route}/{file}.fixture.ts`],
    byRoute: true,
    never: {
      ...answerNames,
      ...hasGone,
      ...inHelper,
      ...inScreenTest,
      ...more,
    },
  },
];

const rest: Kind[] = [
  {
    is: "The build settings of a web app",
    files: ["apps/{start}/vite.config.ts"],
    ...viteSettings("webConfig"),
  },
  {
    is: "The build settings of a LINE app",
    files: ["apps/{web}/vite.config.ts"],
    ...viteSettings("liffConfig"),
  },
  ...endToEnd("web,website", stopsWrites),
  ...endToEnd("mobile", {}),
  {
    is: "The end-to-end tests' settings",
    files: ["apps/{app}/e2e.config.ts"],
    needs: {
      "ExportDefaultDeclaration > CallExpression[callee.name='e2eConfig']":
        "Write export default e2eConfig({ engine: web() }), from @mapringg/jigo/e2e/config, so every test is found, runs once and never reads an old result.",
    },
    never: {
      "ImportDeclaration[source.value=/^@e2e-dev\\/web(\\/engine)?$/]":
        "Take web from @mapringg/jigo/e2e/web. Its browser never leaves this computer, and has the name of a normal Chrome.",
    },
  },
  {
    is: "A shared part of the screen",
    files: [
      "packages/ui/src/components/{name}.tsx",
      "packages/ui/src/hooks/use-{name}.ts",
      "packages/ui/src/lib/{name}.ts",
    ],
    never: {
      ...always,
      ...settings,
      ...noBun,
      ...noOutside,
      "ImportDeclaration[source.value=/^(@tanstack\\/react-(query|router|start)|expo-router)(\\/|$)/]":
        "Shared parts know no screen and no data. Pass the data in as props.",
    },
  },
  {
    is: "Shared styles, fonts and images",
    files: [
      "packages/ui/src/{theme,base}.css",
      `packages/ui/assets/**.${MEDIA}`,
    ],
  },
  {
    is: "Shared code",
    files: ["packages/shared/src/{name}.ts"],
    never: {
      ...always,
      ...settings,
      ...noBun,
      ...noOutside,
      "ImportDeclaration[source.value=/^(react|react-dom|react-native)(\\/|$)/]":
        "shared/ is plain TypeScript. Put code that uses React in packages/ui.",
    },
  },
  {
    is: "Bun's settings where API tests run",
    files: ["bunfig.toml", "apps/{api}/bunfig.toml"],
    text: {
      ...inBunfig,
      ...lines('[test]\npreload = ["@mapringg/jigo/sealed"'),
    },
  },
  { is: "Bun's settings", files: ["apps/{app}/bunfig.toml"], text: inBunfig },
  {
    is: "The workflow that checks",
    files: [".github/workflows/ci.yml"],
    text: {
      ...inWorkflow,
      ...lines(
        "pull_request:",
        "uses: mapringg/jigo/.github/workflows/check.yml@",
      ),
    },
  },
  {
    is: "The workflow that looks for known faults",
    files: [".github/workflows/audit.yml"],
    text: {
      ...inWorkflow,
      ...lines(
        'cron: "0 1 * * 1"',
        "workflow_dispatch:",
        "uses: mapringg/jigo/.github/workflows/audit.yml@",
      ),
    },
  },
  {
    is: "A workflow that deploys",
    files: [".github/workflows/{deploy,deploy-prod}.yml"],
    text: inWorkflow,
  },
  {
    is: "The list of updates",
    files: [".github/dependabot.yml"],
    text: lines("package-ecosystem: bun", "package-ecosystem: github-actions"),
  },
  { is: "The tests' settings", files: ["test-settings.json"] },
  {
    is: "The project's package file",
    files: ["package.json"],
    beside: [
      "bunfig.toml",
      "test-settings.json",
      ".github/dependabot.yml",
      ".github/workflows/ci.yml",
      ".github/workflows/audit.yml",
    ],
    text: {
      ...inSettings,
      ...lines('"check": "jigo check"', '"test": "jigo test"'),
    },
  },
  {
    is: "A package's settings",
    files: ["packages/{ui,shared}/{package,tsconfig}.json"],
    text: {
      ...inSettings,
      '"(?!@repo/(?:ui|shared)")[^"]+":\\s*"workspace:':
        "Delete this. A package may use only @repo/ui and @repo/shared, never an app. Pass the data in.",
    },
  },
  {
    is: "The list of tools",
    files: ["mise.toml"],
    text: {
      '^\\s*"?(?:node|pnpm)"?\\s*=':
        "Delete this. Everything runs on Bun; only a mobile app needs Node, in its own mise.toml.",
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
    is: "An API's package file",
    files: ["apps/{api}/package.json"],
    beside: ["src/app.ts"],
    text: inSettings,
  },
  {
    is: "An app's image",
    files: ["apps/{app}/Dockerfile"],
    beside: ["../../.dockerignore"],
    text: inImage,
  },
  {
    is: "What may enter an image",
    files: [".dockerignore"],
    text: {
      "(?<![^])(?!\\*\\n)":
        "Start with a line that is only *, and name what may enter with !. A new secret or file then stays out by itself.",
      ...lines("**/.*"),
    },
  },
  {
    is: "A script",
    files: ["scripts/**.{js,mjs,cjs,mts,cts}", "scripts/**.d.ts"],
    text: onlyTypeScript,
  },
  {
    is: "A script",
    files: ["scripts/**.ts"],
    never: inScript,
    text: { ...inSettings, ...noFirstLine },
  },
  {
    is: "Settings",
    text: inSettings,
    files: [
      "apps/{app}/{file}.config.{ts,js,mjs}",
      "apps/{web,mobile,website}/package.json",
      "apps/{app}/{app,tsconfig,tsr.config}.json",
      "apps/{app}/{index.html,wrangler.jsonc,.env.example,.dev.vars.example,.gitignore}",
      "apps/{app}/public/**",
      "apps/{app}/assets/**",
      "{scripts,infra}/**",
      ".github/*",
      "{tsconfig,knip,.mcp,t3}.json",
      ".gitleaks.toml",
      "apps/{mobile}/mise.toml",
      "{.gitignore,.gitattributes,compose.yaml,LICENSE,.env.example}",
      "{.vscode,.claude,.codex}/{settings,extensions,hooks,config}.{json,toml}",
    ],
  },
  {
    is: "A database change",
    files: ["apps/{api}/migrations/**"],
    onlyNew: true,
    text: {
      "\\bdrop\\s+table\\b|\\balter\\s+table\\b[^;]*\\b(?:drop(?!\\s+(?:not|default|expression|identity)\\b)|rename)\\b|__new_":
        "Add a column or table and stop using the old one. The old version still runs while this change is applied.",
    },
  },
  {
    is: "The readme",
    files: ["README.md"],
    text: {
      [README]:
        "Write only the project's name, one sentence that says what it is, and the Quick start of jigo's README.",
    },
  },
  {
    is: "A skill's main page",
    files: ["{.claude,.codex,.gemini}/skills/{name}/SKILL.md"],
    maxBytes: 4000,
  },
  {
    is: "A page of the verify skill, about deploying or evals",
    files: [".claude/skills/verify-{project}/{deploy,evals}.md"],
    maxBytes: 4000,
  },
  {
    is: "The launcher",
    files: [".claude/skills/verify-{project}/scripts/app.ts"],
    never: {
      ...inScript,
      ...noOwnLauncher,
      ...noOwnProcess,
      ...noOwnServer(
        "Name this server as a service of runApp. A fake outside service is { answers: file }.",
      ),
    },
    needs: {
      "CallExpression[callee.name='runApp'], CallExpression[callee.property.name='runApp'], ImportSpecifier[imported.name='runApp'][local.name!='runApp']":
        "Start the apps with await runApp({ ... }) from @mapringg/jigo/e2e/app. It keeps every run on its own ports and stops only what it started.",
    },
    text: { ...noSpend, ...noFirstLine },
  },
  {
    is: "The sign-in of the launcher",
    files: [".claude/skills/verify-{project}/scripts/proxy.ts"],
    exports: ["signedIn"],
    never: {
      ...inScript,
      ...noOwnProcess,
      ...noOwnServer(SIGNED_IN),
    },
    needs: { [exported("signedIn")]: SIGNED_IN },
    text: { ...noSpend, ...noFirstLine },
  },
  {
    is: "A fake of an outside service",
    files: [".claude/skills/verify-{project}/scripts/services/{name}.ts"],
    never: {
      ...inScript,
      ...noOwnProcess,
      ...noOwnServer(ANSWERS),
    },
    needs: { [exported("answers")]: ANSWERS },
    text: { ...noSpend, ...noFirstLine },
    beside: ["../../../../../apps/{api}/src/repositories/{name}.ts"],
  },
  { is: "A link to a skill", files: ["{.codex,.gemini}/skills/{name}"] },
  {
    is: "A script of a skill",
    files: [
      "{.claude,.codex,.gemini}/skills/{skill}/scripts/**.{js,mjs,cjs,mts,cts}",
      ".claude/skills/verify-{project}/scripts/**.{js,mjs,cjs,mts,cts}",
    ],
    text: onlyTypeScript,
  },
  {
    is: "A script of a skill",
    files: ["{.claude,.codex,.gemini}/skills/{skill}/scripts/**"],
    text: { ...noSpend, ...noFirstLine },
  },
  { is: "A skill", files: ["{.claude,.codex,.gemini}/skills/{skill}/**"] },
];

const isAppCode = (file: string) => /^apps\/[^/]+\/(?:src|e2e)\//u.test(file);

const everywhere = (kind: Kind) => ({
  ...checkedJson,
  ...oneError,
  ...(screens.includes(kind) && ownWays),
  ...kind.never,
});

export const layout: Kind[] = [...api, ...screens, ...rest].map((kind) =>
  kind.is !== WRITTEN_BY_JIGO && kind.files.some(isAppCode)
    ? { ...kind, never: everywhere(kind) }
    : kind,
);

const QUOTED = String.raw`(?:"[^"]*"|'[^']*'|\x60[^\x60]*\x60)`;
const IN_PARENS = String.raw`\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)`;
const LIST = String.raw`\[[^\[\]]*\]`;
const IN_BRACES = String.raw`(?:[^{}"'\x60()\[]|${QUOTED}|${IN_PARENS}|\{[^{}]*\}|(?<=[\w)\]])${LIST}|(?<![\w)\]])\[)`;
const OPERAND = String.raw`(?:${QUOTED}|[\w.]+)`;
const VALUE = String.raw`\$\{[^{}]*\}`;
const SPACED = String.raw`(?:"[^"]*\s[^"]*"|'[^']*\s[^']*'|\x60[^\x60]*\s[^\x60]*\x60)`;
const JOINED = [
  String.raw`\x60(?=[^\x60]*\$\{)(?:${VALUE}|[^\x60\s$])*\s[^\x60]*\x60`,
  String.raw`(?:${LIST}|\w+)(?:\.\w+|${IN_PARENS})*\.join\(\s*(["'\x60]) \1\s*\)`,
  String.raw`(?:(?:${OPERAND}\s*\+\s*)+${SPACED}|${SPACED}\s*\+\s*${OPERAND})(?:\s*\+\s*${OPERAND})*`,
].join("|");

const ownFonts = {
  [String.raw`\bfonts\.(?:googleapis|gstatic)\.com\b`]: NO_GOOGLE_FONT,
};

export const comments: Record<string, Kind["text"]> = {
  ".css": {
    ...noComment(
      String.raw`^(?:[^"'\n]|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')*?\/\*`,
    ),
    ...ownFonts,
    [String.raw`@font-face\s*\{[^}]*\burl\(`]:
      'Import the font from its package, such as @import "@fontsource-variable/inter";. Only a font of the device, with src: local(...), is written here.',
  },
  ".sql": noComment(
    String.raw`^(?:[^'\n]|'[^'\n]*')*?(?:--(?!> statement-breakpoint)|\/\*)`,
  ),
  ".html": { ...noComment(MARKUP), ...ownFonts },
  ".astro": {
    ...noComment(MARKUP),
    ...ownFonts,
    [String.raw`\bclass(?:Name|:list)?=\{${IN_BRACES}*?(?<=(?:=\{|(?<![\w)\]])\[|[,?:]|&&|\|\||\?\?)\s*)(?:${JOINED})\s*[,:}\]]`]:
      "Join class names with class:list={[...]}.",
    [String.raw`\{\s*JSON\.(?:parse|stringify)\(`]: USE_JSON_HELPERS,
  },
  ".yml": noComment(WHOLE_LINE),
  ".yaml": noComment(WHOLE_LINE),
  ".toml": noComment(WHOLE_LINE),
};
