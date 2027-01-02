export function endWithRunner() {
  const runner = process.ppid;
  setInterval(() => {
    if (process.ppid !== runner) {
      process.exit();
    }
  }, 1000);
}
