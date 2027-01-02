import type { Kind } from "./kind.ts";
import { MEDIA, MOBILE, ROUTER, SITE, UI, WEB } from "./kind.ts";
import {
  asksInOnePlace,
  asksInSite,
  leavesInARead,
  noServerFn,
  onlyInData,
  queryParts,
  readsAnswers,
  readsOneWay,
  refreshesOnce,
  savesOnce,
  typedAddress,
} from "./patterns/data.ts";
import { always, inCommand, OWN_FOLDER, pure } from "./patterns/everywhere.ts";
import {
  hidesErrorText,
  inLibrary,
  inScreen,
  inSite,
  inWeb,
  noHandlers,
  onlyParts,
  onSite,
  pageOptions,
  screen,
  SCROLLS,
  signedOutInOnePlace,
  titledPage,
  withoutPages,
} from "./patterns/screens.ts";

export const screens: Kind[] = [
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
      "Property[key.name='shellComponent']":
        "Give the page around every page, with <html>, <head> and <body>, as shellComponent. It is then drawn even if a page fails.",
      "Property[key.name='head'] CallExpression[callee.name='rootHead']":
        "Write head: () => rootHead({ title, styles, icons, fonts }) with rootHead from #/lib/root-head.ts. jigo fix writes that file.",
    },
    never: {
      ...screen,
      ...pageOptions,
      ...noHandlers,
      "Property[key.name='head'] ObjectExpression > Property[key.name='scripts']:not(:has(:matches(SpreadElement, MemberExpression) Identifier[name='scripts']))":
        "Keep the script of rootHead: scripts: [...shared.scripts, yours]. Without it, Back can show the last person's page.",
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
    files: [`apps/{web,mobile,marketing}/src/assets/**.${MEDIA}`],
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
        "Call leaveWhenSignedOut(queryClient, { signInAddress, person: personInPage }) from #/lib/signed-out.ts, so every page is left in the same way when the session has ended, and never in circles. jigo fix writes that file.",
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
      "apps/{web,mobile,marketing}/src/globals.css",
      `${SITE}/content.config.ts`,
    ],
    never: inWeb,
  },
];
