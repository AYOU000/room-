// NFR-02 local API sample. No media sessions, live speech or provider traffic.
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
const base = new URL(process.env.SMOKE_BASE_URL ?? 'http://127.0.0.1:8080');
assert(['localhost', '127.0.0.1'].includes(base.hostname));
const origin = process.env.ATTACK_ORIGIN ?? 'http://localhost:8080';
const samples = { admission: [], read: [] };
async function call(path, token, body, metric) {
  const start = performance.now();
  const response = await fetch(new URL('/api/' + path, base), {
    method: body ? 'POST' : 'GET',
    headers: { Origin: origin, ...(token && { Authorization: 'Bearer ' + token }),
      ...(body && { 'Content-Type': 'application/json' }) },
    body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(10000),
  });
  assert(response.ok, 'Unexpected HTTP ' + response.status);
  const data = await response.json();
  if (metric) samples[metric].push(performance.now() - start);
  return data;
}
const tokens = [];
for (let i = 0; i < 10; i++) {
  const result = await call('auth/register', null, {
    displayName: 'Tester' + i, email: randomUUID() + '@example.test', password: randomUUID() + 'Az!',
  });
  assert(result.accessToken);
  tokens.push(result.accessToken);
}
const rooms = await Promise.all(tokens.slice(0, 5).map(async (token, index) => {
  const { room, inviteCode } = await call('rooms', token, { title: 'Sample room ' + index, durationSeconds: 120 });
  const joined = await call('rooms/join', tokens[index + 5], { inviteCode }, 'admission');
  assert.equal(joined.room.id, room.id);
  return room.id;
}));
for (let i = 0; i < 10; i++) {
  await Promise.all(tokens.map((token, j) => call('rooms/' + rooms[j % 5], token, undefined, 'read')));
}
for (const [metric, times] of Object.entries(samples)) {
  const p95 = times.sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1];
  console.log(metric, 'n =', times.length, 'p95 ms =', p95.toFixed(1));
  if (p95 >= (metric === 'read' ? 500 : 5000)) process.exitCode = 1;
}
