import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderRoute } from "../test/render";

describe("ResultsPage", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: "ok" }))));
  });

  it("renders the completed scenario with two score cards, rubric and claim checks", () => {
    renderRoute("/results/s-1042");
    expect(screen.getByRole("heading", { level: 1, name: /^results/i })).toBeInTheDocument();

    const youCard = screen.getByRole("article", { name: /your scores/i });
    const opponentCard = screen.getByRole("article", { name: /opponent scores/i });
    expect(youCard).toBeInTheDocument();
    expect(opponentCard).toBeInTheDocument();

    expect(screen.getByRole("heading", { name: /claim checks/i })).toBeInTheDocument();
    expect(screen.getByText(/ai assessment, not proof/i)).toBeInTheDocument();
  });

  it("opens a linked failed sample without displaying an unrelated winning score", () => {
    renderRoute("/results/s-1033");
    expect(screen.getByRole("heading", { level: 1, name: /evaluation failed/i })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /^failed$/i })).toBeChecked();
    expect(screen.queryByRole("article", { name: /your scores/i })).toBeNull();
  });

  it("labels unknown sample links with the displayed fixture and never requests official scores", () => {
    const sessionId = "00000000-0000-4000-8000-000000000001";
    renderRoute("/results/" + sessionId);
    expect(screen.getByText("S-1042")).toBeInTheDocument();
    expect(screen.queryByText(sessionId)).toBeNull();
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes("/api/sessions/"))).toBe(false);
  });

  it("switches to the tie scenario and keeps ties as ties — no winner label", async () => {
    const user = userEvent.setup();
    renderRoute("/results/s-1042");

    await user.click(screen.getByRole("radio", { name: /completed — tie/i }));
    const cards = screen.getAllByRole("article");
    cards.forEach((card) => {
      expect(card).not.toHaveTextContent(/higher total/i);
      expect(card).not.toHaveTextContent(/lower total/i);
    });
    expect(screen.getAllByText("Tie").length).toBeGreaterThanOrEqual(2);
  });

  it("shows '— / 25' for the unscored side under incomplete capture and never a winner", async () => {
    const user = userEvent.setup();
    renderRoute("/results/s-1031");

    await user.click(screen.getByRole("radio", { name: /incomplete capture/i }));
    expect(screen.getByRole("status", { name: /capture notice/i })).toHaveTextContent(/partial capture/i);
    expect(screen.getAllByText("— / 25").length).toBeGreaterThanOrEqual(4);
    expect(screen.queryByText(/higher total/i)).toBeNull();
  });

  it("shows the state banner for pending, processing, failed and unavailable", async () => {
    const user = userEvent.setup();
    renderRoute("/results/s-1042");

    await user.click(screen.getByRole("radio", { name: /^pending$/i }));
    expect(screen.getByRole("heading", { level: 3, name: /evaluation queued/i })).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: /^processing$/i }));
    expect(screen.getByRole("heading", { level: 3, name: /evaluating/i })).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: /^failed$/i }));
    expect(screen.getByRole("alert")).toHaveTextContent(/evaluation failed/i);

    await user.click(screen.getByRole("radio", { name: /^unavailable$/i }));
    expect(screen.getByRole("heading", { level: 3, name: /no evaluation available/i })).toBeInTheDocument();
  });

  it("links sources in claim checks with rel=noopener noreferrer", () => {
    renderRoute("/results/s-1042");
    const links = screen.getAllByRole("link");
    const sourceLinks = links.filter((link) => link.getAttribute("target") === "_blank");
    expect(sourceLinks.length).toBeGreaterThan(0);
    sourceLinks.forEach((link) => expect(link).toHaveAttribute("rel", "noopener noreferrer"));
  });
});
