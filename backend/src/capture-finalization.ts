import { prepareInput, type Members } from './evaluation-contracts.js';
import type { LiveKitTranscription } from './livekit-transcription.js';

type Capture = Pick<LiveKitTranscription, 'finish' | 'dispose' | 'buffer' | 'diagnostics'>;

/** Snapshot diagnostics before dispose purges text and closes the buffer. */
export async function finalizeCapture(capture: Capture | undefined, endedAt: number | null,
  topic: string, members: Members | null) {
  if (!capture) return {input:null,captureComplete:false,
    diagnostics:{captureComplete:false,eligible:false,reasons:['CAPTURE_MISSING']}};
  try {
    if (endedAt === null || !members) {
      const diagnostics = capture.diagnostics();
      return {input:null,captureComplete:false,diagnostics:{...diagnostics,captureComplete:false,
        eligible:false,reasons:[...diagnostics.reasons,'FINALIZATION_CONTEXT_MISSING']}};
    }
    await capture.finish(endedAt);
    const segments = capture.buffer.evaluationInput();
    const input = segments ? prepareInput(topic,segments,members) : null;
    const diagnostics = capture.diagnostics();
    if (segments && !input) diagnostics.reasons.push('INPUT_PREPARATION_REJECTED');
    return {input,captureComplete:diagnostics.captureComplete,diagnostics:{...diagnostics,eligible:!!input}};
  } catch {
    const diagnostics = capture.diagnostics();
    return {input:null,captureComplete:false,diagnostics:{...diagnostics,captureComplete:false,
      eligible:false,reasons:[...diagnostics.reasons,'FINALIZATION_FAILED']}};
  } finally { capture.dispose(); }
}
