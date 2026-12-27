import { realpath, stat } from "node:fs/promises";
import path from "node:path";

const NAMES = ["-name", ".env*", "!", "-name", ".env.example", "-print0"];

/** A search that fails can miss a file, so then no test starts. */
async function find(args: string[]) {
  const { exitCode, stdout, stderr } = await Bun.$`find ${args} ${NAMES}`
    .quiet()
    .nothrow();
  if (exitCode !== 0) {
    console.error(
      `Tests did not start, because the search for .env files failed. Repair this, such as a link that leads back to its own folder:\n${stderr.toString()}`,
    );
    process.exit(1);
  }
  return stdout.toString();
}

/** Every .env file that a test could see: in the workspace, in the folders above it, and behind links. */
export async function realSettings() {
  const project = process.cwd();
  const places = project
    .split(path.sep)
    .map((_, index, parts) => parts.slice(0, index + 1).join(path.sep) || "/");
  const isTop = await Promise.all(
    places.map(async (place) =>
      stat(path.join(place, ".git")).then(
        () => true,
        () => false,
      ),
    ),
  );
  const root = places.findLast((_, index) => isTop[index] === true) ?? project;
  const found = await Promise.all([
    find(["-L", root, "-name", "node_modules", "-prune", "-o"]),
    find([...places, "-maxdepth", "1"]),
  ]);
  const files = await Promise.all(
    found
      .join("")
      .split("\0")
      .filter(Boolean)
      // A link that leads nowhere has nothing to hide.
      .map(async (file) => realpath(file).catch(() => "")),
  );
  return [...new Set(files)].filter(Boolean);
}

/** Covers each file with an empty one, for bubblewrap. */
export async function masks(files: string[], folder: string) {
  const empty = path.join(folder, "empty");
  await Bun.write(empty, "");
  const covers = await Promise.all(
    files.map(async (file) => {
      const found = await stat(file);
      return found.isDirectory()
        ? ["--tmpfs", file]
        : ["--ro-bind", empty, file];
    }),
  );
  return covers.flat();
}

/** Whether nothing can be read from them any more. Asked from inside the block. */
export async function areHidden() {
  const files = await realSettings();
  const texts = await Promise.all(
    files.map(async (file) =>
      Bun.file(file)
        .text()
        .catch(() => ""),
    ),
  );
  return texts.every((text) => text === "");
}
