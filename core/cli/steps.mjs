#!/usr/bin/env node

import { statSync } from "node:fs";

import { requireRoot } from "../git.mjs";
import { recordSteps } from "../steps.mjs";

const [dir, ...extra] = process.argv.slice(2);
const line = ({ file, step, reason }) => `${file}: "${step.length > 80 ? `${step.slice(0, 80)}…` : step}" ${reason}`;

try {
  if (!dir || extra.length > 0 || !statSync(dir, { throwIfNoEntry: false })?.isDirectory())
    throw new Error("pass the artifactDir that up printed, such as jigo steps ~/.cache/verification/shop/run-1");
  requireRoot(process.cwd());
  const { file, steps, open, skipped } = recordSteps(process.cwd(), dir);
  if (steps.length === 0) throw new Error("this repo has no steps under ## Driving it in a verify-<app> skill");
  for (const step of open) console.log(line(step));
  if (open.length > 0)
    console.log(`In ${file}, give each its own "evidence" file in that folder, or "skipped" with the reason.`);
  for (const step of skipped) console.log(line({ ...step, reason: `was not driven: ${step.skipped}` }));
  const driven = steps.length - open.length - skipped.length;
  console.log(`${driven} driven, ${skipped.length} not driven, ${open.length} open`);
  if (open.length > 0) process.exitCode = 1;
} catch (error) {
  console.error(`jigo steps stopped: ${error.message}`);
  process.exitCode = 2;
}
