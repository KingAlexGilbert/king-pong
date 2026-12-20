import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {root as repositoryRoot} from '../../tests/helpers/game-source.mjs';

// Only file serving is shared; browsers, contexts, clocks and network fixtures
// remain owned by each suite, preventing state leakage between scenarios.
export async function staticServer(root = repositoryRoot) {
  // Keep reads local to this fixture. Repeated fresh contexts load identical
  // pages, but browser state and navigation still remain isolated.
  const assets = new Map();
  const server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url, 'http://local').pathname;
      const file = new URL('.' + path + (path.endsWith('/') ? 'index.html' : ''), root);
      if (!file.href.startsWith(root.href)) throw new Error('Outside fixture root');
      const type = file.pathname.endsWith('.js') ? 'text/javascript' :
        file.pathname.endsWith('.html') ? 'text/html' : 'application/octet-stream';
      res.setHeader('Content-Type', type);
      let data = assets.get(file.href);
      if (!data) {
        data = await readFile(file);
        if (assets.size < 16) assets.set(file.href, data);
      }
      res.end(data);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  // A failed browser launch must not leave a server keeping the test alive.
  server.unref();
  return server;
}
export async function closeStaticServer(server) {
  const closed = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  server.closeAllConnections();
  await closed;
}
