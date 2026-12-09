import { z } from 'zod';

export const deepSeekOptions = {
  max_tokens: 1000,
  response_format: { type: 'json_object' },
  thinking: { type: 'disabled' },
};
export function deepSeekJsonRequest(model: string, system: string, input: string) {
  return {
    model,
    ...deepSeekOptions,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: input },
    ],
  };
}
const envelope = z.object({
  choices: z.tuple([
    z.object({
      finish_reason: z.literal('stop'),
      message: z.object({ content: z.string().max(4096), refusal: z.null().optional() }),
    }),
  ]),
});
export function decodeChatAnswer(raw: unknown): unknown {
  return JSON.parse(envelope.parse(raw).choices[0].message.content);
}
