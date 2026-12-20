#!/usr/bin/env node
import { readFileSync } from "node:fs";

const [path, message] = process.argv.slice(2);
const text = path ? readFileSync(path, "utf8") : "";

function merged() {
  if (text.trim() === "") return {};
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

const output = merged();
if (output === null) {
  process.stdout.write(text);
  console.error(message);
} else {
  const prior = typeof output.systemMessage === "string" ? output.systemMessage : "";
  output.systemMessage = prior ? `${message}\n${prior}` : message;
  console.log(JSON.stringify(output));
}
