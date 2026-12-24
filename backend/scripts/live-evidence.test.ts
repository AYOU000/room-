import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { configuredEvidence } from '../src/live-evidence.js';
import { EvaluationWorker } from '../src/evaluation-worker.js';
import { checkedClaim, exampleClaim } from '../src/claim-evidence.js';
import { fixtureProvider } from './evaluation-fixture.js';
import { replayAcceptance } from './deepseek-acceptance-tools.js';
import type { ToolRequest } from '../src/deepseek-retrieval.js';

const notice = 'privacy-evidence-v2';
const config = {
  EVIDENCE_MODE: 'live',
  EVIDENCE_LIVE_APPROVED: 'true',
  EVALUATION_APPROVED: 'true',
  EVALUATION_PROVIDER: 'deepseek',
  EVALUATION_MODEL: 'deepseek-flash',
  EVALUATION_API_KEY: randomUUID(),
  CONSENT_VERSION: notice,
  EVALUATION_CONSENT_VERSION: notice,
};
const members = [randomUUID(), randomUUID()] as const;
const text = 'Example.com is reserved for use in examples.';
const marker = randomUUID();
const input = (sentence: string) =>
  JSON.stringify({
    topic: marker,
    speech: members.map((_, i) => ({ speaker: i ? 'speaker2' : 'speaker1', text: sentence + ' ' + marker })),
  });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
function simulated(mode = 'pass') {
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    expect(init.redirect).toBe('error');
    if (mode === 'timeout') return new Promise<Response>(() => {});
    if (mode === 'fetch-outage' && 'url' in body) return new Response('', { status: 503 });
    if (mode === 'http') return new Response('', { status: 429 });
    if ('query' in body && mode === 'nohit') return Response.json({ results: [] });
    if ('url' in body && mode === 'irrelevant') return Response.json({ content: 'Unrelated document' });
    const reply = replayAcceptance({ url, body } as ToolRequest);
    return new Response(reply.body, { status: reply.status });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
function worker(allowed = true) {
  const store = {
    claim: vi.fn().mockResolvedValue(allowed ? 'claimed' : null),
    complete: vi.fn(),
    finish: vi.fn(),
  };
  const service = new EvaluationWorker(store, fixtureProvider, notice, configuredEvidence(config));
  const submit = (sentence = text) =>
    service.submit(
      { sessionId: randomUUID(), members, captureComplete: true, endedAt: new Date() },
      input(sentence),
    );
  return { store, service, submit };
}
it('requires separate live approval, reviewed provider and the current tools consent notice', () => {
  for (const override of [
    { EVIDENCE_LIVE_APPROVED: '' },
    { EVALUATION_APPROVED: 'false' },
    { EVALUATION_API_KEY: '' },
    { EVALUATION_PROVIDER: 'openai' },
    { CONSENT_VERSION: 'privacy-v1', EVALUATION_CONSENT_VERSION: 'privacy-v1' },
    { EVALUATION_CONSENT_VERSION: 'old' },
  ]) {
    expect(configuredEvidence({ ...config, ...override })).toBe(true);
  }
  expect(configuredEvidence({})).toBe(false);
  expect(configuredEvidence({ ...config, EVIDENCE_MODE: 'offline' })).toBe(true);
});
it('shares two bounded requests across speakers and sends only the fixed query and selected URL', async () => {
  const fetch = simulated(),
    h = worker();
  await h.submit();
  await vi.waitFor(() => expect(h.store.complete).toHaveBeenCalledTimes(1));
  expect(fetch.mock.calls.map(([url, init]) => [url, JSON.parse(String(init.body))])).toEqual([
    [
      'https://api.deepseek.com/v1/tools/search',
      { query: 'RFC 2606 Reserved Top Level DNS Names example.com', count: 3, need_content: false },
    ],
    ['https://api.deepseek.com/v1/tools/fetch', { url: 'https://www.rfc-editor.org/rfc/rfc2606.txt' }],
  ]);
  const evidence = h.store.complete.mock.calls[0][3];
  expect(evidence.mode).toBe('live');
  expect(evidence.claims.map((c: { participantId: string }) => c.participantId)).toEqual(members);
  expect(evidence.claims[0]).toMatchObject({
    claimParaphrase: exampleClaim,
    verdict: 'supported',
    sources: [{ url: 'https://www.rfc-editor.org/rfc/rfc2606.txt' }],
  });
  expect(JSON.stringify(evidence)).not.toContain(marker);
  expect(
    checkedClaim.safeParse({ ...evidence.claims[0], claimParaphrase: 'An unrelated fact.' }).success,
  ).toBe(false);
});
it.each([
  ['nohit', 1],
  ['irrelevant', 2],
  ['http', 1],
  ['fetch-outage', 2],
] as const)('keeps scores and offline claims after %s', async (mode, count) => {
  const fetch = simulated(mode),
    h = worker();
  await h.submit(text + ' HTTP defaults to port 80.');
  await vi.waitFor(() => expect(h.store.complete).toHaveBeenCalled());
  expect(fetch).toHaveBeenCalledTimes(count);
  const [, scores, , evidence] = h.store.complete.mock.calls[0];
  expect(scores.map((r: { total: number }) => r.total)).toEqual([76, 76]);
  expect(evidence.mode).toBe('offline');
  for (const claim of evidence.claims) {
    if (claim.claimParaphrase === exampleClaim && (mode === 'http' || mode === 'fetch-outage')) {
      expect(claim.explanation).toContain('Live verification was unavailable.');
    } else {
      expect(claim.explanation).not.toContain('Live verification was unavailable.');
    }
  }
  expect(evidence.claims.slice(0, 2)).toMatchObject([
    { verdict: 'insufficient_evidence', sources: [] },
    { verdict: 'supported' },
  ]);
});
it('sends nothing for denied consent, questions, other domains or unsupported speech', async () => {
  const fetch = simulated(),
    denied = worker(false),
    other = worker();
  await denied.submit();
  await other.submit(
    'evil.example.com is reserved for use in examples. Example.com is reserved for documentation?',
  );
  await vi.waitFor(() => expect(other.store.complete).toHaveBeenCalled());
  expect(denied.store.complete).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});
it('times out evidence without retry or late citation even if transport ignores cancellation', async () => {
  vi.useFakeTimers();
  const fetch = simulated('timeout'),
    h = worker();
  await h.submit();
  await vi.advanceTimersByTimeAsync(60001);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(h.store.complete.mock.calls[0][3].mode).toBe('offline');
  expect(h.store.complete.mock.calls[0][3].claims).toMatchObject(
    members.map(participantId => ({ participantId, verdict: 'insufficient_evidence', sources: [],
      explanation: expect.stringContaining('Live verification was unavailable.') })),
  );
  expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true);
});
