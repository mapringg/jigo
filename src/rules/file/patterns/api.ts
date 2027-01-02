export const rawInput =
  "MemberExpression[object.property.name=/^(req|raw)$/][property.name=/^(json|query|queries|param|parseBody|formData|text|blob|arrayBuffer|body|valid)$/]";

export const isLibrary = {
  "ExportNamedDeclaration, ExportDefaultDeclaration, ExportAllDeclaration, Identifier[name=/^(onmessage|postMessage|parentPort)$/]":
    "Move this to src/commands/<name>.ts. A file that exports nothing is a command, and a library file only offers things to others.",
};

const beforeSignIn =
  "CallExpression[callee.property.name='use'][arguments.0.name='authenticate']";

const handler = "arguments.1.arguments.0";

const answers = (address: string) =>
  `${beforeSignIn} CallExpression[callee.property.name='get'][arguments.length=2][arguments.0.value='${address}'][arguments.1.callee.property.name='defineHandler'][arguments.1.arguments.length=1]`;

const saysOk = (value: string) =>
  `[${value}.properties.length=1][${value}.properties.0.key.name='status'][${value}.properties.0.value.value='ok']`;

const no = `${handler}.body.alternate`;

export const HEALTH = `${answers("/health")}[${handler}.params.length=0]${saysOk(`${handler}.body`)}`;

export const READY = `${answers("/ready")}[${handler}.body.type='ConditionalExpression']${saysOk(`${handler}.body.consequent`)}[${no}.callee.property.name='body'][${no}.arguments.length=2][${no}.arguments.0.raw='null'][${no}.arguments.1.value=503]`;

export const sayRuns =
  'Say that the app runs, and check nothing else. Before .use(authenticate), add .get("/health", factory.defineHandler(() => ({ status: "ok" }))).';

const used = (name: string) =>
  `CallExpression[callee.property.name='use'][arguments.length=1][arguments.0.name='${name}']`;

const HEALTH_ROUTE =
  "CallExpression[callee.property.name='get'][arguments.0.value='/health']";

const IN_ORDER: [string, string][] = [
  [".use(requestId)", used("requestId")],
  [".use(accessLog)", used("accessLog")],
  [".use(limitBody)", used("limitBody")],
  [".use(csrf)", used("csrf")],
  ['.get("/health", ...)', HEALTH_ROUTE],
  [".use(authenticate)", used("authenticate")],
  [".use(jsonOnly)", used("jsonOnly")],
];

export const inOrder = Object.fromEntries(
  IN_ORDER.slice(0, -1).map(([name, call], index) => {
    const later = IN_ORDER.slice(index + 1).map(([, each]) => each);
    return [
      `${call} > MemberExpression :matches(${later.join(", ")})`,
      `Put ${name} earlier. Every API checks a request in this order: ${IN_ORDER.map(([each]) => each).join(" ")}. So a refused request costs little, and is still logged.`,
    ];
  }),
);

export const ownDefaults = Object.fromEntries(
  ["HOST", "PORT", "SHUTDOWN_TIMEOUT_MS"].map((name) => [
    `ObjectExpression > Property[key.name='${name}']:not([value.callee.property.name='prefault'][value.callee.object.object.name='serverEnv'][value.callee.object.property.name='${name}'])`,
    `Delete this. ...serverEnv has it. A server with another usual value, such as a second API with its own port, writes ${name}: serverEnv.${name}.prefault(...), which keeps the check.`,
  ]),
);
