import noAsyncPages from "./no-async-pages.mjs";
import noChainedAssertions from "./no-chained-assertions.mjs";
import noComments from "./no-comments.mjs";
import noCrossFeatureImports from "./no-cross-feature-imports.mjs";
import noCustomParams from "./no-custom-params.mjs";
import noDetachedSkeleton from "./no-detached-skeleton.mjs";
import noImpureTests from "./no-impure-tests.mjs";
import noInlineActions from "./no-inline-actions.mjs";
import noLooseHandlers from "./no-loose-handlers.mjs";
import noLoosenedRules from "./no-loosened-rules.mjs";
import noMultipleReducers from "./no-multiple-reducers.mjs";
import noPlainActionProps from "./no-plain-action-props.mjs";
import noReturnTypes from "./no-return-types.mjs";
import noRouterRefresh from "./no-router-refresh.mjs";
import noStrayFiles from "./no-stray-files.mjs";
import noSwallowedNavigation from "./no-swallowed-navigation.mjs";
import noTypeof from "./no-typeof.mjs";
import noUnstructuredDocs from "./no-unstructured-docs.mjs";
import { ownerRules } from "./owners.mjs";
import { docsUrl } from "./paths.mjs";

export const LAYERS = {
  typescript: {
    "no-chained-assertions": noChainedAssertions,
    "no-comments": noComments,
    "no-cross-feature-imports": noCrossFeatureImports,
    "no-impure-tests": noImpureTests,
    "no-loosened-rules": noLoosenedRules,
    "no-return-types": noReturnTypes,
    "no-stray-files": noStrayFiles,
    "no-typeof": noTypeof,
    "no-unstructured-docs": noUnstructuredDocs,
    ...ownerRules("typescript"),
  },
  web: {
    "no-async-pages": noAsyncPages,
    "no-custom-params": noCustomParams,
    "no-detached-skeleton": noDetachedSkeleton,
    "no-inline-actions": noInlineActions,
    "no-multiple-reducers": noMultipleReducers,
    "no-plain-action-props": noPlainActionProps,
    "no-router-refresh": noRouterRefresh,
    "no-swallowed-navigation": noSwallowedNavigation,
    ...ownerRules("web"),
  },
  api: {
    "no-loose-handlers": noLooseHandlers,
    ...ownerRules("api"),
  },
};

const withDocs = (name, rule) => [
  name,
  { ...rule, meta: { ...rule.meta, docs: { ...rule.meta.docs, url: docsUrl(name) } } },
];

export default {
  meta: { name: "jigo" },
  rules: Object.fromEntries(
    Object.values(LAYERS).flatMap((rules) => Object.entries(rules).map(([name, rule]) => withDocs(name, rule))),
  ),
};
