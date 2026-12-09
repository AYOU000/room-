import {
  readFetchedContent,
  retrieveDeepSeekPages,
  type SearchCounts,
  type ToolReply,
  type ToolRequest,
} from '../src/deepseek-retrieval.js';

const exampleDomains = 'https://www.iana.org/help/example-domains';
const reservedDomains = 'https://www.iana.org/domains/reserved';
const rfcText = 'https://www.rfc-editor.org/rfc/rfc2606.txt';
const rfcHtml = 'https://www.rfc-editor.org/rfc/rfc2606.html';
const trackerHtml = 'https://datatracker.ietf.org/doc/html/rfc2606';

// These identities belong only to the synthetic claim about example.com.
const catalog = new Map([
  [exampleDomains, { id: 'iana-example', title: 'IANA Example Domains', publisher: 'iana' }],
  [reservedDomains, { id: 'iana-reserved', title: 'IANA-managed Reserved Domains', publisher: 'iana' }],
  [rfcText, { id: 'rfc2606-text', title: 'RFC 2606 — Reserved Top Level DNS Names', publisher: 'ietf' }],
  [rfcHtml, { id: 'rfc2606-html', title: 'RFC 2606 — Reserved Top Level DNS Names', publisher: 'ietf' }],
  [
    trackerHtml,
    { id: 'rfc2606-datatracker', title: 'RFC 2606 — Reserved Top Level DNS Names', publisher: 'ietf' },
  ],
]);
const approved = new Set(catalog.keys());
const reviewOnly = new Set([
  'https://www.rfc-editor.org/info/rfc2606',
  'https://datatracker.ietf.org/doc/rfc2606/',
]);
const ianaOrigin = /^https:\/\/(?:www\.)?iana\.org(?::443)?(?=\/|$)/i;
const rfcOrigin = /^https:\/\/(www\.rfc-editor\.org|datatracker\.ietf\.org)(?::443)?(?=\/|$)/i;

// Inspect untrusted search metadata without resolving, navigating to or logging it.
function documentIdentity(raw: string) {
  if (/[\s\\]/.test(raw)) return;
  const document = raw.split('#', 1)[0];
  const iana = ianaOrigin.exec(document);
  const origin = iana ?? rfcOrigin.exec(document);
  if (!origin) return;
  const host = iana ? 'www.iana.org' : origin[1].toLowerCase();
  const path = document.slice(origin[0].length);
  return 'https://' + host + (iana ? path.replace(/\/$/, '') : path);
}

type DiscoveryCounts = SearchCounts & {
  otherIanaUrl: number;
  otherStandardsUrl: number;
  catalogLanding: number;
};
export function searchAcceptance(onSearch: (counts: Readonly<DiscoveryCounts>) => void) {
  const discovery = { otherIanaUrl: 0, otherStandardsUrl: 0, catalogLanding: 0 };
  return retrieveDeepSeekPages('RFC 2606 Reserved Top Level DNS Names example.com', approved, 1, {
    resolveAlias(raw) {
      const identity = documentIdentity(raw);
      if (identity && approved.has(identity)) return identity;
      if (identity && reviewOnly.has(identity)) discovery.catalogLanding++;
      if (ianaOrigin.test(raw)) discovery.otherIanaUrl++;
      if (rfcOrigin.test(raw)) discovery.otherStandardsUrl++;
    },
    onSearch: (counts) => onSearch({ ...counts, ...discovery }),
  });
}

// Bind one synthetic claim to an independently specified passage in the fetched
// document. Search titles and snippets cannot supply either evidence or citation metadata.
export function exampleDomainEvidence(page: { url: string; content: string }) {
  const source = catalog.get(page.url);
  if (!source) throw new Error('UNAPPROVED_SOURCE');
  const text = page.content
    .replace(/\[([^\]\n]{1,100})\]\([^()\s]{1,1000}\)/g, '$1')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    // RFC 2606's plain-text page break falls between the sentence and its list.
    .replace(
      'eastlake & panitz best current practice [page 2] rfc 2606 reserved top level dns names june 1999 ',
      '',
    );
  const passage =
    source.publisher === 'iana'
      ? 'a number of domains such as example.com and example.org are maintained for documentation purposes.'
      : 'the internet assigned numbers authority (iana) also currently has the following second level domain names reserved which can be used as examples. example.com example.net example.org';
  if (!text.includes(passage)) throw new Error('SOURCE_PASSAGE_NOT_FOUND');
  return {
    claim: 'example.com is reserved for use in examples.',
    sourceId: source.id,
    citation: { title: source.title, url: page.url, accessedAt: new Date().toISOString() },
  };
}

// Deliberately has no URL argument. The single response tests provider Fetch
// connectivity only and is never eligible as a search-derived citation.
export function* fetchAcceptance(): Generator<ToolRequest, void, ToolReply> {
  const reply = yield { url: 'https://api.deepseek.com/v1/tools/fetch', body: { url: exampleDomains } };
  readFetchedContent(reply);
}

export function replayAcceptance(request: ToolRequest): ToolReply {
  if ('query' in request.body) {
    const urls = ['https://www.rfc-editor.org/info/rfc2606', rfcText + '#page-3', 'https://other.invalid/'];
    return {
      status: 200,
      body: JSON.stringify({
        results: urls.map((url) => ({ url, title: 'Search fixture', snippet: 'Index entry', date: null })),
      }),
    };
  }
  const { url } = request.body;
  if (url === exampleDomains)
    return {
      status: 200,
      body: JSON.stringify({
        content:
          'A number of domains such as example.com and example.org are maintained for documentation purposes.',
      }),
    };
  if (url === rfcText)
    return {
      status: 200,
      body: JSON.stringify({
        content:
          'The Internet Assigned Numbers Authority (IANA) also currently has the following second level domain names reserved which can be used as examples.\n\nexample.com\nexample.net\nexample.org',
      }),
    };
  return { status: 404, body: '' };
}
