const SKILL_LINK = /\[([^\]\n]+)\]\(<?([^\s()<>]*\/)?([^/\s()<>]+)\/SKILL\.md(?:#[^\s()<>]*)?>?\)/g;

export function skillLinkProblems(line) {
  return [...line.matchAll(SKILL_LINK)]
    .filter(([, text, , name]) => text !== name)
    .map(
      ([, text, , name]) =>
        `Rename the link [${text}] to [${name}], the skill's own name; write "Use the [${name}](…) skill when …".`,
    );
}
