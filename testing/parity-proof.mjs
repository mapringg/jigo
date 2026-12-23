import dgram from "node:dgram";
import dns from "node:dns/promises";
import { once } from "node:events";
import net from "node:net";

const REFUSED = "EPARITYREFUSED";
const PROBE = "192.0.2.1";
const LOOPBACK = "127.0.0.1";

const codeOf = (attempt) =>
  attempt.then(
    () => null,
    (error) => error.cause?.code ?? error.code,
  );

async function addressOf(server) {
  await once(server, "listening");
  const { address } = server.address();
  server.close();
  return address;
}

const refused = await Promise.all([
  codeOf(once(net.connect({ host: PROBE, port: 9 }), "connect")),
  codeOf(fetch(`https://${PROBE}/`)),
  codeOf(dns.resolve4("probe.invalid")),
]);
const bound = await Promise.all([
  addressOf(net.createServer().listen(0, "0.0.0.0")),
  addressOf(dgram.createSocket("udp4").bind(0)),
]);
if (refused.some((code) => code !== REFUSED) || bound.some((address) => address !== LOOPBACK)) {
  console.error("The parity guard could not keep this process on this machine, so it stops.");
  process.exit(1);
}
