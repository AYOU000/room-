// AT-01, AT-02, AT-06 and AT-09 negative tests against a RUNNING stack. Synthetic data only.
// SMOKE_BASE_URL=http://127.0.0.1:8080 ATTACK_ORIGIN=http://localhost:8080 node backend/scripts/attack-suite.mjs
// Optional INSPECT_CMD: a shell command that prints logs and a database dump; the seeded markers must not appear.
// Use a freshly started API: it creates accounts and deliberately trips the per-account limits.
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { randomBytes, randomUUID } from 'node:crypto';

const require = createRequire(new URL('../package.json', import.meta.url));
const WebSocket = require('ws');
const base = process.env.SMOKE_BASE_URL ?? 'http://127.0.0.1:8080';
const origin = process.env.ATTACK_ORIGIN ?? 'http://localhost:8080';
const run = randomBytes(5).toString('hex');
const marker = `synthetic-secret-${randomBytes(12).toString('hex')}`;
const password = `Synthetic-Pass-${run}-9`;
let failed = 0;

function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${ok ? '' : ` (${detail})`}`);
}

async function call(path, { method = 'GET', body, raw, token, cookie, headers = {} } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      Origin: origin,
      ...(body !== undefined || raw !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: res.status, text, json, headers: res.headers };
}

const cookies = res => Object.fromEntries(res.headers.getSetCookie().map(line => line.split(';')[0].split('=')));
const jar = res => {
  const c = cookies(res);
  return { cookie: `room_refresh_token=${c.room_refresh_token}; room_csrf_token=${c.room_csrf_token}`, csrf: c.room_csrf_token };
};
const refresh = (s, extra = {}) => call('/api/auth/refresh', { method: 'POST', body: {}, cookie: s.cookie, headers: { 'X-CSRF-Token': s.csrf, ...extra } });

async function register(name) {
  const email = `${name}-${run}@attack.test`;
  const res = await call('/api/auth/register', { method: 'POST', body: { email, displayName: name, password } });
  if (res.status !== 201) throw new Error(`register ${name}: ${res.status} ${res.text}`);
  return { email, token: res.json.accessToken, ...jar(res) };
}

function socket(first, { from = origin } = {}) {
  return new Promise(resolve => {
    const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/api/events`, { origin: from });
    const messages = [];
    const done = result => { clearTimeout(timer); ws.terminate(); resolve({ ...result, messages }); };
    const timer = setTimeout(() => done({ open: true }), 2500);
    ws.on('open', () => ws.send(first));
    ws.on('message', data => messages.push(String(data)));
    ws.on('close', code => done({ code }));
    ws.on('error', () => done({ refused: true }));
  });
}

const [alice, bob, mallory] = [await register('alice'), await register('bob'), await register('mallory')];

