const FILE = ".env";
const PROXIES = ["http_proxy", "https_proxy", "all_proxy"];

export async function loadSettingsFile() {
  if (process.env.NODE_ENV !== "test" && (await Bun.file(FILE).exists())) {
    process.loadEnvFile(FILE);
  }
}

export function forgetProxies() {
  for (const name of PROXIES) {
    Reflect.deleteProperty(process.env, name);
    Reflect.deleteProperty(process.env, name.toUpperCase());
  }
}
