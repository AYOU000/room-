import {
  readFetchedContent,
  retrieveDeepSeekPages,
  type SearchCounts,
  type ToolReply,
  type ToolRequest,
} from '../src/deepseek-retrieval.js';

const exampleDomains = 'https://www.iana.org/help/example-domains';
const approved = new Set([exampleDomains, 'https://www.iana.org/domains/reserved']);

// Match only these whole IANA documents. Return a server-owned URL and never
// forward a provider-supplied fragment, query, authority or path to Fetch.
const ianaOrigin = /^https:\/\/(?:www\.)?iana\.org(?::443)?(?=\/|$)/i;
function ianaDocument(raw: string): string | undefined {
  const document = raw.split('#', 1)[0];
  const match = ianaOrigin.exec(document);
  if (!match || /[\s\\]/.test(raw)) return;
  const path = document.slice(match[0].length).replace(/\/$/, '');
  const canonical = 'https://www.iana.org' + path;
  return approved.has(canonical) ? canonical : undefined;
}

export function searchAcceptance(
  onSearch: (counts: Readonly<SearchCounts> & { otherIanaUrl: number }) => void,
) {
  let otherIanaUrl = 0;
  return retrieveDeepSeekPages('site:iana.org example domains', approved, 1, {
    resolveAlias(raw) {
      const canonical = ianaDocument(raw);
      if (!canonical && ianaOrigin.test(raw)) otherIanaUrl++;
      return canonical;
    },
    onSearch: (counts) => onSearch({ ...counts, otherIanaUrl }),
  });
}

// Deliberately has no URL argument. The single response tests provider Fetch
// connectivity only and is never eligible as a search-derived citation.
export function* fetchAcceptance(): Generator<ToolRequest, void, ToolReply> {
  const reply = yield { url: 'https://api.deepseek.com/v1/tools/fetch', body: { url: exampleDomains } };
  readFetchedContent(reply);
}

export function replayAcceptance(request: ToolRequest): ToolReply {
  return {
    status: 200,
    body: JSON.stringify(
      'query' in request.body
        ? {
            results: [
              {
                url: exampleDomains + '/#overview',
                title: 'Example Domains',
                snippet: 'Reserved examples',
                date: null,
              },
            ],
          }
        : { content: 'IANA maintains example domains for use in documentation.' },
    ),
  };
}
