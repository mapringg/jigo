import { serveDoor } from "./launcher.ts";

const [origin = "", home = "", port] = process.argv.slice(2);

await serveDoor({ origin, home, port: Number(port) });
