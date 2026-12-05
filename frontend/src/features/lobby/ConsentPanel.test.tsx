import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ConsentPanel } from "./ConsentPanel";

describe("ConsentPanel", () => {
  const details = { topic: "Topic X", durationMinutes: 10 };

  it("renders the five required points", () => {
    render(<ConsentPanel details={details} checked={false} onCheckedChange={() => {}} />);

    expect(screen.getByRole("heading", { name: /before you mark yourself ready/i })).toBeInTheDocument();
    expect(screen.getByText("Topic and length")).toBeInTheDocument();
    expect(screen.getByText("AI limitations")).toBeInTheDocument();
    expect(screen.getByText("Local transcript — temporary")).toBeInTheDocument();
    expect(screen.getByText("External processing")).toBeInTheDocument();
    expect(screen.getByText("Retained results")).toBeInTheDocument();
  });

  it("shows topic and duration in the first point", () => {
    render(<ConsentPanel details={details} checked={false} onCheckedChange={() => {}} />);
    expect(screen.getByText(/"Topic X"/)).toBeInTheDocument();
    expect(screen.getByText(/10 minutes/)).toBeInTheDocument();
  });

  it("renders topic containing markup as plain text", () => {
    render(
      <ConsentPanel
        details={{ topic: "<img src=x onerror=alert(1)>", durationMinutes: 10 }}
        checked={false}
        onCheckedChange={() => {}}
      />,
    );
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText(/<img src=x onerror=alert\(1\)>/)).toBeInTheDocument();
  });

  it("toggles the checkbox", async () => {
    const user = userEvent.setup();
    const onCheckedChange = vi.fn();
    render(<ConsentPanel details={details} checked={false} onCheckedChange={onCheckedChange} />);

    await user.click(screen.getByRole("checkbox"));
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });

  it("disables the checkbox when the lobby is busy", () => {
    render(
      <ConsentPanel details={details} checked={false} onCheckedChange={() => {}} disabled />,
    );
    expect(screen.getByRole("checkbox")).toBeDisabled();
  });
});
