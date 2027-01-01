import { z } from 'zod';

// DeepSeek's dedicated tools API uses one POST per operation. A replay or
// acceptance runner supplies the transport. The application has no live transport.
export type ToolRequest =
  | {
      url: 'https://api.deepseek.com/v1/tools/search';
      body: { query: string; count: 3; need_content: false };
    }
  | { url: 'https://api.deepseek.com/v1/tools/fetch'; body: { url: string } };
export type ToolReply = { status: number; body: string };
export const maxToolBytes = 64 * 1024;

const searchPage = z.object({
  results: z
    .array(
      z.object({
        title: z.string().max(300),
        url: z.string().max(1000),
        snippet: z.string().max(8192),
        summary: z.string().max(8192).optional(),
        date: z.string().max(64).nullable(),
      }),
    )
    .max(3),
});
const fetchedPage = z.object({
  url: z.string().optional(),
  final_url: z.string().optional(),
  finalUrl: z.string().optional(),
  content: z
    .string()
    .trim()
    .min(1)
    .max(48 * 1024),
});

function decode(reply: ToolReply): unknown {
  if (reply.status !== 200 || Buffer.byteLength(reply.body) > maxToolBytes)
    throw new Error('RETRIEVAL_UNAVAILABLE');
  return JSON.parse(reply.body);
}

export function readFetchedContent(reply: ToolReply, requested?: string): string {
  const page = fetchedPage.parse(decode(reply));
  if (requested && [page.url, page.final_url, page.finalUrl].some(url => url !== undefined && url !== requested))
    throw new Error('SOURCE_IDENTITY_MISMATCH');
  return page.content;
}

export type SearchCounts = {
  returned: number;
  exact: number;
  alias: number;
  unapproved: number;
  untitled: number;
  duplicate: number;
};

type SearchOptions = {
  // Only the acceptance runner supplies aliases. Every resolved destination
  // must independently appear in the same server-owned approved URL set.
  resolveAlias?: (raw: string) => string | undefined;
  onSearch?: (counts: Readonly<SearchCounts>) => void;
};

// approvedUrls is the server-owned reference collection. No browser or model
// URL can be passed to Fetch, even when the Search reply contains one.
export function* retrieveDeepSeekPages(
  query: string,
  approvedUrls: ReadonlySet<string>,
  maxPages = 3,
  options: SearchOptions = {},
): Generator<ToolRequest, { url: string; title: string; content: string }[], ToolReply> {
  query = query.trim();
  if (!query || [...query].length > 128 || !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 3)
    throw new Error('INVALID_RETRIEVAL_REQUEST');
  const search = yield {
    url: 'https://api.deepseek.com/v1/tools/search',
    body: { query, count: 3, need_content: false },
  };
  const { results } = searchPage.parse(decode(search));
  const counts: SearchCounts = {
    returned: results.length,
    exact: 0,
    alias: 0,
    unapproved: 0,
    untitled: 0,
    duplicate: 0,
  };
  const selected = new Map<string, string>();
  for (const result of results) {
    const url = approvedUrls.has(result.url) ? result.url : options.resolveAlias?.(result.url);
    if (!url || !approvedUrls.has(url)) {
      counts.unapproved++;
      continue;
    }
    if (!result.title.trim()) {
      counts.untitled++;
      continue;
    }
    if (selected.has(url)) {
      counts.duplicate++;
      continue;
    }
    selected.set(url, result.title);
    if (url === result.url) counts.exact++;
    else counts.alias++;
  }
  options.onSearch?.(counts);

  const pages = [];
  for (const [url, title] of selected) {
    const fetched = yield { url: 'https://api.deepseek.com/v1/tools/fetch', body: { url } };
    pages.push({ url, title, content: readFetchedContent(fetched, url) });
    if (pages.length === maxPages) break;
  }
  return pages;
}
