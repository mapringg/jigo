import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const REMOTE = "https://github.com/mapringg/jigo";
const MANIFEST = join(import.meta.dirname, "..", "..", "package.json");
const SEMVER_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

let tags;
let tag;

function remoteTags() {
  tags ??= new Map(
    execFileSync("git", ["ls-remote", "--tags", REMOTE], { encoding: "utf8" })
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [sha, ref] = line.split("\t");
        return [ref.replace("refs/tags/", ""), sha];
      }),
  );
  return tags;
}

function bundled() {
  if (!existsSync(MANIFEST)) return null;
  const manifest = JSON.parse(readFileSync(MANIFEST, "utf8"));
  return manifest.name === "@mapringg/jigo" ? manifest : null;
}

function bundledTag() {
  const manifest = bundled();
  return manifest ? `v${manifest.version}` : null;
}

function newestTag() {
  const released = [...remoteTags().keys()].filter((name) => SEMVER_TAG.test(name));
  if (released.length === 0) throw new Error(`No jigo release tags found at ${REMOTE}.`);
  const parts = (name) => SEMVER_TAG.exec(name).slice(1).map(Number);
  return released.toSorted((a, b) => {
    const [x, y] = [parts(a), parts(b)];
    return y[0] - x[0] || y[1] - x[1] || y[2] - x[2];
  })[0];
}

export function releaseTag() {
  tag ??= bundledTag() ?? newestTag();
  return tag;
}

export function releaseSha() {
  const name = releaseTag();
  const sha = remoteTags().get(`${name}^{}`) ?? remoteTags().get(name);
  if (!sha) throw new Error(`jigo ${name} is not tagged yet. Run a tagged release of the creator.`);
  return sha;
}

export function releasePeers() {
  const manifest = bundled();
  if (manifest) return manifest.peerDependencies ?? {};
  const raw = execFileSync(
    "gh",
    [
      "api",
      "-H",
      "Accept: application/vnd.github.raw",
      `repos/mapringg/jigo/contents/package.json?ref=${releaseTag()}`,
    ],
    { encoding: "utf8" },
  );
  return JSON.parse(raw).peerDependencies ?? {};
}
