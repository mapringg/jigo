const LOG_CALL =
  /\blog\.(?:debug|info|warn|error)\(\s*(?<quoted>"(?:[^"\\\n]|\\.)*"|`[^`$]*`)/gu;
const QUOTED =
  /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`|\/(?![*/\s])(?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\//gsu;
const GOES_ON = /[\s\p{L}\p{N},;:@'’-]/u;
const IN_WORD = /[\p{L}\p{N}_]/u;

const plain = (words: string) =>
  words
    .replaceAll(String.raw`\b`, "")
    .replaceAll(/\\s[+*]?/gu, " ")
    .replaceAll(/\\(?=[.:])/gu, "");

const SAYS_NOTHING = /^(?:A|An|The)$/u;

const firstWord = (text: string) => /^\S+/u.exec(text)?.[0] ?? "";

function sharedLength(words: string, at: number, text: string) {
  let length = 0;
  while (length < text.length && words[at + length] === text[length]) {
    length += 1;
  }
  return length;
}

type Part = { words: string; isSetting: boolean };

function stopsInside({ words, isSetting }: Part, text: string) {
  const first = firstWord(text);
  let at = words.indexOf(first);
  while (at !== -1) {
    const length = sharedLength(words, at, text);
    const next = words[at + length] ?? "";
    const before = words[at - 1] ?? "";
    const isOneWord = length <= first.length + 1 && length < text.length;
    const canCompare =
      !isOneWord ||
      (words.startsWith("/") && !/[-[]/u.test(before)) ||
      (at === 1 && at + length === words.length - 1);
    const isFound =
      isSetting && !SAYS_NOTHING.test(first)
        ? !IN_WORD.test(words[at + first.length] ?? "")
        : canCompare && (length === text.length || !GOES_ON.test(next));
    if (isFound && !IN_WORD.test(before)) {
      return true;
    }
    at = words.indexOf(first, at + 1);
  }
  return false;
}

const backwards = (words: string) => words.split("").toReversed().join("");

type File = { isCode: boolean; isProse: boolean; words: string };

export function safeLogTexts(files: File[]) {
  const texts = new Set<string>();
  const others = files.flatMap(({ isCode, isProse, words }) => {
    const rest = words.replaceAll(LOG_CALL, (call, quoted: string) => {
      texts.add(quoted.slice(1, -1));
      return call.slice(0, -quoted.length);
    });
    const parts = isCode
      ? [...rest.matchAll(QUOTED)].map(([part]) => part)
      : rest.split("\n");
    const isSetting = !isCode && !isProse;
    return parts
      .filter((part) => !isSetting || !/^\s*#/u.test(part))
      .map((part) => ({ words: plain(part), isSetting }));
  });
  const ends = others
    .filter(({ words }) => /[.:]/u.test(words))
    .map((part) => ({ ...part, words: backwards(part.words) }));
  return [...texts].filter(
    (text) =>
      text !== "" &&
      !others.some((part) => stopsInside(part, text)) &&
      !(
        /[.:]$/u.test(text) &&
        ends.some((part) => stopsInside(part, backwards(text)))
      ),
  );
}
