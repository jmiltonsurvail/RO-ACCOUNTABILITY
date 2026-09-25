"use client";

import { useState } from "react";
import { readCheckIn, type CheckIn } from "@/lib/check-in";
import { formatDateTime } from "@/lib/utils";
import { getCheckInHistoryAction } from "@/app/dispatcher/actions";

const statusStyles: Record<CheckIn["status"], string> = {
  Diagnosing: "bg-violet-50 text-violet-800 ring-violet-200",
  Repairing: "bg-blue-50 text-blue-800 ring-blue-200",
  "Testing/QC": "bg-cyan-50 text-cyan-800 ring-cyan-200",
  Waiting: "bg-amber-50 text-amber-900 ring-amber-200",
  Complete: "bg-emerald-50 text-emerald-800 ring-emerald-200",
};

function CheckInDetails({ checkIn }: { checkIn: CheckIn }) {
  return <div className="space-y-3 text-xs leading-5">
    <dl className="grid gap-x-5 gap-y-2 sm:grid-cols-2">
      {[
        ["Action completed", checkIn.actionCompleted],
        ["Blocker", checkIn.blocker === "None" ? "No blocker" : checkIn.blocker],
        ["Next step", checkIn.nextStep],
        ["Next update", checkIn.nextUpdate === "Specific time" ? formatDateTime(checkIn.specificTime) : checkIn.nextUpdate || "Not scheduled"],
        ["Tech promised date", checkIn.techPromisedDate || "Not set"],
      ].map(([label, value]) => <div key={label}><dt className="text-zinc-500">{label}</dt><dd className="font-medium text-zinc-800">{value}</dd></div>)}
    </dl>
    {checkIn.details && <p className="whitespace-pre-wrap break-words rounded-md bg-zinc-50 px-3 py-2 text-zinc-700">{checkIn.details}</p>}
    <p className="text-zinc-500">Recorded by {checkIn.savedBy}</p>
  </div>;
}

export function CheckInSummary({ value }: { value: unknown }) {
  const checkIn = readCheckIn(value);
  if (!checkIn) return <p className="mt-2 text-xs text-zinc-400">No check-in yet</p>;
  return <SavedCheckInSummary key={`${checkIn.roNumber}-${checkIn.savedAt}`} checkIn={checkIn} />;
}

function SavedCheckInSummary({ checkIn }: { checkIn: CheckIn }) {
  const [history, setHistory] = useState<Array<{ id: string; checkIn: CheckIn }>>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [cursor, setCursor] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  if (!checkIn) return <p className="mt-2 text-xs text-zinc-400">No check-in yet</p>;
  async function loadHistory() {
    if (!checkIn || pending) return;
    setPending(true); setError("");
    try {
      const result = await getCheckInHistoryAction(checkIn.roNumber, loaded ? cursor : null);
      setHistory(current => loaded ? [...current, ...result.entries] : result.entries);
      setCursor(result.nextCursor); setLoaded(true);
    } catch { setError("Could not load check-ins. Please try again."); }
    finally { setPending(false); }
  }
  return <details className="group/checkin my-1 min-w-0 rounded-lg border border-zinc-200 bg-white text-left" onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
    <summary className="relative cursor-pointer list-none rounded-lg px-2 py-1.5 pr-6 outline-offset-2 hover:bg-zinc-50 [&::-webkit-details-marker]:hidden">
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${statusStyles[checkIn.status]}`}>{checkIn.status}</span>
        <span className="text-[11px] text-zinc-500">{formatDateTime(checkIn.savedAt)}</span>
        <svg className="absolute right-2 top-2.5 size-3 text-zinc-400 transition-transform group-open/checkin:rotate-180" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m4 6 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </div>
      <p className="mt-1 text-xs leading-4 text-zinc-700"><span className="text-zinc-500">Next:</span> {checkIn.nextStep}</p>
      {checkIn.blocker !== "None" && <p className="mt-0.5 text-xs leading-4 font-medium text-amber-800">{checkIn.blocker}</p>}
      <span className="sr-only">Expand check-in details for RO {checkIn.roNumber}</span>
    </summary>
    <div className="border-t border-zinc-100 p-3">
      <CheckInDetails checkIn={checkIn} />
      <button type="button" aria-expanded={historyOpen} className="mt-3 text-xs font-semibold text-blue-700 hover:underline" onClick={() => {
        setHistoryOpen(!historyOpen);
        if (!historyOpen && !loaded) void loadHistory();
      }}>{historyOpen ? "Hide check-in history" : "View check-in history"}</button>
      {historyOpen && <div className="mt-3 max-h-80 space-y-3 overflow-y-auto border-t border-zinc-100 pt-3" aria-label="Check-in history">
        <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">Newest first</p>
        {history.map(entry => <details key={entry.id} className="rounded-md border border-zinc-200 p-2">
          <summary className="cursor-pointer text-xs leading-5"><span className="font-semibold">{entry.checkIn.status}</span> · {formatDateTime(entry.checkIn.savedAt)}<span className="block pl-4 text-zinc-500">{entry.checkIn.nextStep}</span></summary>
          <div className="pt-3"><CheckInDetails checkIn={entry.checkIn} /></div>
        </details>)}
        {loaded && !history.length && <p className="text-xs text-zinc-500">No saved history available.</p>}
        {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
        {pending && <p role="status" className="text-xs text-zinc-500">Loading check-ins…</p>}
        {!pending && (cursor || error) && <button type="button" onClick={() => void loadHistory()} className="text-xs font-semibold text-blue-700">{error ? "Try again" : "Load older check-ins"}</button>}
      </div>}
    </div>
  </details>;
}
