import noAsyncPages from "./no-async-pages.mjs";
import noChainedAssertions from "./no-chained-assertions.mjs";
import noComments from "./no-comments.mjs";
import noCrossFeatureImports from "./no-cross-feature-imports.mjs";
import noCustomParams from "./no-custom-params.mjs";
import noDetachedSkeleton from "./no-detached-skeleton.mjs";
import noImplicitStatus from "./no-implicit-status.mjs";
import noImpureTests from "./no-impure-tests.mjs";
import noInlineActions from "./no-inline-actions.mjs";
import noLooseHandlers from "./no-loose-handlers.mjs";
import noLoosenedRules from "./no-loosened-rules.mjs";
import noMultipleReducers from "./no-multiple-reducers.mjs";
import noNestedPaths from "./no-nested-paths.mjs";
import noPlainActionProps from "./no-plain-action-props.mjs";
import noPublicOpenapi from "./no-public-openapi.mjs";
import noPublicRoutes from "./no-public-routes.mjs";
import noReturnTypes from "./no-return-types.mjs";
import noRouterRefresh from "./no-router-refresh.mjs";
import noSnapshots from "./no-snapshots.mjs";
import noStrayFiles from "./no-stray-files.mjs";
import noStrayMounts from "./no-stray-mounts.mjs";
import noSwallowedNavigation from "./no-swallowed-navigation.mjs";
import noTestSleep from "./no-test-sleep.mjs";
import noThinServices from "./no-thin-services.mjs";
import noTypeof from "./no-typeof.mjs";
import noUndescribedRoutes from "./no-undescribed-routes.mjs";
import noUnknownMethods from "./no-unknown-methods.mjs";
import noUnlimitedBodies from "./no-unlimited-bodies.mjs";
import noUnstructuredDocs from "./no-unstructured-docs.mjs";
import noUnvalidatedInput from "./no-unvalidated-input.mjs";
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
    "no-snapshots": noSnapshots,
    "no-stray-files": noStrayFiles,
    "no-test-sleep": noTestSleep,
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
    "no-implicit-status": noImplicitStatus,
    "no-loose-handlers": noLooseHandlers,
    "no-nested-paths": noNestedPaths,
    "no-public-openapi": noPublicOpenapi,
    "no-public-routes": noPublicRoutes,
    "no-stray-mounts": noStrayMounts,
    "no-thin-services": noThinServices,
    "no-undescribed-routes": noUndescribedRoutes,
    "no-unknown-methods": noUnknownMethods,
    "no-unlimited-bodies": noUnlimitedBodies,
    "no-unvalidated-input": noUnvalidatedInput,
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
