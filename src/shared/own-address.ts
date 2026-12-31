export function isOwnAddress(origin: string, { headers, url }: Request) {
  if (!URL.canParse(origin)) {
    return false;
  }
  const { protocol, host } = new URL(origin);
  const list = (headers.get("x-forwarded-host") ?? "").split(",");
  const outer = (list.at(-1) ?? "").trim();
  const inner = headers.get("host") ?? new URL(url).host;
  const own = `${protocol}//${outer === "" ? inner : outer}`;
  const isEncrypted =
    url.startsWith("https:") ||
    /\bhttps\b/iu.test(headers.get("x-forwarded-proto") ?? "");
  return (
    (protocol === "https:" || (protocol === "http:" && !isEncrypted)) &&
    URL.canParse(own) &&
    new URL(own).host === host
  );
}
