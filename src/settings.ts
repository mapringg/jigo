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

const HERE = /^(?:localhost|127(?:\.\d+){3})$/iu;
/** Names that never lead anywhere, for a website that a test fakes. */
const FAKE = /\.(?:test|invalid|example)$/iu;
/** What a database client reads by itself, such as PGDATABASE, and every other way to name a computer. */
const LOOSE_NAME =
  /^(?:pg|postgres|mysql|mariadb|sqlite)|(?:^|_)(?:db|database)_(?:server|port|catalog|path|file|url)|host|endpoint|(?:database|db)(?:_?name)?$/iu;
/** A database in a file: no closed network keeps a test away from it. */
const DATABASE_FILE = /^(?:sqlite|file):|\.(?:sqlite\d?|db)$/iu;
const LOOSE_VALUE =
  /\b(?:host|hostaddr|server|data source|service|dbname|database|db)\s*=/iu;

const decoded = (value: string) =>
  value.replaceAll(/%(?<code>[\da-f]{2})/giu, (_, code: string) =>
    String.fromCodePoint(Number.parseInt(code, 16)),
  );

/** The computers in an address: both in mongodb://one:1,two:2/test. */
const computersIn = (value: string) =>
  [...value.matchAll(/(?<=:\/\/)[^/?#\s"']*/gu)]
    .flatMap(([address]) =>
      address.slice(address.lastIndexOf("@") + 1).split(","),
    )
    .map((computer) => {
      const port = /:(?<port>\d+)$/u.exec(computer)?.groups?.port;
      return { host: computer.replace(/:\d*$/u, ""), port: Number(port) };
    });

const isWeb = (value: string) => /^(?:https?|wss?):\/\//iu.test(value);

/** A tunnel to production can also listen on this machine, so the name has to say it is a test. Redis has no names. */
const isTestStore = (value: string) =>
  !value.includes("://") ||
  /^rediss?:/iu.test(value) ||
  /:\/\/[^/]*\/[^?#]*test/iu.test(value);

function addressProblems(name: string, value: string) {
  const addresses = decoded(value).match(/[\w+.-]+:\/\//gu) ?? [];
  if (addresses.length > 1) {
    return [`${FILE}: Write one address in each setting. ${name} has several.`];
  }
  const computers = computersIn(value);
  const away = computers
    .filter(({ host }) => !HERE.test(host))
    .filter(({ host }) => !(isWeb(value) && FAKE.test(host)))
    .map(
      ({ host }) =>
        `${FILE}: ${name} names ${host === "" ? "no computer" : host}. Tests use only this machine: write 127.0.0.1, or for a faked website a name that ends in .test.`,
    );
  if (away.length > 0 || isWeb(value)) {
    return away;
  }
  return [
    ...(computers.some(({ port }) => Number.isNaN(port) || port === 0)
      ? [`${FILE}: Add the port to ${name}, such as 127.0.0.1:5432.`]
      : []),
    ...(isTestStore(value)
      ? []
      : [`${FILE}: Put "test" in the database name of ${name}.`]),
  ];
}

function problemsIn(name: string, value: string) {
  const isLoose =
    name !== "LISTEN_HOST" && LOOSE_NAME.test(name) && !value.includes("://");
  if (
    isLoose ||
    LOOSE_VALUE.test(decoded(value)) ||
    DATABASE_FILE.test(value)
  ) {
    return [
      `${FILE}: Leave out ${name}, and write the whole address in one setting: DATABASE_URL = postgres://127.0.0.1:5432/test. Only LISTEN_HOST may name a computer by itself.`,
    ];
  }
  return addressProblems(name, value);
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
    ports: [
      ...new Set(
        settings
          .filter(([, value]) => !isWeb(value))
          .flatMap(([, value]) => computersIn(value).map(({ port }) => port)),
      ),
    ],
    env: {
      ...Object.fromEntries([...settings, ...system]),
      NODE_ENV: "test",
      JIGO_TEST: "1",
    },
  };
}
