const childProcess = require("node:child_process");
const dgram = require("node:dgram");
const dns = require("node:dns");
const { appendFileSync, rmSync, writeFileSync } = require("node:fs");
const http = require("node:http");
const { syncBuiltinESMExports } = require("node:module");
const net = require("node:net");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const workers = require("node:worker_threads");

const REFUSED = "EPARITYREFUSED";
const LOOPBACK = "127.0.0.1";
const {
  JIGO_PARITY_NOW: now,
  JIGO_PARITY_OUTSIDE: outside,
  JIGO_PARITY_PROOF: proof,
  JIGO_PARITY_SIDE: side,
} = process.env;
const allowed = new Set(JSON.parse(outside));
const PROOF = pathToFileURL(join(__dirname, "parity-proof.mjs")).href;
const PRELOAD = `--require ${JSON.stringify(__filename)} --import=${PROOF}`;

const plain = (value) =>
  String(value)
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "")
    .replace(/^::ffff:(?=\d+\.)/, "");
const isLoopback = (host) => host === "localhost" || host === "::1" || (net.isIPv4(host) && host.startsWith("127."));
const isLocal = (host) => isLoopback(host) || ["", "0.0.0.0", "::"].includes(host) || host.endsWith(".localhost");
const isProbe = (host) => host === "192.0.2.1" || host === "probe.invalid";

const record = (event) => appendFileSync(join(proof, "events.log"), `${JSON.stringify({ side, ...event })}\n`);

function refusal(value, isAllowed = (host) => allowed.has(host)) {
  const host = plain(value);
  if (isLocal(host) || isAllowed(host)) return null;
  if (!isProbe(host)) record({ refused: host });
  const message = `The parity run refused ${host}; name it in parity.json.`;
  return Object.assign(new Error(message), { code: REFUSED });
}

const isPipe = (value) => typeof value === "string" && !(Number(value) >= 0);

