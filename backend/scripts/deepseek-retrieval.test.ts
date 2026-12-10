import { exampleDomainEvidence, fetchAcceptance, searchAcceptance } from './deepseek-acceptance-tools.js';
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
it('selects named documents with a fixed topical query and reports only aggregate counts', () => {
  const counts: unknown[] = [];
  const flow = searchAcceptance((c) => counts.push(c));
  expect(flow.next().value).toMatchObject({
    body: { query: 'RFC 2606 Reserved Top Level DNS Names example.com', count: 3 },
  });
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
    {
      returned: 3,
      exact: 0,
      alias: 1,
      duplicate: 1,
      untitled: 0,
      unapproved: 1,
      otherIanaUrl: 1,
      otherStandardsUrl: 0,
      catalogLanding: 0,
    },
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

const rfcText = 'https://www.rfc-editor.org/rfc/rfc2606.txt';
const rfcPassage =
  'The Internet Assigned Numbers Authority (IANA) also currently has the following second level domain names reserved which can be used as examples.';
const domainList = 'example.com\nexample.net\nexample.org';

it('derives one synthetic citation from a selected standards document and its fetched section', () => {
  const flow = searchAcceptance(() => {});
  flow.next();
  const results = [
    { ...hit, url: 'https://www.rfc-editor.org/info/rfc2606' },
    { ...hit, url: rfcText + '#page-3', title: 'untrusted title' },
  ];
  expect(flow.next(ok({ results })).value).toEqual({
    url: 'https://api.deepseek.com/v1/tools/fetch',
    body: { url: rfcText },
  });
  const pageBreak =
    'Eastlake & Panitz Best Current Practice [Page 2]\fRFC 2606 Reserved Top Level DNS Names June 1999';
  const fetched = flow.next(ok({ content: [rfcPassage, pageBreak, domainList].join('\n') }));
  if (!fetched.done || fetched.value.length !== 1) throw new Error('Expected one fetched page');
  const evidence = exampleDomainEvidence(fetched.value[0]);
  expect(evidence.sourceId).toBe('rfc2606-text');
  expect(evidence.citation).toEqual({
    title: 'RFC 2606 — Reserved Top Level DNS Names',
    url: rfcText,
    accessedAt: new Date(evidence.citation.accessedAt).toISOString(),
  });
});
it('counts review-only publisher pages and leaves a three-rejection search without a Fetch', () => {
  let counts: unknown;
  const flow = searchAcceptance((value) => {
    counts = value;
  });
  flow.next();
  const results = [
    'https://datatracker.ietf.org/doc/rfc2606/',
    'https://www.rfc-editor.org/rfc/rfc2606.txt?secret=marker',
    'https://datatracker.ietf.org.example.invalid/doc/html/rfc2606',
  ].map((url) => ({ ...hit, url }));
  expect(flow.next(ok({ results }))).toEqual({ done: true, value: [] });
  expect(counts).toMatchObject({
    returned: 3,
    unapproved: 3,
    exact: 0,
    alias: 0,
    otherStandardsUrl: 2,
    catalogLanding: 1,
  });
});
it('requires the fetched passage for this claim and source, even when a search snippet matches', () => {
  const flow = searchAcceptance(() => {});
  flow.next();
  flow.next(ok({ results: [{ ...hit, url: rfcText, snippet: rfcPassage + ' ' + domainList }] }));
  const fetched = flow.next(ok({ content: 'Rate limit notice' }));
  if (!fetched.done) throw new Error('Expected bounded Fetch');
  expect(() => exampleDomainEvidence(fetched.value[0])).toThrow('SOURCE_PASSAGE_NOT_FOUND');
  expect(() => exampleDomainEvidence({ url: examplePage, content: rfcPassage + ' ' + domainList })).toThrow(
    'SOURCE_PASSAGE_NOT_FOUND',
  );
  expect(() =>
    exampleDomainEvidence({ url: 'https://other.invalid/', content: rfcPassage + ' ' + domainList }),
  ).toThrow('UNAPPROVED_SOURCE');
});

it('handles each configured publisher representation without crossing source identity', () => {
  for (const url of [
    'https://www.rfc-editor.org/rfc/rfc2606.html',
    'https://datatracker.ietf.org/doc/html/rfc2606',
  ]) {
    const flow = searchAcceptance(() => {});
    flow.next();
    expect(flow.next(ok({ results: [{ ...hit, url }] })).value).toMatchObject({ body: { url } });
    const fetched = flow.next(ok({ content: rfcPassage + '\n' + domainList }));
    if (!fetched.done) throw new Error('Expected bounded Fetch');
    expect(exampleDomainEvidence(fetched.value[0]).citation.url).toBe(url);
  }
  const iana = exampleDomainEvidence({
    url: reservedPage,
    content:
      'A number of domains such as [example.com](https://example.com) and example.org are maintained for documentation purposes.',
  });
  expect(iana.citation.url).toBe(reservedPage);
});
