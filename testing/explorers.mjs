import * as module from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { fetchExplorers } from "./fetch-explorers.mjs";

const RUNNER = /\/node_modules\/(?:e2e|@e2e-dev\/[^/]+)\//;
const SDK = /^(?:ai|@ai-sdk\/openai-compatible)$/;
const manifestOf = (folder) => join(folder, "package.json");
const importFrom = (folder, name) => import(pathToFileURL(module.createRequire(manifestOf(folder)).resolve(name)).href);

const RUNNER_NAME = /^e2e(?:\/|$)/;

let onBun;

function shareOnBun(fetched) {
  const isFirst = onBun === undefined;
  onBun = { app: process.cwd(), fetched, inside: join(fetched, "node_modules/") };
  if (!isFirst) return;
  const from = (folder, name) => ({ path: Bun.resolveSync(name, folder) });
  Bun.plugin({
    name: "jigo-explorers",
    setup(build) {
      build.onResolve({ filter: RUNNER_NAME }, ({ path, importer }) =>
        importer.startsWith(onBun.inside) ? from(onBun.app, path) : undefined,
      );
      build.onResolve({ filter: SDK }, ({ path, importer }) =>
        RUNNER.test(importer) ? from(onBun.fetched, path) : undefined,
      );
    },
  });
}

function shareRunner(fetched) {
  const app = pathToFileURL(manifestOf(process.cwd())).href;
  const packages = pathToFileURL(manifestOf(fetched)).href;
  const inside = new URL("node_modules/", packages).href;
  if (process.versions.bun) return shareOnBun(fetched);
  // The mobile tests still run on Node.
  module.registerHooks({
    resolve(name, context, next) {
      const { parentURL = "" } = context;
      if (RUNNER_NAME.test(name) && parentURL.startsWith(inside)) return next(name, { ...context, parentURL: app });
      if (SDK.test(name) && RUNNER.test(parentURL)) return next(name, { ...context, parentURL: packages });
      return next(name, context);
    },
  });
}

function lazily(fetched, start) {
  let created;
  return () => {
    if (!fetched)
      throw new Error("Explore with the app's e2e:explore script; no other run loads the explore packages.");
    return (created ??= start());
  };
}

function executorOf(load) {
  return {
    name: "claude-code",
    version: "1",
    runStep: async (context) => (await load()).runStep(context),
    answer: async (question) => (await load()).answer(question),
    extend(extension) {
      let extended;
      return executorOf(() => (extended ??= load().then((executor) => executor.extend(extension))));
    },
  };
}

function claudeIn(fetched, claudeCode, options) {
  const app = process.cwd();
  process.chdir(fetched);
  try {
    return claudeCode(options);
  } finally {
    process.chdir(app);
  }
}

function claude(fetched, system) {
  const options = { model: "sonnet", env: { CLAUDE_CODE_EXECUTABLE: "claude" }, ...(system && { system }) };
  const load = lazily(fetched, async () => {
    const { claudeCode } = await importFrom(fetched, "@e2e-dev/acp");
    return claudeIn(fetched, claudeCode, options);
  });
  return { executor: executorOf(load) };
}

function withSchema(call) {
  const { responseFormat, prompt, providerOptions, ...rest } = call;
  if (responseFormat?.type !== "json" || responseFormat.schema === undefined) return call;
  const { name = "response", schema } = responseFormat;
  const text = `Answer with one JSON object that matches this JSON schema. When the instruction asks for an object of its own, that object is the "value" and "found" is true.\n${JSON.stringify(schema)}`;
  const response_format = { type: "json_schema", json_schema: { name, schema, strict: true } };
  return {
    ...rest,
    prompt: [...prompt, { role: "user", content: [{ type: "text", text }] }],
    providerOptions: { ...providerOptions, opencode: { ...providerOptions?.opencode, response_format } },
  };
}

function opencode(fetched, system) {
  const id = "go/deepseek-v4.1-flash";
  const load = lazily(fetched, async () => {
    const { opencodeConsole } = await importFrom(process.cwd(), "e2e/oauth/opencode-console");
    return opencodeConsole(id);
  });
  const model = {
    specificationVersion: "v4",
    provider: "opencode.go",
    modelId: "deepseek-v4.1-flash",
    supportedUrls: {},
    doGenerate: async (call) => (await load()).doGenerate(withSchema(call)),
    doStream: async (call) => (await load()).doStream(withSchema(call)),
  };
  return { model, providerOptions: { opencode: { reasoningEffort: "high" } }, ...(system && { system }) };
}

const AGENTS = new Map([
  ["claude", claude],
  ["opencode", opencode],
]);

export function explorers({ context, personas = {} }) {
  const name = process.env.EXPLORE_AGENT || "claude";
  const agent = AGENTS.get(name);
  if (!agent) throw new Error(`EXPLORE_AGENT must be claude or opencode, not ${name}.`);
  const fetched = process.argv[2] === "explore" ? fetchExplorers() : undefined;
  if (fetched) shareRunner(fetched);
  return Object.fromEntries(
    Object.entries({ default: undefined, ...personas }).map(([persona, system]) => [
      persona,
      { ...agent(fetched, system), context },
    ]),
  );
}
