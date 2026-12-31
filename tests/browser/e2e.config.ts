import { e2eConfig } from "../../testing/config.ts";
import { web } from "../../testing/web.ts";

export default e2eConfig({ engine: web(), up: [], timeout: 20_000 });
