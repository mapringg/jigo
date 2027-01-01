import path from "node:path";

const saved: string[] = [];

const SCRIPTS: Record<string, string> = {
  "/keeper.js": `
    addEventListener("activate", (event) => event.waitUntil(clients.claim()));
    addEventListener("message", ({ source }) =>
      fetch("https://keeper.invalid/a").catch(() => source.postMessage("stopped")));`,
  "/shared.js": `
    onconnect = ({ ports: [port] }) =>
      fetch("https://shared.invalid/a").catch(() => port.postMessage("stopped"));`,
  "/helper.js": `
    fetch("https://helper.invalid/a").catch(() => postMessage("stopped"));`,
};

const WAYS = `<!doctype html>
<title>Ways out</title>
<link rel="preconnect" href="https://early.invalid" />
<p role="status"></p>
<script>
  const say = (text) => {
    document.querySelector("[role=status]").textContent = text;
  };
  const stopped = () => say("stopped");
  const put = (tag, how) => document.body.append(Object.assign(document.createElement(tag), how));
  const WAYS = {
    partner: () => fetch("https://partner.invalid/partner/user").then(async (answer) => say(answer.status + " " + new Uint8Array(await answer.arrayBuffer()).join()), stopped),
    ask: () => fetch("https://ask.invalid/a?who=nok").then(async (answer) => say(await answer.text()), stopped),
    picture: () => put("img", { src: "https://picture.invalid/a.png", onerror: stopped }),
    number: () => put("img", { src: "http://192.0.2.1/a.png", onerror: stopped }),
    script: () => put("script", { src: "https://script.invalid/a.js", onerror: stopped }),
    frame: () => put("iframe", { src: "https://frame.invalid/a", onload: stopped }),
    font: () => new FontFace("far", "url(https://font.invalid/a.woff2)").load().catch(stopped),
    write: () => fetch("https://write.invalid/a", { method: "POST", mode: "no-cors" }).catch(stopped),
    socket: () => { Object.assign(new WebSocket("wss://socket.invalid/a"), { onerror: stopped, onclose: stopped }); },
    helper: () => { new Worker("/helper.js").onmessage = stopped; },
    shared: () => { new SharedWorker("/shared.js").port.onmessage = stopped; },
    nearby: () => fetch("http://[fe80::1]/a", { method: "POST", mode: "no-cors" }).catch(stopped),
    dotted: () => fetch("http://localhost.:" + location.port + "/orders", { method: "POST", mode: "no-cors" }).catch(stopped),
    cut: () => {
      const cut = new AbortController();
      fetch("https://cut.invalid/a", cut).catch(stopped);
      setTimeout(() => cut.abort(), 50);
    },
    leave: () => {
      addEventListener("pagehide", () => navigator.sendBeacon("https://leave.invalid/a", "x"));
      location.assign("/");
    },
    keeper: async () => {
      navigator.serviceWorker.onmessage = stopped;
      await navigator.serviceWorker.register("/keeper.js");
      (await navigator.serviceWorker.ready).active.postMessage("go");
    },
    call: () => say(typeof (window.RTCPeerConnection ?? window.webkitRTCPeerConnection)),
    names: async () => {
      const answer = await fetch("/names");
      say([navigator.userAgent, ...(await answer.json())].join("\\n"));
    },
    move: () => location.assign("https://move.invalid/a"),
    redirect: () => location.assign("/away"),
    tab: () => { open("https://tab.invalid/a"); },
  };
  for (const [name, onclick] of Object.entries(WAYS)) {
    put("button", { textContent: name, onclick });
  }
</script>`;

const FIELDS = `<!doctype html>
<html lang="en"><title>Fields</title>
<input type="search" aria-label="search">
<form>
  <input aria-label="name" autocomplete="name">
  <input aria-label="mail" type="email" autocomplete="email">
  <input aria-label="password" type="password" autocomplete="current-password">
  <textarea aria-label="note"></textarea>
</form></html>`;

