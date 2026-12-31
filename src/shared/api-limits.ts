export type Limits = Readonly<
  Record<`${"GET" | "POST" | "PATCH" | "DELETE"} /${string}`, number>
>;

export const READ_MS = 15_000;
const SAVE_MS = 25_000;
const LONGEST_TIMER_MS = 2_147_483_647;
const READS = new Set(["GET", "HEAD"]);

export const isRead = (method: string) => READS.has(method);

export const WITHOUT_BODY = new Set([204, 205, 304]);

export const isStream = ({ headers }: Response) =>
  /^text\/event-stream/iu.test(headers.get("content-type") ?? "");

function decoded(part = "") {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export function matches(path: string, route: string) {
  const isOpen = route.endsWith("/*");
  const wanted = (isOpen ? route.slice(0, -2) : route).split("/");
  const parts = path.split("/");
  return (
    (isOpen ? parts.length >= wanted.length : parts.length === wanted.length) &&
    wanted.every(
      (part, index) => part === "*" || decoded(part) === decoded(parts[index]),
    )
  );
}

export function limitFor(method: string, path: string, slower: Limits) {
  const isAsked = (key: string) => {
    const [verb, route = ""] = key.split(" ");
    return (
      verb === (method === "HEAD" ? "GET" : method) && matches(path, route)
    );
  };
  const named = Object.entries(slower)
    .filter(([key]) => isAsked(key))
    .map(([, ms]) => ms);
  const usual = isRead(method) ? READ_MS : SAVE_MS;
  return Math.min(Math.max(usual, ...named), LONGEST_TIMER_MS);
}
