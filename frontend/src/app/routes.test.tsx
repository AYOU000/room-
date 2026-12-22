import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setAuthSession } from "../lib/auth-session";
import { renderRoute } from "../test/render";

describe("routes", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: "ok" }))));
  });

  afterEach(() => setAuthSession(null));

  it("renders the home page inside the shell", async () => {
    renderRoute("/");

    expect(screen.getByRole("heading", { level: 1, name: /good ideas\s*deserve a challenge/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /room home/i })).toHaveAttribute("href", "/");
    expect(screen.getByRole("contentinfo")).toHaveTextContent("Made for thoughtful disagreement.");
    expect(await screen.findByText("Systems operational")).toBeInTheDocument();
  });

  it("opens sign-in when a visitor starts a debate", async () => {
    const user = userEvent.setup();
    const { router } = renderRoute("/");
    const start = screen.getByRole("link", { name: "Start a debate" });

    expect(start).toHaveAttribute("href", "/login");
    await user.click(start);

    expect(router.state.location.pathname).toBe("/login");
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeInTheDocument();
  });

  it("opens the live lobby when a signed-in member starts a debate", async () => {
    setAuthSession({ userId: "member", accessToken: "fixture" });
    const user = userEvent.setup();
    const { router } = renderRoute("/");
    const start = screen.getByRole("link", { name: "Start a debate" });

    expect(start).toHaveAttribute("href", "/lobby");
    await user.click(start);

    expect(router.state.location.pathname).toBe("/lobby");
    expect(screen.getByRole("heading", { name: "Create a room" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Join a room" })).toBeInTheDocument();
  });

  it("renders the history route", () => {
    renderRoute("/history");
    expect(screen.getByRole("heading", { level: 1, name: /past debates/i })).toBeInTheDocument();
  });

  it("renders the results route for an arbitrary session id", () => {
    renderRoute("/results/s-404");
    expect(screen.getByRole("heading", { level: 1, name: /^results/i })).toBeInTheDocument();
  });

  it("renders the lobby preview route without requiring auth", () => {
    renderRoute("/lobby/preview");
    expect(screen.getByRole("heading", { level: 1, name: /waiting room/i })).toBeInTheDocument();
  });

  it("renders a not-found page for unknown paths", () => {
    renderRoute("/does-not-exist");

    expect(screen.getByRole("heading", { name: /this room doesn't exist/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /back to home/i })).toHaveAttribute("href", "/");
  });
});
