import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Pagination } from "./Pagination";

describe("Pagination", () => {
  it("shows the current page, total pages and the visible range", () => {
    render(
      <Pagination page={2} totalPages={3} totalEntries={23} pageSize={10} onChange={() => {}} />,
    );
    expect(screen.getByText("Page 2 of 3")).toBeInTheDocument();
    expect(screen.getByText(/showing/i)).toHaveTextContent(/showing\s+11.{1,3}20\s+of\s+23/i);
  });

  it("disables Previous on page 1 and Next on the last page", () => {
    const { rerender } = render(
      <Pagination page={1} totalPages={3} totalEntries={23} pageSize={10} onChange={() => {}} />,
    );
    expect(screen.getByRole("button", { name: /previous page/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /next page/i })).not.toBeDisabled();

    rerender(
      <Pagination page={3} totalPages={3} totalEntries={23} pageSize={10} onChange={() => {}} />,
    );
    expect(screen.getByRole("button", { name: /previous page/i })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: /next page/i })).toBeDisabled();
  });

  it("calls onChange with the next/previous page number", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Pagination page={2} totalPages={3} totalEntries={23} pageSize={10} onChange={onChange} />,
    );
    await user.click(screen.getByRole("button", { name: /next page/i }));
    expect(onChange).toHaveBeenLastCalledWith(3);
    await user.click(screen.getByRole("button", { name: /previous page/i }));
    expect(onChange).toHaveBeenLastCalledWith(1);
  });

  it("reports empty results without a visible range", () => {
    render(
      <Pagination page={1} totalPages={1} totalEntries={0} pageSize={10} onChange={() => {}} />,
    );
    expect(screen.getByText(/no debates to page through/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /previous page/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /next page/i })).toBeDisabled();
  });
});
