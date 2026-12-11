import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setAuthSession } from "../lib/auth-session";
import { renderRoute } from "../test/render";

const code = "AbC_".repeat(10) + "xyz";
const history = { page: 1, pageSize: 100, totalEntries: 1, totalPages: 1, entries: [{ sessionId: "s1", topic: "Real topic", opponentName: "Bo",
  startedAt: "2026-12-01T00:00:00Z", durationMinutes: 10, status: "completed", evaluation: "completed", scores: { you: 80, opponent: 70 } }] };

describe("signed-in dashboard", () => {
  afterEach(() => setAuthSession(null));

  it("shows the member's own history and creates a real room", async () => {
    const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(
      url.includes("/history") ? history : url.endsWith("/api/rooms") ? { inviteCode: code, room: { id: "r1" } } : { status: "ok" })));
    vi.stubGlobal("fetch", fetchMock);
    setAuthSession({ userId: "u1", accessToken: "t", displayName: "Ayoub" });
    const user = userEvent.setup();
    renderRoute("/dashboard");

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Welcome back, Ayoub");
    expect(await screen.findByText("Real topic")).toBeInTheDocument();
    expect(screen.queryByText("SAMPLE DATA")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Topic"), "A real debate topic");
    await user.click(screen.getByRole("button", { name: /create room/i }));
    expect(await screen.findByRole("link", { name: /open your waiting room/i })).toHaveAttribute("href", "/lobby?room=r1");
    expect(screen.getByText(code)).toBeInTheDocument();
  });
});
