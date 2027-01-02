import {
  asksInData,
  asksInSite,
  noServerFn,
  readsOneWay,
  refreshesOnce,
} from "./data.ts";
import {
  always,
  NO_GOOGLE_FONT,
  onlyCommands,
  pure,
  settings,
} from "./everywhere.ts";

export const SCROLLS = String.raw`Literal[value=/\boverflow(-y)?-(auto|scroll)/]`;

const sharedHelper = (names: string, file: string) => ({
  [`FunctionDeclaration[id.name=/^(${names})$/], VariableDeclarator[id.name=/^(${names})$/]`]: `Take it from #/lib/${file}, so the name means the same in every project. jigo fix writes that file.`,
});

const oneHelper = {
  ...sharedHelper("useRead|startReads?", "reads.ts"),
  ...sharedHelper("createStore|valueStore", "store.ts"),
  ...sharedHelper("parseSearch|stringifySearch|pageSearch", "page-search.ts"),
  ":not(ThrowStatement) > CallExpression[callee.name=/^(notFound|redirect)$/]:not(:has(> ObjectExpression:has(> Property[key.name='throw'][value.value=true])))":
    "Write notFound({ throw: true }) or redirect({ to, throw: true }). If TypeScript must know that the code stops there, write throw notFound() instead. A call that nobody throws does nothing.",
};

export const signedOutInOnePlace = {
  ":matches(BinaryExpression, SwitchCase) > Literal[value=401], :matches(BinaryExpression, SwitchCase) > Literal[value='unauthenticated']":
    "Ask isSignedOut(error) from #/lib/signed-out.ts. The page is left for the sign-in page only in #/router.tsx, with leaveWhenSignedOut. A request outside TanStack Query calls reportSignedOut() from the same file. jigo fix writes that file.",
};

const storesInOnePlace = {
  "ImportSpecifier[imported.name='useSyncExternalStore']":
    "Keep a shared value with createStore(initial) from #/lib/store.ts. To watch the browser or a library, write #/hooks/use-<name>.ts. jigo fix writes the first file.",
};

const noGoogleFont = {
  "Literal[value=/\\bfonts\\.(googleapis|gstatic)\\.com\\b/], TemplateElement[value.raw=/\\bfonts\\.(googleapis|gstatic)\\.com\\b/]":
    NO_GOOGLE_FONT,
};

const triesAgain = {
  "CallExpression[callee.property.name='invalidate']:matches([callee.object.name='router'], [callee.object.callee.name='useRouter'])":
    "On an error page, try again with globalThis.location.reload(). After a save, refresh the data with invalidateQueries.",
  "Program:has(ImportSpecifier[imported.name='ErrorComponentProps']):has(:matches(ObjectPattern > Property[key.name='reset'], MemberExpression[object.name='props'][property.name='reset'])):not(:has(ImportSpecifier[imported.name='useQueryErrorResetBoundary']))":
    "Try again with globalThis.location.reload(). With reset alone, some reads that failed are never asked for again, and a wrong answer in memory is used again.",
};

export const inWeb = {
  ...triesAgain,
  ...refreshesOnce,
  ...noGoogleFont,
  ...pure,
  ...oneHelper,
  ...noServerFn,
};

