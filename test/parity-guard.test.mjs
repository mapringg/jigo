import { deepEqual } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { tree } from "./tree.mjs";

const TESTING = join(import.meta.dirname, "..", "testing");
const NAMES = ["child_process", "dgram", "dns", "http", "http2", "https", "net", "tls", "util", "worker_threads"];
const REQUIRES = NAMES.map((name) => `const ${name} = require("node:${name}");`).join("\n");

const OUTGOING = {
  "net.connect": 'net.connect(443, "203.0.113.7").once("error", done)',
  "a padded port": 'new net.Socket().connect("443 ", "203.0.113.7").once("error", done)',
  "tls.connect": 'tls.connect({ port: 443, host: "203.0.113.7" }).once("error", done)',
  "http.get": 'http.get("http://203.0.113.7/a").once("error", done)',
  "https.request": 'https.request({ host: "203.0.113.7", path: "/a" }).once("error", done).end()',
  "http2.connect": 'http2.connect("https://203.0.113.7").once("error", done)',
  fetch: 'fetch("http://203.0.113.7/").catch((error) => done(error.cause))',
  "dgram.send": 'attempt(() => dgram.createSocket("udp4").send("x", 53, "203.0.113.7"))',
  "dgram.send of a range": 'attempt(() => dgram.createSocket("udp4").send("xyz", 0, 1, 53, "203.0.113.7"))',
  "dns.lookup": 'dns.lookup("x.example.com", done)',
  "dns.promises.resolve4": 'dns.promises.resolve4("x.example.com").catch(done)',
  "dns.Resolver": 'new dns.Resolver().resolve4("x.example.com", done)',
  "dns.Resolver.setServers": 'attempt(() => new dns.Resolver().setServers(["203.0.113.7:53"]))',
};

const WORKING = {
  "promisified dns.lookup":
    'util.promisify(dns.lookup)("localhost").then(({ address }) => done(net.isIP(address) > 0))',
  "promisified dns.lookupService":
    'util.promisify(dns.lookupService)("127.0.0.1", 80).then(({ service }) => done(typeof service === "string"))',
  "dgram.send to a string port": 'dgram.createSocket("udp4").send("x", "8125", "127.0.0.1", (error) => done(!error))',
  "dgram.send of a range": 'dgram.createSocket("udp4").send("xyz", 0, 1, 8125, "127.0.0.1", (error) => done(!error))',
};

const SERVERS = {
  "a port": "0",
  "an open host": '0, "::"',
  "a mapped open host": '0, "::ffff:0.0.0.0"',
  "a hexadecimal port": '"0x0"',
  "a port and a path": '{ port: 0, path: "/ws" }',
  "a null port and a path": '{ port: null, path: "/ws", host: "0.0.0.0" }',
  "an undefined port and a path": '{ port: undefined, path: "/ws" }',
  "a port and an empty fd": "{ port: 0, fd: null }",
  "a port and a wrong fd": "{ port: 0, fd: -1 }",
};
const SOCKETS = ["0", '0, "0.0.0.0"', "{ port: 0 }", ""];

function guarded(t, files) {
  const root = tree(t, { "proof/x": "", ...files });
  const preload = [
    `--require ${JSON.stringify(join(TESTING, "parity-guard.cjs"))}`,
    `--import=${pathToFileURL(join(TESTING, "parity-proof.mjs")).href}`,
  ];
  const result = spawnSync(process.execPath, [join(root, "main.cjs")], {
    cwd: root,
    encoding: "utf8",
    timeout: 20_000,
    env: {
      ...process.env,
      NODE_OPTIONS: preload.join(" "),
      JIGO_PARITY_NOW: "",
      JIGO_PARITY_OUTSIDE: "[]",
      JIGO_PARITY_PROOF: join(root, "proof"),
      JIGO_PARITY_SIDE: "old",
    },
  });
  return { lines: result.stdout.trim().split("\n"), stderr: result.stderr };
}

const main = (steps) => `${REQUIRES}\n(async () => {\n${steps.join("\n")}\nprocess.exit();\n})();\n`;

test("the parity guard refuses every way out of a Node process", (t) => {
  const steps = Object.entries(OUTGOING).map(
    ([name, code]) => `await new Promise((resolve) => {
  const done = (error) => { console.log(${JSON.stringify(name)}, error?.code); resolve(); };
  const attempt = (work) => { try { work(); done(); } catch (error) { done(error); } };
  ${code};
});`,
  );
  const { lines, stderr } = guarded(t, { "main.cjs": main(steps) });
  deepEqual(
    lines,
    Object.keys(OUTGOING).map((name) => `${name} EPARITYREFUSED`),
    stderr,
  );
});

test("the parity guard leaves local calls as Node made them", (t) => {
  const steps = Object.entries(WORKING).map(
    ([name, code]) => `await new Promise((resolve) => {
  const done = (works) => { console.log(${JSON.stringify(name)}, works); resolve(); };
  ${code};
});`,
  );
  const { lines, stderr } = guarded(t, { "main.cjs": main(steps) });
  deepEqual(
    lines,
    Object.keys(WORKING).map((name) => `${name} true`),
    stderr,
  );
});

