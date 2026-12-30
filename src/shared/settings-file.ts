const FILE = ".env";

export async function loadSettingsFile() {
  if (process.env.NODE_ENV !== "test" && (await Bun.file(FILE).exists())) {
    process.loadEnvFile(FILE);
  }
}
