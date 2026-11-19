import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Tiny .env reader; real env vars win.
const envFile = fileURLToPath(new URL('../.env', import.meta.url));
try {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
} catch { /* no .env yet, fine */ }

const port = Number(process.env.PORT ?? 8080);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Bad PORT: ${process.env.PORT}`);

export const config = { port, host: process.env.HOST ?? '127.0.0.1' };
