import { serveFake } from "./fakes.ts";
import { serveSignedIn } from "./signed-in.ts";

const [kind, file = ""] = process.argv.slice(2);
await (kind === "fake" ? serveFake(file) : serveSignedIn(file));
