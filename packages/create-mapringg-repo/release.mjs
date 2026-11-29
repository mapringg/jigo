import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const STANDARD_REMOTE = "https://github.com/mapringg/standard";
const STANDARD_MANIFEST = join(import.meta.dirname, "..", "..", "package.json");
const SEMVER_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

let tags;
let tag;

function remoteTags() {
  tags ??= new Map(
    execFileSync("git", ["ls-remote", "--tags", STANDARD_REMOTE], { encoding: "utf8" })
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

function bundledTag() {
  if (!existsSync(STANDARD_MANIFEST)) return null;
  const { name, version } = JSON.parse(readFileSync(STANDARD_MANIFEST, "utf8"));
  return name === "@mapringg/standard" ? `v${version}` : null;
}

function newestTag() {
  const released = [...remoteTags().keys()].filter((name) => SEMVER_TAG.test(name));
  if (released.length === 0) throw new Error(`No Standard release tags found at ${STANDARD_REMOTE}.`);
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
  if (!sha) throw new Error(`Standard ${name} is not tagged yet. Run a tagged release of the creator.`);
  return sha;
}
