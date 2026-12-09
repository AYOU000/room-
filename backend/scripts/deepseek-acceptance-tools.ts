import { readFetchedContent, type ToolReply, type ToolRequest } from '../src/deepseek-retrieval.js';
import { exampleDomains } from '../src/example-domain-evidence.js';
export { exampleDomainEvidence, searchExampleDomains as searchAcceptance } from '../src/example-domain-evidence.js';

const rfcText = 'https://www.rfc-editor.org/rfc/rfc2606.txt';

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
