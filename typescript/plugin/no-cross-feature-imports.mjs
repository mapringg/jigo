import { UI_APPS, locate, moduleVisitors } from "./paths.mjs";

const SHARED = /^#\/(?:lib|components)(?:\/|$)/;
const SHARED_API = /^(?:db|schema)(?:\.ts)?$/;
const COMPOSED = { routes: /^(?:db|schema|service|tools)(?:\.ts)?$/, tools: /^(?:db|schema|service)(?:\.ts)?$/ };

const API_TEST =
  "Import from another feature only types from its db.ts, or its schema.ts, and keep helpers that features share beside src/app.ts, such as src/app.test-utils.ts.";
const MESSAGES = {
  "routes.test": API_TEST,
  "tools.test": API_TEST,
  routes: "Import only db.ts, schema.ts, service.ts or tools.ts from another feature.",
  tools:
    "Import only db.ts, schema.ts or service.ts from another feature, and collect MCP tools in src/app.ts or routes.ts.",
};

export default {
  meta: {
    type: "problem",
    docs: {
      description:
        "Compose features in routes instead of importing one feature from another, because features that import each other tangle.",
    },
  },
  create(context) {
    const where = locate(context.filename);
    if (!where?.feature || !where.kind) return {};
    const own = `#/features/${where.feature}/`;
    const file = /^src\/features\/[^/]+\/((?:routes|tools)(?:\.test)?)\.ts$/.exec(where.local)?.[1];
    return moduleVisitors((source, node) => {
      if (!source.startsWith("#/") || source.startsWith(own)) return;
      const other = /^#\/features\/([^/]+)\/([^/]+)$/.exec(source);
      if (where.kind === "hono") {
        if (!other || (COMPOSED[file] ?? SHARED_API).test(other[2])) return;
        context.report({
          node,
          message:
            MESSAGES[file] ??
            "Import only db.ts or schema.ts from another feature; compose services in routes.ts or tools.ts, and collect MCP tools in src/app.ts or routes.ts.",
        });
        return;
      }
      if (UI_APPS.has(where.kind) && !SHARED.test(source)) {
        context.report({
          node,
          message: `Compose ${source} with this feature in a route; a feature imports only itself, #/lib and #/components.`,
        });
      }
    });
  },
};
