import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ScoreCard } from "./ScoreCard";
import type { ParticipantResult } from "./types";

function participant(overrides: Partial<ParticipantResult> = {}): ParticipantResult {
  return {
    participantId: "you",
    displayName: "Amina",
    isYou: true,
    subscores: [
      { criterion: "argument_quality", value: 20 },
      { criterion: "reasoning", value: 19 },
      { criterion: "relevance", value: 20 },
      { criterion: "persuasiveness", value: 19 },
    ],
    total: 78,
    feedback: "Clear thesis.",
    ...overrides,
  };
}

describe("ScoreCard", () => {
  it("shows the four subscores, total out of 100 and feedback", () => {
    render(<ScoreCard participant={participant()} peerTotal={70} />);

    const card = screen.getByRole("article");
    expect(within(card).getByText("Argument quality")).toBeInTheDocument();
    expect(within(card).getByText("Reasoning")).toBeInTheDocument();
    expect(within(card).getByText("Relevance")).toBeInTheDocument();
    expect(within(card).getByText("Persuasiveness")).toBeInTheDocument();

    expect(within(card).getByText("78")).toBeInTheDocument();
    expect(within(card).getByText("/ 100")).toBeInTheDocument();
    expect(within(card).getByText("Higher total")).toBeInTheDocument();
    expect(within(card).getByText("Clear thesis.")).toBeInTheDocument();
  });

  it("shows '— / 25' for missing subscores and does not substitute zero", () => {
    render(
      <ScoreCard
        participant={participant({
          subscores: [
            { criterion: "argument_quality", value: null },
            { criterion: "reasoning", value: null },
            { criterion: "relevance", value: null },
            { criterion: "persuasiveness", value: null },
          ],
          total: null,
          feedback: null,
        })}
        peerTotal={60}
      />,
    );

    expect(screen.getAllByText("— / 25")).toHaveLength(4);
    expect(screen.queryByText(/^0$/)).toBeNull();
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.getByText(/feedback is not available/i)).toBeInTheDocument();
  });

  it("labels a tie as 'Tie', not as higher or lower", () => {
    render(<ScoreCard participant={participant({ total: 70 })} peerTotal={70} />);
    expect(screen.getByText("Tie")).toBeInTheDocument();
    expect(screen.queryByText(/higher total/i)).toBeNull();
    expect(screen.queryByText(/lower total/i)).toBeNull();
  });

  it("does not declare a winner when either side is unscored", () => {
    render(<ScoreCard participant={participant({ total: null })} peerTotal={70} />);
    expect(screen.getByText("No comparison")).toBeInTheDocument();
  });

  it("renders a display name containing markup as plain text", () => {
    render(
      <ScoreCard
        participant={participant({ displayName: "<img src=x onerror=alert(1)>", isYou: false })}
        peerTotal={60}
      />,
    );
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeInTheDocument();
  });

  it("renders feedback containing markup as plain text", () => {
    render(
      <ScoreCard
        participant={participant({ feedback: "<script>alert(1)</script>" })}
        peerTotal={60}
      />,
    );
    expect(document.querySelector("script")).toBeNull();
    expect(screen.getByText("<script>alert(1)</script>")).toBeInTheDocument();
  });
});
