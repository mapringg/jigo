import { exportOf, HOST, setting } from "./local-server.ts";
import { isObject, messageOf } from "./values.ts";

export type Answer = (
  request: Request,
  params: Readonly<Record<string, string>>,
) => Promise<Response> | Response;

export type Answers = Readonly<Record<string, Answer>>;

const HEALTH = "/__fake/health";
const ROUTE = /^(?<method>[A-Z]+) (?<pathname>\/\S*)$/u;

const isAnswer = (value: unknown): value is Answer =>
  typeof value === "function";

function routeOf([name, answer]: readonly [string, unknown]) {
  const { method, pathname: written } = ROUTE.exec(name)?.groups ?? {};
  const pathname = written?.replaceAll(/(?<=[\w)]):/gu, String.raw`\:`);
  if (
    method === undefined ||
    pathname === undefined ||
    /\?\w*=/u.test(pathname) ||
    !isAnswer(answer)
  ) {
    throw new Error(
      `Write each answer as "POST /path/:id": (request, { id }) => Response. This one is not: ${name}.`,
    );
  }
  return { name, method, pattern: new URLPattern({ pathname }), answer };
}

const paramsOf = (groups: Readonly<Record<string, string | undefined>>) =>
  Object.fromEntries(
    Object.entries(groups).flatMap(([name, value]) =>
      value === undefined ? [] : [[name, decodeURIComponent(value)] as const],
    ),
  );

export async function serveFake(file: string) {
  const answers = await exportOf(file, "answers");
  if (!isObject(answers)) {
    throw new TypeError(`${file} must export const answers = { ... }.`);
  }
  const routes = Object.entries(answers).map((entry) => routeOf(entry));

  async function answerTo(request: Request): Promise<Response> {
    const { method, url } = request;
    const { pathname } = new URL(url);
    if (pathname === HEALTH) {
      return Response.json({ status: "ok" });
    }
    for (const { name, method: wanted, pattern, answer } of routes) {
      const found = wanted === method ? pattern.exec(url) : null;
      if (found !== null) {
        const given: unknown = await answer(
          request,
          paramsOf(found.pathname.groups),
        );
        if (!(given instanceof Response)) {
          throw new TypeError(`The answer to ${name} is not a Response.`);
        }
        return given;
      }
    }
    console.log(`No answer for ${method} ${pathname}`);
    const error = `This fake has no answer for ${method} ${pathname}.`;
    return Response.json({ error }, { status: 501 });
  }

  return Bun.serve({
    hostname: HOST,
    port: Number(setting("PORT")),
    development: false,
    idleTimeout: 255,
    fetch: answerTo,
    error: (error) => {
      console.error(error);
      return Response.json({ error: messageOf(error) }, { status: 500 });
    },
  });
}
