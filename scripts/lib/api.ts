// Starts the API in its own process for a check, and stops it afterwards.
import { spawn } from 'node:child_process';
import { type NetworkName, root, sleep } from './net.ts';

export async function withApi<T>(network: NetworkName, run: (url: string) => Promise<T>, port = 8799): Promise<T> {
  const child = spawn('node', [`${root}services/api/src/node.ts`, network, String(port)], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, NODE_NO_WARNINGS: '1' },
  });
  const url = `http://localhost:${port}`;
  let stopped = false;
  child.on('exit', () => {
    stopped = true;
  });
  try {
    for (let i = 0; ; i++) {
      await sleep(250);
      // An older process on this port may serve another network.
      if (stopped || i === 60) throw new Error(`the API did not start on port ${port}`);
      const config = await fetch(`${url}/api/config`).then(
        (r) => r.json() as Promise<{ network: string }>,
        () => null,
      );
      if (config?.network === network) break;
    }
    return await run(url);
  } finally {
    child.kill();
  }
}
