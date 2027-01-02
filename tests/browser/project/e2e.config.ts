import { web } from "../../../tools/browser/web.ts";
import { e2eConfig } from "../../../tools/launcher/config.ts";

export default e2eConfig({ engine: web(), up: [], timeout: 20_000 });
