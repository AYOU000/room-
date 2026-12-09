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

// approvedUrls is the server-owned reference collection. No browser or model
// URL can be passed to Fetch, even when the Search reply contains one.
export function* retrieveDeepSeekPages(
  query: string,
  approvedUrls: ReadonlySet<string>,
  maxPages = 3,
): Generator<ToolRequest, { url: string; title: string; content: string }[], ToolReply> {
  query = query.trim();
  if (!query || [...query].length > 128 || !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 3)
    throw new Error('INVALID_RETRIEVAL_REQUEST');
  const search = yield {
    url: 'https://api.deepseek.com/v1/tools/search',
    body: { query, count: 3, need_content: false },
  };
  const { results } = searchPage.parse(decode(search));
  const pages = [];
  const seen = new Set<string>();
  for (const result of results) {
    if (!approvedUrls.has(result.url) || !result.title.trim() || seen.has(result.url)) continue;
    seen.add(result.url);
    const fetched = yield { url: 'https://api.deepseek.com/v1/tools/fetch', body: { url: result.url } };
    const { content } = fetchedPage.parse(decode(fetched));
    pages.push({ url: result.url, title: result.title, content });
    if (pages.length === maxPages) break;
  }
  return pages;
}
