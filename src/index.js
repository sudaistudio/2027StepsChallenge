// Routes: /in is where the YouMatter app sends a signed-in employee, /j/<JOIN_KEY> is the challenge page, /admin is the organiser page.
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

const deny = (error, status, more) => Response.json({ error, ...more }, { status });

// ---- YouMatter sign-in ----
// The YouMatter server and this app share one secret (SSO_SECRET). YouMatter signs "<employee id>.<expiry>" with it,
// so this app knows the employee number really came from a signed-in YouMatter user. In place of the employee number
// it may sign the mobile number the person logged in with (mobile=) or their official email (email=).
const enc = new TextEncoder();
async function sign(secret, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const SESSION_DAYS = 60; // covers group forming and the whole challenge
const board = (env) => env.BOARD.get(env.BOARD.idFromName('main'));
export const signedLink = async (secret, emp, seconds = 300) => { const exp = Math.floor(Date.now() / 1000) + seconds; return `/in?emp=${encodeURIComponent(emp)}&exp=${exp}&sig=${await sign(secret, `${emp}.${exp}`)}`; };
// Returns the person's number on the list, or 0.
async function session(env, token) {
  const [id, exp, sig] = String(token).split('.');
  if (!env.SSO_SECRET || !/^\d+$/.test(id) || !/^\d+$/.test(exp) || Number(exp) * 1000 < Date.now()) return 0;
  return (await same(sig, await sign(env.SSO_SECRET, `session.${id}.${exp}`))) ? Number(id) : 0;
}
async function signIn(request, env, url) {
  const q = url.searchParams; const by = ['emp', 'mobile', 'email'].find((k) => q.has(k)) ?? 'emp'; const emp = (q.get(by) || '').trim(); const exp = Number(q.get('exp')); const now = Date.now() / 1000;
  const fresh = Number.isInteger(exp) && exp > now && exp < now + 3600; // a link is good for a few minutes, never more than an hour
  if (!env.SSO_SECRET || !emp || emp.length > 120 || !fresh || !(await same((q.get('sig') || '').toLowerCase(), await sign(env.SSO_SECRET, `${emp}.${exp}`)))) return page(env, url, '/fromapp.html', 403);
  const { id } = await (await board(env).fetch(new URL(`/who?${by}=${encodeURIComponent(emp)}`, url))).json();
  if (!id) return page(env, url, '/notstaff.html', 403);
  const until = Math.floor(now) + SESSION_DAYS * 86400;
  return new Response(null, { status: 302, headers: { ...HEADERS, location: `/j/${env.JOIN_KEY}#s=${id}.${until}.${await sign(env.SSO_SECRET, `session.${id}.${until}`)}` } });
}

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
      // For the organiser to try the sign-in without the YouMatter app: a link that signs in as one employee, good for 5 minutes.
      if (path === '/api/admin/signin') {
        if (!env.SSO_SECRET) return deny('The YouMatter sign-in is not switched on.', 400);
        const { emp } = await request.json().catch(() => ({}));
        return emp ? Response.json({ link: await signedLink(env.SSO_SECRET, String(emp).trim()) }) : deny('Type an employee ID.', 400);
      }
      if (admin) return board(env).fetch(request);
      const headers = new Headers(request.headers);
      headers.delete('x-person');
      const person = await session(env, request.headers.get('x-me') || url.searchParams.get('m') || '');
      if (person) headers.set('x-person', person);
      else if (env.LOGIN === 'required') return deny('Please open the Step Challenge from the YouMatter app.', 401, { signin: 1 });
      return board(env).fetch(new Request(request, { headers }));
    }

    if (path === '/in') return signIn(request, env, url);
    const join = path.match(/^\/j\/([^/]+)\/?$/);
    if (join) return (await same(join[1], env.JOIN_KEY)) ? page(env, url, '/index.html') : page(env, url, '/nolink.html', 404);
    if (path === '/admin') return page(env, url, '/admin.html');
    if (/^\/[\w-]+\.(js|css|svg|woff2)$/.test(path)) return page(env, url, path);
    return page(env, url, '/nolink.html', 404);
  },
};
