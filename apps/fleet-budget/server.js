import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { getConfig, json, postRun } from './src/http.js';
import { readRun } from './src/run.js';

const assets = {
  '/': ['web/index.html', 'text/html'],
  '/index.html': ['web/index.html', 'text/html'],
  '/mockup.html': ['web/mockup.html', 'text/html'],
  '/app.css': ['web/app.css', 'text/css'],
  '/app.js': ['web/app.js', 'text/javascript'],
  '/examples/balanced.json': ['examples/balanced.json', 'application/json'],
  '/examples/tight-budget.json': ['examples/tight-budget.json', 'application/json'],
  '/examples/guardrails.json': ['examples/guardrails.json', 'application/json'],
};

/** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res */
export async function handleRequest(req, res) {
  const path = req.url.split('?')[0];
  if (path === '/api/config') return getConfig(req, res);
  if (path === '/api/run') return postRun(req, res);
  if (req.method === 'GET' && path.startsWith('/api/runs/')) {
    try {
      const run = readRun(path.slice('/api/runs/'.length));
      return run ? json(res, 200, run) : json(res, 404, { error: 'Run not found.' });
    } catch {
      return json(res, 500, { error: 'Run ledger could not be read.' });
    }
  }
  if (req.method === 'GET' && Object.hasOwn(assets, path)) {
    const [file, type] = assets[path];
    try {
      const contents = await readFile(new URL(file, import.meta.url));
      res.writeHead(200, {
        'Content-Type': `${type}; charset=utf-8`,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      });
      return res.end(contents);
    } catch {
      return json(res, 500, { error: 'Console asset could not be read.' });
    }
  }
  return json(res, 404, { error: 'Path not found.' });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8787);
  const host = process.env.HOST || '127.0.0.1';
  const server = createServer(handleRequest);
  server.listen(port, host, () => {
    const address = server.address();
    const displayHost = host.includes(':') ? `[${host}]` : host;
    console.log(`Fleet budget console at http://${displayHost}:${address.port}`);
  });
}
