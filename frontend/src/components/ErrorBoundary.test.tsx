import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "./ErrorBoundary";

function Explode(): never {
  throw new Error("boom");
}

function Toggle() {
  const [exploded, setExploded] = useState(false);
  if (exploded) return <Explode />;
  return (
    <button type="button" onClick={() => setExploded(true)}>
      Explode
    </button>
  );
}

describe("ErrorBoundary", () => {
  // React logs a noisy error for caught exceptions during render — silence it in tests.
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it("renders children when there is no error", () => {
    render(
      <ErrorBoundary>
        <p>Healthy</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText("Healthy")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders the fallback when a child throws", () => {
    render(
      <ErrorBoundary>
        <Explode />
      </ErrorBoundary>,
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/this page crashed/i);
    expect(screen.getByRole("button", { name: /try again/i })).toBeInTheDocument();
  });

  it("resets back to children when the user retries", async () => {
    const user = userEvent.setup();
    render(
      <ErrorBoundary>
        <Toggle />
      </ErrorBoundary>,
    );

    await user.click(screen.getByRole("button", { name: /explode/i }));
    expect(screen.getByRole("alert")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /try again/i }));
    // After reset, children are rendered again; the toggle resets implicitly because its state unmounts.
    expect(screen.getByRole("button", { name: /explode/i })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("uses a custom fallback when supplied", () => {
    render(
      <ErrorBoundary fallback={(reset, error) => <p>Custom: {error?.message} [<button onClick={reset}>R</button>]</p>}>
        <Explode />
      </ErrorBoundary>,
    );
    expect(screen.getByText(/custom: boom/i)).toBeInTheDocument();
  });
});
