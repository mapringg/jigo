import { spawnSync } from "node:child_process";

import { addressOf, partsOf } from "./copies.ts";
import { OWN_SESSION } from "./programs.ts";
import type { Program } from "./programs.ts";
import type { AppRun } from "./state.ts";

type Named = { readonly name: string; readonly service: Program };

export const SETTINGS =
  "A service gets only basic settings of your shell, such as PATH. Name others in its env or inherit.";
export const LEFT = "Something is left. Run down.";
export const AT_THE_END = "Run down when you finish.";
export const NOT_ANOTHER_WAY =
  "Repair the cause, or report it as blocked. Start no app or server in another way.";

const ONLY_THIS_COMPUTER =
  "--no-proxy-server,--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE localhost,EXCLUDE *.localhost,EXCLUDE 127.0.0.1,EXCLUDE ::1";

function refusesChromeSandbox() {
  const { status } = spawnSync("unshare", [
    "--user",
    "--map-root-user",
    "true",
  ]);
  return process.platform === "linux" && status !== null && status !== 0;
}

export function browserNote(
  session: string,
  { signedIn, ...others }: Readonly<Record<string, string>>,
) {
  const all = Object.values(others);
  const address = signedIn ?? (all.length > 1 ? "ADDRESS" : all[0]);
  const choice =
    address === "ADDRESS" ? " Take the page's ADDRESS from origins." : "";
  const args = `${refusesChromeSandbox() ? "--no-sandbox," : ""}${ONLY_THIS_COMPUTER}`;
  return address === undefined
    ? []
    : [
        `To use a page, run \`mise exec -- agent-browser --session ${session} --args '${args}' open ${address}\`.${choice} Its pages load nothing from another computer, but WebRTC is not blocked. The next commands need only --session ${session}.`,
      ];
}

export function hintsOf(run: AppRun, programs: readonly Named[]) {
  const own = programs.filter(
    ({ name, service }) =>
      service.signedIn !== undefined && partsOf(name).copy === 1,
  );
  const built = run.names.filter((name) => `${name} build` in run.services);
  return [
    ...own.map(
      ({ name }) =>
        `${name} stays signed in. For a session that you may end, open ${addressOf(run.ports[name])}${OWN_SESSION}.`,
    ),
    ...(built.length > 0
      ? [
          `This is a build of ${built.join(", ")}. After an edit, run down, then up. While you write, up --dev follows the edits of each service with a dev command.`,
        ]
      : []),
  ];
}
