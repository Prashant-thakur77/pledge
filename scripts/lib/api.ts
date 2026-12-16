// Starts the API in its own process for a check, and stops it afterwards.
import { spawn } from 'node:child_process';
import { type NetworkName, root, sleep } from './net.ts';

export async function withApi<T>(network: NetworkName, use: (url: string) => Promise<T>, port = 8799): Promise<T> {
  const child = spawn('node', [`${root}services/api/src/node.ts`, network, String(port)], {
    stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, NODE_NO_WARNINGS: '1' },
  });
  const url = `http://localhost:${port}`;
  try {
    for (let i = 0; ; i++) {
      if ((await fetch(`${url}/api/config`).catch(() => null))?.ok) break;
      if (i === 60) throw new Error('the API did not start');
      await sleep(250);
    }
    return await use(url);
  } finally {
    child.kill();
  }
}
