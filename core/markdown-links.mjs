import { joined } from "./markdown-lines.mjs";

const SPAN = /(?<!`)(`+)(?!`)([\s\S]+?)(?<!`)\1(?!`)/g;
const INLINE_LINK =
  /!?\[(?:[^\]\n]|\][^(])*?\]\(\s*(<[^>\n]*>|[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?\s*\)/g;
const REFERENCE = /^ {0,3}\[([^\]\n]+)\]:[ \t]*(<[^>\n]*>|\S+)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*$/gm;
const USE = /\[([^\]\n]+)\](?:\[([^\]\n]*)\]|(?![([]))/g;

function decode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function destination(raw) {
  const bare = raw.startsWith("<") ? raw.slice(1, -1) : raw;
  const hash = bare.indexOf("#");
  const path = (hash === -1 ? bare : bare.slice(0, hash)).split("?")[0];
  return { raw, path: decode(path), anchor: hash === -1 ? undefined : decode(bare.slice(hash + 1)) };
}

const label = (text) => text.trim().toLowerCase();

export function links(lines) {
  const text = joined(lines).replaceAll(SPAN, "");
  return [...text.matchAll(REFERENCE), ...text.matchAll(INLINE_LINK)].map((match) => destination(match.at(-1)));
}

export function usedLinks(lines) {
  const text = joined(lines).replaceAll(SPAN, "");
  const definitions = text.replaceAll(REFERENCE, "");
  const used = new Set([...definitions.matchAll(USE)].map(([, name, target]) => label(target || name)));
  const references = [...text.matchAll(REFERENCE)].filter(([, name]) => used.has(label(name)));
  return [...references, ...text.matchAll(INLINE_LINK)].map((match) => destination(match.at(-1)));
}
