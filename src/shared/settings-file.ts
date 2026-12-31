const FILE = ".env";
const PROXIES = ["http_proxy", "https_proxy", "all_proxy"];

const isMissing = (error: unknown) =>
  error instanceof Error && "code" in error && error.code === "ENOENT";

export function loadSettingsFile() {
  if (process.env.NODE_ENV === "test" || process.env.JIGO_RUN === "1") {
    return;
  }
  try {
    process.loadEnvFile(FILE);
  } catch (error) {
    if (!isMissing(error)) {
      throw error;
    }
  }
}

export function forgetProxies() {
  for (const name of PROXIES) {
    Reflect.deleteProperty(process.env, name);
    Reflect.deleteProperty(process.env, name.toUpperCase());
  }
}
