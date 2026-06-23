import Link from "next/link";
import { Role } from "@prisma/client";
import { AppShell } from "@/components/app-shell";
import { GoToConnectSettingsForm } from "@/components/goto-connect-settings-form";
import {
  reResolveGoToConnectAdvisorExtensionsAction,
  syncGoToCallTrackingAction,
  syncGoToMessagingAction,
  unsubscribeGoToConnectAdvisorMessagingAction,
  updateGoToConnectAdvisorExtensionAction,
} from "@/app/manager/settings/integrations/goto-connect/actions";
import { getManagerAlertCount } from "@/lib/alerts";
import { requireOrganizationId, requireRole } from "@/lib/auth";
import { getGoToConnectSettings } from "@/lib/goto-connect";
import { prisma } from "@/lib/prisma";

export default async function ManagerGoToConnectSettingsPage({
  searchParams,
}: {
  searchParams?: Promise<{
    extensionMessage?: string;
    extensionStatus?: string;
    message?: string;
    messaging?: string;
    messagingMessage?: string;
    oauth?: string;
    tracking?: string;
    trackingMessage?: string;
  }>;
}) {
  const session = await requireRole([Role.MANAGER]);
  const organizationId = requireOrganizationId(session);
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const [managerAlertCount, settings, advisors] = await Promise.all([
    getManagerAlertCount(organizationId),
    getGoToConnectSettings(organizationId),
    prisma.user.findMany({
      where: {
        organizationId,
        role: Role.ADVISOR,
        asmNumber: {
          not: null,
        },
      },
      orderBy: [{ asmNumber: "asc" }],
      select: {
        asmNumber: true,
        email: true,
        gotoConnectExtension: true,
        gotoConnectLineId: true,
        gotoConnectMessagingSubscriptionConfiguredAt: true,
        gotoConnectMessagingSubscriptionId: true,
        gotoConnectSmsPhoneNumber: true,
        gotoConnectUserKey: true,
        id: true,
        name: true,
      },
    }),
  ]);

  const configuredAdvisorCount = advisors.filter((advisor) =>
    Boolean(advisor.gotoConnectLineId?.trim()),
  ).length;
  const smsAdvisorCount = advisors.filter((advisor) =>
    Boolean(advisor.gotoConnectSmsPhoneNumber?.trim()),
  ).length;
  const subscribedSmsAdvisorCount = advisors.filter((advisor) =>
    Boolean(
      advisor.gotoConnectSmsPhoneNumber?.trim() &&
        advisor.gotoConnectMessagingSubscriptionConfiguredAt,
    ),
  ).length;
  const textConflictAdvisors = advisors.filter(
    (advisor) =>
      Boolean(advisor.gotoConnectSmsPhoneNumber?.trim()) &&
      Boolean(advisor.gotoConnectMessagingSubscriptionConfiguredAt) &&
      !advisor.gotoConnectMessagingSubscriptionId,
  );
  const unsubscribedSmsAdvisors = advisors.filter(
    (advisor) =>
      Boolean(advisor.gotoConnectSmsPhoneNumber?.trim()) &&
      !advisor.gotoConnectMessagingSubscriptionConfiguredAt,
  );
  const smsWithoutLineAdvisors = advisors.filter(
    (advisor) =>
      Boolean(advisor.gotoConnectSmsPhoneNumber?.trim()) &&
      !advisor.gotoConnectLineId?.trim(),
  );
  const smsWithoutUserKeyAdvisors = advisors.filter(
    (advisor) =>
      Boolean(advisor.gotoConnectSmsPhoneNumber?.trim()) &&
      !advisor.gotoConnectUserKey?.trim(),
  );
  const webhookOrigin = process.env.NEXTAUTH_URL?.trim() ?? "";
  const diagnosticItems = [
    {
      detail: settings.enabled
        ? "GoTo Connect is enabled for this organization."
        : "Enable GoTo Connect before testing calls or texts.",
      label: "Organization Enabled",
      status: settings.enabled ? "ok" : "error",
    },
    {
      detail: settings.accessToken
        ? settings.accessTokenExpiresAt
          ? `Token expires at ${settings.accessTokenExpiresAt}.`
          : "Access token is saved."
        : "Connect GoTo so the app can obtain an OAuth token.",
      label: "OAuth Token",
      status: settings.accessToken ? "ok" : "error",
    },
    {
      detail: settings.accountKey
        ? `Using account ${settings.accountKey}${settings.accountName ? ` (${settings.accountName})` : ""}.`
        : "Resolve or enter the GoTo Account Key for this organization.",
      label: "Account Key",
      status: settings.accountKey ? "ok" : "error",
    },
    {
      detail: webhookOrigin
        ? `Webhook origin is ${webhookOrigin}.`
        : "Set NEXTAUTH_URL before syncing GoTo notification webhooks.",
      label: "Webhook Origin",
      status: webhookOrigin ? "ok" : "error",
    },
    {
      detail: settings.notificationChannelId
        ? `Notification channel ${settings.notificationChannelId}.`
        : "Sync call tracking or text notifications to create a notification channel.",
      label: "Notification Channel",
      status: settings.notificationChannelId ? "ok" : "warning",
    },
    {
      detail:
        smsAdvisorCount > 0
          ? `${smsAdvisorCount} advisor SMS number${smsAdvisorCount === 1 ? "" : "s"} configured.`
          : "Add at least one advisor SMS number before syncing text notifications.",
      label: "Advisor SMS Numbers",
      status: smsAdvisorCount > 0 ? "ok" : "error",
    },
    {
      detail:
        textConflictAdvisors.length > 0
          ? `${textConflictAdvisors.length} advisor${textConflictAdvisors.length === 1 ? "" : "s"} have a GoTo conflict without a subscription id.`
          : "No advisor text subscription conflicts are saved locally.",
      label: "Text Conflicts",
      status: textConflictAdvisors.length > 0 ? "error" : "ok",
    },
    {
      detail:
        unsubscribedSmsAdvisors.length > 0
          ? `${unsubscribedSmsAdvisors.length} advisor${unsubscribedSmsAdvisors.length === 1 ? "" : "s"} have SMS numbers but are not subscribed.`
          : "All configured SMS numbers have local subscription state.",
      label: "Text Subscription State",
      status: unsubscribedSmsAdvisors.length > 0 ? "warning" : "ok",
    },
    {
      detail:
        smsWithoutLineAdvisors.length > 0
          ? `${smsWithoutLineAdvisors.length} advisor${smsWithoutLineAdvisors.length === 1 ? "" : "s"} have SMS numbers but unresolved GoTo line ids.`
          : "All advisors with SMS numbers have resolved line mappings.",
      label: "Advisor Line Mapping",
      status: smsWithoutLineAdvisors.length > 0 ? "warning" : "ok",
    },
    {
      detail:
        smsWithoutUserKeyAdvisors.length > 0
          ? `${smsWithoutUserKeyAdvisors.length} advisor${smsWithoutUserKeyAdvisors.length === 1 ? "" : "s"} have SMS numbers but no GoTo user key for send-on-behalf.`
          : "All advisors with SMS numbers have GoTo user keys.",
      label: "GoTo User Key",
      status: smsWithoutUserKeyAdvisors.length > 0 ? "warning" : "ok",
    },
  ] as const;
  const diagnosticStatusClass = {
    error: "border-rose-200 bg-rose-50 text-rose-800",
    ok: "border-emerald-200 bg-emerald-50 text-emerald-800",
    warning: "border-amber-200 bg-amber-50 text-amber-800",
  };
  const diagnosticStatusLabel = {
    error: "Action Needed",
    ok: "OK",
    warning: "Check",
  };
  const defaultTestExtension =
    advisors.find((advisor) => advisor.gotoConnectExtension?.trim())?.gotoConnectExtension ?? "";

  return (
    <AppShell
      currentPath="/manager/settings"
      managerAlertCount={managerAlertCount}
      session={session}
      subtitle=""
      title="GoTo Connect"
    >
      <section className="grid gap-5 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[1.75rem] border border-slate-200 bg-white p-6 shadow-sm">
          <div>
            <h2 className="text-2xl font-semibold text-slate-950">GoTo Connect</h2>
          </div>
          <Link
            className="rounded-full border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 transition hover:border-slate-400 hover:text-slate-950"
            href="/manager/settings/integrations"
          >
            Back to Integrations
          </Link>
        </div>

        <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-7">
          <div className="rounded-[1.25rem] border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
              Status
            </p>
            <p className="mt-2 text-2xl font-semibold text-slate-950">
              {settings.enabled ? "Enabled" : "Disabled"}
            </p>
          </div>
          <div className="rounded-[1.25rem] border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
              Access Token
            </p>
            <p className="mt-2 text-2xl font-semibold text-slate-950">
              {settings.accessToken ? "Configured" : "Missing"}
            </p>
          </div>
          <div className="rounded-[1.25rem] border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
              Account Key
            </p>
            <p className="mt-2 text-2xl font-semibold text-slate-950">
              {settings.accountKey ? "Resolved" : "Pending"}
            </p>
          </div>
          <div className="rounded-[1.25rem] border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
              Advisor Extensions
            </p>
            <p className="mt-2 text-2xl font-semibold text-slate-950">
              {configuredAdvisorCount}/{advisors.length}
            </p>
          </div>
          <div className="rounded-[1.25rem] border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
              Call Tracking
            </p>
            <p className="mt-2 text-2xl font-semibold text-slate-950">
              {settings.callEventsConfiguredAt ? "Configured" : "Pending"}
            </p>
          </div>
          <div className="rounded-[1.25rem] border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
              Text Tracking
            </p>
            <p className="mt-2 text-2xl font-semibold text-slate-950">
              {subscribedSmsAdvisorCount}/{smsAdvisorCount}
            </p>
          </div>
          <div className="rounded-[1.25rem] border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
              Recording Bucket
            </p>
            <p className="mt-2 text-2xl font-semibold text-slate-950">
              {settings.recordingS3Bucket ? "Provisioned" : "Pending"}
            </p>
          </div>
        </div>

        <GoToConnectSettingsForm
          defaultTestExtension={defaultTestExtension}
          oauthMessage={resolvedSearchParams?.message ?? null}
          oauthStatus={resolvedSearchParams?.oauth ?? null}
          settings={settings}
        />

        <section className="rounded-[1.75rem] border border-slate-200 bg-white p-6 shadow-sm">
          <div>
            <h3 className="text-2xl font-semibold text-slate-950">GoTo Diagnostics</h3>
            <p className="mt-2 text-sm text-slate-600">
              Compare these values between organizations when one org works and another does not.
            </p>
          </div>
          <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {diagnosticItems.map((item) => (
              <div
                className="rounded-2xl border border-slate-200 bg-slate-50 p-4"
                key={item.label}
              >
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
                    {item.label}
                  </p>
                  <span
                    className={`rounded-full border px-2 py-1 text-[0.65rem] font-semibold uppercase tracking-[0.14em] ${diagnosticStatusClass[item.status]}`}
                  >
                    {diagnosticStatusLabel[item.status]}
                  </span>
                </div>
                <p className="mt-3 text-sm text-slate-700">{item.detail}</p>
              </div>
            ))}
          </div>
          {textConflictAdvisors.length > 0 ? (
            <div className="mt-5 rounded-2xl border border-rose-200 bg-rose-50 p-4">
              <p className="text-sm font-semibold text-rose-900">
                Advisors with GoTo text subscription conflicts
              </p>
              <p className="mt-2 text-sm text-rose-800">
                GoTo reports an existing subscription but did not return an id the app can delete.
                Clear the local state with Unsubscribe, then sync again. If GoTo returns the same
                conflict, remove the stale subscription in GoTo or use a fresh notification channel.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {textConflictAdvisors.map((advisor) => (
                  <span
                    className="rounded-full border border-rose-200 bg-white px-3 py-1 text-xs font-semibold text-rose-800"
                    key={advisor.id}
                  >
                    ASM {advisor.asmNumber}: {advisor.gotoConnectSmsPhoneNumber}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
          <div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-sm font-semibold text-slate-950">
              Common differences between GoTo organizations
            </p>
            <div className="mt-3 grid gap-2 text-sm text-slate-700 md:grid-cols-2">
              <p>OAuth app scopes must include messaging send, read, and notifications manage.</p>
              <p>The connected GoTo admin must have access to the same account key shown here.</p>
              <p>Each sender number must have SMS enabled in that GoTo organization.</p>
              <p>The sender number must belong to the organization tied to this OAuth token.</p>
              <p>A previous subscription can block resync if GoTo keeps it but hides the id.</p>
              <p>Webhook callbacks require the production NEXTAUTH_URL shown above.</p>
            </div>
          </div>
        </section>

        <section className="rounded-[1.75rem] border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-2xl font-semibold text-slate-950">Call Tracking</h3>
              <p className="mt-2 text-sm text-slate-600">
                Sync GoTo notification subscriptions so ServiceSyncNow can track call start, completion, and duration on each queued customer call.
              </p>
            </div>
            <form action={syncGoToCallTrackingAction}>
              <button
                className="rounded-full bg-slate-950 px-5 py-3 text-sm font-semibold text-white transition hover:bg-slate-800"
                type="submit"
              >
                {settings.callEventsConfiguredAt ? "Recheck Call Tracking" : "Enable Call Tracking"}
              </button>
            </form>
          </div>
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
                Notification Channel
              </p>
              <p className="mt-2 break-all text-sm text-slate-900">
                {settings.notificationChannelId || "Not configured"}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
                Report Subscription
              </p>
              <p className="mt-2 break-all text-sm text-slate-900">
                {settings.callEventsReportSubscriptionId || "Not configured"}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
                Last Sync
              </p>
              <p className="mt-2 text-sm text-slate-900">
                {settings.callEventsConfiguredAt || "Not configured"}
              </p>
            </div>
          </div>
          {resolvedSearchParams?.trackingMessage ? (
            <p
              className={`mt-4 text-sm ${
                resolvedSearchParams.tracking === "error"
                  ? "text-rose-600"
                  : "text-emerald-700"
              }`}
            >
              {resolvedSearchParams.trackingMessage}
            </p>
          ) : null}
        </section>

        <section className="rounded-[1.75rem] border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-2xl font-semibold text-slate-950">Text Notifications</h3>
              <p className="mt-2 text-sm text-slate-600">
                Subscribe each advisor SMS number so inbound customer texts update the RO conversation.
              </p>
            </div>
            <form action={syncGoToMessagingAction}>
              <button
                className="rounded-full bg-slate-950 px-5 py-3 text-sm font-semibold text-white transition hover:bg-slate-800"
                type="submit"
              >
                {subscribedSmsAdvisorCount > 0
                  ? "Recheck Text Notifications"
                  : "Enable Text Notifications"}
              </button>
            </form>
          </div>
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
                Advisor SMS Numbers
              </p>
              <p className="mt-2 break-all text-sm text-slate-900">
                {smsAdvisorCount} configured
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
                Message Subscriptions
              </p>
              <p className="mt-2 break-all text-sm text-slate-900">
                {subscribedSmsAdvisorCount} configured
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
                Last Sync
              </p>
              <p className="mt-2 text-sm text-slate-900">
                {advisors.find((advisor) => advisor.gotoConnectMessagingSubscriptionConfiguredAt)
                  ?.gotoConnectMessagingSubscriptionConfiguredAt?.toISOString() || "Not configured"}
              </p>
            </div>
          </div>
          {resolvedSearchParams?.messagingMessage ? (
            <p
              className={`mt-4 text-sm ${
                resolvedSearchParams.messaging === "error"
                  ? "text-rose-600"
                  : "text-emerald-700"
              }`}
            >
              {resolvedSearchParams.messagingMessage}
            </p>
          ) : null}
        </section>

        <section className="rounded-[1.75rem] border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-2xl font-semibold text-slate-950">Advisor GoTo Map</h3>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="rounded-full bg-slate-100 px-4 py-2 text-xs font-semibold uppercase tracking-[0.18em] text-slate-700">
                {configuredAdvisorCount} configured
              </div>
              <form action={reResolveGoToConnectAdvisorExtensionsAction}>
                <button
                  className="rounded-full border border-slate-300 px-4 py-2 text-xs font-semibold uppercase tracking-[0.18em] text-slate-800 transition hover:border-slate-400 hover:text-slate-950"
                  type="submit"
                >
                  Re-resolve All
                </button>
              </form>
            </div>
          </div>
          {resolvedSearchParams?.extensionMessage ? (
            <p
              className={`mt-4 text-sm ${
                resolvedSearchParams.extensionStatus === "error"
                  ? "text-rose-600"
                  : "text-emerald-700"
              }`}
            >
              {resolvedSearchParams.extensionMessage}
            </p>
          ) : null}

          <div className="mt-5 grid gap-3">
            {advisors.map((advisor) => (
              <form
                action={updateGoToConnectAdvisorExtensionAction}
                className="grid gap-3 rounded-[1.25rem] border border-slate-200 bg-slate-50 p-4 md:grid-cols-[minmax(0,1.15fr)_minmax(10rem,0.8fr)_minmax(13rem,0.9fr)_minmax(16rem,1fr)_auto]"
                key={advisor.id}
              >
                <input name="userId" type="hidden" value={advisor.id} />
                <div>
                  <p className="text-sm font-semibold text-slate-950">
                    {advisor.name?.trim() || advisor.email}
                  </p>
                  <p className="mt-1 text-xs uppercase tracking-[0.18em] text-slate-500">
                    ASM {advisor.asmNumber}
                  </p>
                </div>
                <label className="block">
                  <span className="mb-2 block text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
                    Extension
                  </span>
                  <input
                    className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-slate-900"
                    defaultValue={advisor.gotoConnectExtension ?? ""}
                    name="gotoConnectExtension"
                    placeholder="1545"
                    type="text"
                  />
                </label>
                <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
                    Resolved Line ID
                  </p>
                  <p className="mt-2 break-all text-sm text-slate-900">
                    {advisor.gotoConnectLineId || "Not resolved yet"}
                  </p>
                  <p className="mt-2 break-all text-xs text-slate-500">
                    {advisor.gotoConnectUserKey
                      ? `User key: ${advisor.gotoConnectUserKey}`
                      : "User key not resolved"}
                  </p>
                </div>
                <label className="block">
                  <span className="mb-2 block text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
                    SMS Number
                  </span>
                  <input
                    className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-slate-900"
                    defaultValue={advisor.gotoConnectSmsPhoneNumber ?? ""}
                    name="gotoConnectSmsPhoneNumber"
                    placeholder="+15555550100"
                    type="tel"
                  />
                  <span className="mt-2 block break-all text-xs text-slate-500">
                    {advisor.gotoConnectMessagingSubscriptionId
                      ? `Subscribed: ${advisor.gotoConnectMessagingSubscriptionId}`
                      : advisor.gotoConnectMessagingSubscriptionConfiguredAt
                        ? "GoTo conflict; id unavailable"
                      : "Not subscribed yet"}
                  </span>
                </label>
                <div className="flex flex-col justify-end gap-2">
                  <button
                    className="w-full rounded-full border border-slate-300 px-4 py-3 text-sm font-semibold text-slate-800 transition hover:border-slate-400 hover:text-slate-950"
                    type="submit"
                  >
                    Save + Resolve
                  </button>
                  {advisor.gotoConnectMessagingSubscriptionConfiguredAt ||
                  advisor.gotoConnectMessagingSubscriptionId ? (
                    <button
                      className="w-full rounded-full border border-rose-200 px-4 py-3 text-sm font-semibold text-rose-700 transition hover:border-rose-300 hover:text-rose-800"
                      formAction={unsubscribeGoToConnectAdvisorMessagingAction}
                      type="submit"
                    >
                      Unsubscribe
                    </button>
                  ) : null}
                </div>
              </form>
            ))}
          </div>
        </section>
      </section>
    </AppShell>
  );
}
