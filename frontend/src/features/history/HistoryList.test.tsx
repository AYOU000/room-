import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { HistoryList } from "./HistoryList";
import type { HistoryEntry } from "./types";

const entries: HistoryEntry[] = [
  {
    sessionId: "s-100",
    topic: "Topic A",
    opponentName: "B",
    startedAt: "2026-11-06T18:30:00Z",
    durationMinutes: 10,
    status: "completed",
    evaluation: "completed",
    scores: { you: 80, opponent: 70 },
  },
  {
    sessionId: "s-200",
    topic: "Topic Tie",
    opponentName: "C",
    startedAt: "2026-11-05T18:30:00Z",
    durationMinutes: 15,
    status: "completed",
    evaluation: "completed",
    scores: { you: 70, opponent: 70 },
  },
  {
    sessionId: "s-300",
    topic: "Topic Unavailable",
    opponentName: "D",
    startedAt: "2026-11-04T18:30:00Z",
    durationMinutes: 10,
    status: "interrupted",
    evaluation: "unavailable",
  },
  {
    sessionId: "s-400",
    topic: "Topic Cancelled",
    opponentName: "E",
    startedAt: "2026-11-03T18:30:00Z",
    durationMinutes: 10,
    status: "cancelled",
    evaluation: "unavailable",
  },
  {
    sessionId: "s-500",
    topic: "Topic Processing",
    opponentName: "F",
    startedAt: "2026-11-02T18:30:00Z",
    durationMinutes: 10,
    status: "completed",
    evaluation: "processing",
  },
];

function renderList(items: HistoryEntry[] = entries) {
  return render(
    <MemoryRouter>
      <HistoryList entries={items} />
    </MemoryRouter>,
  );
}

describe("HistoryList", () => {
  it("renders one row per entry with topic, duration, opponent and status", () => {
    renderList();
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(entries.length);
    expect(screen.getByText("Topic A")).toBeInTheDocument();
    expect(screen.getByText(/vs B/)).toBeInTheDocument();
    expect(screen.getAllByText(/\d+ min/)[0]).toBeInTheDocument();
    expect(screen.getByText("Interrupted")).toBeInTheDocument();
    expect(screen.getByText("Cancelled")).toBeInTheDocument();
    expect(screen.getAllByText("Completed").length).toBeGreaterThan(0);
  });

  it("links each row to /results/:sessionId", () => {
    renderList();
    const links = screen.getAllByRole("link");
    expect(links[0]).toHaveAttribute("href", "/results/s-100");
    expect(links[1]).toHaveAttribute("href", "/results/s-200");
  });

  it("shows ties as ties — not as higher or lower", () => {
    renderList();
    const tieRow = screen.getByRole("link", { name: /topic tie/i });
    expect(within(tieRow).getByText("Tie")).toBeInTheDocument();
    expect(within(tieRow).queryByText(/higher score/i)).toBeNull();
    expect(within(tieRow).queryByText(/lower score/i)).toBeNull();
  });

  it("shows the correct evaluation label for non-completed rows and no fabricated score", () => {
    renderList();
    const interrupted = screen.getByRole("link", { name: /topic unavailable/i });
    expect(within(interrupted).getByText("No evaluation")).toBeInTheDocument();
    expect(within(interrupted).queryByText(/0 – 0/)).toBeNull();

    const processing = screen.getByRole("link", { name: /topic processing/i });
    expect(within(processing).getByText("Evaluating…")).toBeInTheDocument();
  });

  it("renders a topic containing markup as plain text", () => {
    renderList([
      { ...entries[0]!, topic: "<img src=x onerror=alert(1)>" },
    ]);
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeInTheDocument();
  });
});
