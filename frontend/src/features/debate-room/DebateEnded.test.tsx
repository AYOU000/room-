import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { DebateEnded } from "./DebateEnded";

function renderEnded(topic: string, sessionId = "s-1") {
  return render(
    <MemoryRouter>
      <DebateEnded reason="timer" topic={topic} sessionId={sessionId} />
    </MemoryRouter>,
  );
}

describe("DebateEnded", () => {
  it("renders the end-reason headline and body", () => {
    renderEnded("Topic X");
    expect(screen.getByRole("heading", { level: 1, name: /time's up/i })).toBeInTheDocument();
    expect(screen.getByText(/ran its full length/i)).toBeInTheDocument();
  });

  it("links to /results/:sessionId", () => {
    renderEnded("Topic X", "s-42");
    expect(screen.getByRole("link", { name: /view results/i })).toHaveAttribute(
      "href",
      "/results/s-42",
    );
    expect(screen.getByRole("link", { name: /back to dashboard/i })).toHaveAttribute(
      "href",
      "/dashboard",
    );
  });

  it("renders a topic containing markup as plain text", () => {
    renderEnded("<img src=x onerror=alert(1)>");
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText(/<img src=x onerror=alert\(1\)>/)).toBeInTheDocument();
  });

  it("URL-encodes the session id in the results link", () => {
    renderEnded("Topic X", "weird/id?x=1");
    const link = screen.getByRole("link", { name: /view results/i });
    expect(link).toHaveAttribute("href", "/results/weird%2Fid%3Fx%3D1");
  });
});
