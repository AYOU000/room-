import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderRoute } from "../test/render";

describe("HistoryPage", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: "ok" }))));
  });

  it("renders the heading, first page of 10 entries and the pagination controls", () => {
    renderRoute("/history");

    expect(screen.getByRole("heading", { level: 1, name: /past debates/i })).toBeInTheDocument();
    const list = screen.getByRole("list", { name: /debate history/i });
    expect(within(list).getAllByRole("listitem")).toHaveLength(10);
    expect(screen.getByText(/page 1 of/i)).toBeInTheDocument();
  });

  it("advances to the next page when Next is pressed", async () => {
    const user = userEvent.setup();
    renderRoute("/history");

    await user.click(screen.getByRole("button", { name: /next page/i }));
    expect(screen.getByText(/page 2 of/i)).toBeInTheDocument();
    const list = screen.getByRole("list", { name: /debate history/i });
    expect(within(list).getAllByRole("listitem").length).toBeGreaterThan(0);
  });

  it("shows the empty state scenario with a start-a-debate CTA", async () => {
    const user = userEvent.setup();
    renderRoute("/history");

    await user.click(screen.getByRole("radio", { name: /^empty$/i }));
    expect(screen.getByText(/no debates yet/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /start a debate/i })).toHaveAttribute("href", "/dashboard");
    expect(screen.queryByRole("list", { name: /debate history/i })).toBeNull();
  });

  it("shows a loading placeholder and an error alert via the scenario switcher", async () => {
    const user = userEvent.setup();
    renderRoute("/history");

    await user.click(screen.getByRole("radio", { name: /^loading$/i }));
    expect(screen.getByRole("status", { name: /loading history/i })).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: /^error$/i }));
    expect(screen.getByRole("alert")).toHaveTextContent(/couldn't load your history/i);
    expect(screen.getByRole("button", { name: /try again/i })).toBeInTheDocument();
  });

  it("is reachable from the dashboard full-history link", () => {
    renderRoute("/dashboard");
    expect(screen.getByRole("link", { name: /full history/i })).toHaveAttribute("href", "/history");
  });
});
