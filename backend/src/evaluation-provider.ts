import { groqConsent } from './groq-transcription.js';
import { deepSeekOptions, decodeChatAnswer } from './provider-json.js';
import { z } from 'zod';
import { maxInputBytes, modelSchema, systemPrompt } from './evaluation-contracts.js';

export interface EvaluationProvider {
  readonly modelId: string;
  evaluate(input: string, signal: AbortSignal): Promise<unknown>;
}
export class TransientProviderError extends Error {}
export class InvalidOutput extends Error {}

const responseFormat = { type: 'json_schema', json_schema: {
  name: 'debate_scores', strict: true, schema: z.toJSONSchema(modelSchema, { target: 'draft-7' }),
} };
const jsonModePrompt = systemPrompt + '\nReturn only a JSON object matching this schema: ' +
  JSON.stringify(responseFormat.json_schema.schema);

function providerSettings(env: NodeJS.ProcessEnv) {
  switch (env.EVALUATION_PROVIDER) {
    case 'groq':
      if (env.ROOM_GROQ_ENABLED !== 'true' || env.CONSENT_VERSION !== groqConsent ||
          env.EVALUATION_CONSENT_VERSION !== groqConsent || env.EVALUATION_MODEL !== 'openai/gpt-oss-120b') return;
      return { endpoint: 'https://api.groq.com/openai/v1/chat/completions', instructions: systemPrompt,
        options: { max_completion_tokens: 2000, reasoning_effort: 'low', reasoning_format: 'hidden', response_format: responseFormat } };
    case 'openai':
      return { endpoint: 'https://api.openai.com/v1/chat/completions', instructions: systemPrompt,
        options: { store: false, n: 1, max_completion_tokens: 1000, response_format: responseFormat } };
    case 'qwen': {
      const workspace = env.EVALUATION_QWEN_WORKSPACE;
      // Exactly one DNS label in the Singapore Model Studio domain. Never accept an arbitrary URL.
      if (!workspace || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(workspace)) return;
      return { endpoint: 'https://' + workspace + '.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1/chat/completions',
        instructions: jsonModePrompt, options: { max_tokens: 1000, response_format: { type: 'json_object' }, enable_thinking: false } };
    }
    case 'deepseek':
      return { endpoint: 'https://api.deepseek.com/chat/completions', instructions: jsonModePrompt,
        options: deepSeekOptions };
  }
}

async function readAnswer(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new InvalidOutput();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read().catch(() => { throw new TransientProviderError(); });
      if (done) break;
      size += value.byteLength;
      if (size > 16 * 1024) throw new InvalidOutput();
      parts.push(value);
    }
    return decodeChatAnswer(JSON.parse(Buffer.concat(parts).toString('utf8')));
  } catch (error) {
    if (error instanceof TransientProviderError) throw error;
    throw new InvalidOutput();
  } finally { parts.length = 0; await reader.cancel().catch(() => {}); }
}

/** Deployment supplies the reviewed model and a version of the consent notice approved for it. */
export function configuredProvider(env: NodeJS.ProcessEnv = process.env): EvaluationProvider | undefined {
  const modelId = env.EVALUATION_MODEL;
  const key = env.EVALUATION_PROVIDER === 'groq' ? env.GROQ_API_KEY : env.EVALUATION_API_KEY;
  const settings = providerSettings(env);
  if (env.EVALUATION_APPROVED !== 'true' || !settings ||
      !env.EVALUATION_CONSENT_VERSION?.trim() || !key?.trim() || !modelId || (env.EVALUATION_PROVIDER !== 'groq' && !/^[A-Za-z0-9._-]{1,128}$/.test(modelId))) return;
  const deepSeek = env.EVALUATION_PROVIDER === 'deepseek';
  const groq = env.EVALUATION_PROVIDER === 'groq';
  // One fixed-format event per failed attempt. Never log request data, headers, bodies or exceptions.
  function report(stage: 'transport' | 'http' | 'response_body', status?: number) {
    if (!deepSeek && !groq) return;
    const httpStatus = status !== undefined && Number.isInteger(status) && status >= 100 && status <= 599 ? status : null;
    try { console.warn(JSON.stringify({ event: deepSeek ? 'evaluation.deepseek_failure' : 'evaluation.groq_failure', stage, httpStatus })); }
    catch { /* Diagnostics must not affect retries or scoring. */ }
  }
  return { modelId, async evaluate(input, signal) {
    if (Buffer.byteLength(input) > maxInputBytes) throw new Error('INPUT_TOO_LARGE');
    const response = await fetch(settings.endpoint, {
      method: 'POST', redirect: 'error', signal,
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelId, ...settings.options,
        messages: [{ role: 'system', content: settings.instructions }, { role: 'user', content: input }] }),
    }).catch(() => {
      signal.throwIfAborted();
      report('transport');
      throw new TransientProviderError();
    });
    if (!response.ok) {
      report('http', response.status);
      await response.body?.cancel();
      if ([408,429,500,502,503,504].includes(response.status)) throw new TransientProviderError();
      throw new Error('PROVIDER_ERROR');
    }
    try { return await readAnswer(response); }
    catch (error) {
      if (error instanceof TransientProviderError && !signal.aborted) report('response_body', response.status);
      throw error;
    }
  } };
}
