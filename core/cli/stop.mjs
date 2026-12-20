#!/usr/bin/env node
import { readFileSync, writeSync } from "node:fs";
import { join } from "node:path";

const [root, out, err] = process.argv.slice(2);

async function families() {
  const { parse } = await import("yaml");
  const checks = parse(readFileSync(join(root, ".ratchet", "checks.yaml"), "utf8"))?.checks ?? [];
  const map = new Map();
  for (const check of checks) {
    const family = check?.kind === "freshness" && check.require?.commands?.[0];
    if (typeof family === "string") map.set(check.id, family);
  }
  return map;
}

const quoted = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function fixText(text, own) {
  const others = [...new Set(own.values())].sort((a, b) => b.length - a.length);
  let id = null;
  return text
    .split("\n")
    .map((line) => {
      const finding = line.match(/^\d+\. \[([^\]]+)\]/);
      if (finding) id = finding[1];
      const at = line.indexOf("Fix:");
      const family = own.get(id);
      if (at < 0 || !family) return line;
      let fix = line.slice(at);
      for (const other of others) {
        if (other === family) continue;
        fix = fix.replace(new RegExp(`\`${quoted(other)}(?=[\` ])`, "g"), `\`${family}`);
      }
      return line.slice(0, at) + fix;
    })
    .join("\n");
}

function fix(text, own) {
  try {
    const json = JSON.parse(text);
    if (typeof json?.reason === "string") {
      json.reason = fixText(json.reason, own);
      return `${JSON.stringify(json)}\n`;
    }
  } catch {}
  return fixText(text, own);
}

const texts = [out, err].map((path) => readFileSync(path, "utf8"));
let fixed = texts;
try {
  const own = await families();
  fixed = texts.map((text) => fix(text, own));
} catch {}
writeSync(1, fixed[0]);
writeSync(2, fixed[1]);