const PAGES_OF_REACT: Record<string, string> = {
  late: `
import { createElement as draw, useState } from "react";
import { hydrateRoot } from "react-dom/client";

function Page() {
  const [name, setName] = useState("");
  const [said, setSaid] = useState("");
  return draw("main", null,
    draw("button", { onClick: () => setSaid("ordered " + name) }, "Order"),
    draw("input", { "aria-label": "Name", value: name, onChange: (event) => setName(event.target.value) }),
    draw("p", { role: "status" }, said));
}

setTimeout(() => hydrateRoot(document.querySelector("#root"), draw(Page)), 700);`,
  parts: `
import { Activity, createElement as draw, lazy, Suspense, useState } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";

function Ready() {
  const [name, setName] = useState("Ready");
  return draw("button", { onClick: () => setName("Pressed") }, name);
}

function Menu() {
  const [said, setSaid] = useState("");
  return draw("nav", null,
    draw("a", { href: "#menu", onClick: () => setSaid("opened") }, "Menu"),
    draw("p", { role: "status" }, said));
}

const Late = lazy(() => new Promise((done) => {
  if (location.pathname !== "/part-never") setTimeout(() => done({ default: location.pathname === "/text-late" ? () => "Late text" : Menu }), 700);
}));
const parts = [draw(Suspense, { key: "empty" }, null), draw(Ready, { key: "ready" }), draw(Late, { key: "late" })];
const root = document.querySelector("#root, #app");

if (location.pathname === "/root-text") {
  createRoot(root).render("Only text");
  setTimeout(() => root.append(document.createElement("div")));
} else if (location.pathname === "/root-anew") {
  createRoot(root).render(parts);
} else if (location.pathname === "/root-beside") {
  createRoot(document.querySelector("aside")).render("Widget");
  setTimeout(() => hydrateRoot(root, parts), 700);
} else if (root) {
  hydrateRoot(root, parts);
} else {
  hydrateRoot(document, draw("html", null,
    draw("head", null, draw("title", null, "Parts")),
    draw("body", null,
      draw("div", { dangerouslySetInnerHTML: { __html: "<button>Foreign</button>" } }),
      draw(location.pathname === "/activity-late" ? Activity : Suspense, null, parts))));
  document.querySelector("div").append(document.createElement("button"));
}`,
};

await Promise.all(
  Object.entries(PAGES_OF_REACT).map(async ([name, code]) => {
    const file = path.join(import.meta.dirname, `${name}.js`);
    const { outputs } = await Bun.build({
      entrypoints: [file],
      files: { [file]: code },
      define: { "process.env.NODE_ENV": '"production"' },
    });
    SCRIPTS[`/${name}.js`] = (await outputs[0]?.text()) ?? "";
  }),
);

const LATE = `<!doctype html>
<title>Late</title>
<div id="root"><main><button>Order</button><input aria-label="Name" value=""/><p role="status"></p></main></div>`;
const COPY = '<div hidden id="S:4"><!--$--><button>Copy</button><!--/$--></div>';
const PARTS =
  '<!--$--><!--/$--><button>Ready</button><nav><a href="#menu">Menu</a><p role="status"></p></nav>';
const START = '<script type="module" src="/parts.js"></script>';
const drawn = (parts: string, sign: string) =>
  `<!doctype html><html><head><title>Parts</title></head><body><div><button>Foreign</button></div>${parts}<script>self.${sign} = {}</script>${START}${COPY}</body></html>`;

const PAGES: Record<string, string> = {
  "/ways": WAYS,
  "/fields": FIELDS,
  "/late": `${LATE}<script type="module" src="/late.js"></script>`,
  "/part-late": drawn(`<!--$-->${PARTS}<!--/$-->`, "$_TSR"),
  "/part-never": drawn(`<!--$-->${PARTS}<!--/$-->`, "$_TSR"),
  "/text-late": drawn(
    "<!--$--><!--$--><!--/$--><button>Ready</button>Late text<!--/$-->",
    "$_TSR",
  ),
  "/activity-late": drawn(`<!--&-->${PARTS}<!--/&-->`, "__TSR_ROUTER__"),
  "/root-late": `<!doctype html><title>Root</title><div id="root"><link rel="preload" as="image" href="/image.svg">${PARTS}</div>${START}`,
  "/root-anew": `<!doctype html><title>Root</title><div id="root">${PARTS}</div>${START}`,
  "/root-beside": `<!doctype html><title>Root</title><aside></aside><div id="root">${PARTS}</div>${START}`,
  "/app-late": `<!doctype html><title>App</title><div id="app">${PARTS}</div><script>self.__TSR_ROUTER__ = {}</script>${START}`,
  "/root-text": `<!doctype html><title>Text</title><div id="root"></div>${START}`,
  "/never": `${LATE}<script type="module" src="/gone.js"></script>`,
  "/empty": '<!doctype html><title>Empty</title><div id="root"></div>',
};

