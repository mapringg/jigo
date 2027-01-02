const FILE = "jigo.json";
const EXAMPLE =
  '{ "test": { "DATABASE_URL": "postgres://127.0.0.1:5432/test" } }';

const VISIBLE_IN_TESTS = [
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

const THIS_MACHINE = /^(?:localhost|127(?:\.\d+){3}|0\.0\.0\.0|\[?::1\]?|)$/iu;
const FAKED_WEBSITE = /\.(?:test|invalid|example)$/iu;

const READ_BY_DATABASE_CLIENTS =
  /^(?:pg(?:host|port|user|pass|database|service|ssl|options)|postgres_|mysql_|mariadb_)/iu;

function computersIn(address: string) {
  const [, rest = ""] = address.split("://");
  const [computers = ""] = rest.split(/[/?#]/u);
  return computers
    .slice(computers.lastIndexOf("@") + 1)
    .split(",")
    .map((computer) => computer.replace(/(?<!:):\d*$/u, ""));
}

function problemsIn(name: string, value: string) {
  const isAddress = value.includes("://");
  const isWeb = /^(?:https?|wss?):/iu.test(value);
  if (
    (!isAddress && READ_BY_DATABASE_CLIENTS.test(name)) ||
    (!isWeb &&
      /(?:^|[?&;\s])(?:host|hostaddr|server|dbname|database)=/iu.test(value))
  ) {
    return [
      `${FILE}: Replace ${name} with one address, such as DATABASE_URL = postgres://127.0.0.1:5432/test, without a separate host or database name.`,
    ];
  }
  if (
    !isAddress &&
    !/(?:host|hostname|hostaddr|endpoint|server)$/iu.test(name)
  ) {
    return [];
  }
  const away = computersIn(isAddress ? value : `://${value}`).filter(
    (host) => !THIS_MACHINE.test(host) && !(isWeb && FAKED_WEBSITE.test(host)),
  );
  if (away.length > 0) {
    return [
      `${FILE}: ${name} names ${away.join(", ")}. Tests use only this machine: write 127.0.0.1, or for a faked website a name that ends in .test.`,
    ];
  }
  return /^(?:postgres|mysql|mariadb|mongodb)[^/]*:\/\/[^/]*(?!\/[^?#]*test)(?:\/|$)/iu.test(
    value,
  )
    ? [`${FILE}: Put "test" in the database name of ${name}.`]
    : [];
}

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

async function readFile() {
  const file = Bun.file(FILE);
  if (!(await file.exists())) {
    return {
      problems: [
        `There is no ${FILE} here. Run jigo test from the root of the project. If the tests there need no settings, write { "test": {} } in that file.`,
      ],
      given: {},
    };
  }
  const read: unknown = await file.json().catch(() => undefined);
  const { test, ...others } = { test: undefined, ...(isObject(read) && read) };
  const isRight = isObject(test) && Object.keys(others).length === 0;
  return {
    problems: isRight
      ? []
      : [
          `${FILE}: Write valid JSON, with the settings of the tests in one part, test, and nothing beside it: ${EXAMPLE}.`,
        ],
    given: isObject(test) ? test : {},
  };
}

export async function readSettings() {
  const { problems, given } = await readFile();
  const settings = Object.entries(given).map(
    ([name, value]: [string, unknown]) => [name, String(value)] as const,
  );
  const system = VISIBLE_IN_TESTS.flatMap((name) => {
    const value = process.env[name];
    return value === undefined ? [] : [[name, value] as const];
  });
  return {
    problems: [
      ...problems,
      ...settings.flatMap(([name, value]) =>
        value
          .split(/,\s*(?=[\w+]+:\/\/)/u)
          .flatMap((address) => problemsIn(name, address)),
      ),
    ],
    env: {
      ...Object.fromEntries([...settings, ...system]),
      NODE_ENV: "test",
      JIGO_TEST: "1",
      BUN_OPTIONS: "--no-env-file",
    },
  };
}
