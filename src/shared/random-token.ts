export function randomToken(bytes = 32) {
  if (!Number.isInteger(bytes) || bytes < 1) {
    throw new RangeError("A token has a whole number of bytes, at least 1");
  }
  return crypto
    .getRandomValues(new Uint8Array(bytes))
    .toBase64({ alphabet: "base64url", omitPadding: true });
}
