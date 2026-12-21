import { globalReferences, isE2eHelper, isTestFile } from "./paths.mjs";

const TIMERS = new Set(["setTimeout", "setInterval"]);
const VIA = new Set(["window", "globalThis", "self", "global"]);
const TIMER_MODULES = /^(?:node:)?timers(?:\/promises)?$/;
const HELPERS = new Set(["sleep", "delay", "wait", "pause"]);
const CLOCK_CALLS = new Set(["install", "runFor", "fastForward", "pauseAt"]);
const USE = "Await the real event, or call vi.useFakeTimers() and advance time instead of sleeping.";

function numeric(node) {
  if (!node) return false;
  if (node.type === "Literal") return typeof node.value === "number";
  if (node.type === "BinaryExpression") return numeric(node.left) && numeric(node.right);
  return false;
}

function propertyName(node) {
  return node.type === "MemberExpression" && !node.computed ? node.property.name : null;
}

function fakesClock(callee) {
  const property = propertyName(callee);
  if (property === "useFakeTimers") return true;
  const owner = callee.type === "MemberExpression" ? callee.object : null;
  const clock = owner?.type === "Identifier" ? owner.name : propertyName(owner ?? {});
  return CLOCK_CALLS.has(property) && clock === "clock";
}

export default {
  meta: {
    type: "problem",
    docs: {
      description:
        "Await the real event instead of sleeping, because a sleeping test is slow when the wait is long and flaky when it is short.",
    },
  },
  create(context) {
    if (!isTestFile(context.filename)) return {};
    const helper = isE2eHelper(context.filename);
    const pending = [];
    const timerImports = new Set();
    let fakeClock = false;
    return {
      ImportDeclaration(node) {
        if (!TIMER_MODULES.test(node.source.value)) return;
        for (const specifier of node.specifiers) {
          const imported = specifier.imported?.name ?? specifier.imported?.value;
          if (specifier.type !== "ImportSpecifier" || TIMERS.has(imported) || imported === "scheduler") {
            pending.push(specifier);
            timerImports.add(specifier.local.name);
          }
        }
      },
      CallExpression(node) {
        const callee = node.callee;
        const property = propertyName(callee);
        if (fakesClock(callee)) fakeClock = true;
        if (property === "waitForTimeout") context.report({ node, message: USE });
        if (helper) return;
        if (property === "sleep" && callee.object.type === "Identifier" && callee.object.name === "Bun")
          context.report({ node, message: USE });
        if (
          callee.type === "Identifier" &&
          HELPERS.has(callee.name) &&
          !timerImports.has(callee.name) &&
          numeric(node.arguments[0])
        )
          pending.push(node);
      },
      MemberExpression(node) {
        const object = node.object.type === "Identifier" ? node.object.name : null;
        if (object && VIA.has(object) && TIMERS.has(propertyName(node))) pending.push(node);
      },
      "Program:exit"(program) {
        for (const reference of globalReferences(context, program, TIMERS)) pending.push(reference.identifier);
        if (fakeClock || helper) return;
        for (const node of new Set(pending)) context.report({ node, message: USE });
      },
    };
  },
};
