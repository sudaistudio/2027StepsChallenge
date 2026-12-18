// Routes: /j/<JOIN_KEY> is the link employees get, /admin is the organiser page.
export { Board } from './board.js';

const HEADERS = {
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'cache-control': 'no-cache',
};

async function same(a, b) {
  if (!a || !b) return false;
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest('SHA-256', enc.encode(s))));
  return crypto.subtle.timingSafeEqual(x, y);
}

async function page(env, url, file, status = 200) {
  const res = await env.ASSETS.fetch(new URL(file, url));
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(HEADERS)) headers.set(k, v);
  return new Response(res.body, { status: res.status === 200 ? status : res.status, headers });
}

const deny = (error, status) => Response.json({ error }, { status });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path.startsWith('/api/')) {
      const admin = path.startsWith('/api/admin/');
      const key = request.headers.get('x-key') || (path === '/api/live' ? url.searchParams.get('k') : '');
      if (!(await same(key, admin ? env.ADMIN_KEY : env.JOIN_KEY))) {
        return deny(admin ? 'That passcode is not right.' : 'This link is not valid.', 401);
      }
      if (Number(request.headers.get('content-length') || 0) > (admin ? 16_000_000 : 20_000)) return deny('That list is too large.', 413);
      return env.BOARD.get(env.BOARD.idFromName('main')).fetch(request);
    }

    const join = path.match(/^\/j\/([^/]+)\/?$/);
    if (join) return (await same(join[1], env.JOIN_KEY)) ? page(env, url, '/index.html') : page(env, url, '/nolink.html', 404);
    if (path === '/admin') return page(env, url, '/admin.html');
    if (/^\/[\w-]+\.(js|css|svg|woff2)$/.test(path)) return page(env, url, path);
    return page(env, url, '/nolink.html', 404);
  },
};
