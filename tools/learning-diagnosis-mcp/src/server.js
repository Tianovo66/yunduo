// Shared transport and pure core are source dependencies, not a running dependency
// on the calculation service. Stopping that service does not stop this process.
import { startHttp, startStdio } from '../../flight-principles-mcp/src/server.js';
import { diagnosisRegistry as registry } from '../../flight-principles-mcp/src/tools.js';
try {
  if (process.argv.includes('--http')) startHttp({ registry, defaultPort: 3462 });
  else startStdio({ registry });
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
