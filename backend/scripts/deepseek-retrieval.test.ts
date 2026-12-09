import { it, expect } from 'vitest';
import { retrieveDeepSeekPages, maxToolBytes } from '../src/deepseek-retrieval.js';
const url = 'https://www.rfc-editor.org/rfc/rfc9110.html#section-4.2.1';
const approved = new Set([url]);
const hit = { url, title: 'RFC 9110', date: null, snippet: 'An indexed excerpt', summary: 'Summary' };
const ok = (value: unknown) => ({ status: 200, body: JSON.stringify(value) });
it('fetches each approved search hit only once and returns fetched content with search metadata', () => {
  const adapter = retrieveDeepSeekPages('HTTP default port', approved);
  expect(adapter.next().value).toEqual({
    url: 'https://api.deepseek.com/v1/tools/search',
    body: { query: 'HTTP default port', count: 3, need_content: false },
  });
  expect(
    adapter.next(ok({ results: [{ ...hit, url: 'https://unapproved.invalid/' }, hit, hit] })).value,
  ).toEqual({ url: 'https://api.deepseek.com/v1/tools/fetch', body: { url } });
  expect(adapter.next(ok({ content: 'Reviewed page Markdown' }))).toEqual({
    done: true,
    value: [{ url, title: hit.title, content: 'Reviewed page Markdown' }],
  });
});
it.each([
  { results: [] },
  { results: [{ ...hit, url: 'http://127.0.0.1/' }] },
  { results: [{ ...hit, url: 'https://user@www.rfc-editor.org/' }] },
])('does no fetch without an approved source', ({ results }) => {
  const adapter = retrieveDeepSeekPages('query', approved);
  adapter.next();
  expect(adapter.next(ok({ results }))).toEqual({ done: true, value: [] });
});
it.each([302, 403, 404, 429, 500])(
  'fails the whole claim on a fetch HTTP %i without a fallback citation',
  (status) => {
    const adapter = retrieveDeepSeekPages('query', approved);
    adapter.next();
    adapter.next(ok({ results: [hit] }));
    expect(() => adapter.next({ status, body: 'private' })).toThrow('RETRIEVAL_UNAVAILABLE');
  },
);
it('rejects oversized queries, invalid JSON, malformed search rows, oversized responses and empty Markdown', () => {
  expect(() => retrieveDeepSeekPages('x'.repeat(129), approved).next()).toThrow();
  for (const response of [
    { status: 200, body: 'oops' },
    ok({ results: [{ url }] }),
    { status: 200, body: 'x'.repeat(maxToolBytes + 1) },
  ]) {
    const adapter = retrieveDeepSeekPages('query', approved);
    adapter.next();
    expect(() => adapter.next(response)).toThrow();
  }
  const adapter = retrieveDeepSeekPages('query', approved);
  adapter.next();
  adapter.next(ok({ results: [hit] }));
  expect(() => adapter.next(ok({ content: '  ' }))).toThrow();
});
