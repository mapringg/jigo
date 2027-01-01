import { createHash, timingSafeEqual } from "node:crypto";

import { bearerToken } from "#/lib/other-sites.ts";

const hash = (text: string) => createHash("sha256").update(text).digest();

export function carriesToken(header: string | undefined, key: string) {
  const token = bearerToken(header);
  return token !== undefined && timingSafeEqual(hash(key), hash(token));
}
