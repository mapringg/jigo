import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { listFiles } from "./files.mjs";

const CONFIG = /^apps\/[^/]+\/e2e\.config\.ts$/;
const MANIFEST = /^(?:(?:apps|packages)\/[^/]+\/)?package\.json$/;
const CODE = /\.[cm]?[jt]sx?$/;
const SETTINGS = /^(?:pnpm-workspace\.yaml|\.?knip\.(?:config\.)?(?:[cm]?[jt]s|jsonc?))$/;
const FIELDS = ["dependencies", "devDependencies", "optionalDependencies"];
const ADAPTERS = ["@agentclientprotocol/claude-agent-acp", "@e2e-dev/acp"];
const SDKS = ["@ai-sdk/openai-compatible", "ai"];
const CLAUDE_SDK = ["@anthropic-ai/claude-agent-sdk-*", "@anthropic-ai/sdk>@opentelemetry/api"];
const LOCKED = /^ {2}e2e@[^\n]*\(@ai-sdk\/openai-compatible@/m;
const HELP =
  "jigo fetches the explore packages when someone explores. See Upgrade in the e2e skill's references/explore.md.";

export function explorePackageProblems(root) {
  const files = listFiles(root);
  if (!files.some((file) => CONFIG.test(file))) return [];
  const read = (file) => readFileSync(join(root, file), "utf8");
  const manifests = files
    .filter((file) => MANIFEST.test(file))
    .map((file) => {
      const manifest = JSON.parse(read(file));
      return { file, names: new Set(FIELDS.flatMap((field) => Object.keys(manifest[field] ?? {}))) };
    });
  const lists = (test) => manifests.some(({ names }) => [...names].some(test));

  function isImported(name, manifest) {
    const folder = dirname(manifest);
    const inside = (file) => (folder === "." ? !/^(?:apps|packages)\//.test(file) : file.startsWith(`${folder}/`));
    const imports = new RegExp(`(?:from|import|require)\\s*\\(?\\s*["']${name}["'/]`);
    return files.some((file) => CODE.test(file) && inside(file) && imports.test(read(file)));
  }

  const found = [];
  const report = (file, names) => names.length > 0 && found.push(`${file}: Delete ${names.join(", ")}. ${HELP}`);
  for (const { file, names } of manifests)
    report(file, [
      ...ADAPTERS.filter((name) => names.has(name)),
      ...SDKS.filter((name) => names.has(name) && !isImported(name, file)),
    ]);
  const leftovers = [...ADAPTERS, ...(lists((name) => name.startsWith("@anthropic-ai/")) ? [] : CLAUDE_SDK)];
  for (const file of files.filter((name) => SETTINGS.test(name))) {
    const text = read(file);
    report(
      file,
      leftovers.filter((name) => text.includes(name)),
    );
  }
  const lock = "pnpm-lock.yaml";
  if (existsSync(join(root, lock)) && LOCKED.test(read(lock)) && !lists((name) => name === SDKS[0]))
    report(lock, [`${SDKS[0]}, which pnpm keeps for e2e`]);
  return found;
}