// Accounts (AT-01)
const dup = await call('/api/auth/register', { method: 'POST', body: { email: alice.email.toUpperCase(), displayName: 'x2', password } });
check('duplicate email rejected, case-insensitively', dup.status === 409, dup.status);
const weak = await call('/api/auth/register', { method: 'POST', body: { email: `weak-${run}@attack.test`, displayName: 'weak', password: 'abc' } });
check('weak password rejected and not echoed', weak.status === 400 && !weak.text.includes('abc"'), weak.status);
const [header, payload] = alice.token.split('.');
const forged = await call('/api/auth/me', { token: `${header}.${payload}.${'A'.repeat(43)}` });
check('tampered access token rejected', forged.status === 401, forged.status);
const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${payload}.`;
const unsigned = await call('/api/auth/me', { token: none });
check('unsigned (alg none) token rejected', unsigned.status === 401, unsigned.status);

// CSRF, origin and refresh replay (SEC-04, SEC-05)
const noCsrf = await call('/api/auth/refresh', { method: 'POST', body: {}, cookie: alice.cookie });
check('refresh without CSRF header refused', noCsrf.status === 403, noCsrf.status);
const hostile = await refresh(alice, { Origin: 'https://attacker.invalid' });
check('hostile origin refused without CORS grant', hostile.status === 403 && !hostile.headers.get('access-control-allow-origin'), hostile.status);
const rotated = await refresh(alice);
check('refresh rotates the token', rotated.status === 200 && jar(rotated).cookie !== alice.cookie, rotated.status);
const replay = await refresh(alice);
check('replayed refresh token refused', replay.status === 401, replay.status);
const family = await refresh(jar(rotated));
check('replay revokes the whole token family', family.status === 401, family.status);
const stolen = await call('/api/auth/me', { token: alice.token });
check('access token of the revoked family is refused', stolen.status === 401, stolen.status);
const again = await call('/api/auth/login', { method: 'POST', body: { email: alice.email, password } });
alice.token = again.json.accessToken;

// Input attacks (AT-09)
const sql = await call('/api/auth/login', { method: 'POST', body: { email: bob.email, password: "' OR '1'='1" } });
check('SQL payload does not log in', sql.status === 401, sql.status);
const title = '<img src=x onerror=alert(1)> \'; DROP TABLE users;--';
const made = await call('/api/rooms', { method: 'POST', token: bob.token, body: { title, durationSeconds: 120 } });
check('markup in a topic is stored as inert JSON text', made.status === 201 && made.json.room.title === title &&
  made.headers.get('content-type').includes('application/json') && made.headers.get('x-content-type-options') === 'nosniff', made.status);
const extra = await call('/api/rooms', { method: 'POST', token: bob.token, body: { title: 'Valid topic', durationSeconds: 120, creatorId: randomUUID(), transcript: marker } });
check('unknown fields rejected', extra.status === 400 && !extra.text.includes(marker), extra.status);
const bad = await call('/api/auth/login', { method: 'POST', raw: '{"email":' });
check('malformed JSON rejected without a stack trace', bad.status === 400 && !/at .+\.(ts|js)/.test(bad.text), bad.status);
const big = await call('/api/auth/login', { method: 'POST', raw: JSON.stringify({ email: 'a'.repeat(20000) }) });
check('oversize body rejected', big.status === 413, big.status);
const form = await call('/api/auth/login', { method: 'POST', raw: 'a=b', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
check('non-JSON content type rejected', form.status === 415, form.status);
await call(`/api/rooms/token?private=${marker}`, { method: 'POST', body: { transcript: marker }, token: marker, cookie: `x=${marker}` });

// Cross-room access (AT-02)
const roomId = made.json.room.id;
const sessionId = made.json.session.id;
const joined = await call('/api/rooms/join', { method: 'POST', token: alice.token, body: { inviteCode: made.json.inviteCode } });
check('second participant joins', joined.status === 200, joined.status);
const third = await call('/api/rooms/join', { method: 'POST', token: mallory.token, body: { inviteCode: made.json.inviteCode } });
check('third participant refused', third.status === 409, `${third.status} ${third.json?.error?.code}`);
const denied = status => [403, 404, 409].includes(status);
for (const [name, path, options] of [
  ['read room', `/api/rooms/${roomId}`],
  ['edit room', `/api/rooms/${roomId}`, { method: 'PATCH', body: { title: 'Taken over' } }],
  ['ready', `/api/rooms/${roomId}/ready`, { method: 'POST', body: { ready: true, consentVersion: 'privacy-v1' } }],
  ['start', `/api/rooms/${roomId}/start`, { method: 'POST', body: {} }],
  ['cancel', `/api/rooms/${roomId}/cancel`, { method: 'POST', body: {} }],
  ['finish', `/api/sessions/${sessionId}/finish`, { method: 'POST', body: {} }],
  ['transcript', `/api/sessions/${sessionId}/transcript`],
  ['result', `/api/sessions/${sessionId}/result`],
  ['media token', `/api/sessions/${sessionId}/media-token`, { method: 'POST', body: {} }],
]) {
  const res = await call(path, { ...options, token: mallory.token });
  check(`nonmember cannot ${name}`, denied(res.status) && !res.text.includes('DROP TABLE'), res.status);
}
const history = await call('/api/history?view=frontend', { token: mallory.token });
check('nonmember history does not list the room', history.status === 200 && !history.text.includes(sessionId), history.status);
const guestCancel = await call(`/api/rooms/${roomId}/cancel`, { method: 'POST', token: alice.token, body: {} });
check('only the creator can cancel', denied(guestCancel.status), guestCancel.status);

// Admission race (AT-02): three people use one invite at the same moment
const racers = [await register('race1'), await register('race2'), await register('race3')];
const contested = await call('/api/rooms', { method: 'POST', token: bob.token, body: { title: 'Contested room', durationSeconds: 120 } });
const results = await Promise.all(racers.map(r => call('/api/rooms/join', { method: 'POST', token: r.token, body: { inviteCode: contested.json.inviteCode } })));
check('concurrent joins admit exactly one more participant', results.filter(r => r.status === 200).length === 1, results.map(r => r.status).join(','));

// Event socket (INT-01..03)
const subscribe = (user, id = sessionId) => JSON.stringify({ authorization: `Bearer ${user.token}`, session_id: id });
const member = await socket(subscribe(bob));
check('member receives events', member.messages.length > 0, member.code);
const outsider = await socket(subscribe(mallory));
check('nonmember event subscription closed', outsider.code === 1008 && outsider.messages.length === 0, outsider.code);
const junk = await socket('{"authorization":');
check('invalid socket frame closed', junk.code === 1008, junk.code);
const huge = await socket('x'.repeat(20000));
check('oversize socket frame closed', huge.code === 1009, huge.code);
const foreign = await socket(subscribe(bob), { from: 'https://attacker.invalid' });
check('socket from hostile origin refused', foreign.refused === true || foreign.code !== undefined, 'accepted');

// Forged media webhook
const hook = await fetch(`${base}/api/webhooks/livekit`, { method: 'POST', headers: { 'Content-Type': 'application/webhook+json', Authorization: 'forged' }, body: '{"event":"room_finished"}' });
check('unsigned media webhook refused', hook.status === 401 || hook.status === 403, hook.status);

// Abuse limits (SEC-06)
const attempts = [];
for (let i = 0; i < 6; i++) attempts.push((await call('/api/auth/login', { method: 'POST', body: { email: mallory.email, password: 'wrong' } })).status);
check('sixth failed login is throttled', attempts.slice(0, 5).every(s => s === 401) && attempts[5] === 429, attempts.join(','));
const rooms = [];
for (let i = 0; i < 11; i++) rooms.push((await call('/api/rooms', { method: 'POST', token: mallory.token, body: { title: `Limit room ${i}`, durationSeconds: 120 } })).status);
check('room creation is capped per account', rooms.at(-1) === 429 && rooms.includes(201), rooms.join(','));

// Logout
const out = await call('/api/auth/logout', { method: 'POST', body: {}, cookie: bob.cookie, headers: { 'X-CSRF-Token': bob.csrf } });
const after = await refresh(bob);
check('logout revokes the refresh token', out.status === 200 && after.status === 401, `${out.status} ${after.status}`);

if (process.env.INSPECT_CMD) {
  const dump = execSync(process.env.INSPECT_CMD, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, shell: '/bin/bash' });
  check('inspected output really contains this run', dump.includes(run), 'dump does not include the accounts just made');
  check('seeded marker absent from logs and database dump', !dump.includes(marker), 'marker found');
  check('password and refresh token absent from logs and database dump', !dump.includes(password) && !dump.includes(cookies(rotated).room_refresh_token), 'secret found');
}
console.log(failed ? `${failed} check(s) failed.` : 'All attack checks passed.');
process.exit(failed ? 1 : 0);
