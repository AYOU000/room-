import { createHash } from 'node:crypto';
import { retrieveDeepSeekPages, type SearchCounts } from './deepseek-retrieval.js';

export const exampleDomains = 'https://www.iana.org/help/example-domains';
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
const fetchedCitations = new WeakSet<object>();
export function isFetchedCitation(source: object) {
  return fetchedCitations.has(source);
}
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
export function searchExampleDomains(onSearch?: (counts: Readonly<DiscoveryCounts>) => void) {
  const discovery = { otherIanaUrl: 0, otherStandardsUrl: 0, catalogLanding: 0 };
  return retrieveDeepSeekPages('RFC 2606 Reserved Top Level DNS Names example.com', approved, 1, {
    resolveAlias(raw) {
      const identity = documentIdentity(raw);
      if (identity && approved.has(identity)) return identity;
      if (identity && reviewOnly.has(identity)) discovery.catalogLanding++;
      if (ianaOrigin.test(raw)) discovery.otherIanaUrl++;
      if (rfcOrigin.test(raw)) discovery.otherStandardsUrl++;
    },
    onSearch: (counts) => onSearch?.({ ...counts, ...discovery }),
  });
}

// Bind one synthetic claim to an independently specified passage in the fetched
// document. Search titles and snippets cannot supply either evidence or citation metadata.
export function exampleDomainEvidence(page: { url: string; content: string }) {
  const source = catalog.get(page.url);
  if (!source) throw new Error('UNAPPROVED_SOURCE');
  const normalized = page.content
    .replace(/\[([^\]\n]{1,100})\]\([^()\s]{1,1000}\)/g, '$1')
    .replace(/`(example\.(?:com|org|net))`/gi, '$1')
    .trim()
    .toLowerCase();
  const text = normalized.replace(/\s+/g, ' ')
    // RFC 2606's plain-text page break falls between the sentence and its list.
    .replace(
      'eastlake & panitz best current practice [page 2] rfc 2606 reserved top level dns names june 1999 ',
      '',
    );
  const passage =
    source.publisher === 'iana'
      ? 'a number of domains such as example.com and example.org are maintained for documentation purposes.'
      : 'the internet assigned numbers authority (iana) also currently has the following second level domain names reserved which can be used as examples. example.com example.net example.org';
  // Accept a standalone reviewed extract or a passage in its publisher's
  // section. A quoted substring can be negated, disputed or an instruction.
  const section = '3. reserved example second level domain names ' + passage + ' 4. iana considerations';
  // Accept whole reviewed extracts, not a pasted section inside arbitrary instructions.
  // The complete normalized RFC Editor text is pinned separately so real page breaks work.
  const iana = text.replace(/^#{1,6} /, '').replace(
    'example domains as described in rfc 2606 and rfc 6761, ', 'example domains ');
  const paragraph = 'example domains ' + passage +
    ' these domains may be used as illustrative examples in documents without prior coordination with us.';
  const context = 'which assumes this use. ' + section + ' iana has agreed to the four top level domain name reservations';
  const inSection = source.publisher === 'iana'
    ? iana === paragraph || iana === paragraph + ' they are not available for registration or transfer.'
    : text === section || text === context ||
      createHash('sha256').update(text).digest('hex') === '0640b387679926d6aa1e5e1baa007ef353f56edaf28769b79aa7ed516edb33af';
  if (text !== passage && !inSection) throw new Error('SOURCE_PASSAGE_NOT_FOUND');
  const citation = Object.freeze({ title: source.title, url: page.url, accessedAt: new Date().toISOString() });
  fetchedCitations.add(citation);
  return {
    claim: 'example.com is reserved for use in examples.',
    sourceId: source.id,
    citation,
  };
}

export function isExampleDomainSource(source: { url: string; title: string }) {
  return catalog.get(source.url)?.title === source.title;
}
export function approvedDocumentUrl(url: string) {
  return approved.has(url);
}
