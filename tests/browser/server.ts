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

const PAGE_OF_REACT = `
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

setTimeout(() => hydrateRoot(document.querySelector("#root"), draw(Page)), 700);`;

const late = path.join(import.meta.dirname, "late.js");
const { outputs } = await Bun.build({
  entrypoints: [late],
  files: { [late]: PAGE_OF_REACT },
  define: { "process.env.NODE_ENV": '"production"' },
});
SCRIPTS["/late.js"] = (await outputs[0]?.text()) ?? "";

const LATE = `<!doctype html>
<title>Late</title>
<div id="root"><main><button>Order</button><input aria-label="Name" value=""/><p role="status"></p></main></div>`;

const LATE_WITH_SCRIPT = `${LATE}<script type="module" src="/late.js"></script>`;
const COPY = '<div hidden id="S:4"><button>Copy</button></div>';

const PAGES: Record<string, string> = {
  "/ways": WAYS,
  "/fields": FIELDS,
  "/late": LATE_WITH_SCRIPT,
  "/left-over": `${LATE_WITH_SCRIPT}${COPY}`,
  "/to-come": `${LATE_WITH_SCRIPT}<template id="B:4"></template>${COPY}`,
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
