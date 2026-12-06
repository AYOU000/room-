import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ClaimList } from "./ClaimList";
import type { ClaimCheck, ParticipantResult } from "./types";

const participants: ParticipantResult[] = [
  {
    participantId: "you",
    displayName: "Amina",
    isYou: true,
    subscores: [],
    total: null,
    feedback: null,
  },
  {
    participantId: "opponent",
    displayName: "Youssef",
    isYou: false,
    subscores: [],
    total: null,
    feedback: null,
  },
];

const supportedClaim: ClaimCheck = {
  claimId: "c1",
  participantId: "you",
  text: "Remote teams report higher focus hours.",
  label: "supported",
  source: {
    title: "Microsoft Work Trend Index",
    url: "https://example.com/microsoft",
    accessedAt: "2026-11-06T18:42:00Z",
  },
};

const contradictedClaim: ClaimCheck = { ...supportedClaim, claimId: "c2", label: "contradicted" };
const mixedClaim: ClaimCheck = { ...supportedClaim, claimId: "c3", label: "mixed" };
const insufficientClaim: ClaimCheck = {
  claimId: "c4",
  participantId: "opponent",
  text: "Water-cooler chats drive promotions.",
  label: "insufficient",
  source: null,
};

describe("ClaimList", () => {
  it("renders the four claim labels as text", () => {
    render(
      <ClaimList
        claims={[supportedClaim, contradictedClaim, mixedClaim, insufficientClaim]}
        participants={participants}
      />,
    );
    expect(screen.getByText("Supported")).toBeInTheDocument();
    expect(screen.getByText("Contradicted")).toBeInTheDocument();
    expect(screen.getByText("Mixed")).toBeInTheDocument();
    expect(screen.getByText("Insufficient evidence")).toBeInTheDocument();
  });

  it("opens sources in a new tab with rel=noopener noreferrer", () => {
    render(<ClaimList claims={[supportedClaim]} participants={participants} />);
    const link = screen.getByRole("link", { name: /microsoft work trend index/i });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveAttribute("href", "https://example.com/microsoft");
  });

  it("renders 'verification unavailable' when a claim has no source — not shown as false", () => {
    render(<ClaimList claims={[insufficientClaim]} participants={participants} />);
    expect(screen.getByText(/verification unavailable/i)).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText("Contradicted")).toBeNull();
  });

  it("renders an empty-state message when no claims are present", () => {
    render(<ClaimList claims={[]} participants={participants} />);
    expect(screen.getByText(/no factual claims were found/i)).toBeInTheDocument();
  });

  it("marks a claim with an unknown speaker as 'Unknown speaker'", () => {
    const orphan: ClaimCheck = { ...supportedClaim, participantId: "ghost" };
    render(<ClaimList claims={[orphan]} participants={participants} />);
    expect(screen.getByText("Unknown speaker")).toBeInTheDocument();
  });
});