export const inLibrary = {
  ...noGoogleFont,
  ...onlyCommands,
  ...always,
  ...oneHelper,
  ...storesInOnePlace,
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

const FIXED_WORDS =
  "Show fixed words, chosen by error.status or error.code. The text of an error is for the log, as in report(error). A server also draws it into the page, with internal addresses. Call a problem with a field an issue, not an error.";

export const hidesErrorText = {
  "MemberExpression[property.name=/^(message|stack)$/]:matches([object.name='error'], [object.property.name='error']), VariableDeclarator[init.name='error'] > ObjectPattern > Property[key.name=/^(message|stack)$/]":
    FIXED_WORDS,
  "JSXExpressionContainer MemberExpression[property.name=/^(reason|cause)$/]:matches([object.name='error'], [object.property.name='error']), VariableDeclarator[init.name='error'] > ObjectPattern > Property[key.name=/^(reason|cause)$/], JSXExpressionContainer TemplateLiteral > Identifier[name='error'], JSXExpressionContainer > CallExpression[callee.name='String']:matches([arguments.0.name='error'], [arguments.0.property.name='error']), JSXExpressionContainer :not(NewExpression) > CallExpression[callee.name='String']:matches([arguments.0.name='error'], [arguments.0.property.name='error']), JSXExpressionContainer CallExpression[callee.property.name='toString']:matches([callee.object.name='error'], [callee.object.property.name='error'])":
    FIXED_WORDS,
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

export const screen = {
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
  "Property[key.name=/^(queryFn|mutationFn)$/]":
    "Put it in #/data/<resource>/<name>-query.ts or <name>-mutation.ts, and import it here.",
  "NewExpression[callee.name='URLSearchParams'], MemberExpression[object.name='location'][property.name='search']":
    "Read it with the router: validateSearch and useSearch(), or useLocalSearchParams() in Expo.",
  ...asksInData,
  "ImportSpecifier[imported.name=/^use(Effect|LayoutEffect|InsertionEffect)$/]":
    "Work this out while rendering or in an event. If a library needs an effect, wrap it in #/hooks/use-<name>.ts.",
};

export const onlyParts = {
  "ImportSpecifier[imported.name=/^use([A-Z]|$)/]":
    "A page only puts parts together. Move this into #/components/interfaces.",
};

export const pageOptions = {
  "Property[key.name=/^(component|pendingComponent|errorComponent|notFoundComponent|shellComponent)$/] > :function:not([body.raw='null'])":
    "Import the component, from #/components/interfaces/<resource>/ or #/components/layouts/. A page file only says what belongs to its address.",
  "Property[key.name='validateSearch']:not([value.callee.name='pageSearch']):not([value.name=/(?<!^page)Search$/])":
    "Write validateSearch: pageSearch({ q: z.string() }) with pageSearch from #/lib/page-search.ts, or a const that it made, whose name ends in Search. A wrong value in the address is then left out, and never breaks the page. jigo fix writes that file.",
  "Property[key.name='loader'] > :function[async=true], Property[key.name='loader'] CallExpression[callee.object.name='queryClient'][callee.property.name=/[qQ]uery/], Property[key.name='loader'] CallExpression[callee.object.property.name='queryClient'][callee.property.name=/[qQ]uery/]":
    "Only start the reads: loader: ({ context }) => startReads(context.queryClient, <name>QueryOptions()), from #/lib/reads.ts. The frame of the page then shows at once, and each part shows its own loading. jigo fix writes that file.",
  "Property[key.name=/^(loader|beforeLoad)$/] > :function > ObjectPattern.params > Property[key.name='context'] > ObjectPattern":
    "Take { context }, and write context.queryClient, as in every page.",
};

export const titledPage = {
  "Property[key.name='head']:not([value.callee.name='pageHead']):not([value.name=/Head$/])":
    "Write head: pageHead(title), or a const that it made, whose name ends in Head. Write pageHead once in #/lib/page-head.ts, with the name of the product.",
};

export const noHandlers = {
  "Property[key.name='handlers']":
    "Answer raw requests only in #/routes/api/$.ts and #/routes/signin.tsx. Read and change data through #/data.",
};

export const withoutPages = {
  "ImportDeclaration[source.value=/^#.(routes|app|pages)\\//]":
    "A layout cannot import a page. Pass the page in as children.",
};

export const onSite = { ...screen, ...asksInSite };

export const inSite = [
  "astro",
  "astro:**",
  "#/components/**",
  "@repo/ui/**",
  "#/lib/**",
  "#/assets/**",
  "#/globals.css",
  "@repo/shared/**",
];

export const inScreen = [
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
