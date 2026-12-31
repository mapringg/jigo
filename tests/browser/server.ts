const saved: string[] = [];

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
    if (request.method === "GET") {
      return new Response(PAGE, { headers: { "content-type": "text/html" } });
    }
    saved.push(`${request.method} ${pathname}`);
    return new Response(null, { status: 204 });
  },
});
