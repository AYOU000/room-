// View models for the results page. Backend owners map the real transcript/evaluation
// responses onto these shapes when they wire /api/sessions/:id/results (or equivalent)
// in place of ./sampleResults.

export type ResultState =
  | "pending"
  | "processing"
  | "completed"
  | "failed"
  | "unavailable";

// One of the four 0–25 rubric criteria. Server computes each; code computes the total.
export type Subscore = {
  criterion: "argument_quality" | "reasoning" | "relevance" | "persuasiveness";
  // null means the criterion could not be scored (e.g. incomplete capture for this speaker).
  // Render as "— / 25", never as 0.
  value: number | null;
};

export type ParticipantResult = {
  participantId: string;
  displayName: string;
  isYou: boolean;
  // Each of the four subscores. Missing → null. Order follows SRS.
  subscores: Subscore[];
  // Server-computed total across the four criteria. null when any subscore is null or
  // the evaluation could not be completed for this speaker.
  total: number | null;
  // Bounded feedback paragraph. 0–500 chars per SRS NFR; UI renders as plain text.
  feedback: string | null;
};

export type ClaimLabel = "supported" | "contradicted" | "mixed" | "insufficient";

export type ClaimSource = {
  title: string;
  url: string;
  accessedAt: string; // ISO 8601 UTC
};

export type ClaimCheck = {
  claimId: string;
  participantId: string;
  text: string;
  label: ClaimLabel;
  // Null source → UI renders "verification unavailable" instead of pretending no source means false.
  source: ClaimSource | null;
};

// Narrowed shape for each ResultState. Keeps UI render logic honest.
export type SessionResult =
  | {
      state: "completed";
      sessionId: string;
      topic: string;
      startedAt: string;
      durationMinutes: number;
      participants: [ParticipantResult, ParticipantResult];
      claims: ClaimCheck[];
      // True when fewer than the required words were captured for at least one participant
      // (SRS: incomplete-capture is honest, never fabricated).
      incompleteCapture: boolean;
    }
  | {
      state: "pending" | "processing" | "failed" | "unavailable";
      sessionId: string;
      topic: string;
      // Human-readable reason for non-completed states. Used in the StateBanner body.
      reason: string | null;
    };
