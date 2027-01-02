import type { Node, Report, Source, Visitor } from "../helpers/repairs.ts";
import { child, text } from "../helpers/repairs.ts";

const ALLOWED = {
  fetch: /^lib\/(?:outside|public-web)\.ts$/u,
  redis: /^lib\/open-redis\.ts$/u,
  addresses: /^lib\/public-web\.ts$/u,
};
const NOT_IN_PRODUCTION = /\.(?:test|fixture)\.ts$|^lib\/evals\//u;

const ASK_OUTSIDE =
  'Call an outside service with askOutside(url, { timeoutMs, json?, redirect?, ... }) from #/lib/outside.ts, in #/repositories/<service>.ts. It always has a time limit and refuses a redirect, so name redirect: "follow" for a service that sends one. For an address that a person or another website gave, use askPublic from #/lib/public-web.ts.';
const IN_REPOSITORY =
  "This function calls any address. Call the service in #/repositories/<service>.ts, and import that function here.";
const OPEN_REDIS =
  "Open Redis with openRedis({ name, host, port, password, keyPrefix, timeoutMs }) from #/lib/open-redis.ts, so a silent Redis never holds a request.";
const ASK_PUBLIC =
  "Call an address that a person or another website gave with askPublic(url, { headers, signal }, read) from #/lib/public-web.ts, in #/repositories/<service>.ts. It holds the one list of addresses that are not public.";
const RANDOM_TOKEN =
  "Make a secret or a short ID with randomToken(bytes) from #/lib/random-token.ts. Other random bytes, such as for encryption, belong in lib/.";

const isType = (node: Node | undefined) =>
  /^TS(?:TypeQuery|QualifiedName)$/u.test(node?.type ?? "");

function globalUses({ scopeManager: { globalScope } }: Source, name: string) {
  const uses = [
    ...(globalScope?.through ?? []),
    ...(globalScope?.set.get(name)?.references ?? []),
  ].map(({ identifier }) => identifier);
  return [...new Set(uses)].filter(
    (node) => node.name === name && !isType(node.parent),
  );
}

const VALUE =
  ":matches(ImportSpecifier[importKind!='type'], ImportDefaultSpecifier, ImportNamespaceSpecifier)";
const fromModule = (names: string) =>
  `ImportDeclaration[importKind!='type'][source.value=/^(?:${names})$/] > ${VALUE}:not([imported.name=/Error$/]), ImportExpression[source.value=/^(?:${names})$/]`;
const NODE_HTTP =
  "ImportDeclaration[importKind!='type'][source.value=/^(?:node:)?https?$/]";
const CALLERS = "undici|axios|got|ky|node-fetch";
const CALLS_ANY_ADDRESS = String.raw`/\/(?:lib\/(?:outside|public-web)|repositories\/(?:[a-z\d]+-)*fetch)\.ts$/`;

const callsWith = (source: Source, node: Node) =>
  source
    .getDeclaredVariables(node)
    .some(({ references }) =>
      references.some(({ identifier: { parent } }) =>
        /^(?:request|get)$/u.test(text(child(parent, "property"), "name")),
      ),
    );

function outsideHabit(source: Source, report: Report, file: string): Visitor {
  const isRepository = file.startsWith("repositories/");
  return {
    "Program:exit": () => {
      for (const node of globalUses(source, "fetch")) {
        const isCall = child(node.parent, "callee") === node;
        if (isRepository || !isCall) {
          report(node, ASK_OUTSIDE);
        }
      }
    },
    "ImportDeclaration[importKind!='type'] > ImportSpecifier[importKind!='type'][imported.name='askAt']":
      (node) => {
        report(node, ASK_PUBLIC);
      },
    ...(isRepository
      ? {
          [`${fromModule(CALLERS)}, ImportDeclaration[importKind!='type'][source.value='bun'] > ImportSpecifier[importKind!='type'][imported.name='fetch'], MemberExpression[object.name=/^(?:globalThis|Bun)$/][property.name='fetch']`]:
            (node: Node) => {
              report(node, ASK_OUTSIDE);
            },
          [`${NODE_HTTP} > ImportSpecifier[importKind!='type'][imported.name=/^(?:request|get)$/]`]:
            (node: Node) => {
              report(node, ASK_OUTSIDE);
            },
          [`${NODE_HTTP} > :matches(ImportDefaultSpecifier, ImportNamespaceSpecifier)`]:
            (node: Node) => {
              if (callsWith(source, node)) {
                report(node, ASK_OUTSIDE);
              }
            },
        }
      : {
          [`ImportDeclaration[importKind!='type'][source.value=${CALLS_ANY_ADDRESS}] > ${VALUE}:not([imported.name=/^(?:outsideError|readOutside|NotPublicError|askAt)$/])`]:
            (node: Node) => {
              report(node, IN_REPOSITORY);
            },
        }),
  };
}

const redisHabit = (report: Report): Visitor => ({
  [`${fromModule("(?:io)?redis")}, ImportDeclaration[importKind!='type'][source.value='bun'] > ImportSpecifier[importKind!='type'][imported.name=/^redis(?:client)?$/iu], MemberExpression[object.name='Bun'][property.name=/^redis(?:client)?$/iu]`]:
    (node) => {
      report(node, OPEN_REDIS);
    },
});

const addressHabit = (report: Report): Visitor => ({
  "ImportDeclaration[importKind!='type'][source.value=/^(?:node:)?net$/] > ImportSpecifier[importKind!='type'][imported.name='BlockList']":
    (node) => {
      report(node, ASK_PUBLIC);
    },
});

const RANDOM_BYTES =
  "CallExpression:matches([callee.name='randomBytes'], [callee.property.name='randomBytes'], [callee.property.name='getRandomValues'])";

const randomHabit = (report: Report, file: string): Visitor =>
  file.startsWith("lib/")
    ? {
        [`CallExpression[callee.property.name='toString'][arguments.0.value='base64url'] > MemberExpression :matches(${RANDOM_BYTES})`]:
          (node) => {
            report(node, RANDOM_TOKEN);
          },
      }
    : {
        [RANDOM_BYTES]: (node) => {
          report(node, RANDOM_TOKEN);
        },
      };

const uuidHabit = (report: Report): Visitor => ({
  "ImportDeclaration[importKind!='type'][source.value=/^(?:node:)?crypto$/] > ImportSpecifier[importKind!='type'][imported.name='randomUUID']":
    (node) => {
      report(
        node,
        "Write crypto.randomUUID(), which needs no import and is the same in the API and in the apps.",
      );
    },
});

export function callHabits(
  source: Source,
  report: Report,
  file: string,
): Visitor {
  const isProduction = !NOT_IN_PRODUCTION.test(file);
  return {
    ...uuidHabit(report),
    ...(isProduction && {
      ...(ALLOWED.redis.test(file) ? {} : redisHabit(report)),
      ...(ALLOWED.fetch.test(file) ? {} : outsideHabit(source, report, file)),
      ...(ALLOWED.addresses.test(file) ? {} : addressHabit(report)),
      ...randomHabit(report, file),
    }),
  };
}
