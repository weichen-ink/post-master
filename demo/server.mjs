import { demoCover, demoDir, findSiteTemplate } from './paths.mjs';
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { basename, extname, join, resolve, sep } from 'node:path';
import { createSiteBuilder } from './build-site.mjs';
import { createRemote } from './remote.mjs';

const demo = demoDir;
const plugin = resolve(demo, '..');
const template = findSiteTemplate();
const host = '127.0.0.1';
const port = Number(process.env.POST_MASTER_DEMO_PORT ?? 4177);

const sources = new Map([
  ['/', join(demo, 'index.html')],
  ['/demo.css', join(demo, 'demo.css')],
  ['/plugin.css', join(plugin, 'styles.css')],
  ['/demo-cover.png', demoCover],
]);
const media = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg',
  '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif',
  '.xml': 'application/xml', '.json': 'application/json', '.woff2': 'font/woff2',
};

function reply(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(body);
}
function json(res, status, body) {
  reply(res, status, 'application/json; charset=utf-8', JSON.stringify(body));
}
async function file(res, path, status = 200) {
  const bytes = await readFile(path);
  reply(res, status, media[extname(path)] || 'application/octet-stream', bytes);
}
async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64 * 1024 * 1024) throw Object.assign(new Error('Request too large'), { status: 413 });
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
}

function listen(server, number) {
  return new Promise((ok, reject) => {
    server.once('error', reject);
    server.listen(number, host, () => {
      server.off('error', reject);
      ok(`http://${host}:${server.address().port}`);
    });
  });
}

const siteConfig = JSON.parse(await readFile(join(template, 'site.config.json'), 'utf8'));
const browserBundle = (await build({
  absWorkingDir: plugin, entryPoints: ['demo/browser.mjs'], bundle: true, format: 'esm',
  platform: 'browser', write: false, target: 'es2022',
  alias: { obsidian: join(demo, 'obsidian.mjs') },
  external: ['@codemirror/*'],
  define: { __POST_MASTER_LOCAL_EXPORT__: 'false' },
})).outputFiles[0].contents;

const preview = createServer(async (req, res) => {
  try {
    const root = builder.output;
    if (!root) return reply(res, 503, 'text/plain; charset=utf-8', 'Waiting for a successful demo build');
    const pathname = decodeURIComponent(new URL(req.url, previewUrl).pathname);
    const target = resolve(root, `.${pathname}`);
    if (target !== root && !target.startsWith(root + sep)) return reply(res, 404, 'text/plain', 'Not found');
    const paths = extname(basename(target)) ? [target] : [`${target}.html`, join(target, 'index.html')];
    for (const path of paths) {
      if (path === root + '.html') continue;
      try { return await file(res, path); } catch (error) {
        if (!['ENOENT', 'EISDIR', 'ENOTDIR'].includes(error.code)) throw error;
      }
    }
    await file(res, join(root, '404.html'), 404);
  } catch {
    reply(res, 404, 'text/plain; charset=utf-8', 'Not found');
  }
});
const previewUrl = await listen(preview, 0);
const builder = createSiteBuilder(template, previewUrl);
const remote = createRemote(siteConfig, (sha, snapshot) => builder.enqueue(sha, snapshot));

const server = createServer(async (req, res) => {
  try {
    if (req.headers.host !== new URL(origin).host ||
        (req.headers.origin && req.headers.origin !== origin)) {
      return json(res, 403, { message: 'Open the loopback URL printed by the demo server' });
    }
    const url = new URL(req.url, origin);
    const path = url.pathname;
    if (req.method === 'GET') {
      const review = /^\/api\/pulls\/(\d+)$/.exec(path);
      if (review) return json(res, 200, remote.review(Number(review[1])));
      if (path === '/api/demo-file') {
        return json(res, 200, remote.inspectBlob(
          url.searchParams.get('kind') || '',
          url.searchParams.get('ref') || '',
          url.searchParams.get('path') || '',
        ));
      }
      if (path === '/api/status') return json(res, 200, { ...remote.status(), builds: builder.builds, previewUrl });
      if (path === '/bundle.js') return reply(res, 200, media['.js'], browserBundle);
      if (sources.has(path)) return await file(res, sources.get(path));
    }
    const mergeMatch = req.method === 'POST' ? /^\/api\/pulls\/(\d+)\/merge$/.exec(path) : null;
    if (mergeMatch) {
      return json(res, 200, remote.merge(Number(mergeMatch[1])));
    }
    if (req.method === 'POST' && path === '/api/reset') {
      if (req.headers['content-type'] !== 'application/json') return json(res, 415, { message: 'Expected JSON' });
      await builder.reset();
      remote.reset();
      return json(res, 200, { ok: true });
    }
    if (path.startsWith('/api/github/')) {
      const body = await readJson(req);
      const apiUrl = new URL(url.href);
      apiUrl.pathname = path.slice('/api/github'.length);
      return json(res, 200, remote.request(req.method, apiUrl, body, req.headers.authorization));
    }
    json(res, 404, { message: 'Route not found' });
  } catch (error) {
    json(res, error.status || (error instanceof SyntaxError ? 400 : 500), { message: error.message });
  }
});
let origin;
try {
  origin = await listen(server, port);
} catch (error) {
  preview.close();
  throw error;
}
console.log(`Post Master demo  ${origin}`);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    server.close();
    preview.close();
    await builder.close();
  });
}
