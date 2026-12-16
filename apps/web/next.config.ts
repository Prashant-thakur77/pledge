import type { NextConfig } from 'next';
import { fileURLToPath } from 'node:url';

const config: NextConfig = {
  output: 'export',
  reactStrictMode: true,
  // Results and fixtures are read from the repository, outside this app.
  turbopack: { root: fileURLToPath(new URL('../../', import.meta.url)) },
  // Types are checked by `pnpm typecheck`.
  typescript: { ignoreBuildErrors: true },
  images: { unoptimized: true },
  // `pnpm dev` talks to an API that runs on its own port.
  ...(process.env.NODE_ENV === 'development' && {
    output: undefined,
    rewrites: async () => [
      { source: '/api/:path*', destination: 'http://localhost:8787/api/:path*' },
      { source: '/v1/:path*', destination: 'http://localhost:8787/v1/:path*' },
    ],
  }),
};
export default config;
