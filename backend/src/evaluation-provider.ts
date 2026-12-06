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
        options: { max_tokens: 1000, response_format: { type: 'json_object' }, thinking: { type: 'disabled' } } };
  }
}

const envelope = z.object({ choices: z.tuple([z.object({
  finish_reason: z.literal('stop'), message: z.object({ content: z.string().max(4096), refusal: z.null().optional() }),
})]) });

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
    const data = envelope.parse(JSON.parse(Buffer.concat(parts).toString('utf8')));
    return JSON.parse(data.choices[0].message.content) as unknown;
  } catch (error) {
    if (error instanceof TransientProviderError) throw error;
    throw new InvalidOutput();
  } finally { parts.length = 0; await reader.cancel().catch(() => {}); }
}

/** Deployment supplies the reviewed model and a version of the consent notice approved for it. */
export function configuredProvider(env: NodeJS.ProcessEnv = process.env): EvaluationProvider | undefined {
  const modelId = env.EVALUATION_MODEL;
  const key = env.EVALUATION_API_KEY;
  const settings = providerSettings(env);
  if (env.EVALUATION_APPROVED !== 'true' || !settings ||
      !env.EVALUATION_CONSENT_VERSION?.trim() || !key?.trim() || !modelId || !/^[A-Za-z0-9._-]{1,128}$/.test(modelId)) return;
  return { modelId, async evaluate(input, signal) {
    if (Buffer.byteLength(input) > maxInputBytes) throw new Error('INPUT_TOO_LARGE');
    const response = await fetch(settings.endpoint, {
      method: 'POST', redirect: 'error', signal,
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelId, ...settings.options,
        messages: [{ role: 'system', content: settings.instructions }, { role: 'user', content: input }] }),
    }).catch(() => { signal.throwIfAborted(); throw new TransientProviderError(); });
    if (!response.ok) {
      await response.body?.cancel();
      if ([408,429,500,502,503,504].includes(response.status)) throw new TransientProviderError();
      throw new Error('PROVIDER_ERROR');
    }
    return readAnswer(response);
  } };
}
