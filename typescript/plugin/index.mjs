import noActionAsProp from "./no-action-as-prop.mjs";
import noAliasSkeleton from "./no-alias-skeleton.mjs";
import noAsyncPages from "./no-async-pages.mjs";
import noBlockingAsyncParents from "./no-blocking-async-parents.mjs";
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
import noLowercaseTestNames from "./no-lowercase-test-names.mjs";
import noMultipleReducers from "./no-multiple-reducers.mjs";
import noNestedPaths from "./no-nested-paths.mjs";
import noNullFallback from "./no-null-fallback.mjs";
import noPageReadImports from "./no-page-read-imports.mjs";
import noPlainActionProps from "./no-plain-action-props.mjs";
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
import noUncheckedAnswers from "./no-unchecked-answers.mjs";
import noUncheckedRecords from "./no-unchecked-records.mjs";
import noUnknownMethods from "./no-unknown-methods.mjs";
import noUnlimitedBodies from "./no-unlimited-bodies.mjs";
import noUnmarkedPromiseProps from "./no-unmarked-promise-props.mjs";
import noUnstructuredDocs from "./no-unstructured-docs.mjs";
import noUnvalidatedInput from "./no-unvalidated-input.mjs";
import noUtcDaySlice from "./no-utc-day-slice.mjs";
import { ownerRules } from "./owners.mjs";

export const LAYERS = {
  typescript: {
    "no-chained-assertions": noChainedAssertions,
    "no-comments": noComments,
    "no-cross-feature-imports": noCrossFeatureImports,
    "no-impure-tests": noImpureTests,
    "no-joined-set-cookie": noJoinedSetCookie,
    "no-loosened-rules": noLoosenedRules,
    "no-lowercase-test-names": noLowercaseTestNames,
    "no-return-types": noReturnTypes,
    "no-snapshots": noSnapshots,
    "no-stray-files": noStrayFiles,
    "no-test-sleep": noTestSleep,
    "no-typeof": noTypeof,
    "no-unawaited-navigation": noUnawaitedNavigation,
    "no-unstructured-docs": noUnstructuredDocs,
    "no-utc-day-slice": noUtcDaySlice,
    ...ownerRules("typescript"),
  },
  react: {
    "no-custom-params": noCustomParams,
    "no-detached-skeleton": noDetachedSkeleton,
    "no-multiple-reducers": noMultipleReducers,
    "no-plain-action-props": noPlainActionProps,
    "no-stored-liff-token": noStoredLiffToken,
    ...ownerRules("react"),
  },
  next: {
    "no-action-as-prop": noActionAsProp,
    "no-alias-skeleton": noAliasSkeleton,
    "no-async-pages": noAsyncPages,
    "no-blocking-async-parents": noBlockingAsyncParents,
    "no-client-server-import": noClientServerImport,
    "no-double-invalidation": noDoubleInvalidation,
    "no-explicit-prefetch-auto": noExplicitPrefetchAuto,
    "no-gate-in-use-cache": noGateInUseCache,
    "no-inline-actions": noInlineActions,
    "no-legacy-next-config": noLegacyNextConfig,
    "no-literal-revalidate-path": noLiteralRevalidatePath,
    "no-null-fallback": noNullFallback,
    "no-page-read-imports": noPageReadImports,
    "no-route-props-in-features": noRoutePropsInFeatures,
    "no-router-refresh": noRouterRefresh,
    "no-section-in-features": noSectionInFeatures,
    "no-ssr-false-pages": noSsrFalsePages,
    "no-swallowed-navigation": noSwallowedNavigation,
    "no-toast-in-actions": noToastInActions,
    "no-unmarked-promise-props": noUnmarkedPromiseProps,
    ...ownerRules("next"),
  },
  expo: {
    "no-controlled-inputs": noControlledInputs,
    ...ownerRules("expo"),
  },
  astro: ownerRules("astro"),
  hono: {
    "no-implicit-status": noImplicitStatus,
    "no-loose-handlers": noLooseHandlers,
    "no-nested-paths": noNestedPaths,
    "no-public-routes": noPublicRoutes,
    "no-stray-mounts": noStrayMounts,
    "no-thin-services": noThinServices,
    "no-unchecked-answers": noUncheckedAnswers,
    "no-unchecked-records": noUncheckedRecords,
    "no-unknown-methods": noUnknownMethods,
    "no-unlimited-bodies": noUnlimitedBodies,
    "no-unvalidated-input": noUnvalidatedInput,
    ...ownerRules("hono"),
  },
};

export const DEPRECATED = {
  "async-parent-children": "no-blocking-async-parents",
  "promise-prop-suffix": "no-unmarked-promise-props",
};

const BECAUSE = ", because ";

function explained(message, why) {
  if (typeof message !== "string" || message.includes(BECAUSE)) return message;
  return `${message.trim().replace(/\.$/, "")}${BECAUSE}${why}`;
}

function withWhy(rule) {
  const { description } = rule.meta.docs;
  const why = description.slice(description.indexOf(BECAUSE) + BECAUSE.length);
  return {
    ...rule,
    create(context) {
      const report = (descriptor) => context.report({ ...descriptor, message: explained(descriptor.message, why) });
      const scoped = new Proxy(
        {},
        {
          get(_, key) {
            if (key === "report") return report;
            const value = Reflect.get(context, key, context);
            return typeof value === "function" ? value.bind(context) : value;
          },
        },
      );
      return rule.create(scoped);
    },
  };
}

const rules = Object.fromEntries(
  Object.values(LAYERS).flatMap((layer) => Object.entries(layer).map(([name, rule]) => [name, withWhy(rule)])),
);

export default {
  meta: { name: "jigo" },
  rules: {
    ...rules,
    ...Object.fromEntries(
      Object.entries(DEPRECATED).map(([old, name]) => [
        old,
        { ...rules[name], meta: { ...rules[name].meta, deprecated: true, replacedBy: [name] } },
      ]),
    ),
  },
};
