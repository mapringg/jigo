import { honoRule, property } from "./hono.mjs";

const RAW = new Set(["query", "queries", "param", "json", "text", "formData", "parseBody", "arrayBuffer", "blob"]);
const RAW_BODY = new Set(["text", "arrayBuffer", "blob"]);

export default honoRule(
  "Read only validated input in handlers, because bad requests should fail before any logic runs.",
  ({ where, report }) => ({
    CallExpression(node) {
      const method = property(node.callee);
      if (
        RAW.has(method) &&
        property(node.callee.object) === "req" &&
        !(where.feature === "webhooks" && RAW_BODY.has(method))
      )
        report(node, "Validate with v() from #/lib/validate and read the input with c.req.valid().");
    },
  }),
);
