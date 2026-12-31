const saved: string[] = [];

const PAGE = `<!doctype html>
<title>Shop</title>
<style>
  aside { position: relative; top: 0; transition: top 600ms linear; }
  aside.open { top: 300px; }
  .late { margin-top: 200px; }
  .wheel { margin: 0; animation: turn 1s linear infinite; }
  @keyframes turn { to { transform: rotate(1turn); } }
</style>
<main>
  <button onclick="save('POST', '/orders')">Order</button>
  <button onclick="save('DELETE', '/orders/41')">Cancel</button>
  <button onclick="document.querySelector('aside').classList.add('open')">Slide</button>
  <button onclick="setTimeout(() => document.querySelector('aside').classList.add('late'), 100)">Jump</button>
  <button onclick="move()">Drift</button>
  <p role="status"></p>
  <p class="wheel">Turning</p>
  <aside>Filters</aside>
</main>
<script>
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

Bun.serve({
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
