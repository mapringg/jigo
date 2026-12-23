import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function lazily(name, create) {
  const app = createRequire(join(process.cwd(), "package.json"));
  let created;
  async function start() {
    let file;
    try {
      file = app.resolve(name);
    } catch (cause) {
      throw new Error(`Install ${name} in this workspace to explore with it.`, { cause });
    }
    return create(await import(pathToFileURL(file).href));
  }
  return () => (created ??= start());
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

function claude(system) {
  const options = { model: "sonnet", env: { CLAUDE_CODE_EXECUTABLE: "claude" }, ...(system && { system }) };
  return { executor: executorOf(lazily("@e2e-dev/acp", ({ claudeCode }) => claudeCode(options))) };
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

function opencode(system) {
  const id = "go/deepseek-v4.1-flash";
  const load = lazily("e2e/oauth/opencode-console", ({ opencodeConsole }) => {
    if (!process.env.OPENCODE_API_KEY)
      throw new Error(
        "Set OPENCODE_API_KEY to explore with opencode. If mise sets it, run the command with mise x --.",
      );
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
  return Object.fromEntries(
    Object.entries({ default: undefined, ...personas }).map(([persona, system]) => [
      persona,
      { ...agent(system), context },
    ]),
  );
}
