import type { Plan } from "./repair-plan.ts";

const file = process.env.JIGO_PLAN;

async function readPlan() {
  const none: Plan = { names: {}, logTexts: [] };
  if (file === undefined) {
    return none;
  }
  const json: unknown = await Bun.file(file).json();
  const read: Partial<Plan> = Object.fromEntries(Object.entries(json ?? {}));
  return { ...none, ...read };
}

export const plan = await readPlan();
