// Synthetic operator acceptance. Only an explicit mode enables a paid operation.
import { randomUUID } from 'node:crypto';
import { TranscriptBuffer } from '../src/transcript-buffer.js';
import { prepareInput, scoreOutput, type Members } from '../src/evaluation-contracts.js';
import { configuredProvider } from '../src/evaluation-provider.js';
import { maxToolBytes, type ToolReply, type ToolRequest } from '../src/deepseek-retrieval.js';
import { fixtureProvider } from './evaluation-fixture.js';

import {
  exampleDomainEvidence,
  fetchAcceptance,
  replayAcceptance,
  searchAcceptance,
} from './deepseek-acceptance-tools.js';

function scoreInput(members: Members) {
  const buffer = new TranscriptBuffer(randomUUID(), members, 120000);
  const speech = [
    {
      speaker: 'speaker1',
      text: 'A later closing time would let more students visit after school. A small pilot could measure attendance before expanding the schedule. We could count visits in broad time bands, ask volunteers what they needed, and publish the operating cost alongside those numbers. If the trial reaches people who cannot attend during the day, keeping the extra hours would have a clear public benefit.',
    },
    {
      speaker: 'speaker2',
      text: 'The library could first survey residents and staff. Sunday opening may serve more people than extending every weekday evening. Staff need predictable shifts, and a survey could show whether the same budget would buy more reading support at the busiest times. I would compare two timetables over a fixed period and ask community groups about access before making a permanent commitment.',
    },
  ];
  try {
    speech.forEach((line, i) =>
      buffer.bindTrack('fixture' + i, members[i])!({
        segmentId: randomUUID(),
        revision: 0,
        isFinal: true,
        startMs: 0,
        endMs: 30000,
        text: line.text,
      }),
    );
    buffer.freeze();
    const input = prepareInput('Library opening hours', buffer.evaluationInput() ?? [], members);
    if (!input) throw new Error('INELIGIBLE_FIXTURE');
    return input;
  } finally {
    buffer.purge();
  }
}

async function callTool(request: ToolRequest, key: string, signal: AbortSignal) {
  const operation = 'query' in request.body ? 'SEARCH' : 'FETCH';
  console.log('Starting DeepSeek operation:', operation);
  const response = await fetch(request.url, {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify(request.body),
  });
  console.log('DeepSeek', operation, 'HTTP status:', response.status);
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

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !['--offline', '--live-score', '--live-tools', '--live-fetch'].includes(args[0]))
    throw new Error('CHOOSE_ONE_MODE');
  const mode = args[0];
  const key = mode === '--offline' ? '' : process.env.DEEPSEEK_API_KEY?.trim();
  if (mode !== '--offline' && !key) throw new Error('MISSING_PROCESS_KEY');
  const signal = AbortSignal.timeout(60_000);
  if (mode === '--offline' || mode === '--live-score') {
    const provider =
      mode === '--offline'
        ? fixtureProvider
        : configuredProvider({
            EVALUATION_PROVIDER: 'deepseek',
            EVALUATION_MODEL: 'deepseek-flash',
            EVALUATION_API_KEY: key,
            EVALUATION_APPROVED: 'true',
            EVALUATION_CONSENT_VERSION: 'synthetic-acceptance-only',
          });
    if (!provider) throw new Error('INVALID_CONFIGURATION');
    const members: Members = [randomUUID(), randomUUID()];
    const rows = scoreOutput(await provider.evaluate(scoreInput(members), signal), members);
    console.log('PASS scoring schema, two speakers, server totals:', rows.map((r) => r.total).join(', '));
    if (mode === '--live-score') return;
  }
  async function run<T>(steps: Generator<ToolRequest, T, ToolReply>) {
    let step = steps.next();
    while (!step.done) {
      const reply =
        mode === '--offline' ? replayAcceptance(step.value) : await callTool(step.value, key!, signal);
      step = steps.next(reply);
    }
    return step.value;
  }
  if (mode !== '--live-fetch') {
    const pages = await run(
      searchAcceptance((counts) => console.log('Search selection:', JSON.stringify(counts))),
    );
    if (!pages.length) throw new Error('NO_APPROVED_SEARCH_HIT');
    const evidence = exampleDomainEvidence(pages[0]);
    console.log('PASS search-derived evidence for the synthetic example.com claim:', evidence.sourceId);
    console.log('Validated citation:', JSON.stringify(evidence.citation));
  }
  if (mode === '--offline' || mode === '--live-fetch') {
    await run(fetchAcceptance());
    console.log('PASS standalone Fetch connectivity for the fixed IANA Example Domains page.');
  }
}
main().catch((error) => {
  // Never print provider bodies, requests, tokens, or model-generated error text.
  const code =
    error instanceof Error &&
    /^(CHOOSE_ONE_MODE|MISSING_PROCESS_KEY|INVALID_CONFIGURATION|NO_APPROVED_SEARCH_HIT|SOURCE_PASSAGE_NOT_FOUND|TOOL_HTTP_\d{3}|EMPTY_RESPONSE|RESPONSE_TOO_LARGE)$/.test(
      error.message,
    )
      ? error.message
      : 'REQUEST_OR_VALIDATION_FAILED';
  console.error('Acceptance ended:', code);
  process.exitCode = 1;
});
