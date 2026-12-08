'use strict';

const path = require('node:path');

async function main() {
  const { createServer } = await import('vite');
  const root = process.cwd();
  const server = await createServer({
    root,
    cacheDir: path.join(path.dirname(root), 'vite-cache'),
    resolve: { preserveSymlinks: true },
    optimizeDeps: { entries: ['index.html'] },
    server: { port: Number(process.argv[2]), strictPort: true },
  });
  await server.listen();
  server.printUrls();
}

main().catch(error => { console.error(error); process.exit(1); });
