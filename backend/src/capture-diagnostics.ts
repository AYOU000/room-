// Bounded, content-free codes only. Never log provider messages, PCM, speech,
// topic, account IDs, track IDs, credentials or arbitrary exception strings.
export type CaptureGap =
  | 'UNSPECIFIED_CAPTURE_GAP' | 'RUNTIME_RECOVERY' | 'INVALID_TRACK' | 'DUPLICATE_TRACK'
  | 'INVALID_SEGMENT' | 'CONFLICTING_SEGMENT' | 'BUFFER_LIMIT' | 'TRACK_INTERRUPTED'
  | 'SEGMENT_AFTER_END' | 'ASR_STARTUP_TIMEOUT' | 'ASR_TRANSPORT_ERROR'
  | 'ASR_PREMATURE_CLOSE' | 'ASR_INVALID_MESSAGE' | 'ASR_INVALID_TIMING'
  | 'ASR_SUMMARY_MISMATCH' | 'ASR_BACKPRESSURE' | 'ASR_DRAIN_TIMEOUT'
  | 'ASR_STREAM_FAILED' | 'PCM_STREAM_ENDED' | 'INVALID_PCM'
  | 'RTC_READ_FAILED' | 'RTC_CONNECTION_FAILED' | 'RTC_SUBSCRIPTION_FAILED'
  | 'RTC_RECONNECT' | 'RTC_DISCONNECTED' | 'NO_AUDIO' | 'START_COVERAGE_GAP'
  | 'END_COVERAGE_GAP' | 'PCM_CLOCK_GAP'
  | 'RTC_STOP_TIMEOUT' | 'ASR_OPEN_TIMEOUT' | 'ASR_WRITE_TIMEOUT'
  | 'ASR_SUMMARY_TIMEOUT' | 'ASR_CLOSE_TIMEOUT'
  | 'ASR_DECODER_NO_PROGRESS' | 'ASR_INFERENCE_FAILED';

// SRS lifecycle budget. Report overruns separately from transport failures:
// a valid final can arrive after five seconds on a CPU-only recognizer.
export const SRS_DRAIN_LIMIT_MS = 5_000;

// CPU ASR can finish after audio capture stops. This bounds processing time,
// not the accepted audio interval; a complete summary and clean close remain required.
export const ASR_DRAIN_TIMEOUT_MS = 30_000;
