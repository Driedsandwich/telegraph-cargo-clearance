import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleConfig } from './api/config.js';
import { handleRun, sendError, sendJson } from './src/http.js';
import { dashboard, dataDir, getRun } from './src/storage.js';
import { listTasks } from './src/tasks.js';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/index.html', ['index.html', 'text/html']],
  ['/mockup.html', ['mockup.html', 'text/html']],
  ['/app.css', ['app.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
]);

/** @param {Parameters<typeof handleRun>[2]} [options] */
export function createAppServer(options = {}) {
  return createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://localhost');
      if (pathname === '/api/config') return handleConfig(req, res, options.budgetCaps);
      if (pathname === '/api/run') return await handleRun(req, res, options);
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        return sendError(res, 405, 'Use GET for this path.');
      }
      const root = options.root ?? dataDir();
      if (pathname === '/api/tasks') return sendJson(res, 200, { tasks: listTasks() });
      if (pathname === '/api/runs') return sendJson(res, 200, dashboard(root));
      if (pathname.startsWith('/api/runs/')) {
        const result = getRun(root, pathname.slice('/api/runs/'.length));
        return result ? sendJson(res, 200, result) : sendError(res, 404, 'Saved run not found.');
      }
      const asset = assets.get(pathname);
      if (!asset) return sendError(res, 404, 'Path not found.');
      const [file, type] = asset;
      const body = await readFile(new URL(`./web/${file}`, import.meta.url));
      res.writeHead(200, {
        'Content-Type': `${type}; charset=utf-8`,
        'Content-Security-Policy': "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(body);
    } catch {
      sendError(res, 500, 'Could not read Config Buyer data.');
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8787);
  createAppServer().listen(port, '127.0.0.1', () => console.log(`Config Buyer testnet · http://127.0.0.1:${port}`));
}
