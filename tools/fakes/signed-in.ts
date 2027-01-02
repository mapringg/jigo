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
import { pipeline } from "node:stream/promises";

import { OWN_SESSION } from "../launcher/programs.ts";
import { isObject, messageOf } from "../values.ts";
import { exportOf, HOST, hostOf, setting } from "./local-server.ts";

type Cookies = Readonly<Record<string, string>>;

export type Session =
  | { readonly cookies: Cookies; readonly token?: string }
  | { readonly token: string; readonly cookies?: Cookies };

export type SignedIn = {
  readonly signIn: (origin: string) => Promise<Session>;
  readonly signOut?: string;
};

type Current = {
  readonly appHost: string;
  readonly cookies: Map<string, string>;
  readonly token: string | undefined;
};

const LOCAL = new Set(["localhost", HOST, "[::1]"]);
const READS = new Set(["GET", "HEAD"]);
const GONE = "The browser left.";
const HEALTH = "/__proxy/health";
const NEW_SESSION = "/__proxy/new-session";
const SIGN_IN_PAGE = /\/(?:sign-?in|log-?in)(?:\/|$)/iu;
const ROUTE = /^[A-Z]+ \/[!-~]*$/u;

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

function isSentToSignIn(status: number, location = "", asked = "") {
  if (status < 300 || status >= 400 || !URL.canParse(location, asked)) {
    return false;
  }
  const page = new URL(location, asked);
  const app = new URL(asked);
  return (
    LOCAL.has(page.hostname) &&
    [app.port, setting("PORT")].includes(page.port) &&
    SIGN_IN_PAGE.test(page.pathname) &&
    !SIGN_IN_PAGE.test(app.pathname)
  );
}

function answerIn(first: Buffer) {
  const [head = ""] = first.toString("latin1").split("\r\n\r\n");
  const status = Number(
    /^HTTP\/1\.\d (?<status>\d{3})/u.exec(head)?.groups?.status,
  );
  const location = /^location: *(?<location>.*)$/imu.exec(head)?.groups
    ?.location;
  return { status, location: location?.trim() };
}

const plainPath = (pathname: string) =>
  pathname
    .replaceAll(/%[0-7][\da-f]/giu, (letter) => decodeURIComponent(letter))
    .replaceAll(/\/{2,}/gu, "/")
    .replace(/(?<=.)[/ ]+$/u, "");

function addressIn(url: string, target: string) {
  const address = url.startsWith("/") ? target + url : url;
  return URL.canParse(address) ? new URL(address) : undefined;
}

function isSignOut(signOut: string, method = "GET", pathname = "/") {
  const [named, route = ""] = signOut.split(" ");
  const address = plainPath(route).toLowerCase();
  return (
    plainPath(pathname).toLowerCase() === address &&
    (named === method || named !== "DELETE")
  );
}

const REFUSAL = `This address keeps everyone signed in, so it stopped the sign-out. Open ${OWN_SESSION} for a session that a test may end.`;