test("the parity guard keeps every server on this machine", (t) => {
  const started = (name, create, start) => `await new Promise((resolve) => {
  const server = ${create};
  server.once("listening", () => { console.log(${JSON.stringify(name)}, server.address().address); resolve(); });
  server.${start};
});`;
  const steps = [
    ...Object.entries(SERVERS).map(([name, args]) => started(name, "net.createServer()", `listen(${args})`)),
    ...SOCKETS.map((args) => started("udp", 'dgram.createSocket("udp4")', `bind(${args})`)),
  ];
  const { lines, stderr } = guarded(t, { "main.cjs": main(steps) });
  deepEqual(
    lines,
    [...Object.keys(SERVERS), ...SOCKETS.map(() => "udp")].map((name) => `${name} 127.0.0.1`),
    stderr,
  );
});

test("a second server on a port keeps its proof when the first one closes late", (t) => {
  const steps = [
    "const old = net.createServer();",
    "await new Promise((resolve) => old.listen(0, resolve));",
    "const { port } = old.address();",
    "const held = net.connect(port);",
    'await new Promise((resolve) => old.once("connection", resolve));',
    'const closed = new Promise((resolve) => old.once("close", resolve));',
    "old.close();",
    "const next = net.createServer();",
    "await new Promise((resolve) => next.listen(port, resolve));",
    "held.destroy();",
    "await closed;",
    'const files = require("node:fs").readdirSync(process.env.JIGO_PARITY_PROOF);',
    'console.log(files.filter((file) => file.startsWith("old-" + port + "-")).length);',
  ];
  const { lines, stderr } = guarded(t, { "main.cjs": main(steps) });
  deepEqual(lines, ["1"], stderr);
});

test("the parity guard follows every process and worker, whatever settings they get", (t) => {
  const leaf = `const socket = require("node:net").connect(443, "203.0.113.7");
socket.once("error", (error) => console.log(process.argv[2] ?? "worker", error.code));
`;
  const steps = [
    'const leaf = __dirname + "/leaf.cjs";',
    'const env = { PATH: "/usr/bin:/bin" };',
    'const options = { env, encoding: "utf8" };',
    'const ended = (child) => new Promise((resolve) => child.once("exit", resolve));',
    "delete process.env.NODE_OPTIONS;",
    'await ended(child_process.spawn(process.execPath, [leaf, "spawn"], { env, stdio: "inherit" }));',
    'await ended(child_process.fork(leaf, ["fork"], { env: { ...env, NODE_OPTIONS: "" } }));',
    'console.log(child_process.spawnSync(process.execPath, [leaf, "spawnSync"], options).stdout.trim());',
    'console.log(String(child_process.execFileSync(process.execPath, [leaf, "execFileSync"])).trim());',
    'console.log(child_process.execSync(`"${process.execPath}" "${leaf}" execSync`, options).trim());',
    "await ended(new worker_threads.Worker(leaf, { env: {} }));",
  ];
  const { lines, stderr } = guarded(t, { "leaf.cjs": leaf, "main.cjs": main(steps) });
  deepEqual(
    lines,
    ["spawn", "fork", "spawnSync", "execFileSync", "execSync", "worker"].map((name) => `${name} EPARITYREFUSED`),
    stderr,
  );
});

test("a worker that shares its parent's settings still does, and stays guarded", (t) => {
  const { lines, stderr } = guarded(t, {
    "leaf.cjs": `process.env.SHARED = (process.env.SHARED ?? "") + "yes";
require("node:net").connect(443, "203.0.113.7").once("error", (error) => console.log("worker", error.code));
`,
    "main.cjs": main([
      "delete process.env.NODE_OPTIONS;",
      "for (const flags of [{}, { execArgv: [] }]) {",
      "  const options = { env: worker_threads.SHARE_ENV, ...flags };",
      '  const worker = new worker_threads.Worker(__dirname + "/leaf.cjs", options);',
      '  await new Promise((resolve) => worker.once("exit", resolve));',
      "}",
      "console.log(process.env.SHARED);",
    ]),
  });
  deepEqual(lines, ["worker EPARITYREFUSED", "worker EPARITYREFUSED", "yesyes"], stderr);
});

test("the parity guard loads before an app's own preloaded code", (t) => {
  const { lines, stderr } = guarded(t, {
    "early.cjs": `require("node:net").connect(443, "203.0.113.7").once("error", (error) => console.log("early", error.code));\n`,
    "main.cjs": `require("node:child_process").spawnSync(process.execPath, ["-e", "setTimeout(() => {}, 50)"], {
  env: { NODE_OPTIONS: "--require " + __dirname + "/early.cjs" },
  stdio: "inherit",
});\n`,
  });
  deepEqual(lines, ["early EPARITYREFUSED"], stderr);
});
