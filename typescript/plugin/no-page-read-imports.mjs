import { nextRule, runtimeImports } from "./next.mjs";
import { stem } from "./paths.mjs";

export default nextRule(
  "Move reads into section components, because a route shell that reads data cannot render immediately.",
  (context, where) => {
    if (!/^src\/app\/(?:.*\/)?(?:page|layout)\.tsx$/.test(where.local)) return {};
    return runtimeImports((source, node) => {
      const path = stem(source);
      if (/(?:\.server|-queries)$/.test(path) && !/(?:^|\/)lib\/i18n\.server$/.test(path))
        context.report({ node, message: "Move the read into a section component and render that section here." });
    });
  },
);
