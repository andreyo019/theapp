// Runs the site and the real Code.gs on this computer, with stand-ins for
// Google and Moodle. Nothing here touches a real account.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGoogle } from '../tests/fake-google.js';

const SITE = fileURLToPath(new URL('../site', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2',
};
const listen = (server, port) => new Promise((resolve) => server.listen(port, () => resolve(server.address().port)));

export async function startServers({ google, sitePort = 0, apiPort = 0 }) {
  const site = http.createServer(async (request, response) => {
    // Same sub-folder as on GitHub Pages.
    const path = decodeURIComponent(new URL(request.url, 'http://x').pathname).replace(/^\/theapp/, '');
    const file = join(SITE, normalize(path.endsWith('/') ? `${path}index.html` : path));
    try {
      const body = await readFile(file);
      response.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(body);
    } catch {
      response.writeHead(404).end('Not found');
    }
  });

  // Like Apps Script: the answer to a POST is a redirect to another address.
  const replies = new Map();
  const api = http.createServer(async (request, response) => {
    const headers = { 'access-control-allow-origin': '*' };
    if (request.method === 'POST') {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const id = String(replies.size + 1);
      replies.set(id, JSON.stringify(google.post(Buffer.concat(chunks).toString('utf8'))));
      response.writeHead(302, { ...headers, location: `/echo?id=${id}` }).end();
    } else if (request.url.startsWith('/echo')) {
      response.writeHead(200, { ...headers, 'content-type': 'application/json' }).end(replies.get(new URL(request.url, 'http://x').searchParams.get('id')));
    } else {
      response.writeHead(405).end(); // Apps Script does not answer OPTIONS.
    }
  });
  const ports = [await listen(site, sitePort), await listen(api, apiPort)];
  return {
    siteUrl: `http://localhost:${ports[0]}/theapp/`,
    apiUrl: `http://localhost:${ports[1]}/exec`,
    stop: () => { for (const s of [site, api]) { s.closeAllConnections(); s.close(); } },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const google = createGoogle({ start: '2026-01-01 00:00', zone: Intl.DateTimeFormat().resolvedOptions().timeZone, liveClock: true });
  google.setup();
  const servers = await startServers({ google, sitePort: 8080, apiPort: 8081 });
  setInterval(() => google.tick(), 15 * 60000);
  console.log(`Site:    ${servers.siteUrl}\nAddress: ${servers.apiUrl}\nKey:     ${google.key()}`);
}
