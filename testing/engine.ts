import type { E2EConfig } from "e2e";

type Target = NonNullable<E2EConfig["targets"]>[number];
export type Engine = NonNullable<Target["engine"]>;

const kept: { engine?: Engine } = {};

export function keepEngine(engine: Engine) {
  kept.engine = engine;
}

export function keptEngine() {
  if (kept.engine === undefined) {
    throw new Error(
      "Write e2e.config.ts with e2eConfig from @mapringg/jigo/e2e/config.",
    );
  }
  return kept.engine;
}
