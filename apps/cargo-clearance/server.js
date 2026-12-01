import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import config from './api/config.js';
import { handleRun, sendJson } from './src/http.js';
import { readRun } from './src/run.js';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/index.html', ['index.html', 'text/html']],
  ['/mockup.html', ['mockup.html', 'text/html']],
  ['/app.css', ['app.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
]);

/** @param {import('./src/run.js').RunOptions} [options] */
export function createCargoServer(options = {}) {
  return createServer(async (req, res) => {
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      if (path === '/api/config') return config(req, res);
      if (path === '/api/run') {
        await handleRun(req, res, options);
        return;
      }

      const lookup = /^\/api\/runs\/([^/]+)$/.exec(path);
      const asset = assets.get(path);
      if (!lookup && !asset) {
        sendJson(res, 404, { error: 'not_found', message: 'Route not found.' });
        return;
      }

      if (req.method !== 'GET' && (!asset || req.method !== 'HEAD')) {
        res.setHeader('Allow', asset ? 'GET, HEAD' : 'GET');
        sendJson(res, 405, { error: 'method_not_allowed', message: 'Use GET for this route.' });
        return;
      }
      if (lookup) {
        const run = readRun(lookup[1], options.ledgerDir);
        sendJson(res, run ? 200 : 404, run ?? { error: 'not_found', message: 'Completed run not found.' });
        return;
      }

      const [file, type] = asset;
      const body = await readFile(new URL(`./web/${file}`, import.meta.url));
      res.writeHead(200, {
        'Content-Type': `${type}; charset=utf-8`,
        'Content-Length': body.length,
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      sendJson(res, 500, { error: 'request_failed', message: 'The request could not be completed.' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 8787);
  createCargoServer().listen(port, '127.0.0.1', () => {
    console.log(`Cargo Clearance testnet desk at http://127.0.0.1:${port}`);
  });
}
