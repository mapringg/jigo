import assert from "node:assert/strict";
import { once } from "node:events";
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address !== null && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

async function closeServer(server) {
  await new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve(undefined);
    });
  });
}

async function loadPackage(dir, specifier) {
  const req = createRequire(join(dir, "package.json"));
  return import(pathToFileURL(req.resolve(specifier)).href);
}

async function resolveModules(dir, provided = {}) {
  const next = provided.next ?? (await loadPackage(dir, "next")).default;
  const chromium = provided.chromium ?? (await loadPackage(dir, "playwright")).chromium;
  const instant = provided.instant ?? (await loadPackage(dir, "@next/playwright")).instant;
  return { next, chromium, instant };
}

function createGate() {
  let token = 0;
  let release = Promise.withResolvers();
  let requested = Promise.withResolvers();
  let reads = [];
  return {
    get token() {
      return token;
    },
    get reads() {
      return reads;
    },
    get requested() {
      return requested.promise;
    },
    get releasePromise() {
      return release.promise;
    },
    record(path, requestToken) {
      if (requestToken !== token) return false;
      reads.push(path);
      requested.resolve(undefined);
      return true;
    },
    release() {
      release.resolve(undefined);
    },
    reset() {
      token += 1;
      release.resolve(undefined);
      release = Promise.withResolvers();
      requested = Promise.withResolvers();
      reads = [];
    },
  };
}

function resolveLocator(page, target) {
  if (typeof target === "function") return target(page);
  return page.locator(target).first();
}

function isIdlePrefetch(request, destination) {
  const requestUrl = request.url();
  if (requestUrl !== destination && !requestUrl.startsWith(`${destination}?`)) return false;
  return request.headers()["next-router-prefetch"] !== undefined;
}

function writeApiResponse(res, result) {
  res.statusCode = result.status ?? 200;
  const headers = result.headers ?? {};
  let hasContentType = false;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "content-type") hasContentType = true;
    res.setHeader(key, value);
  }
  if (!hasContentType) res.setHeader("content-type", "application/json");
  const { body } = result;
  if (body === undefined) {
    res.end("{}");
    return;
  }
  if (typeof body === "string" || Buffer.isBuffer(body)) {
    res.end(body);
    return;
  }
  res.end(JSON.stringify(body));
}

async function startApiServer(api, gate, currentRoute) {
  const server = createServer((req, res) => {
    const requestToken = gate.token;
    const requestUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const path = requestUrl.pathname;
    const hold = (response = {}) => ({ ...response, held: true });
    Promise.resolve(api.handle(req, { url: requestUrl, path, hold, route: currentRoute.name }))
      .then((result = {}) => {
        const send = () => writeApiResponse(res, result);
        if (result.held && gate.record(path, requestToken)) {
          void gate.releasePromise.then(send);
        } else send();
      })
      .catch((error) => {
        res.statusCode = 500;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ error: String(error) }));
      });
  });
  const url = await listen(server);
  return { server, url };
}

async function verifyRoute(browser, url, route, { instant, cookies, gate, hasApi, timeoutMs }) {
  gate.reset();
  const context = await browser.newContext();
  try {
    if (cookies.length > 0) {
      await context.addCookies(
        cookies.map((cookie) => {
          if (cookie.domain) return cookie;
          const { path: _path, ...rest } = cookie;
          return { ...rest, url };
        }),
      );
    }
    const page = await context.newPage();
    page.setDefaultTimeout(route.timeoutMs ?? timeoutMs);
    await page.route("**/*", async (intercept) =>
      new URL(intercept.request().url()).origin === url ? intercept.continue() : intercept.abort(),
    );

    const destination = `${url}${route.to}`;
    const checkPrefetch = route.prefetch ?? true;
    if (checkPrefetch) {
      const prefetch = page.waitForEvent("requestfinished", (request) => isIdlePrefetch(request, destination));
      await Promise.race([Promise.all([page.goto(`${url}${route.from}`), prefetch]), gate.requested]);
    } else {
      await Promise.race([page.goto(`${url}${route.from}`), gate.requested]);
    }
    assert.deepEqual(gate.reads, [], `Idle ${route.name} link fetched detail data`);

    const link = resolveLocator(page, route.link ?? `a[href="${route.to}"]`);
    await link.waitFor();

    const doc = await page.evaluateHandle(() => document);
    const skeleton = resolveLocator(page, route.skeleton);
    const content = resolveLocator(page, route.content);

    await instant(page, async () => {
      assert.deepEqual(gate.reads, [], `${route.name} fetched detail data before navigation`);
      await link.click();
      await page.waitForURL(destination);
      await skeleton.waitFor();
      assert.equal(await content.isVisible(), false, `${route.name} rendered final content during instant transition`);
    });

    const expectHeldReads = route.expectHeldReads ?? hasApi;
    if (expectHeldReads) {
      await Promise.race([gate.requested, content.waitFor()]);
      assert.ok(gate.reads.length > 0, `${route.name} never requested held detail data`);
      assert.ok(await skeleton.isVisible(), `${route.name} skeleton disappeared before held data arrived`);
      gate.release();
    }

    await content.waitFor();
    if (route.afterRelease) await route.afterRelease(page);
    assert.equal(await skeleton.isVisible(), false, `${route.name} skeleton stayed visible after content loaded`);
    let sameDocument = false;
    try {
      sameDocument = await doc.evaluate((before) => before === document);
    } catch {
      sameDocument = false;
    }
    assert.ok(sameDocument, `${route.name} triggered a full document reload`);
  } finally {
    gate.release();
    await context.close();
  }
}

