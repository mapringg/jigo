import http from "node:http";
import type {
  IncomingHttpHeaders,
  IncomingMessage,
  OutgoingHttpHeaders,
  ServerResponse,
} from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";
import { buffer } from "node:stream/consumers";

import { exportOf, HOST, setting } from "./local-server.ts";
import { isObject, messageOf } from "./values.ts";

export type Session = {
  readonly cookies?: Readonly<Record<string, string>>;
  readonly token?: string;
};

export type SignedIn = {
  readonly signIn: (origin: string) => Promise<Session>;
  readonly signOut?: string;
};

type Current = {
  readonly cookies: Map<string, string>;
  readonly token: string | undefined;
};

const HEALTH = "/__proxy/health";
const OWN_SESSION = "/__proxy/sign-in";
const SIGN_IN_PAGE = /\/(?:sign-?in|log-?in)(?:[/?#]|$)/iu;
const ROUTE = /^[A-Z]+ \/\S*$/u;

const isSignedIn = (value: unknown): value is SignedIn =>
  isObject(value) &&
  typeof value.signIn === "function" &&
  (value.signOut === undefined ||
    (typeof value.signOut === "string" && ROUTE.test(value.signOut)));

const pairOf = (text: string) => {
  const [pair = ""] = text.split(";");
  const split = pair.indexOf("=");
  return [pair.slice(0, split).trim(), pair.slice(split + 1)] as const;
};

function cookieHeader(given: string | undefined, { cookies }: Current) {
  const kept = (given ?? "")
    .split(/;\s*/u)
    .filter((part) => part !== "" && !cookies.has(pairOf(part)[0]));
  return [...kept, ...[...cookies].map((pair) => pair.join("="))].join("; ");
}

const cookieOf = ([name, value]: readonly [string, string]) =>
  `${name}=${value}; Path=/; HttpOnly; SameSite=Lax${name.startsWith("__") ? "; Secure" : ""}`;

const isSignedOut = ({ statusCode = 0, headers }: IncomingMessage) =>
  statusCode === 401 ||
  (statusCode >= 300 &&
    statusCode < 400 &&
    SIGN_IN_PAGE.test(headers.location ?? ""));

function refuse(response: ServerResponse) {
  response
    .writeHead(403, { "content-type": "text/plain" })
    .end(
      `This address keeps everyone signed in, so it stopped the sign-out. Open ${OWN_SESSION} for a session that a test may end.`,
    );
}

export async function serveSignedIn(file: string) {
  const own = await exportOf(file, "signedIn");
  if (!isSignedIn(own)) {
    throw new TypeError(
      `${file} must export const signedIn = { signIn, signOut: "POST /path" }.`,
    );
  }
  const { signIn, signOut } = own;
  const { origin: target, port, host } = new URL(setting("TARGET"));

  async function start(): Promise<Current> {
    const { cookies = {}, token } = await signIn(target);
    const given = new Map(
      Object.entries(cookies).filter(([, value]) => value !== ""),
    );
    if (given.size === 0 && (token === undefined || token === "")) {
      throw new Error("The sign-in gave no session.");
    }
    return { cookies: given, token };
  }

  const sessions: Promise<Current>[] = [];
  const ended = new WeakSet<Current>();
  async function current(): Promise<Current> {
    sessions[0] ??= start();
    const [asked] = sessions;
    try {
      const session = await asked;
      if (!ended.has(session)) {
        return session;
      }
    } catch (error) {
      if (sessions[0] === asked) {
        sessions.length = 0;
      }
      throw error;
    }
    if (sessions[0] === asked) {
      sessions.length = 0;
    }
    return current();
  }

  function headersFor(headers: IncomingHttpHeaders, used: Current) {
    const front = `http://${headers.host}`;
    const toTarget = (address: string | undefined) =>
      address === front || address?.startsWith(`${front}/`) === true
        ? target + address.slice(front.length)
        : address;
    const sent: OutgoingHttpHeaders = {
      ...headers,
      host,
      "x-forwarded-host": host,
    };
    for (const name of ["origin", "referer"] as const) {
      const address = toTarget(headers[name]);
      if (address !== undefined) {
        sent[name] = address;
      }
    }
    if (used.cookies.size > 0) {
      sent.cookie = cookieHeader(headers.cookie, used);
    }
    if (used.token !== undefined) {
      sent.authorization = `Bearer ${used.token}`;
    }
    return sent;
  }

  async function ask(request: IncomingMessage, body: Buffer, used: Current) {
    const { promise, resolve, reject } =
      Promise.withResolvers<IncomingMessage>();
    const { method, url } = request;
    const headers = headersFor(request.headers, used);
    const upstream = http.request(
      { host: HOST, port, method, path: url, headers },
      resolve,
    );
    upstream.on("error", reject);
    upstream.end(body);
    return { upstream, answer: await promise };
  }

  function answerHeaders(
    { headers }: IncomingMessage,
    front: string,
    used: Current,
  ) {
    const { location, "set-cookie": setCookie = [], ...rest } = headers;
    const passed = setCookie.filter((cookie) => {
      const [name, value] = pairOf(cookie);
      if (!used.cookies.has(name)) {
        return true;
      }
      if (value !== "") {
        used.cookies.set(name, value);
      }
      return false;
    });
    const sent: OutgoingHttpHeaders = { ...rest };
    if (passed.length > 0) {
      sent["set-cookie"] = passed;
    }
    if (location !== undefined) {
      const { origin } = new URL(location, target);
      sent.location =
        origin === target || origin === target.replace("localhost", HOST)
          ? location.replace(origin, front)
          : location;
    }
    return sent;
  }

  async function forward(request: IncomingMessage, response: ServerResponse) {
    const body = await buffer(request);
    let used = await current();
    let asked = await ask(request, body, used);
    if (isSignedOut(asked.answer)) {
      asked.answer.resume();
      ended.add(used);
      used = await current();
      asked = await ask(request, body, used);
    }
    const { upstream, answer } = asked;
    response.on("close", () => upstream.destroy());
    response.writeHead(
      answer.statusCode ?? 502,
      answerHeaders(answer, `http://${request.headers.host}`, used),
    );
    answer.pipe(response);
  }

  async function health(response: ServerResponse) {
    try {
      await current();
      response.writeHead(200).end("ok");
    } catch (error) {
      console.error(error);
      response.writeHead(503).end(messageOf(error));
    }
  }

  async function giveOwnSession(response: ServerResponse) {
    const { cookies } = await start();
    if (cookies.size === 0) {
      response
        .writeHead(404, { "content-type": "text/plain" })
        .end(`The sign-in gives no cookies. Sign in at ${target} instead.`);
      return;
    }
    response
      .writeHead(302, {
        location: target,
        "set-cookie": [...cookies].map((pair) => cookieOf(pair)),
      })
      .end();
  }

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const { method, url = "/" } = request;
    const { pathname } = new URL(url, target);
    if (pathname === HEALTH) {
      await health(response);
      return;
    }
    if (`${method} ${pathname.replace(/(?<=.)\/+$/u, "")}` === signOut) {
      refuse(response);
      return;
    }
    try {
      await (`${method} ${pathname}` === `GET ${OWN_SESSION}`
        ? giveOwnSession(response)
        : forward(request, response));
    } catch (error) {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      response
        .writeHead(502, { "content-type": "text/plain" })
        .end(`The signed-in address got no answer: ${messageOf(error)}`);
    }
  }

  async function connect(
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ) {
    const headers = headersFor(request.headers, await current());
    const upstream = net.connect(Number(port), HOST, () => {
      const lines = Object.entries(headers).flatMap(([name, value]) =>
        [value ?? []].flat().map((item) => `${name}: ${item}`),
      );
      upstream.write(
        [`${request.method} ${request.url} HTTP/1.1`, ...lines, "", ""].join(
          "\r\n",
        ),
      );
      upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("close", () => upstream.destroy());
  }

  const server = http.createServer((request, response) => {
    void handle(request, response);
  });
  server.on("upgrade", (request: IncomingMessage, socket: Duplex, head) => {
    socket.on("error", () => socket.destroy());
    connect(request, socket, head).catch(() => socket.destroy());
  });
  server.listen(Number(setting("PORT")), HOST);
  return server;
}