const PAGE = `<!doctype html>
<title>Shop</title>
<style>
  aside { position: relative; top: 0; transition: top 600ms linear; }
  aside.open { top: 300px; }
  .late { margin-top: 200px; }
  body { animation: tint 5s linear infinite; }
  @keyframes tint { 50% { filter: hue-rotate(1turn); background: #eee; border-color: red; outline-color: red; } }
  main::before { content: ""; display: block; width: 9px; height: 9px; animation: turn 1s linear infinite; }
  .long { height: 60px; overflow: auto; white-space: pre; }
  .wheel { margin: 0; animation: turn 1s linear infinite; }
  @keyframes turn { to { transform: rotate(1turn); } }
</style>
<main>
  <button onclick="save('POST', '/orders')">Order</button>
  <button onclick="save('DELETE', '/orders/41')">Cancel</button>
  <button onclick="document.querySelector('aside').classList.add('open')">Slide</button>
  <button onclick="setTimeout(() => document.querySelector('aside').classList.add('late'), 100)">Jump</button>
  <button onclick="move()">Drift</button>
  <button onclick="document.querySelector('.long').scrollTo({ top: 800, behavior: 'smooth' })">Read</button>
  <p role="status"></p>
  <p class="wheel">Turning</p>
  <svg width="20" height="20"><circle cx="5" cy="5" r="2"></circle></svg>
  <aside>Filters</aside>
  <div class="long">${"line\n".repeat(90)}</div>
</main>
<script>
  let radius = 2;
  setInterval(() => {
    radius = radius === 2 ? 4 : 2;
    document.querySelector("circle").setAttribute("r", radius);
  }, 20);
  async function save(method, url) {
    const said = document.querySelector("[role=status]");
    try {
      said.textContent = String((await fetch(url, { method })).status);
    } catch {
      said.textContent = "not saved";
    }
  }
  function move(step = 0) {
    document.querySelector("aside").style.marginLeft = step + "px";
    requestAnimationFrame(() => move(step + 1));
  }
</script>`;

export const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.PORT),
  fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/health") {
      return Response.json({ status: "ok" });
    }
    if (pathname === "/saved") {
      return Response.json(saved);
    }
    if (pathname === "/names") {
      return Response.json([
        request.headers.get("user-agent"),
        request.headers.get("sec-ch-ua"),
      ]);
    }
    if (pathname === "/partner/user") {
      const status = request.headers.get("x-user") === "partner.invalid" ? 200 : 403;
      const headers = new Headers({
        "access-control-allow-origin": "*",
        "content-type": "text/html",
      });
      headers.append("set-cookie", "one=1");
      headers.append("set-cookie", "two=2");
      const bytes = Uint8Array.of(0, 128, 255, 254, 137, 80);
      return new Response(bytes, { status, headers });
    }
    if (pathname === "/away") {
      return Response.redirect("https://redirect.invalid/a");
    }
    if (pathname === "/favicon.svg") {
      return new Response('<svg xmlns="http://www.w3.org/2000/svg" />', {
        headers: { "content-type": "image/svg+xml" },
      });
    }
    const script = SCRIPTS[pathname];
    if (script !== undefined) {
      return new Response(script, {
        headers: { "content-type": "text/javascript" },
      });
    }
    if (request.method === "GET") {
      return new Response(PAGES[pathname] ?? PAGE, { headers: { "content-type": "text/html" } });
    }
    saved.push(`${request.method} ${pathname}`);
    return new Response(null, { status: 204 });
  },
});
