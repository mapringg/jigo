import { repairSame } from "../same/same.ts";
import { repairShared } from "../same/shared-files.ts";
import { check, FORMAT, isRoot, LINT, tool } from "./check.ts";

async function repairLint(left = 5) {
  const [found = ""] = await tool("Lint", [...LINT, "--fix"]);
  if (left > 1 && /^Fixed \d/mu.test(found)) {
    await repairLint(left - 1);
  }
}

export async function fix() {
  if (!(await isRoot())) {
    return 1;
  }
  const stops = await repairSame();
  if (stops.length > 0) {
    console.error(stops.join("\n"));
    return 1;
  }
  await repairLint();
  await repairShared();
  await tool("Format", FORMAT);
  return check();
}
