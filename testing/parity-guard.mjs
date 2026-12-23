import dgram from "node:dgram";
import { appendFileSync, writeFileSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";
import { threadId } from "node:worker_threads";

const REFUSED = "EPARITYREFUSED";
const PROBE = "192.0.2.1";
const LOOPBACK = "127.0.0.1";
const proof = process.env.JIGO_PARITY_PROOF;
const allowed = new Set(JSON.parse(process.env.JIGO_PARITY_OUTSIDE));

function isLocal(value) {
  const host = value
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/^::ffff:/, "");
  if (net.isIPv4(host)) return host.startsWith("127.") || host === "0.0.0.0";
  return ["localhost", "::1", "::", ""].includes(host) || host.endsWith(".localhost");
}

function refusal(host) {
  if (isLocal(host) || allowed.has(host.toLowerCase())) return null;
  if (host !== PROBE) appendFileSync(join(proof, "refused.log"), `${host}\n`);
  return Object.assign(
    new Error(`The parity run refused ${host}; add it to outside in parity.json only if it is safe.`),
    {
      code: REFUSED,
    },
  );
}

function target(args) {
  const [first, second] = Array.isArray(args[0]) ? args[0] : args;
  if (first !== null && typeof first === "object") return first.path ? null : String(first.host || "localhost");
  if (typeof first === "string" && !/^\d+$/.test(first)) return null;
  return typeof second === "string" ? second : "localhost";
}

const { connect } = net.Socket.prototype;
net.Socket.prototype.connect = function guardedConnect(...args) {
  const host = target(args);
  const error = host === null ? null : refusal(host);
  if (!error) return Reflect.apply(connect, this, args);
  process.nextTick(() => this.destroy(error));
  return this;
};

const loopback = (host) =>
  typeof host === "string" && host !== "" && !["0.0.0.0", "::"].includes(host) && isLocal(host) ? host : LOOPBACK;

const { listen } = net.Server.prototype;
net.Server.prototype.listen = function guardedListen(...args) {
  const [first, second, ...rest] = args;
  if (first !== null && typeof first === "object") {
    const isPort = !first.path && first.fd === undefined && !("_handle" in first);
    return Reflect.apply(listen, this, isPort ? [{ ...first, host: loopback(first.host) }, ...args.slice(1)] : args);
  }
  if (typeof first === "string" && !/^\d+$/.test(first)) return Reflect.apply(listen, this, args);
  if (typeof first === "function") return Reflect.apply(listen, this, [0, LOOPBACK, first]);
  const after = typeof second === "string" || second === undefined || second === null ? rest : [second, ...rest];
  return Reflect.apply(listen, this, [first ?? 0, loopback(second), ...after]);
};

for (const method of ["send", "connect"]) {
  const original = dgram.Socket.prototype[method];
  dgram.Socket.prototype[method] = function guardedDatagram(...args) {
    const host = args.slice(1).find((value) => typeof value === "string");
    const error = host === undefined ? null : refusal(host);
    if (error) throw error;
    return Reflect.apply(original, this, args);
  };
}

const codeOf = (attempt) =>
  attempt.then(
    () => null,
    (error) => error.cause?.code ?? error.code,
  );
const socket = () =>
  new Promise((resolve, reject) => {
    const probe = net.connect({ host: PROBE, port: 9 });
    probe.once("connect", resolve);
    probe.once("error", reject);
  });

const bound = await new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once("error", reject);
  server.listen(0, "0.0.0.0", () => {
    const { address } = server.address();
    server.close(() => resolve(address));
  });
});
const answers = await Promise.all([codeOf(socket()), codeOf(fetch(`https://${PROBE}/`))]);
if (bound !== LOOPBACK || answers.some((code) => code !== REFUSED)) {
  console.error("The parity guard could not keep this process on this machine, so it stops.");
  process.exit(1);
}
writeFileSync(join(proof, `${process.env.JIGO_PARITY_SIDE}-${process.pid}-${threadId}.ok`), "");
