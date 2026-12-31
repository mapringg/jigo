import { web } from "@e2e-dev/web";

import { e2eConfig } from "../../testing/e2e-config.ts";

export default e2eConfig({ engine: web(), up: [], timeout: 20_000 });
