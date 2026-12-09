import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";

const TARGETS = {
  "linux-x64": "x86_64-unknown-linux-gnu",
  "linux-arm64": "aarch64-unknown-linux-gnu",
  "darwin-arm64": "aarch64-apple-darwin",
  "darwin-x64": "x86_64-apple-darwin",
};
export const jigo = dirname(import.meta.dirname);
const release = JSON.parse(readFileSync(join(jigo, "ratchet", "release.json"), "utf8"));
export const RATCHET_VERSION = release.version;

export function run(file, args, cwd) {
  try {
    return execFileSync(file, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

export async function installRatchet() {
  const target = TARGETS[`${process.platform}-${process.arch}`];
  if (!target) throw new Error(`no Ratchet build for ${process.platform}-${process.arch}`);
  const cache = process.env.XDG_CACHE_HOME || join(homedir(), ".cache");
  const dir = join(cache, "mapringg-jigo", `ratchet-${release.version}`);
  const bin = join(dir, "ratchet");
  if (run(bin, ["--version"]) === `ratchet ${release.version}`) return bin;
  const url = release.url.replaceAll("{version}", release.version).replaceAll("{target}", target);
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`download failed with HTTP ${response.status}`);
  const archive = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(archive).digest("hex") !== release.sha256[target])
    throw new Error(`checksum mismatch for ${url}`);
  const work = mkdtempSync(join(tmpdir(), "jigo-ratchet-"));
  try {
    writeFileSync(join(work, "ratchet.tar.gz"), archive);
    execFileSync("tar", ["-xzf", "ratchet.tar.gz"], { cwd: work, stdio: "ignore" });
    mkdirSync(dir, { recursive: true });
    const next = join(dir, `ratchet.${process.pid}`);
    copyFileSync(join(work, `ratchet-v${release.version}-${target}`, "ratchet"), next);
    chmodSync(next, 0o755);
    if (run(next, ["--version"]) !== `ratchet ${release.version}`)
      throw new Error("the downloaded binary does not run");
    renameSync(next, bin);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return bin;
}
