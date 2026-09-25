import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CheckInRound } from "./check-in-round";
const { save, refresh } = vi.hoisted(() => ({ save: vi.fn(), refresh: vi.fn() }));
vi.mock("@/app/dispatcher/actions", () => ({ saveCheckInAction: save }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const orders = [101, 102].map(roNumber => ({ roNumber, customerName: "Customer", year: 2025, model: "Truck", techName: "Alex", techNumber: 1, blockerState: null }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
async function fill() {
  const user = userEvent.setup();
  for (const [label, value] of [[/1. Status/, "Repairing"], [/2. Action completed/, "Repair performed"], [/3. Blocker/, "None"], [/4. Next step/, "Road test/QC"]] as const) await user.selectOptions(screen.getByLabelText(label), value);
  return user;
}
describe("check-in round", () => {
  it("saves in queue order, resets required choices, and finishes after the last RO", async () => {
    save.mockResolvedValue({ success: "Saved" });
    render(<CheckInRound orders={orders} onClose={vi.fn()} />);
    const user = await fill();
    await user.click(screen.getByRole("button", { name: "Save & next RO" }));
    await waitFor(() => expect(screen.getByText("RO 102 · Customer")).toBeTruthy());
    expect(save.mock.calls[0][0].get("roNumber")).toBe("101");
    expect((screen.getByLabelText(/1. Status/) as HTMLSelectElement).value).toBe("");
    await fill();
    await user.click(screen.getByRole("button", { name: "Save & finish" }));
    await waitFor(() => expect(screen.getByText("Check-ins complete")).toBeTruthy());
    expect(save.mock.calls[1][0].get("roNumber")).toBe("102");
  });
  it("keeps the current RO and entries after a save failure", async () => {
    save.mockResolvedValue({ error: "Save failed" });
    render(<CheckInRound orders={orders} onClose={vi.fn()} />);
    const user = await fill();
    await user.click(screen.getByRole("button", { name: "Save & next RO" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Save failed"));
    expect(screen.getByText("RO 101 · Customer")).toBeTruthy();
    expect((screen.getByLabelText(/1. Status/) as HTMLSelectElement).value).toBe("Repairing");
  });
});
