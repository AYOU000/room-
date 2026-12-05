import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ConfirmDialog } from "./ConfirmDialog";

function setup(destructive = true) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  render(
    <ConfirmDialog
      open
      destructive={destructive}
      title="Discard changes?"
      body={<p>Nothing is saved. This can't be undone.</p>}
      confirmLabel="Discard"
      cancelLabel="Keep editing"
      onConfirm={onConfirm}
      onCancel={onCancel}
    />,
  );
  return { onConfirm, onCancel };
}

describe("ConfirmDialog", () => {
  it("focuses the cancel button for destructive dialogs", () => {
    setup(true);
    expect(screen.getByRole("button", { name: /keep editing/i })).toHaveFocus();
  });

  it("focuses the confirm button for non-destructive dialogs", () => {
    setup(false);
    expect(screen.getByRole("button", { name: /discard/i })).toHaveFocus();
  });

  it("calls onCancel when Escape is pressed", async () => {
    const user = userEvent.setup();
    const { onCancel } = setup();
    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("calls onConfirm when confirm is activated", async () => {
    const user = userEvent.setup();
    const { onConfirm } = setup();
    await user.click(screen.getByRole("button", { name: /discard/i }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("traps focus within the dialog on Tab / Shift+Tab", async () => {
    const user = userEvent.setup();
    setup();
    const cancel = screen.getByRole("button", { name: /keep editing/i });
    const confirm = screen.getByRole("button", { name: /discard/i });

    expect(cancel).toHaveFocus();
    await user.tab();
    expect(confirm).toHaveFocus();
    // Tab at end should wrap to the first.
    await user.tab();
    expect(cancel).toHaveFocus();
    // Shift+Tab at start should wrap to the last.
    await user.tab({ shift: true });
    expect(confirm).toHaveFocus();
  });

  it("renders nothing when closed", () => {
    render(
      <ConfirmDialog
        open={false}
        title="Hidden"
        body={<p>Hidden body</p>}
        confirmLabel="Y"
        cancelLabel="N"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("renders body containing markup as plain React nodes without HTML injection", () => {
    render(
      <ConfirmDialog
        open
        title="X"
        body={"<img src=x onerror=alert(1)>"}
        confirmLabel="Y"
        cancelLabel="N"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeInTheDocument();
  });
});
