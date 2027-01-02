export async function git(...args: string[]) {
  const text = await Bun.$`git ${args}`.quiet().text();
  return text.split(/[\0\n]/u).filter(Boolean);
}

export const ALL = ["--cached", "--others", "--exclude-standard"];

export async function present(...args: string[]) {
  const deleted = new Set(await git("ls-files", "-z", "--deleted"));
  const files = await git("ls-files", "-z", "--deduplicate", ...args);
  return files.filter((file) => !deleted.has(file));
}
