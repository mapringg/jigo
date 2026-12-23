import { execFileSync } from "node:child_process";

export function git(root, args) {
  try {
    return execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      maxBuffer: Infinity,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    throw new Error(`git ${args[0]} failed: ${(error.stderr || error.message).trim().split("\n")[0]}`, {
      cause: error,
    });
  }
}

export function requireRoot(root) {
  const inside = git(root, ["rev-parse", "--show-prefix"]).trim();
  if (inside) throw new Error(`this folder is ${inside.replace(/\/$/, "")}; run jigo from the root of the repository.`);
}
