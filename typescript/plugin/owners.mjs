import { matchesGlob } from "node:path";

import {
  UI_APPS,
  globalReferences,
  importedName,
  isTestSupport,
  locate,
  moduleVisitors,
  ownedPath,
  testedStem,
} from "./paths.mjs";

const UI = [...UI_APPS];
const API = ["hono"];
const APPS = [...API, ...UI];
const PARAMS = ["src/features/*/*-params.ts"];
const URL_PARAMS = [...PARAMS, "src/lib/**/*-params.ts"];
const ROUTES = ["src/app/**", "src/pages/**"];
const TESTS = ["**/*.test.ts", "**/*.test.tsx", "**/*.test-utils.ts", "e2e/*.test.ts"];
const OAUTH = "src/features/oauth/**";
const VIA = new Set(["window", "globalThis", "self"]);
const DRIVERS =
  /^(?:pg|postgres|mysql2|mariadb|redis|ioredis|mongodb|mongoose|better-sqlite3|kysely|drizzle-orm|bun:sqlite|node:sqlite|@prisma\/client|@neondatabase\/.+|@libsql\/.+|@planetscale\/.+|@upstash\/.+|@aws-sdk\/.+|@google-cloud\/.+)(?:\/.*)?$/;

const TABLE = [
  {
    name: "no-use-state",
    layer: "react",
    ban: { react: ["useState"] },
    kinds: UI,
    message:
      "Use one useReducer with its reducer in <feature>-state.ts, because scattered setters keep state changes out of one tested place.",
  },
  {
    name: "no-forward-ref",
    layer: "react",
    ban: { react: ["forwardRef"] },
    kinds: UI,
    message:
      "Take ref as a prop, because React 19 passes it to function components and forwardRef only adds a wrapper.",
  },
  {
    name: "no-use-effect",
    layer: "react",
    ban: { react: ["useEffect", "useLayoutEffect", "useInsertionEffect"] },
    kinds: UI,
    owner: ["src/components/ui/**", "src/lib/notifications.ts"],
    message:
      "Derive values while rendering or wrap the library in #/components/ui, because effects that sync state cause extra renders.",
  },
  {
    name: "no-external-store",
    layer: "react",
    ban: { react: ["useSyncExternalStore"] },
    kinds: UI,
    owner: ["src/lib/**"],
    message:
      "Put the store and its hook in #/lib, because a store hook belongs next to its store, not in every component.",
  },
  {
    name: "no-raw-suspense",
    layer: "next",
    ban: { react: ["Suspense"] },
    kinds: ["next"],
    owner: ["src/components/boundary/section.tsx"],
    message:
      "Wrap the section in <Section fallback>, because one boundary gives every streamed part the same fallback and error handling.",
  },
  {
    name: "no-non-suspense-query",
    layer: "react",
    ban: { module: /^@tanstack\/react-query$/, names: ["useQuery", "useInfiniteQuery", "useQueries"] },
    kinds: UI,
    message:
      "Read with useSuspenseQuery or useSuspenseInfiniteQuery, because suspense queries keep loading and error states in boundaries.",
  },
  {
    name: "no-direct-query",
    layer: "react",
    ban: { module: /^@tanstack\/react-query(?:\/|$)/ },
    kinds: UI,
    owner: ["src/lib/query.ts"],
    message:
      "Import TanStack Query through #/lib/query, because one query module sets the client defaults every feature shares.",
  },
  {
    name: "no-stray-query-options",
    layer: "react",
    ban: { module: /^#\/lib\/query(?:\.ts)?$/, names: ["queryOptions", "infiniteQueryOptions"] },
    kinds: UI,
    owner: ["src/features/*/*-queries.ts"],
    message:
      "Define query keys and queryOptions in <feature>-queries.ts, because one file per feature makes invalidation findable.",
  },
  {
    name: "no-direct-fetch",
    layer: "react",
    ban: { module: /^hono\/client$/, global: "fetch" },
    kinds: UI,
    owner: ["src/lib/api/**"],
    message:
      "Call the API through the typed client in #/lib/api, because it checks every call against the server's routes.",
  },
  {
    name: "no-set-cookie",
    layer: "react",
    ban: { literal: /^set-cookie$/i, method: ["getSetCookie"] },
    kinds: UI,
    owner: ["src/lib/api/**"],
    message:
      "Forward the API's Set-Cookie only in #/lib/api, because forwarding session cookies in one place keeps auth auditable.",
  },
  {
    name: "no-document-cookie",
    layer: "react",
    ban: { property: ["document", "cookie"] },
    kinds: UI,
    owner: ["src/lib/cookie.browser.ts"],
    message:
      "Read and write cookies through #/lib/cookie.browser, because cookie parsing and attributes are easy to get wrong.",
  },
  {
    name: "no-upstream-fetch",
    layer: "hono",
    ban: { global: "fetch" },
    kinds: API,
    owner: ["src/upstreams/**"],
    except: { in: TESTS, imports: /^express$/, localServer: true },
    message:
      "Call outside services through src/upstreams/<vendor>.ts, because one module per vendor keeps timeouts in one place.",
  },
  {
    name: "no-direct-ai",
    layer: "typescript",
    ban: { module: /^(?:ai|@ai-sdk\/[^/]+)(?:\/|$)/ },
    kinds: APPS,
    owner: ["src/lib/ai.ts"],
    message:
      "Call models through #/lib/ai, because one AI module keeps model choice, keys and limits in a single place.",
  },
  {
    name: "no-raw-primitives",
    layer: "react",
    ban: { module: /^(?:@base-ui-components|@base-ui|@rn-primitives|@ui-sdk)\// },
    kinds: UI,
    owner: ["src/components/ui/**"],
    message:
      "Use the components from #/components/ui, because features build on the design system, not the primitives beneath it.",
  },
  {
    name: "no-process-env",
    layer: "typescript",
    ban: { property: ["process", "env"] },
    except: { env: true },
    kinds: APPS,
    owner: ["src/lib/env.ts", "src/env.ts", "*.config.*"],
    message:
      "Read env vars through #/lib/env, because one env module validates every variable once, so a missing one fails at startup.",
  },
  {
    name: "no-import-meta-env",
    layer: "typescript",
    ban: { meta: "env" },
    kinds: APPS,
    owner: ["src/lib/env.ts", "*.config.*"],
    message:
      "Read env vars through #/lib/env, because one env module validates every variable once, so a missing one fails at startup.",
  },
  {
    name: "no-astro-env",
    layer: "astro",
    ban: { module: /^astro:env(?:\/|$)/ },
    kinds: ["astro"],
    owner: ["src/lib/env.ts"],
    message: "Read env vars through #/lib/env, because one env module validates them once and keeps them typed.",
  },
  {
    name: "no-direct-console",
    layer: "typescript",
    ban: { global: "console" },
    kinds: APPS,
    owner: ["src/lib/log.ts"],
    message: "Log through #/lib/log, because one log module keeps log levels and structure the same across the app.",
  },
  {
    name: "no-direct-json",
    layer: "typescript",
    ban: { global: "JSON" },
    kinds: APPS,
    owner: ["src/lib/json.ts"],
    message:
      "Parse and serialise through #/lib/json, because one JSON module parses with a schema, so bad input fails where it enters.",
  },
  {
    name: "no-direct-intl",
    layer: "typescript",
    ban: { global: "Intl", method: ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"] },
    kinds: APPS,
    owner: ["src/lib/format.ts"],
    message:
      "Format through #/lib/format, because one format module keeps dates and numbers in the same locale and time zone.",
  },
  {
    name: "no-direct-timers",
    layer: "typescript",
    ban: { global: ["setTimeout", "setInterval", "clearTimeout", "clearInterval"] },
    kinds: APPS,
    owner: ["src/lib/timer.ts"],
    except: { in: ["**/*.test.*", "**/*.spec.*", "**/*.test-utils.*", "**/*.fixture.*", "**/e2e/**"] },
    message:
      "Schedule through #/lib/timer, because one timer module lets tests control time and keeps cleanup in one place.",
  },
  {
    name: "no-url-search-params",
    layer: "react",
    ban: { global: "URLSearchParams" },
    kinds: UI,
    owner: URL_PARAMS,
    message:
      "Read search params with parse() in a *-params.ts module, because one schema keeps them typed and consistent.",
  },
  {
    name: "no-search-params",
    layer: "react",
    ban: { property: [null, "searchParams"] },
    kinds: UI,
    owner: [...URL_PARAMS, "src/app/**/page.tsx"],
    message:
      "Pass searchParams to parse() from a *-params.ts module, because one schema keeps them typed and consistent.",
  },
  {
    name: "no-use-search",
    layer: "react",
    ban: { property: [null, "useSearch"], module: /^@tanstack\/react-router$/, names: ["useSearch"] },
    kinds: ["vite"],
    owner: PARAMS,
    message: "Read search params in <feature>-params.ts, because one schema keeps them typed and consistent.",
  },
  {
    name: "no-expo-params",
    layer: "expo",
    ban: { module: /^expo-router$/, names: ["useLocalSearchParams", "useGlobalSearchParams"] },
    kinds: ["expo"],
    owner: PARAMS,
    message:
      "Read route params in <feature>-params.ts, because one schema keeps them typed and consistent across screens.",
  },
  {
    name: "no-use-search-params",
    layer: "next",
    ban: { module: /^next\/navigation$/, names: ["useSearchParams"] },
    kinds: ["next"],
    owner: ["src/lib/next-route-params.ts"],
    message:
      "Parse searchParams on the server and pass props, because reading them on the client bails out of static rendering.",
  },
  {
    name: "no-client-refresh",
    layer: "react",
    ban: { property: ["router", "refresh"] },
    kinds: UI,
    message:
      "Update the cache in the Server Action with updateTag or refresh(), because a client refresh refetches everything.",
  },
  {
    name: "no-focus-effect",
    layer: "expo",
    ban: { module: /^(?:expo-router|@react-navigation\/native)$/, names: ["useFocusEffect"] },
    kinds: ["expo"],
    message: "Let TanStack Query refetch on focus, because a focus effect duplicates that work.",
  },
  {
    name: "no-rn-safe-area-view",
    layer: "expo",
    ban: { module: /^react-native$/, names: ["SafeAreaView"] },
    kinds: ["expo"],
    message: "Import SafeAreaView from react-native-safe-area-context, because the React Native one only works on iOS.",
  },
  {
    name: "no-flatlist",
    layer: "expo",
    ban: { module: /^(?:react-native|react-native-gesture-handler)$/, names: ["FlatList", "SectionList"] },
    kinds: ["expo"],
    message:
      "Use FlashList from @shopify/flash-list, because it recycles rows where FlatList re-renders and drops frames.",
  },
  {
    name: "no-keyboard-listener",
    layer: "expo",
    ban: { property: ["Keyboard", "addListener"] },
    kinds: ["expo"],
    message: "Use react-native-keyboard-controller, because keyboard listeners drift out of sync with the keyboard.",
  },
  {
    name: "no-stylesheet",
    layer: "expo",
    ban: { property: ["StyleSheet", "create"] },
    kinds: ["expo"],
    message: "Style with Uniwind classes, because they keep mobile styling in the same token system as the web.",
  },
  {
    name: "no-error-boundary-package",
    layer: "next",
    ban: { module: /^react-error-boundary$/ },
    kinds: ["next"],
    message:
      "Catch errors with <Section>, because it wraps Next's catchError, which keeps retry and redirects working.",
  },
  {
    name: "no-route-headers",
    layer: "next",
    ban: { module: /^next\/headers$/ },
    kinds: ["next"],
    in: ROUTES,
    except: { metadata: true },
    message:
      "Read session and data in a feature component inside <Section>, because reading headers in a route makes the whole page dynamic.",
  },
  {
    name: "no-route-data",
    layer: "react",
    ban: { module: /^#\/lib\/api(?:\/|$)|\.server$/ },
    except: { module: /^#\/lib\/i18n\.server(?:\.ts)?$/ },
    kinds: UI,
    in: ROUTES,
    owner: ["src/app/**/route.ts"],
    message:
      "Import a feature component that loads its own data, because routes compose features and leave loading to them.",
  },
  {
    name: "no-features-in-shared",
    layer: "typescript",
    ban: { module: /^#\/features\// },
    kinds: APPS,
    in: ["src/lib/**", "src/components/**"],
    message:
      "Compose features in routes and keep lib and components feature-free, because shared code that imports a feature drags it everywhere.",
  },
  {
    name: "no-raw-hono",
    layer: "hono",
    ban: { module: /^(?:hono(?:\/tiny|\/quick)?|@hono\/zod-openapi)$/, names: ["Hono", "OpenAPIHono"] },
    kinds: API,
    owner: ["src/factory.ts"],
    message:
      "Build routers with factory.createApp() from #/factory, because one factory keeps middleware types shared.",
  },
  {
    name: "no-hono-factory",
    layer: "hono",
    ban: { module: /^hono\/factory$/ },
    kinds: API,
    owner: ["src/factory.ts"],
    message:
      "Import factory from #/factory, because one factory module defines the environment types for every router.",
  },
  {
    name: "no-raw-validator",
    layer: "hono",
    ban: { module: /^(?:hono\/validator|@hono\/[a-z-]+-validator)$/ },
    kinds: API,
    owner: ["src/lib/validate.ts"],
    message: "Validate input with v() from #/lib/validate, because one helper formats every input error the same way.",
  },
  {
    name: "no-openapi-validator",
    layer: "hono",
    ban: { module: /^hono-openapi$/, names: ["validator"] },
    kinds: API,
    owner: ["src/lib/validate.ts"],
    message: "Validate input with v() from #/lib/validate, because one helper formats every input error the same way.",
  },
  {
    name: "no-direct-db",
    layer: "hono",
    ban: { module: DRIVERS },
    kinds: API,
    owner: ["src/features/*/db.ts", "src/infra/**"],
    message: "Query through the feature's db.ts, because data access in one module per feature has one place to test.",
  },
  {
    name: "no-on-error",
    layer: "hono",
    ban: { property: [null, "onError"] },
    kinds: API,
    owner: ["src/app.ts", OAUTH],
    message:
      "Throw ApiError and let the app map it, because one error handler gives every error the same response shape.",
  },
  {
    name: "no-not-found",
    layer: "hono",
    ban: { property: [null, "notFound"] },
    kinds: API,
    owner: ["src/app.ts", OAUTH],
    message: 'Throw ApiError("not_found"), because one error type gives every 404 the same shape.',
  },
  {
    name: "no-app-request",
    layer: "hono",
    ban: { property: ["app", "request"] },
    kinds: API,
    in: TESTS,
    except: { path: /^\/(?!api(?:\/|$))/ },
    message: "Call /api routes through testClient(), because typed calls break when routes change.",
  },
  {
    name: "no-expect-poll",
    layer: "typescript",
    ban: { property: ["expect", "poll"] },
    in: TESTS,
    message: "Await the real event instead of polling, because polling hides slow or racy code.",
  },
  {
    name: "no-test-timeout",
    layer: "typescript",
    ban: { property: ["jest", "setTimeout"] },
    in: TESTS,
    message: "Make the test fast instead of raising its timeout, because a raised timeout hides a slow test.",
  },
  {
    name: "no-wait-for",
    layer: "typescript",
    ban: { module: /^@testing-library\/react(?:-native)?$/, names: ["waitFor", "waitForElementToBeRemoved"] },
    in: TESTS,
    message:
      "Await findBy* queries or advance fake timers, because waitFor retries until a guess passes instead of waiting for the element.",
  },
];

const matches = (local, globs) => globs.some((glob) => matchesGlob(local, glob));
const list = (value) => (Array.isArray(value) ? value : [value]);

function subjects(local) {
  const tested = testedStem(local);
  return tested ? [local, `${tested}.ts`, `${tested}.tsx`] : [local];
}

export function relocatedSubject(where) {
  const owner = relocatedOwner(where);
  if (owner) return { owner, local: owner };
  const tested = testedStem(where.local);
  if (!tested) return null;
  for (const ext of [".ts", ".tsx"]) {
    const found = relocatedOwner(where, `${tested}${ext}`);
    if (found) return { owner: found, local: `${found.replace(/\.tsx?$/, "")}${where.local.slice(tested.length)}` };
  }
  return null;
}

const canonicalLocal = (where) => relocatedSubject(where)?.local ?? where.local;

function applies(entry, where) {
  if (entry.kinds && !entry.kinds.includes(where.kind)) return false;
  const canonical = canonicalLocal(where);
  if (entry.in && !matches(canonical, entry.in)) return false;
  const owners = entry.owner ?? [];
  const relocated = owners.map((glob) => ownedPath(where, glob));
  return !(
    subjects(where.local).some((local) => matches(local, relocated)) ||
    (canonical !== where.local && subjects(canonical).some((local) => matches(local, owners)))
  );
}

function inMetadata(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (current.type === "FunctionDeclaration" && current.id?.name === "generateMetadata")
      return current.parent?.type === "ExportNamedDeclaration";
  }
  return false;
}

function metadataOnly(context, node) {
  if (node.type !== "ImportDeclaration" || node.specifiers.length === 0) return false;
  return node.specifiers.every((specifier) =>
    context.sourceCode
      .getDeclaredVariables(specifier)
      .every((variable) => variable.references.every((reference) => inMetadata(reference.identifier))),
  );
}

function firstPath(node) {
  const call = node.parent;
  const arg = call?.type === "CallExpression" && call.callee === node ? call.arguments[0] : null;
  if (arg?.type === "Literal" && typeof arg.value === "string") return arg.value;
  if (arg?.type === "TemplateLiteral" && arg.expressions.length === 0) return arg.quasis[0].value.cooked;
  return null;
}

function importBinding(scope, name) {
  for (let current = scope; current; current = current.upper) {
    const variable = current.set.get(name);
    if (variable) return variable.defs[0]?.type === "ImportBinding";
  }
  return false;
}

const ownerRule = (entry) => ({
  meta: {
    type: "problem",
    docs: { description: entry.message },
  },
  create(context) {
    const where = locate(context.filename);
    if (!where?.base) return {};
    const rules = applies(entry, where) ? [entry] : [];
    if (rules.length === 0) return {};
    const sources = [];
    let localServer = false;
    const pending = [];
    const report = (node, entry) => pending.push({ node, entry });
    const excepted = ({ node, entry }) => {
      const rule = entry.except;
      if (!rule) return false;
      if (rule.module) return rule.module.test(node.source?.value ?? "");
      if (rule.metadata) return metadataOnly(context, node);
      if (rule.env) {
        const parent = node.parent;
        return (
          (where.kind === "next" &&
            where.local === "src/instrumentation.ts" &&
            parent?.type === "MemberExpression" &&
            !parent.computed &&
            parent.property.name === "NEXT_RUNTIME") ||
          (/\.(?:test-utils|fixture)\.[cm]?[jt]sx?$/.test(where.name) &&
            parent?.type === "SpreadElement" &&
            parent.parent?.type === "ObjectExpression")
        );
      }
      if (rule.localServer && localServer && isTestSupport(where.name)) return true;
      if (rule.in && !matches(where.local, rule.in)) return false;
      if (rule.imports && !sources.some((source) => rule.imports.test(source))) return false;
      return !rule.path || rule.path.test(firstPath(node) ?? "");
    };
    const globals = new Map(
      rules.flatMap((entry) => (entry.ban.global ? list(entry.ban.global).map((name) => [name, entry]) : [])),
    );
    const hooks = new Map(rules.flatMap((entry) => (entry.ban.react ?? []).map((name) => [name, entry])));
    const property = (object, name) =>
      rules.find(
        (entry) =>
          entry.ban.property &&
          entry.ban.property[1] === name &&
          (entry.ban.property[0] === null || entry.ban.property[0] === object),
      );
    const namespaces = new Set();
    const modules = moduleVisitors((source, node, specifiers) => {
      sources.push(source);
      if (source === "react")
        for (const specifier of specifiers)
          if (specifier.type === "ImportNamespaceSpecifier" || specifier.type === "ImportDefaultSpecifier")
            namespaces.add(specifier.local.name);
      for (const entry of rules) {
        if (source === "react" && entry.ban.react) {
          for (const specifier of specifiers)
            if (entry.ban.react.includes(importedName(specifier))) report(specifier, entry);
        }
        if (!entry.ban.module?.test(source)) continue;
        if (!entry.ban.names) report(node, entry);
        else
          for (const specifier of specifiers)
            if (entry.ban.names.includes(importedName(specifier))) report(specifier, entry);
      }
    });
    return {
      ...modules,
      CallExpression(node) {
        if (
          node.callee.type === "MemberExpression" &&
          !node.callee.computed &&
          node.callee.property.name === "listen" &&
          typeof node.arguments[0]?.value === "number"
        )
          localServer = true;
      },
      MemberExpression(node) {
        if (node.computed) return;
        const name = node.property.name;
        const object = node.object.type === "Identifier" ? node.object.name : null;
        if (namespaces.has(object) && hooks.has(name) && importBinding(context.sourceCode.getScope(node), object))
          report(node, hooks.get(name));
        if (object && VIA.has(object) && globals.has(name)) report(node, globals.get(name));
        if (node.object.type === "MetaProperty" && name === "env") {
          const entry = rules.find((candidate) => candidate.ban.meta === "env");
          if (entry) report(node, entry);
        }
        const factoryApp =
          node.object.type === "CallExpression" &&
          node.object.callee.type === "Identifier" &&
          node.object.callee.name === "createApp";
        const banned = property(factoryApp && name === "request" ? "app" : object, name);
        if (banned) report(node, banned);
        if (node.parent?.type === "CallExpression" && node.parent.callee === node) {
          const entry = rules.find((candidate) => candidate.ban.method?.includes(name));
          if (entry) report(node, entry);
        }
      },
      JSXMemberExpression(node) {
        const object = node.object.type === "JSXIdentifier" ? node.object.name : null;
        const name = node.property.name;
        if (namespaces.has(object) && hooks.has(name) && importBinding(context.sourceCode.getScope(node), object))
          report(node, hooks.get(name));
      },
      Literal(node) {
        if (typeof node.value !== "string") return;
        const call = node.parent;
        if (
          call?.type === "CallExpression" &&
          call.callee.type === "MemberExpression" &&
          call.callee.property.name === "has"
        )
          return;
        const entry = rules.find((candidate) => candidate.ban.literal?.test(node.value));
        if (entry) report(node, entry);
      },
      ExportNamedDeclaration: modules.ExportNamedDeclaration,
      "Program:exit"(program) {
        if (globals.size > 0)
          for (const reference of globalReferences(context, program, new Set(globals.keys())))
            report(reference.identifier, globals.get(reference.identifier.name));
        for (const item of pending)
          if (!excepted(item)) context.report({ node: item.node, message: item.entry.message });
      },
    };
  },
});

const SHAPED = /^src\/(?:app|pages|routes|features|components)\//;

function relocatedOwner(where, local = where.local) {
  if (!where.base || SHAPED.test(local)) return null;
  return (
    TABLE.filter((entry) => !entry.kinds || entry.kinds.includes(where.kind))
      .flatMap((entry) => entry.owner ?? [])
      .filter((glob) => /^src\/lib\/[^*]+$/.test(glob))
      .find((glob) => glob !== local && ownedPath(where, glob) === local) ?? null
  );
}

export const ownerRules = (layer) =>
  Object.fromEntries(TABLE.filter((entry) => entry.layer === layer).map((entry) => [entry.name, ownerRule(entry)]));
