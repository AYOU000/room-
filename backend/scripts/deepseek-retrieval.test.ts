import { fetchAcceptance, searchAcceptance } from './deepseek-acceptance-tools.js';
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

const examplePage = 'https://www.iana.org/help/example-domains';
const reservedPage = 'https://www.iana.org/domains/reserved';
it('selects named IANA documents with a host-scoped query and reports only aggregate counts', () => {
  const counts: unknown[] = [];
  const flow = searchAcceptance((c) => counts.push(c));
  expect(flow.next().value).toMatchObject({ body: { query: 'site:iana.org example domains', count: 3 } });
  const results = [
    { ...hit, url: 'https://IANA.ORG:443/domains/reserved/#overview' },
    { ...hit, url: reservedPage },
    { ...hit, url: 'https://www.iana.org/private?marker=private', snippet: 'private search data' },
  ];
  expect(flow.next(ok({ results })).value).toEqual({
    url: 'https://api.deepseek.com/v1/tools/fetch',
    body: { url: reservedPage },
  });
  expect(counts).toEqual([
    { returned: 3, exact: 0, alias: 1, duplicate: 1, untitled: 0, unapproved: 1, otherIanaUrl: 1 },
  ]);
  expect(flow.next(ok({ content: 'Markdown' })).done).toBe(true);
});
it('distinguishes an empty reply, unapproved results and an empty title without issuing a fetch', () => {
  for (const [results, expected] of [
    [[], { returned: 0, unapproved: 0, untitled: 0 }],
    [
      [
        { ...hit, url: examplePage, title: ' ' },
        { ...hit, url: 'https://example.org/' },
      ],
      { returned: 2, unapproved: 1, untitled: 1 },
    ],
  ] as const) {
    let counts: unknown;
    const flow = searchAcceptance((c) => {
      counts = c;
    });
    flow.next();
    expect(flow.next(ok({ results }))).toEqual({ done: true, value: [] });
    expect(counts).toMatchObject(expected);
  }
});
it('accepts only vetted page spellings and sends the canonical URL', () => {
  for (const url of [
    examplePage,
    examplePage + '/',
    examplePage + '#top',
    'https://iana.org/help/example-domains',
  ]) {
    const flow = searchAcceptance(() => {});
    flow.next();
    expect(flow.next(ok({ results: [{ ...hit, url }] })).value).toEqual({
      url: 'https://api.deepseek.com/v1/tools/fetch',
      body: { url: examplePage },
    });
  }
  for (const url of [
    'http://www.iana.org/help/example-domains',
    'https://iana.org.example.invalid/help/example-domains',
    'https://user@iana.org/help/example-domains',
    'https://iana.org:444/help/example-domains',
    'https://127.0.0.1/help/example-domains',
    'https://iana.org/other',
    'https://iana.org/x/../help/example-domains',
    examplePage + '?tracking=secret',
    examplePage + '%2f',
    examplePage + '//',
  ]) {
    const flow = searchAcceptance(() => {});
    flow.next();
    expect(flow.next(ok({ results: [{ ...hit, url }] }))).toEqual({ done: true, value: [] });
  }
});
it('keeps application citation identities exact and disallows alias outputs outside the approved set', () => {
  for (const options of [{}, { resolveAlias: () => 'https://example.invalid' }]) {
    const flow = retrieveDeepSeekPages('query', approved, 1, options);
    flow.next();
    expect(flow.next(ok({ results: [{ ...hit, url: url.replace('4.2.1', '4.2.2') }] }))).toEqual({
      done: true,
      value: [],
    });
  }
});
it('standalone connectivity yields one fixed Fetch and validates bounded Markdown without a citation', () => {
  const flow = fetchAcceptance();
  expect(flow.next().value).toEqual({
    url: 'https://api.deepseek.com/v1/tools/fetch',
    body: { url: examplePage },
  });
  expect(flow.next(ok({ content: 'fixture' }))).toEqual({ done: true, value: undefined });
  for (const reply of [
    ok({ content: '  ' }),
    ok({ content: 'x'.repeat(maxToolBytes) }),
    { status: 302, body: '' },
  ]) {
    const rejected = fetchAcceptance();
    rejected.next();
    expect(() => rejected.next(reply)).toThrow();
  }
});
