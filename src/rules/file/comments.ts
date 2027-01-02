import type { Kind } from "./kind.ts";
import { NO_GOOGLE_FONT, USE_JSON_HELPERS } from "./patterns/everywhere.ts";
import { noComment, WHOLE_LINE } from "./patterns/settings.ts";

const MARKUP = String.raw`<!--|\{\s*\/\*|^\s*\/\*`;

const QUOTED = String.raw`(?:"[^"]*"|'[^']*'|\x60[^\x60]*\x60)`;

const IN_PARENS = String.raw`\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)`;

const LIST = String.raw`\[[^\[\]]*\]`;

const IN_BRACES = String.raw`(?:[^{}"'\x60()\[]|${QUOTED}|${IN_PARENS}|\{[^{}]*\}|(?<=[\w)\]])${LIST}|(?<![\w)\]])\[)`;

const OPERAND = String.raw`(?:${QUOTED}|[\w.]+)`;

const VALUE = String.raw`\$\{[^{}]*\}`;

const SPACED = String.raw`(?:"[^"]*\s[^"]*"|'[^']*\s[^']*'|\x60[^\x60]*\s[^\x60]*\x60)`;

const JOINED = [
  String.raw`\x60(?=[^\x60]*\$\{)(?:${VALUE}|[^\x60\s$])*\s[^\x60]*\x60`,
  String.raw`(?:${LIST}|\w+)(?:\.\w+|${IN_PARENS})*\.join\(\s*(["'\x60]) \1\s*\)`,
  String.raw`(?:(?:${OPERAND}\s*\+\s*)+${SPACED}|${SPACED}\s*\+\s*${OPERAND})(?:\s*\+\s*${OPERAND})*`,
].join("|");

const ownFonts = {
  [String.raw`\bfonts\.(?:googleapis|gstatic)\.com\b`]: NO_GOOGLE_FONT,
};

export const comments: Record<string, Kind["text"]> = {
  ".css": {
    ...noComment(
      String.raw`^(?:[^"'\n]|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')*?\/\*`,
    ),
    ...ownFonts,
    [String.raw`@font-face\s*\{[^}]*\burl\(`]:
      'Import the font from its package, such as @import "@fontsource-variable/inter";. Only a font of the device, with src: local(...), is written here.',
  },
  ".sql": noComment(
    String.raw`^(?:[^'\n]|'[^'\n]*')*?(?:--(?!> statement-breakpoint)|\/\*)`,
  ),
  ".html": { ...noComment(MARKUP), ...ownFonts },
  ".astro": {
    ...noComment(MARKUP),
    ...ownFonts,
    [String.raw`\bclass(?:Name|:list)?=\{${IN_BRACES}*?(?<=(?:=\{|(?<![\w)\]])\[|[,?:]|&&|\|\||\?\?)\s*)(?:${JOINED})\s*[,:}\]]`]:
      "Join class names with class:list={[...]}.",
    [String.raw`\{\s*JSON\.(?:parse|stringify)\(`]: USE_JSON_HELPERS,
  },
  ".yml": noComment(WHOLE_LINE),
  ".yaml": noComment(WHOLE_LINE),
  ".toml": noComment(WHOLE_LINE),
};
