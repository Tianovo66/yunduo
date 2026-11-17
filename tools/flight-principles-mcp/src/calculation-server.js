import { startHttp, startStdio } from './server.js';
import { calculationRegistry as registry } from './tools.js';
try {
  if (process.argv.includes('--http')) startHttp({ registry, defaultPort: 3461 });
  else startStdio({ registry });
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
