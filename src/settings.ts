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

/** This machine. No name at all also means here, as in postgres:///test. */
const HERE = /^(?:localhost|127(?:\.\d+){3}|0\.0\.0\.0|\[?::1\]?|)$/iu;
/** Names that never lead anywhere, for a website that a test fakes. */
const FAKE = /\.(?:test|invalid|example)$/iu;

/** Database clients read these by themselves, and prefer them to an address. */
const CLIENT =
  /^(?:pg(?:host|port|user|pass|database|service|ssl|options)|postgres_|mysql_|mariadb_)/iu;

/** The computers in an address: both in mongodb://one:1,two:2/test. */
function hostsIn(address: string) {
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
    (!isAddress && CLIENT.test(name)) ||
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
  const away = hostsIn(isAddress ? value : `://${value}`).filter(
    (host) => !HERE.test(host) && !(isWeb && FAKE.test(host)),
  );
  if (away.length > 0) {
    return [
      `${FILE}: ${name} names ${away.join(", ")}. Tests use only this machine: write 127.0.0.1, or for a faked website a name that ends in .test.`,
    ];
  }
  // A tunnel to production also listens on this machine.
  return /^(?:postgres|mysql|mariadb|mongodb)[^/]*:\/\/[^/]*(?!\/[^?#]*test)(?:\/|$)/iu.test(
    value,
  )
    ? [`${FILE}: Put "test" in the database name of ${name}.`]
    : [];
}

/** The project's test settings, and what is wrong with them. */
export async function readSettings() {
  const file = Bun.file(FILE);
  const isHere = await file.exists();
  const read: unknown = isHere ? await file.json() : {};
  const settings = Object.entries(read ?? {}).map(
    ([name, value]: [string, unknown]) => [name, String(value)] as const,
  );
  const system = SYSTEM.flatMap((name) => {
    const value = process.env[name];
    return value === undefined ? [] : [[name, value] as const];
  });
  return {
    problems: isHere
      ? settings.flatMap(([name, value]) =>
          value
            .split(/,\s*(?=[\w+]+:\/\/)/u)
            .flatMap((address) => problemsIn(name, address)),
        )
      : [
          `There is no ${FILE} here. Run jigo test from the root of the project. If the tests there need no settings, write {} in that file.`,
        ],
    env: {
      ...Object.fromEntries([...settings, ...system]),
      NODE_ENV: "test",
      JIGO_TEST: "1",
      // Also for a Bun program that a test starts.
      BUN_OPTIONS: "--no-env-file",
    },
  };
}
