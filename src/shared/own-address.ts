const HOST = /^[\w.:[\]-]+$/u;

export function isOwnAddress(origin: string, { headers, url }: Request) {
  if (!URL.canParse(origin)) {
    return false;
  }
  const { protocol, host } = new URL(origin);
  const outer = (headers.get("x-forwarded-host") ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
  const inner = headers.get("host") ?? new URL(url).host;
  const isHere = (name: string) =>
    HOST.test(name) &&
    URL.canParse(`${protocol}//${name}`) &&
    new URL(`${protocol}//${name}`).host === host;
  const isEncrypted =
    url.startsWith("https:") ||
    /\bhttps\b/iu.test(headers.get("x-forwarded-proto") ?? "");
  return (
    (protocol === "https:" || (protocol === "http:" && !isEncrypted)) &&
    (outer.length > 0 ? outer : [inner]).some((name) => isHere(name))
  );
}