function refuse(response: ServerResponse) {
  response.writeHead(403, { "content-type": "text/plain" }).end(REFUSAL);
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
    for (const [name, value] of given) {
      http.validateHeaderValue(`cookie ${name}`, value);
    }
    return { cookies: given, token, appHost: await hostOf(Number(port)) };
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

  async function ask(
    request: IncomingMessage,
    { body, closed }: { body: Buffer; closed: AbortSignal },
    used: Current,
  ) {
    const { promise, resolve, reject } =
      Promise.withResolvers<IncomingMessage>();
    if (closed.aborted) {
      throw new Error(GONE);
    }
    const { method, url } = request;
    const headers = headersFor(request.headers, used);
    const upstream = http.request(
      { host: used.appHost, port, method, path: url, headers },
      resolve,
    );
    upstream.on("error", reject);
    const stop = () => {
      upstream.destroy();
      reject(new Error(GONE));
    };
    closed.addEventListener("abort", stop, { once: true });
    upstream.end(body);
    return promise;
  }

  function locationFor(location: string, front: string) {
    if (!/^(?:[a-z][a-z\d+.-]*:)?\/\//iu.test(location)) {
      return location;
    }
    const { origin, pathname, search, hash } = new URL(location, target);
    return origin === target || origin === target.replace("localhost", HOST)
      ? front + pathname + search + hash
      : location;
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
      sent.location = locationFor(location, front);
    }
    return sent;
  }

  async function forward(request: IncomingMessage, response: ServerResponse) {
    const browser = new AbortController();
    response.on("close", () => browser.abort());
    const sent = { body: await buffer(request), closed: browser.signal };
    let used = await current();
    let answer = await ask(request, sent, used);
    const { statusCode = 0, headers } = answer;
    const asked = addressIn(request.url ?? "/", target)?.href;
    const isSent = isSentToSignIn(statusCode, headers.location, asked);
    if (isSent) {
      ended.add(used);
    }
    if (statusCode === 401 || (isSent && READS.has(request.method ?? ""))) {
      answer.resume();
      ended.add(used);
      used = await current();
      answer = await ask(request, sent, used);
    }
    response.writeHead(
      answer.statusCode ?? 502,
      answerHeaders(answer, `http://${request.headers.host}`, used),
    );
    response.flushHeaders();
    await pipeline(answer, response);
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

  async function renew(response: ServerResponse) {
    ended.add(await current());
    await current();
    response
      .writeHead(200, { "content-type": "text/plain" })
      .end("The signed-in address has a new session.");
  }

  async function serve(
    route: string,
    request: IncomingMessage,
    response: ServerResponse,
  ) {
    if (route === `GET ${OWN_SESSION}`) {
      await giveOwnSession(response);
    } else if (
      route === `GET ${NEW_SESSION}` ||
      route === `POST ${NEW_SESSION}`
    ) {
      await renew(response);
    } else {
      await forward(request, response);
    }
  }

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const { method, url = "/" } = request;
    const address = addressIn(url, target);
    if (address === undefined) {
      response
        .writeHead(400, { "content-type": "text/plain" })
        .end("This is not an address.");
      return;
    }
    const pathname = plainPath(address.pathname);
    if (pathname === HEALTH) {
      await health(response);
      return;
    }
    if (signOut !== undefined && isSignOut(signOut, method, pathname)) {
      refuse(response);
      return;
    }
    try {
      await serve(`${method} ${pathname}`, request, response);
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

  async function openSocket(
    request: IncomingMessage,
    used: Current,
    socket: Duplex,
  ) {
    const { promise, resolve, reject } = Promise.withResolvers<Buffer>();
    const headers = headersFor(request.headers, used);
    const lines = Object.entries(headers).flatMap(([name, value]) =>
      [value ?? []].flat().map((item) => `${name}: ${item}`),
    );
    const upstream = net.connect(Number(port), used.appHost, () => {
      upstream.write(
        [`${request.method} ${request.url} HTTP/1.1`, ...lines, "", ""].join(
          "\r\n",
        ),
      );
    });
    upstream.once("data", (first: Buffer) => {
      upstream.pause();
      resolve(first);
    });
    upstream.on("error", reject);
    upstream.on("close", () => reject(new Error("The app closed the socket.")));
    socket.on("close", () => upstream.destroy());
    return { upstream, first: await promise };
  }

  async function connect(
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ) {
    const used = await current();
    let opened = await openSocket(request, used, socket);
    const { status, location } = answerIn(opened.first);
    const asked = addressIn(request.url ?? "/", target)?.href;
    if (status === 401 || isSentToSignIn(status, location, asked)) {
      opened.upstream.destroy();
      ended.add(used);
      opened = await openSocket(request, await current(), socket);
    }
    const { upstream, first } = opened;
    socket.write(first);
    upstream.write(head);
    await Promise.all([pipeline(upstream, socket), pipeline(socket, upstream)]);
  }

  const server = http.createServer((request, response) => {
    void handle(request, response);
  });
  server.on("upgrade", (request: IncomingMessage, socket: Duplex, head) => {
    socket.on("error", () => socket.destroy());
    const { method, url = "/" } = request;
    const pathname = addressIn(url, target)?.pathname;
    if (signOut !== undefined && isSignOut(signOut, method, pathname)) {
      socket.end(
        `HTTP/1.1 403 Forbidden\r\nconnection: close\r\ncontent-type: text/plain\r\n\r\n${REFUSAL}`,
      );
      return;
    }
    connect(request, socket, head).catch(() => socket.destroy());
  });
  server.listen(Number(setting("PORT")), HOST);
  return server;
}
