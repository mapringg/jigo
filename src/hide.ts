import { realpath, stat } from "node:fs/promises";
import path from "node:path";

/** Every .env file that a test could see: in the workspace, in the folders above it, and behind links. */
export async function realSettings() {
  const project = process.cwd();
  const top = await Bun.$`git rev-parse --show-toplevel`.quiet().nothrow();
  const root = top.exitCode === 0 ? top.text().trim() : project;
  const above = root
    .split(path.sep)
    .map((_, index, parts) => parts.slice(0, index).join(path.sep) || "/");
  const names = ["-name", ".env*", "!", "-name", ".env.example", "-print0"];
  const skip = ["-name", "node_modules", "-prune", "-o"];
  const found = await Promise.all([
    Bun.$`find ${root} ${skip} ${names}`.quiet().nothrow().text(),
    Bun.$`find ${above} -maxdepth 1 ${names}`.quiet().nothrow().text(),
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