function target(args) {
  const [first, second] = Array.isArray(args[0]) ? args[0] : args;
  if (first !== null && typeof first === "object") return first.path ? null : first.host || "localhost";
  if (isPipe(first)) return null;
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

const bindable = (host) => (typeof host === "string" && isLoopback(host.toLowerCase()) ? host : LOOPBACK);

function listenArguments(args) {
  const [first, second, ...rest] = args;
  if (first !== null && typeof first === "object") {
    const isHandle = first._handle || first.handle || (typeof first.fd === "number" && first.fd >= 0);
    const isPath = typeof first.path === "string" && !("port" in first);
    return isHandle || isPath ? args : [{ ...first, host: bindable(first.host) }, ...args.slice(1)];
  }
  if (isPipe(first)) return args;
  if (typeof first === "function") return [0, LOOPBACK, first];
  const after = typeof second === "string" || second === undefined || second === null ? rest : [second, ...rest];
  return [first ?? 0, bindable(second), ...after];
}

const { writeHead } = http.ServerResponse.prototype;
http.ServerResponse.prototype.writeHead = function guardedHead(status, ...rest) {
  const { method, originalUrl, url } = this.req;
  const result = Reflect.apply(writeHead, this, [status, ...rest]);
  const [, location] = /^location: *(.+)$/im.exec(this._header ?? "") ?? [];
  const use = this.req.headers["sec-fetch-dest"] ?? "empty";
  if (status >= 400 || location) record({ status, method, location, use, path: (originalUrl ?? url).split("?")[0] });
  return result;
};

let servers = 0;
const { listen } = net.Server.prototype;
net.Server.prototype.listen = function guardedListen(...args) {
  this.prependOnceListener("listening", () => {
    const at = this.address();
    if (at === null || typeof at === "string") return;
    if (!isLoopback(plain(at.address))) {
      console.error(`The parity guard stopped this process: a server listened on ${at.address}.`);
      process.exit(1);
    }
    servers += 1;
    const file = join(proof, `${side}-${at.port}-${process.pid}-${workers.threadId}-${servers}.port`);
    writeFileSync(file, plain(at.address));
    this.once("close", () => rmSync(file, { force: true }));
  });
  return Reflect.apply(listen, this, listenArguments(args));
};

const { bind } = dgram.Socket.prototype;
dgram.Socket.prototype.bind = function guardedBind(...args) {
  const [first, second] = args;
  const isOptions = first !== null && typeof first === "object";
  const callback = args.findLast((value) => typeof value === "function");
  const host = isOptions ? first.address : second;
  const own = this.type === "udp6" ? "::1" : LOOPBACK;
  const address = typeof host === "string" && isLoopback(host.toLowerCase()) ? host : own;
  const port = typeof first === "function" ? 0 : (first ?? 0);
  const options = isOptions ? { ...first, fd: undefined, address } : { port, address };
  return Reflect.apply(bind, this, callback ? [options, callback] : [options]);
};

const hasRange = ([, , , port, host]) => host || (port && typeof port !== "function");
for (const [method, hostOf] of [
  ["send", (args) => (hasRange(args) ? args[4] : args[2])],
  ["connect", (args) => args[1]],
]) {
  const original = dgram.Socket.prototype[method];
  dgram.Socket.prototype[method] = function guardedDatagram(...args) {
    const host = hostOf(args);
    const error = typeof host === "string" ? refusal(host) : null;
    if (error) throw error;
    return Reflect.apply(original, this, args);
  };
}

const isUnderAllowed = (name) => [...allowed].some((host) => name === host || name.endsWith(`.${host}`));
const isQuery = (name) => /^(?:resolve|reverse|lookup)/.test(name);

function guardNames(owner, names, isPromise) {
  for (const name of names) {
    const original = owner[name];
    owner[name] = function guardedName(...args) {
      const error = typeof args[0] === "string" ? refusal(args[0], isUnderAllowed) : null;
      if (!error) return Reflect.apply(original, this, args);
      if (isPromise) return Promise.reject(error);
      const callback = args.findLast((value) => typeof value === "function");
      if (!callback) throw error;
      process.nextTick(callback, error);
      return undefined;
    };
    for (const symbol of Object.getOwnPropertySymbols(original))
      Object.defineProperty(owner[name], symbol, Object.getOwnPropertyDescriptor(original, symbol));
  }
}

function guardServers(owner) {
  const { setServers } = owner;
  owner.setServers = function guardedServers(servers) {
    for (const server of servers) {
      const host = String(server)
        .replace(/^\[(.+)\](?::\d+)?$/, "$1")
        .replace(/^([^:]+):\d+$/, "$1");
      const error = refusal(host);
      if (error) throw error;
    }
    return Reflect.apply(setServers, this, [servers]);
  };
}

for (const [api, isPromise] of [
  [dns, false],
  [dns.promises, true],
]) {
  const queries = Object.keys(api).filter((name) => isQuery(name) && typeof api[name] === "function");
  guardNames(api, queries, isPromise);
  guardServers(api);
  for (let owner = api.Resolver.prototype; owner !== Object.prototype; owner = Object.getPrototypeOf(owner)) {
    const names = Object.getOwnPropertyNames(owner);
    guardNames(owner, names.filter(isQuery), isPromise);
    if (names.includes("setServers")) guardServers(owner);
  }
}

function guardedSettings(settings) {
  const own = settings.NODE_OPTIONS?.replaceAll(PRELOAD, "").trim();
  return {
    ...settings,
    NODE_OPTIONS: own ? `${PRELOAD} ${own}` : PRELOAD,
    JIGO_PARITY_NOW: now,
    JIGO_PARITY_OUTSIDE: outside,
    JIGO_PARITY_PROOF: proof,
    JIGO_PARITY_SIDE: side === "runner" ? (settings.JIGO_PARITY_SIDE ?? side) : side,
  };
}

const { spawn } = childProcess.ChildProcess.prototype;
childProcess.ChildProcess.prototype.spawn = function guardedSpawn(options) {
  const settings = {};
  for (const pair of options.envPairs ?? []) {
    const at = pair.indexOf("=", 1);
    settings[pair.slice(0, at)] = pair.slice(at + 1);
  }
  const envPairs = Object.entries(guardedSettings(settings)).map(([key, value]) => `${key}=${value}`);
  return Reflect.apply(spawn, this, [{ ...options, envPairs }]);
};

for (const name of ["spawnSync", "execFileSync", "execSync"]) {
  const original = childProcess[name];
  childProcess[name] = function guardedSync(...args) {
    const at = args.findIndex(
      (value, index) => index > 0 && value && typeof value === "object" && !Array.isArray(value),
    );
    const options = at === -1 ? {} : args[at];
    const before = at === -1 ? args.filter((value) => value !== undefined && value !== null) : args.slice(0, at);
    const settings = guardedSettings(options.env ?? process.env);
    return Reflect.apply(original, this, [...before, { ...options, env: settings }]);
  };
}

if (process.execve) {
  const { execve } = process;
  process.execve = (file, args, settings = process.env) =>
    Reflect.apply(execve, process, [file, args, guardedSettings(settings)]);
}

function sharedWorker(options) {
  const flags = options.execArgv ?? (side === "runner" ? process.execArgv : null);
  return flags ? { ...options, execArgv: ["--require", __filename, `--import=${PROOF}`, ...flags] } : options;
}

const { Worker } = workers;
workers.Worker = class GuardedWorker extends Worker {
  constructor(file, options = {}) {
    const { env } = options;
    const isOwn = env !== null && typeof env === "object";
    const own = () => ({ ...options, env: guardedSettings(isOwn ? env : process.env) });
    super(file, env === workers.SHARE_ENV ? sharedWorker(options) : own());
  }
};

syncBuiltinESMExports();
