import { execFileSync } from "node:child_process";

export const HERMETIC_GIT = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_ATTR_NOSYSTEM: "1",
  XDG_CONFIG_HOME: "/dev/null",
};

Object.assign(process.env, HERMETIC_GIT);

export function initRepo(cwd, args = [], env = process.env) {
  const options = { cwd, env: { ...env, ...HERMETIC_GIT }, stdio: "pipe" };
  execFileSync("git", ["init", "-q", ...args], options);
  execFileSync("git", ["config", "core.hooksPath", ""], options);
}
