import { addressOf, partsOf } from "./app-copies.ts";
import { OWN_SESSION } from "./app-programs.ts";
import type { Program } from "./app-programs.ts";
import type { AppRun } from "./app-state.ts";

type Named = { readonly name: string; readonly service: Program };

export const SETTINGS =
  "A service gets only basic settings of your shell, such as PATH. Name others in its env or inherit.";
export const LEFT = "Something is left. Run down again.";
export const NOT_ANOTHER_WAY =
  "Repair the cause, or report it as blocked. Start no app or server in another way.";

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
          `This is a build of ${built.join(", ")}. After an edit, run down, then up.`,
        ]
      : []),
  ];
}