function report(line) {
  const file = process.env.JIGO_NAVIGATION_REPORT;
  if (file) appendFileSync(file, `${line}\n`);
}

export async function runNavigationTest(options) {
  const crashes = [];
  const handlers = process.listeners("uncaughtException");
  report("started");
  try {
    const result = await runRoutes(options, (error) => crashes.push(error));
    if (crashes.length > 0) throw new Error("The navigation test crashed", { cause: crashes[0] });
    report("passed");
    return result;
  } catch (error) {
    process.exitCode = 1;
    throw error;
  } finally {
    for (const handler of process.listeners("uncaughtException"))
      if (!handlers.includes(handler)) process.off("uncaughtException", handler);
  }
}

async function runRoutes(options, onCrash) {
  const {
    dir = process.cwd(),
    modules,
    cookies = [],
    api,
    routes,
    timeoutMs = 10_000,
    beforeStart,
    log = (line) => process.stdout.write(`${line}\n`),
  } = options;
  assert.ok(Array.isArray(routes) && routes.length > 0, "runNavigationTest requires at least one route");

  const started = performance.now();
  const { next, chromium, instant } = await resolveModules(dir, modules);
  const gate = createGate();
  const currentRoute = { name: "" };

  let apiServer;
  let apiUrl;
  let previousEnv;
  const envVar = api?.envVar ?? "API_URL";

  let app;
  let webServer;
  let browser;

  try {
    if (api) {
      ({ server: apiServer, url: apiUrl } = await startApiServer(api, gate, currentRoute));
      previousEnv = process.env[envVar];
      process.env[envVar] = apiUrl;
    }

    if (beforeStart) await beforeStart({ apiUrl });

    app = next({ dev: false, dir });
    await app.prepare();
    process.on("uncaughtException", onCrash);
    const handle = app.getRequestHandler();
    webServer = createServer((req, res) => {
      void handle(req, res);
    });
    const url = await listen(webServer);

    browser = await chromium.launch();
    const startupMs = Math.round(performance.now() - started);
    log(`startup ${startupMs}ms`);

    const routeResults = [];
    for (const route of routes) {
      const routeStart = performance.now();
      currentRoute.name = route.name;
      await verifyRoute(browser, url, route, {
        instant,
        cookies,
        gate,
        hasApi: Boolean(api),
        timeoutMs,
      });
      const durationMs = Math.round(performance.now() - routeStart);
      routeResults.push({ name: route.name, durationMs });
      log(`${route.name} navigation passed in ${Math.round(performance.now() - started)}ms including startup`);
    }

    return {
      startupMs,
      totalMs: Math.round(performance.now() - started),
      routes: routeResults,
    };
  } finally {
    gate.release();
    if (browser) await browser.close();
    if (webServer) await closeServer(webServer);
    if (app) await app.close();
    if (apiServer) await closeServer(apiServer);
    if (api) {
      if (previousEnv === undefined) delete process.env[envVar];
      else process.env[envVar] = previousEnv;
    }
  }
}
