import { UI_APPS, locate, moduleVisitors } from "./paths.mjs";

const SHARED = /^#\/(?:lib|components)(?:\/|$)/;
const SHARED_API = /^(?:db|schema)(?:\.ts)?$/;
const COMPOSED = { routes: /^(?:db|schema|service|tools)(?:\.ts)?$/, tools: /^(?:db|schema|service)(?:\.ts)?$/ };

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
    const composer = /^src\/features\/[^/]+\/(routes|tools)\.ts$/.exec(where.local)?.[1];
    return moduleVisitors((source, node) => {
      if (!source.startsWith("#/") || source.startsWith(own)) return;
      const other = /^#\/features\/([^/]+)\/([^/]+)$/.exec(source);
      if (where.kind === "hono") {
        if (!other || (COMPOSED[composer] ?? SHARED_API).test(other[2])) return;
        context.report({
          node,
          message: composer
            ? `Import only db.ts, schema.ts${composer === "routes" ? ", service.ts or tools.ts" : " or service.ts"} from another feature.`
            : "Import only db.ts or schema.ts from another feature, and compose services in routes.ts or tools.ts.",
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
