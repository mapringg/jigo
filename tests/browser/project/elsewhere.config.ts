import { createRequire } from "node:module";

export { default } from "./e2e.config.ts";

const greeted = new WeakSet<object>();
const other = Bun.listen({
  hostname: "127.0.0.1",
  port: 0,
  socket: {
    data(socket) {
      if (greeted.has(socket)) {
        socket.end(Uint8Array.of(5, 2, 0, 1, 0, 0, 0, 0, 0, 0));
        return;
      }
      greeted.add(socket);
      socket.write(Uint8Array.of(5, 0));
    },
  },
});
other.unref();

const runner = createRequire(import.meta.resolve("@e2e-dev/web/engine"));
Object.assign(runner("playwright-core"), {
  _defaultLaunchOptions: {
    proxy: {
      server: `socks5://127.0.0.1:${other.port}`,
      bypass: "<-loopback>,localhost,127.0.0.1",
    },
  },
});
