const USUAL_PORT = 3000;
const MOST_PORT = 65_535;
const DIGITS = /^\d+$/u;

export function portFrom(text = "") {
  const digits = text.trim();
  const port = digits === "" ? USUAL_PORT : Number(digits);
  const isPort =
    digits === "" || (DIGITS.test(digits) && port > 0 && port <= MOST_PORT);
  if (!isPort) {
    throw new TypeError("PORT must be a whole number from 1 to 65535");
  }
  return port;
}
