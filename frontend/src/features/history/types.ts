// View models for the private history page. Backend owners map the real
// GET /api/history?page=&limit= response onto these shapes when they wire it.

export type HistoryStatus = "completed" | "cancelled" | "interrupted";
export type HistoryEvaluation =
  | "pending"
  | "processing"
  | "completed"
  | "failed"
  | "unavailable";

export type HistoryEntry = {
  sessionId: string;
  topic: string;
  // ISO 8601 UTC, when the debate started. Cancelled rows still carry a creation time.
  startedAt: string;
  durationMinutes: number;
  opponentName: string;
  status: HistoryStatus;
  evaluation: HistoryEvaluation;
  // Totals out of 100. Present only when evaluation === "completed".
  scores?: { you: number; opponent: number };
};

// What the paginated API returns.
export type HistoryPage = {
  page: number;
  pageSize: number;
  totalEntries: number;
  totalPages: number;
  entries: HistoryEntry[];
};
