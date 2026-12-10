const healthUrl = process.env.API_HEALTH_URL || 'http://127.0.0.1:4100/api/health';
const timeoutMs = 120_000;
const retryIntervalMs = 500;
const deadline = Date.now() + timeoutMs;
let lastStatus = 'no response';

while (Date.now() < deadline) {
  try {
    const response = await fetch(healthUrl, { signal: AbortSignal.timeout(1500) });
    if (response.ok) {
      console.log(`API ready at ${healthUrl}; starting the web workbench.`);
      process.exit(0);
    }
    lastStatus = `HTTP ${response.status}`;
  } catch (error) {
    lastStatus = error instanceof Error ? error.message : String(error);
  }

  await new Promise((resolve) => setTimeout(resolve, retryIntervalMs));
}

console.error(`API did not become ready at ${healthUrl} within ${timeoutMs / 1000}s. Last check: ${lastStatus}`);
process.exitCode = 1;
