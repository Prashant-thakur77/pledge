import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The repository's folder, with a slash at the end. */
export const root = fileURLToPath(new URL('../../', import.meta.url));

// Every script imports this file before it reads a setting. What the shell sets counts more.
if (existsSync(`${root}.env`)) process.loadEnvFile(`${root}.env`);
