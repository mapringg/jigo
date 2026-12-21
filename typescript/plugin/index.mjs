import asyncParentChildren from "./async-parent-children.mjs";
import noActionAsProp from "./no-action-as-prop.mjs";
import noAliasSkeleton from "./no-alias-skeleton.mjs";
import noAsyncPages from "./no-async-pages.mjs";
import noChainedAssertions from "./no-chained-assertions.mjs";
import noClientServerImport from "./no-client-server-import.mjs";
import noComments from "./no-comments.mjs";
import noControlledInputs from "./no-controlled-inputs.mjs";
import noCrossFeatureImports from "./no-cross-feature-imports.mjs";
import noCustomParams from "./no-custom-params.mjs";
import noDetachedSkeleton from "./no-detached-skeleton.mjs";
import noDoubleInvalidation from "./no-double-invalidation.mjs";
import noExplicitPrefetchAuto from "./no-explicit-prefetch-auto.mjs";
import noGateInUseCache from "./no-gate-in-use-cache.mjs";
import noImplicitStatus from "./no-implicit-status.mjs";
import noImpureTests from "./no-impure-tests.mjs";
import noInlineActions from "./no-inline-actions.mjs";
import noJoinedSetCookie from "./no-joined-set-cookie.mjs";
import noLegacyNextConfig from "./no-legacy-next-config.mjs";
import noLiteralRevalidatePath from "./no-literal-revalidate-path.mjs";
import noLooseHandlers from "./no-loose-handlers.mjs";
import noLoosenedRules from "./no-loosened-rules.mjs";
import noMultipleReducers from "./no-multiple-reducers.mjs";
import noNestedPaths from "./no-nested-paths.mjs";
import noNullFallback from "./no-null-fallback.mjs";
import noPageReadImports from "./no-page-read-imports.mjs";
import noPlainActionProps from "./no-plain-action-props.mjs";
import noPublicOpenapi from "./no-public-openapi.mjs";
import noPublicRoutes from "./no-public-routes.mjs";
import noReturnTypes from "./no-return-types.mjs";
import noRoutePropsInFeatures from "./no-route-props-in-features.mjs";
import noRouterRefresh from "./no-router-refresh.mjs";
import noSectionInFeatures from "./no-section-in-features.mjs";
import noSnapshots from "./no-snapshots.mjs";
import noSsrFalsePages from "./no-ssr-false-pages.mjs";
import noStoredLiffToken from "./no-stored-liff-token.mjs";
import noStrayFiles from "./no-stray-files.mjs";
import noStrayMounts from "./no-stray-mounts.mjs";
import noSwallowedNavigation from "./no-swallowed-navigation.mjs";
import noTestSleep from "./no-test-sleep.mjs";
import noThinServices from "./no-thin-services.mjs";
import noToastInActions from "./no-toast-in-actions.mjs";
import noTypeof from "./no-typeof.mjs";
import noUnawaitedNavigation from "./no-unawaited-navigation.mjs";
import noUndescribedRoutes from "./no-undescribed-routes.mjs";
import noUnknownMethods from "./no-unknown-methods.mjs";
import noUnlimitedBodies from "./no-unlimited-bodies.mjs";
import noUnstructuredDocs from "./no-unstructured-docs.mjs";
import noUnvalidatedInput from "./no-unvalidated-input.mjs";
import noUtcDaySlice from "./no-utc-day-slice.mjs";
import { ownerRules } from "./owners.mjs";
import { docsUrl } from "./paths.mjs";
import promisePropSuffix from "./promise-prop-suffix.mjs";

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
    "no-utc-day-slice": noUtcDaySlice,
    "no-joined-set-cookie": noJoinedSetCookie,
    "no-unawaited-navigation": noUnawaitedNavigation,
    ...ownerRules("typescript"),
  },
  web: {
    "async-parent-children": asyncParentChildren,
    "no-section-in-features": noSectionInFeatures,
    "no-null-fallback": noNullFallback,
    "no-ssr-false-pages": noSsrFalsePages,
    "no-action-as-prop": noActionAsProp,
    "no-alias-skeleton": noAliasSkeleton,
    "no-client-server-import": noClientServerImport,
    "no-double-invalidation": noDoubleInvalidation,
    "no-explicit-prefetch-auto": noExplicitPrefetchAuto,
    "no-gate-in-use-cache": noGateInUseCache,
    "no-legacy-next-config": noLegacyNextConfig,
    "no-literal-revalidate-path": noLiteralRevalidatePath,
    "no-page-read-imports": noPageReadImports,
    "no-route-props-in-features": noRoutePropsInFeatures,
    "no-toast-in-actions": noToastInActions,
    "promise-prop-suffix": promisePropSuffix,
    "no-async-pages": noAsyncPages,
    "no-custom-params": noCustomParams,
    "no-detached-skeleton": noDetachedSkeleton,
    "no-inline-actions": noInlineActions,
    "no-multiple-reducers": noMultipleReducers,
    "no-plain-action-props": noPlainActionProps,
    "no-router-refresh": noRouterRefresh,
    "no-swallowed-navigation": noSwallowedNavigation,
    "no-stored-liff-token": noStoredLiffToken,
    "no-controlled-inputs": noControlledInputs,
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
