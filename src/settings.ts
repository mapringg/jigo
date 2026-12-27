const FILE = "test-settings.json";

/** What a test may see of this machine. Everything else in the shell stays out. */
const SYSTEM = [
  "PATH",
  "HOME",
  "USER",
  "SHELL",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "TERM",
  "NO_COLOR",
  "FORCE_COLOR",
  "CI",
  "GITHUB_ACTIONS",
];

const HERE = /^(?:localhost|127(?:\.\d+){3}|\[::1\]|::1)$/iu;
/** Names that never lead anywhere, for a website that a test fakes. */
const FAKE = /\.(?:test|invalid|example)$/iu;

/** The computers a setting names: in an address, in host=..., or as a ..._HOST. */
function computersIn(name: string, value: string) {
  const addresses = [...value.matchAll(/(?<=:\/\/)[^/?#\s"']*/gu)].flatMap(
    ([address]) => address.slice(address.lastIndexOf("@") + 1).split(","),
  );
  const named = [
    ...value.matchAll(/\bhost(?:addr)?=(?<host>[^\s&;]*)/giu),
  ].flatMap(({ groups }) => (groups?.host ?? "").split(","));
  const whole = /host(?:name)?$/iu.test(name) ? value.split(",") : [];
  return {
    hosts: [...addresses, ...named, ...whole].map((host) =>
      host.trim().replace(/:\d*$/u, ""),
    ),
    ports: addresses.map((address) =>
      Number(/:(?<port>\d+)$/u.exec(address)?.groups?.port),
    ),
  };
}

const isWeb = (value: string) => /^(?:https?|wss?):\/\//iu.test(value);

/** A tunnel to production can also listen on this machine, so the name has to say it is a test. */
const isTestStore = (value: string) =>
  isWeb(value) ||
  !value.includes("://") ||
  /^rediss?:/iu.test(value) ||
  /:\/\/[^/]*\/[^?]*test/iu.test(value);

function problemsIn(name: string, value: string) {
  const { hosts, ports } = computersIn(name, value);
  const away = hosts
    .filter((host) => !HERE.test(host) && !(isWeb(value) && FAKE.test(host)))
    .map(
      (host) =>
        `${FILE}: ${name} names ${host === "" ? "no computer" : host}. Tests use only this machine: write 127.0.0.1, or for a faked website a name that ends in .test.`,
    );
  if (away.length > 0 || isWeb(value)) {
    return away;
  }
  return [
    ...(ports.some((port) => Number.isNaN(port))
      ? [`${FILE}: Add the port to ${name}, such as 127.0.0.1:5432.`]
      : []),
    ...(isTestStore(value)
      ? []
      : [`${FILE}: Put "test" in the database name of ${name}.`]),
  ];
}

/** The project's test settings: what is wrong with them, and the local ports they need. */
export async function readSettings() {
  const file = Bun.file(FILE);
  const read: unknown = (await file.exists()) ? await file.json() : {};
  const settings = Object.entries(read ?? {}).map(
    ([name, value]: [string, unknown]) => [name, String(value)] as const,
  );
  const system = SYSTEM.flatMap((name) => {
    const value = process.env[name];
    return value === undefined ? [] : [[name, value] as const];
  });
  return {
    problems: settings.flatMap(([name, value]) => problemsIn(name, value)),
    ports: settings.flatMap(([name, value]) =>
      isWeb(value) ? [] : computersIn(name, value).ports,
    ),
    env: {
      ...Object.fromEntries([...settings, ...system]),
      NODE_ENV: "test",
      JIGO_TEST: "1",
      // Bun reads .env files by itself. This stops it, also in a Bun that a test starts.
      BUN_OPTIONS: "--no-env-file",
    },
  };
}
