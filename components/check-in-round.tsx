"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveCheckInAction } from "@/app/dispatcher/actions";
import { checkInChoices, readCheckIn } from "@/lib/check-in";
import { CheckInSummary } from "@/components/check-in-summary";

type Order = { roNumber: number; customerName: string; year: number; model: string; techName: string | null; techNumber: number | null; latestCheckIn?: unknown; blockerState: { techPromisedDate: string | null } | null };
const labels = { status: "1. Status", actionCompleted: "2. Action completed", blocker: "3. Blocker", nextStep: "4. Next step", nextUpdate: "5. Next update (optional)" };

export function CheckInRound({ orders, onClose }: { orders: Order[]; onClose: () => void }) {
  const router = useRouter();
  const [index, setIndex] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [nextUpdate, setNextUpdate] = useState("");
  const [dirty, setDirty] = useState(false);
  const order = orders[index];
  function close() {
    if (!pending && (!dirty || window.confirm("Discard the unsaved check-in entries?"))) onClose();
  }
  if (!order) return <section className="rounded-lg border border-emerald-200 bg-emerald-50 p-5" role="status">
    <h2 className="font-semibold">Check-ins complete</h2><p>Saved all {orders.length} ROs in this round.</p>
    <button className="mt-3 rounded-md bg-zinc-900 px-4 py-2 text-white" onClick={onClose}>Back to board</button>
  </section>;
  const previous = readCheckIn(order.latestCheckIn);
  return <section className="rounded-lg border border-blue-200 bg-white p-5 shadow-sm" aria-label="Technician check-in">
    <div className="flex items-start justify-between gap-3"><div>
      <p className="text-sm text-zinc-500">Check-in {index + 1} of {orders.length} · {index} saved</p>
      <h2 className="text-xl font-semibold">RO {order.roNumber} · {order.customerName}</h2>
      <p className="text-sm text-zinc-600">{order.year} {order.model} · {order.techName || "Tech"} {order.techNumber ?? "Unassigned"}</p>
    </div><button disabled={pending} onClick={close} className="rounded border px-3 py-2 text-sm">Exit check-ins</button></div>
    <CheckInSummary value={previous} />
    <form key={order.roNumber} onChange={() => setDirty(true)} onSubmit={async event => {
      event.preventDefault();
      if (pending) return;
      const data = new FormData(event.currentTarget);
      const specific = String(data.get("specificTime") || "");
      if (specific) data.set("specificTime", new Date(specific).toISOString());
      setPending(true); setError("");
      try {
        const result = await saveCheckInAction(data);
        if (result.error) { setError(result.error); return; }
        setDirty(false); setNextUpdate(""); setIndex(current => current + 1); router.refresh();
      } catch { setError("Unable to save. Please try again; your entries have been kept."); }
      finally { setPending(false); }
    }} className="mt-4 grid gap-4">
      <input type="hidden" name="roNumber" value={order.roNumber} />
      <fieldset disabled={pending} className="grid gap-4 sm:grid-cols-2">
        {Object.entries(checkInChoices).map(([name, choices]) => <label key={name} className="grid gap-1 text-sm font-medium">
          {labels[name as keyof typeof labels]}{name !== "nextUpdate" && " *"}
          <select name={name} required={name !== "nextUpdate"} defaultValue="" className="h-11 w-full rounded-md border border-zinc-300 bg-white px-3" onChange={name === "nextUpdate" ? event => setNextUpdate(event.target.value) : undefined}>
            <option value="">{name === "nextUpdate" ? "No update time" : "Select an option"}</option>
            {choices.map(choice => <option key={choice}>{choice}</option>)}
          </select>
        </label>)}
        <label className="grid gap-1 text-sm font-medium">Tech promised date
          <input name="techPromisedDate" type="date" defaultValue={order.blockerState?.techPromisedDate?.slice(0, 10) || ""} className="h-11 rounded-md border border-zinc-300 px-3" />
        </label>
        {nextUpdate === "Specific time" ? <label className="grid gap-1 text-sm font-medium">Specific update date and time
          <input name="specificTime" type="datetime-local" required className="h-11 rounded-md border border-zinc-300 px-3" />
        </label> : <input name="specificTime" type="hidden" value="" />}
        <label className="grid gap-1 text-sm font-medium sm:col-span-2">Details (optional, up to 300 characters)
          <input name="details" maxLength={300} placeholder="Short update from the technician" className="h-11 rounded-md border border-zinc-300 px-3" />
        </label>
      </fieldset>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <button disabled={pending} className="justify-self-start rounded-md bg-blue-700 px-5 py-3 font-semibold text-white disabled:opacity-50" type="submit">{pending ? "Saving…" : index === orders.length - 1 ? "Save & finish" : "Save & next RO"}</button>
    </form>
  </section>;
}
