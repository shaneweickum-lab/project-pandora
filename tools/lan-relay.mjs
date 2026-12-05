#!/usr/bin/env node
// Project Pandora LAN relay.
// Serves the built app (./dist) on your local network and lets devices on the SAME network
// publish and fetch exported reports. No internet, no cloud. Nothing is stored outside ./lan-inbox.
//
//   npm run build && npm run lan          (default port 8787, override with PORT=9000)
//
// Endpoints: GET /api/ping, GET /api/files, GET /api/files/<name>, POST /api/files/<name>
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const inbox = path.join(root, 'lan-inbox');
fs.mkdirSync(inbox, { recursive: true });
const PORT = Number(process.env.PORT || 8787);
const MAX = 200 * 1024 * 1024;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.txt': 'text/plain', '.csv': 'text/csv', '.md': 'text/markdown' };
const safe = n => path.basename(decodeURIComponent(n)).replace(/[^\w.\- ]/g, '_');
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  if (url.pathname === '/api/ping') { res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }); return res.end('{"pandoraRelay":true}'); }
  if (url.pathname === '/api/files' && req.method === 'GET') {
    const list = fs.readdirSync(inbox).map(n => ({ name: n, size: fs.statSync(path.join(inbox, n)).size }));
    res.writeHead(200, { ...cors, 'Content-Type': 'application/json' }); return res.end(JSON.stringify(list));
  }
  if (url.pathname.startsWith('/api/files/')) {
    const name = safe(url.pathname.slice('/api/files/'.length)); const file = path.join(inbox, name);
    if (!name) { res.writeHead(400, cors); return res.end(); }
    if (req.method === 'GET') {
      if (!fs.existsSync(file)) { res.writeHead(404, cors); return res.end(); }
      res.writeHead(200, { ...cors, 'Content-Type': types[path.extname(name)] || 'application/octet-stream', 'Content-Disposition': `attachment; filename="${name}"` });
      return fs.createReadStream(file).pipe(res);
    }
    if (req.method === 'POST') {
      let size = 0; const out = fs.createWriteStream(file);
      req.on('data', c => { size += c.length; if (size > MAX) { req.destroy(); out.destroy(); fs.rmSync(file, { force: true }); } });
      req.pipe(out); out.on('finish', () => { res.writeHead(201, cors); res.end('stored'); });
      out.on('error', () => { res.writeHead(500, cors); res.end(); });
      return;
    }
  }
  let p = url.pathname === '/' ? '/index.html' : url.pathname;
  let f = path.join(dist, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dist, 'index.html');
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end('Run `npm run build` first.'); }
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Project Pandora LAN relay listening on port ${PORT}`);
  for (const [n, list] of Object.entries(os.networkInterfaces())) for (const i of list || []) if (i.family === 'IPv4' && !i.internal) console.log(`  ${n}: http://${i.address}:${PORT}/`);
  console.log(`Reports are stored in ${inbox}`);
});
