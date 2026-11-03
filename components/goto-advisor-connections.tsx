"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { advisorGoToHistoryAction, applyAdvisorGoToAction, checkAdvisorGoToAction, cleanupAdvisorGoToAction, discoverAdvisorGoToAction, disconnectAdvisorGoToAction, previewAdvisorGoToAction } from "@/app/manager/settings/integrations/goto-connect/advisor-actions";
import type { SetupReview } from "@/lib/goto-advisor-setup";

type Advisor = { id: string; name: string | null; email: string; asmNumber: number | null; gotoConnectLineId: string | null; gotoConnectExtension: string | null; gotoConnectUserKey: string | null; gotoConnectSmsPhoneNumberId: string | null; gotoConnectSmsPhoneNumber: string | null; gotoConnectMessagingSubscriptionId: string | null };
type Directory = NonNullable<Awaited<ReturnType<typeof discoverAdvisorGoToAction>>["data"]>;
type History = NonNullable<Awaited<ReturnType<typeof advisorGoToHistoryAction>>["data"]>;
const button = "rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 disabled:cursor-not-allowed disabled:opacity-50";
const field = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-950";
const digits = (value: string | null) => value?.replace(/\D/g, "") || "";

function SearchSelect({ label, value, onChange, options, placeholder }: { label: string; value: string; onChange: (value: string) => void; options: { value: string; label: string; disabled?: boolean }[]; placeholder: string }) {
  const [query, setQuery] = useState(""); const id = useId();
  const shown = options.filter(o => o.value === value || o.label.toLowerCase().includes(query.toLowerCase()));
  return <div className="space-y-2"><label className="block text-sm font-semibold" htmlFor={`${id}-select`}>{label}</label>
    <input className={field} aria-label={`Search ${label.toLowerCase()}`} placeholder={`Search ${label.toLowerCase()}`} value={query} onChange={e => setQuery(e.target.value)} />
    <select id={`${id}-select`} className={field} value={value} onChange={e => onChange(e.target.value)}><option value="">{placeholder}</option>{shown.map(o => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}</select>
    {shown.length === 0 && query.length > 0 && <p className="text-xs text-slate-600">No matching results.</p>}
  </div>;
}

function AdvisorConnection({ advisor, directory, refreshDirectory }: { advisor: Advisor; directory: Directory | null; refreshDirectory: () => Promise<void> }) {
  const router = useRouter();
  const [userKey, setUserKey] = useState(advisor.gotoConnectUserKey || "");
  const [lineId, setLineId] = useState(advisor.gotoConnectLineId || "");
  const initialNumber = advisor.gotoConnectSmsPhoneNumberId || directory?.numbers.find(n => digits(n.number) === digits(advisor.gotoConnectSmsPhoneNumber))?.id || "";
  const [numberId, setNumberId] = useState(initialNumber);
  const [review, setReview] = useState<SetupReview | null>(null);
  const [notice, setNotice] = useState(""); const [error, setError] = useState("");
  const [status, setStatus] = useState<{ calls: string; sms: string; notifications: string; detail: string } | null>(null);
  const [history, setHistory] = useState<History>([]);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [pending, startTransition] = useTransition();
  function edit(work: () => void) { work(); setReview(null); setStatus(null); setNotice(""); setError(""); }
  async function loadHistory() { const result = await advisorGoToHistoryAction(advisor.id); if (result.data) setHistory(result.data); else setError(result.error || "Unable to load history."); }
  function run(work: () => Promise<void>) { startTransition(async () => { setError(""); setNotice(""); try { await work(); } catch { setError("The request could not finish. Check again before retrying."); } }); }
  const others = directory?.assignments.filter(a => a.id !== advisor.id) || [];
  const lineOwner = (id: string) => others.find(a => a.gotoConnectLineId === id);
  const numberOwner = (number: string) => others.find(a => digits(a.gotoConnectSmsPhoneNumber) === digits(number));
  const selectedUser = directory?.users.find(u => u.key === userKey);
  const selectedLine = directory?.lines.find(l => l.id === lineId);
  const selectedNumber = directory?.numbers.find(n => n.id === numberId);
  const duplicate = others.some(a => (advisor.gotoConnectLineId && a.gotoConnectLineId === advisor.gotoConnectLineId) || (advisor.gotoConnectSmsPhoneNumber && digits(a.gotoConnectSmsPhoneNumber) === digits(advisor.gotoConnectSmsPhoneNumber)));
  return <article className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50 p-4" aria-label={`GoTo setup for ${advisor.name || advisor.email}`}>
    <div><h4 className="font-semibold text-slate-950">{advisor.name || advisor.email} <span className="text-sm font-normal text-slate-500">ASM {advisor.asmNumber}</span></h4><p className="mt-1 text-sm text-slate-600">Saved: {advisor.gotoConnectExtension ? `extension ${advisor.gotoConnectExtension}` : "no calling line"} · {advisor.gotoConnectSmsPhoneNumber || "SMS not enabled"}</p></div>
    {duplicate && <p role="alert" className="text-sm text-amber-800">An existing line or SMS number is shared with another advisor. Correct the duplicate assignment before continuing.</p>}
    <fieldset disabled={pending || !directory} className="grid gap-4 md:grid-cols-3">
      <SearchSelect label="GoTo user" value={userKey} onChange={v => edit(() => setUserKey(v))} placeholder="Choose a user" options={(directory?.users || []).map(u => ({ value: u.key, label: `${u.name} (${u.email})` }))} />
      <SearchSelect label="Calling extension" value={lineId} onChange={v => edit(() => { setLineId(v); const owner = directory?.lines.find(l => l.id === v)?.assignedPrimaryUserKey; if (owner) setUserKey(owner); })} placeholder="Choose an extension" options={(directory?.lines || []).map(l => { const owner = lineOwner(l.id); return { value: l.id, label: `${l.number} — ${l.name || "Unnamed line"}${owner ? ` · Assigned to ${owner.name || owner.email}` : ""}`, disabled: Boolean(owner) }; })} />
      <SearchSelect label="SMS number (optional)" value={numberId} onChange={v => edit(() => setNumberId(v))} placeholder="SMS not enabled" options={(directory?.numbers || []).map(n => { const owner = numberOwner(n.number); return { value: n.id, label: `${n.number} — ${n.name || "Phone number"}${owner ? ` · Assigned to ${owner.name || owner.email}` : ""}${n.status !== "ACTIVE" ? ` · ${n.status}` : ""}`, disabled: Boolean(owner) || n.status !== "ACTIVE" }; })} />
    </fieldset>
    {directory && advisor.gotoConnectSmsPhoneNumber && !numberId && <p className="text-sm text-amber-800">Select the saved SMS number above to keep texting enabled. Reviewing with no number will disable SMS in this app.</p>}
    <div className="flex flex-wrap gap-2">
      <button className={button} disabled={pending || !directory || !userKey || !lineId} onClick={() => run(async () => { const result = await previewAdvisorGoToAction({ advisorId: advisor.id, userKey, lineId, numberId: numberId || null }); setReview(result.data); setError(result.error || ""); await loadHistory(); })}>{pending ? "Working…" : "Review changes"}</button>
      <button className={button} disabled={pending} onClick={() => run(async () => { setReview(null); const result = await checkAdvisorGoToAction(advisor.id); setStatus(result.data); setError(result.error || ""); await loadHistory(); })}>Check again</button>
      <button className={button} disabled={pending} onClick={() => run(loadHistory)}>Setup history</button>
      {(advisor.gotoConnectLineId || advisor.gotoConnectSmsPhoneNumber) && <button className={button} disabled={pending} onClick={() => setConfirmDisconnect(!confirmDisconnect)}>Disconnect locally</button>}
    </div>
    {confirmDisconnect && <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm"><p>Remove this advisor’s app mapping and app-owned text notifications? GoTo phone assignments and permissions will remain.</p><div className="mt-3 flex gap-2"><button className={button} disabled={pending} onClick={() => run(async () => { const result = await disconnectAdvisorGoToAction(advisor.id); setError(result.error || ""); setNotice(result.data || ""); setConfirmDisconnect(false); setReview(null); await loadHistory(); await refreshDirectory(); router.refresh(); })}>Confirm disconnect</button><button className={button} onClick={() => setConfirmDisconnect(false)}>Cancel</button></div></div>}
    {review && <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-4"><h5 className="font-semibold">Review GoTo and app changes</h5><ul className="list-disc space-y-1 pl-5 text-sm">{review.changes.map(change => <li key={change}>{change}</li>)}</ul>
      {review.snapshot.number && <p className="text-sm">SMS registration: {review.snapshot.number.campaignStatus || "Not reported; verify in GoTo Admin"}. Permission checks do not prove message delivery.</p>}
      {review.snapshot.assessment.blockers.map(message => <p role="alert" key={message} className="text-sm text-rose-800">{message}</p>)}
      <button className={button} disabled={pending || review.snapshot.assessment.blockers.length > 0} onClick={() => run(async () => { const result = await applyAdvisorGoToAction(review.id); setReview(null); setNotice(result.data || ""); setError(result.error || ""); await loadHistory(); await refreshDirectory(); router.refresh(); })}>Apply changes</button>
    </div>}
    <div className="grid gap-2 text-sm sm:grid-cols-3"><p>Calls: <strong>{status?.calls || (advisor.gotoConnectLineId ? "Saved · check needed" : "Not connected")}</strong></p><p>SMS: <strong>{status?.sms || (advisor.gotoConnectSmsPhoneNumber ? "Saved · check needed" : "Not enabled")}</strong></p><p>Incoming texts: <strong>{status?.notifications || (advisor.gotoConnectMessagingSubscriptionId ? "Saved · check needed" : "Not configured")}</strong></p></div>
    {status && <p className="text-sm text-slate-600">{status.detail}</p>}
    <div aria-live="polite">{notice && <p className="text-sm text-emerald-800">{notice}</p>}{error && <p role="alert" className="text-sm text-rose-800">{error}</p>}</div>
    <details className="text-sm"><summary className="cursor-pointer font-semibold">GoTo setup instructions and test checklist</summary><div className="mt-3 space-y-3 text-slate-700">
      <p>For {selectedUser?.name || advisor.name || advisor.email}: extension {selectedLine?.number || advisor.gotoConnectExtension || "not selected"}; SMS {selectedNumber?.number || advisor.gotoConnectSmsPhoneNumber || "not selected"}.</p>
      <ol className="list-decimal space-y-2 pl-5"><li>In <a className="underline" href="https://admin.goto.com/" target="_blank" rel="noreferrer">GoTo Admin</a>, confirm this user has the intended primary extension. Resolve conflicting primary assignments and confirm their GoTo app or assigned phone can place calls.</li><li>For SMS, open <strong>Phone system → Phone numbers</strong>, select the number, and grant texting access to this user. <a className="underline" href="https://developer.goto.com/guides/GoToConnect/12_Send_SMS/" target="_blank" rel="noreferrer">SMS setup guide</a> · <a className="underline" href="https://www.youtube.com/watch?v=LykMkOPT2dM" target="_blank" rel="noreferrer">GoTo walkthrough</a>.</li><li>Finish required number registration or verification in GoTo. Granting permission does not complete registration. <a className="underline" href="https://www.goto.com/company/legal/messaging-content-policy" target="_blank" rel="noreferrer">GoTo messaging requirements</a>.</li><li>If access is denied, reconnect the integration using a super admin account. Enable identity:, voice-admin.v1.read, and voice-admin.v1.write alongside the existing calling and messaging scopes in the OAuth client.</li><li>Return here and click <strong>Check again</strong>. Review and apply any remaining changes.</li></ol>
      <p className="font-semibold">Manual delivery test — use a designated test phone</p><ul className="list-disc space-y-1 pl-5"><li>Place an outbound call using this advisor’s existing call action; confirm their phone rings and the call connects.</li><li>Send a test text using the existing message action and confirm receipt.</li><li>Reply from the test phone and verify the reply appears under the correct advisor and repair order.</li></ul><p>Setup and verification do not send calls or texts automatically.</p>
    </div></details>
    <details className="text-sm"><summary className="cursor-pointer">Technical details</summary><p className="mt-2 break-all">Line ID: {advisor.gotoConnectLineId || "None"} · User key: {advisor.gotoConnectUserKey || "None"} · Subscription: {advisor.gotoConnectMessagingSubscriptionId || "None"}</p></details>
    {history.length > 0 && <details open className="text-sm"><summary className="cursor-pointer font-semibold">Recent setup history</summary><div className="mt-2 space-y-3">{history.map(op => <div key={op.id} className="rounded-xl border border-slate-200 bg-white p-3"><p>{op.status} · {op.updatedAt}</p><ul className="mt-1 space-y-1 text-xs text-slate-600">{op.progress.map((entry,i) => <li key={i}>{entry.at}: {entry.message}</li>)}</ul>{op.pendingCleanup && <button className={`${button} mt-2`} disabled={pending} onClick={() => run(async () => { const result = await cleanupAdvisorGoToAction(op.id); setError(result.error || ""); setNotice(result.data || ""); await loadHistory(); })}>Retry old subscription cleanup</button>}</div>)}</div></details>}
  </article>;
}

export function GoToAdvisorConnections({ advisors }: { advisors: Advisor[] }) {
  const [directory, setDirectory] = useState<Directory | null>(null);
  const [error, setError] = useState(""); const [pending, startTransition] = useTransition();
  async function refreshDirectory() { const result = await discoverAdvisorGoToAction(); setDirectory(result.data); setError(result.error || ""); }
  return <section className="space-y-5 rounded-[1.75rem] border border-slate-200 bg-white p-6 shadow-sm" id="advisor-connections"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-2xl font-semibold text-slate-950">Advisor connections</h3><p className="mt-2 text-sm text-slate-600">Select → Review changes → Apply → Check setup. Each advisor uses a separate calling line and SMS number.</p></div><button className={button} disabled={pending} onClick={() => startTransition(refreshDirectory)}>{pending ? "Loading GoTo…" : directory ? "Refresh available resources" : "Load GoTo users and numbers"}</button></div>
    {!directory && <p className="text-sm text-slate-600">Load your GoTo resources to configure calls and SMS. Existing connections stay saved.</p>}
    {error && <p role="alert" className="text-sm text-rose-800">{error} <a className="underline" href="#goto-account-settings">Open account settings</a>.</p>}
    {advisors.length === 0 ? <p className="text-sm text-slate-600">Create an advisor with an ASM number before connecting their phone.</p> : advisors.map(advisor => <AdvisorConnection key={`${advisor.id}:${Boolean(directory)}`} advisor={advisor} directory={directory} refreshDirectory={refreshDirectory} />)}
  </section>;
}
