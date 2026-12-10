import { maxToolBytes, type ToolRequest } from './deepseek-retrieval.js';
import {
  approvedDocumentUrl,
  exampleDomainEvidence,
  searchExampleDomains,
} from './example-domain-evidence.js';
import { configuredProvider } from './evaluation-provider.js';

export async function callEvidenceTool(
  request: ToolRequest,
  key: string,
  signal: AbortSignal,
  status?: (operation: 'SEARCH' | 'FETCH', code?: number) => void,
) {
  const operation = 'query' in request.body ? 'SEARCH' : 'FETCH';
  signal.throwIfAborted();
  if ('url' in request.body && !approvedDocumentUrl(request.body.url)) throw new Error('UNAPPROVED_SOURCE');
  status?.(operation);
  const response = await fetch(
    operation === 'SEARCH'
      ? 'https://api.deepseek.com/v1/tools/search'
      : 'https://api.deepseek.com/v1/tools/fetch',
    {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(request.body),
    },
  );
  status?.(operation, response.status);
  const reader = response.body?.getReader();
  if (!reader) throw new Error('EMPTY_RESPONSE');
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    if (response.status !== 200) throw new Error('TOOL_HTTP_' + response.status);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxToolBytes) throw new Error('RESPONSE_TOO_LARGE');
      chunks.push(value);
    }
    return { status: response.status, body: Buffer.concat(chunks).toString('utf8') };
  } finally {
    await reader.cancel().catch(() => {});
  }
}

// One fixed topic and two requests at most, shared by all eligible speakers in a job.
export function configuredEvidence(env: NodeJS.ProcessEnv = process.env) {
  if (env.EVIDENCE_MODE !== 'live') return env.EVIDENCE_MODE === 'offline';
  if (
    env.EVIDENCE_LIVE_APPROVED !== 'true' ||
    env.EVALUATION_PROVIDER !== 'deepseek' ||
    !configuredProvider(env) ||
    env.CONSENT_VERSION !== 'privacy-evidence-v2' ||
    env.EVALUATION_CONSENT_VERSION !== env.CONSENT_VERSION
  )
    return true;
  const key = env.EVALUATION_API_KEY!;
  return async (signal: AbortSignal) => {
    const steps = searchExampleDomains();
    let next = steps.next();
    while (!next.done) {
      const reply = await callEvidenceTool(next.value, key, signal);
      signal.throwIfAborted();
      next = steps.next(reply);
    }
    return next.value.length ? exampleDomainEvidence(next.value[0]).citation : undefined;
  };
}
