const MAX_BYTES = 1024;

export function randomToken(bytes = 32) {
  if (!Number.isInteger(bytes) || bytes < 1 || bytes > MAX_BYTES) {
    throw new RangeError(`A token has 1 to ${MAX_BYTES} whole bytes`);
  }
  return crypto
    .getRandomValues(new Uint8Array(bytes))
    .toBase64({ alphabet: "base64url", omitPadding: true });
}
