/** Preloaded by `bun test`. It stops the run unless every address outside this machine is closed. */
const OUTSIDE = ["1.1.1.1", "8.8.8.8", "192.168.1.1"];

async function answers(hostname: string) {
  const connecting = Bun.connect({
    hostname,
    port: 443,
    socket: { data() {} },
  }).then(
    (socket) => {
      socket.end();
      return true;
    },
    () => false,
  );
  return Promise.race([connecting, Bun.sleep(1000).then(() => false)]);
}

const open = await Promise.all(OUTSIDE.map(answers));

if (open.includes(true)) {
  console.error("Tests can reach real services here. Run them with: jigo test");
  process.exit(1);
}
