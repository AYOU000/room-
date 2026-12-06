// SAMPLE DATA ONLY. Replace with real evaluation responses when the backend wires them.
import type { ClaimCheck, ParticipantResult, ResultState, SessionResult } from "./types";

function participant(
  id: string,
  name: string,
  isYou: boolean,
  values: [number | null, number | null, number | null, number | null],
  feedback: string | null,
): ParticipantResult {
  const subscores = (["argument_quality", "reasoning", "relevance", "persuasiveness"] as const).map((criterion, index) => ({
    criterion,
    value: values[index],
  }));
  const allScored = values.every((value): value is number => value !== null);
  const total = allScored ? (values as number[]).reduce((sum, value) => sum + value, 0) : null;
  return { participantId: id, displayName: name, isYou, subscores, total, feedback };
}

const claimsWin: ClaimCheck[] = [
  {
    claimId: "c1",
    participantId: "you",
    text: "Teams at fully remote companies self-report higher focus hours than teams on three-day office rotations.",
    label: "supported",
    source: {
      title: "Microsoft New Future of Work Report 2023",
      url: "https://www.microsoft.com/en-us/research/project/the-new-future-of-work/",
      accessedAt: "2026-11-06T18:42:00Z",
    },
  },
  {
    claimId: "c2",
    participantId: "opponent",
    text: "Fully remote teams onboard new hires 40% faster.",
    label: "contradicted",
    source: {
      title: "Harvard Business Review — Onboarding Remote Workers (2024)",
      url: "https://hbr.org/2024/04/onboarding-remote-workers",
      accessedAt: "2026-11-06T18:42:00Z",
    },
  },
  {
    claimId: "c3",
    participantId: "you",
    text: "Companies report savings on real estate between 15% and 35%.",
    label: "mixed",
    source: {
      title: "Gartner CFO Priorities 2025",
      url: "https://www.gartner.com/en/finance",
      accessedAt: "2026-11-06T18:42:00Z",
    },
  },
  {
    claimId: "c4",
    participantId: "opponent",
    text: "Water-cooler conversations are a major driver of promotions.",
    label: "insufficient",
    source: null,
  },
];

const completedWin: SessionResult = {
  state: "completed",
  sessionId: "s-1042",
  topic: "Remote work makes teams more productive",
  startedAt: "2026-11-06T18:30:00Z",
  durationMinutes: 10,
  participants: [
    participant("you", "Amina", true, [20, 19, 20, 19], "Clear thesis in the opening. Strong rebuttal on the onboarding claim with a specific study. One section drifted into anecdote without evidence — tighten by naming the source."),
    participant("opponent", "Youssef", false, [18, 18, 17, 18], "Good structure and confident delivery. One statistic was off; checking a source before using it would strengthen similar arguments next time."),
  ],
  claims: claimsWin,
  incompleteCapture: false,
};

const completedTie: SessionResult = {
  state: "completed",
  sessionId: "s-1027",
  topic: "Universities should drop entrance exams",
  startedAt: "2026-11-01T11:00:00Z",
  durationMinutes: 20,
  participants: [
    participant("you", "Amina", true, [17, 18, 17, 17], "Steady argument throughout. Your definition of \"merit\" helped frame the debate. A concrete counter-example to your opponent's point on predictive validity would raise the ceiling."),
    participant("opponent", "Lina", false, [18, 17, 17, 17], "Well-sourced rebuttal on predictive validity. Lost momentum toward the end — a short summary would have helped close."),
  ],
  claims: [
    {
      claimId: "c1",
      participantId: "you",
      text: "Grade inflation has outpaced the signal value of secondary-school marks.",
      label: "mixed",
      source: {
        title: "OECD Education at a Glance 2025",
        url: "https://www.oecd.org/education/education-at-a-glance/",
        accessedAt: "2026-11-01T11:20:00Z",
      },
    },
    {
      claimId: "c2",
      participantId: "opponent",
      text: "Standardized entrance exams predict first-year GPA with r ≈ 0.4.",
      label: "supported",
      source: {
        title: "National Academies — Value of Standardized Testing (2023)",
        url: "https://www.nationalacademies.org/our-work/standardized-testing",
        accessedAt: "2026-11-01T11:20:00Z",
      },
    },
  ],
  incompleteCapture: false,
};

const incompleteCapture: SessionResult = {
  state: "completed",
  sessionId: "s-1031",
  topic: "Social media does more harm than good for teenagers",
  startedAt: "2026-11-03T16:45:00Z",
  durationMinutes: 10,
  participants: [
    participant("you", "Amina", true, [null, null, null, null], null),
    participant("opponent", "Omar", false, [16, 15, 17, 16], "Fewer than the required words were captured for your side, so no score is shown for you. Your opponent's capture was complete."),
  ],
  claims: [],
  incompleteCapture: true,
};

const pending: SessionResult = {
  state: "pending",
  sessionId: "s-1039",
  topic: "Cities should ban private cars from their centres",
  reason: null,
};

const processing: SessionResult = {
  state: "processing",
  sessionId: "s-1039b",
  topic: "Cities should ban private cars from their centres",
  reason: "Evaluation is running. This usually finishes within a minute.",
};

const failed: SessionResult = {
  state: "failed",
  sessionId: "s-1033",
  topic: "Public libraries should remain free for everyone",
  reason: "The evaluation service was unavailable for this debate. Try reloading the page in a few minutes.",
};

const unavailable: SessionResult = {
  state: "unavailable",
  sessionId: "s-1020",
  topic: "Nuclear power is essential for climate goals",
  reason: "This debate was cancelled before it started, so there is nothing to score.",
};

// Scenario map for the preview switcher on the Results page.
export const sampleScenarios = {
  "completed-win": completedWin,
  "completed-tie": completedTie,
  "incomplete-capture": incompleteCapture,
  pending,
  processing,
  failed,
  unavailable,
} as const satisfies Record<string, SessionResult>;

export type ScenarioKey = keyof typeof sampleScenarios;

export const scenarioOrder: ScenarioKey[] = [
  "completed-win",
  "completed-tie",
  "incomplete-capture",
  "pending",
  "processing",
  "failed",
  "unavailable",
];

export const scenarioLabel: Record<ScenarioKey, string> = {
  "completed-win": "Completed — score difference",
  "completed-tie": "Completed — tie",
  "incomplete-capture": "Completed — one side had incomplete capture",
  pending: "Pending",
  processing: "Processing",
  failed: "Failed",
  unavailable: "Unavailable",
};

export function sampleScenarioForSession(sessionId: string): ScenarioKey {
  return scenarioOrder.find(key => sampleScenarios[key].sessionId === sessionId) ?? "completed-win";
// Lookup by sessionId so that clicking a row in Recent Debates lands on a coherent sample.
// Unknown ids fall back to completed-win.
const bySessionId: Record<string, SessionResult> = {
  "s-1042": completedWin,
  "s-1027": completedTie,
  "s-1031": incompleteCapture,
  "s-1039": pending,
  "s-1020": unavailable,
  "s-1033": failed,
};

export function getSampleResult(sessionId: string): SessionResult {
  return bySessionId[sessionId] ?? { ...completedWin, sessionId };
}

export function getScenarioForState(state: ResultState, prefer: ScenarioKey): SessionResult {
  const chosen = sampleScenarios[prefer];
  if (chosen.state === state) return chosen;
  // Fallback: first scenario in order with matching state.
  const match = scenarioOrder.find((key) => sampleScenarios[key].state === state);
  return match ? sampleScenarios[match] : chosen;
}
