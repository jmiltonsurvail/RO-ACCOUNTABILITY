import { logGoTo } from "@/lib/goto-debug";
import { prisma } from "@/lib/prisma";
import { formatPhoneHref } from "@/lib/utils";

export type GoToConnectSettingsValues = {
  accountKey: string | null;
  accountName: string | null;
  accessToken: string | null;
  accessTokenExpiresAt: string | null;
  autoAnswer: boolean;
  callEventsConfiguredAt: string | null;
  callEventsReportSubscriptionId: string | null;
  clientId: string | null;
  clientSecret: string | null;
  connectedAt: string | null;
  enabled: boolean;
  launchUrlTemplate: string | null;
  messagingSubscriptionConfiguredAt: string | null;
  messagingSubscriptionId: string | null;
  notificationChannelId: string | null;
  notificationWebhookToken: string | null;
  organizationId: string | null;
  phoneNumberId: string | null;
  recordingAwsRegion: string | null;
  recordingIamAccessKeyId: string | null;
  recordingIamUserName: string | null;
  recordingProvisionedAt: string | null;
  recordingS3Bucket: string | null;
  refreshToken: string | null;
  smsOwnerPhoneNumber: string | null;
};

export const defaultGoToConnectSettings: GoToConnectSettingsValues = {
  accountKey: null,
  accountName: null,
  accessToken: null,
  accessTokenExpiresAt: null,
  autoAnswer: false,
  callEventsConfiguredAt: null,
  callEventsReportSubscriptionId: null,
  clientId: null,
  clientSecret: null,
  connectedAt: null,
  enabled: false,
  launchUrlTemplate: null,
  messagingSubscriptionConfiguredAt: null,
  messagingSubscriptionId: null,
  notificationChannelId: null,
  notificationWebhookToken: null,
  organizationId: null,
  phoneNumberId: null,
  recordingAwsRegion: null,
  recordingIamAccessKeyId: null,
  recordingIamUserName: null,
  recordingProvisionedAt: null,
  recordingS3Bucket: null,
  refreshToken: null,
  smsOwnerPhoneNumber: null,
};

export async function getGoToConnectSettings(
  organizationId?: string | null,
): Promise<GoToConnectSettingsValues> {
  if (!organizationId) {
    return defaultGoToConnectSettings;
  }

  const settings = await prisma.goToConnectSettings.findUnique({
    where: { organizationId },
  });

  if (!settings) {
    return defaultGoToConnectSettings;
  }

  return {
    accountKey: settings.accountKey,
    accountName: settings.accountName,
    accessToken: settings.accessToken,
    accessTokenExpiresAt: settings.accessTokenExpiresAt?.toISOString() ?? null,
    autoAnswer: settings.autoAnswer,
    callEventsConfiguredAt: settings.callEventsConfiguredAt?.toISOString() ?? null,
    callEventsReportSubscriptionId: settings.callEventsReportSubscriptionId,
    clientId: settings.clientId,
    clientSecret: settings.clientSecret,
    connectedAt: settings.connectedAt?.toISOString() ?? null,
    enabled: settings.enabled,
    launchUrlTemplate: settings.launchUrlTemplate,
    messagingSubscriptionConfiguredAt:
      settings.messagingSubscriptionConfiguredAt?.toISOString() ?? null,
    messagingSubscriptionId: settings.messagingSubscriptionId,
    notificationChannelId: settings.notificationChannelId,
    notificationWebhookToken: settings.notificationWebhookToken,
    organizationId: settings.goToOrganizationId,
    phoneNumberId: settings.phoneNumberId,
    recordingAwsRegion: settings.recordingAwsRegion,
    recordingIamAccessKeyId: settings.recordingIamAccessKeyId,
    recordingIamUserName: settings.recordingIamUserName,
    recordingProvisionedAt: settings.recordingProvisionedAt?.toISOString() ?? null,
    recordingS3Bucket: settings.recordingS3Bucket,
    refreshToken: settings.refreshToken,
    smsOwnerPhoneNumber: settings.smsOwnerPhoneNumber,
  };
}

type GoToUsersResponse = {
  nextPageMarker?: string;
  nextPageToken?: string;
  items?: Array<{
    lines?: Array<{
      id?: string;
      name?: string;
      number?: string;
    }>;
    userKey?: string;
  }>;
};

type GoToApiErrorResponse = {
  constraintViolations?: Array<{
    description?: string;
    field?: string;
  }>;
  description?: string;
  errorCode?: string;
  message?: string;
};

async function readGoToApiErrorPayload(response: Response) {
  try {
    return (await response.json()) as GoToApiErrorResponse & Record<string, unknown>;
  } catch {
    return null;
  }
}

function getGoToSubscriptionIdFromPayload(payload: Record<string, unknown> | null) {
  const metadata = payload?.metadata;
  const metadataId =
    typeof metadata === "object" &&
    metadata !== null &&
    "conflictingSubscriptionId" in metadata &&
    typeof metadata.conflictingSubscriptionId === "string"
      ? metadata.conflictingSubscriptionId
      : null;
  const directId =
    typeof payload?.id === "string"
      ? payload.id
      : typeof payload?.subscriptionId === "string"
        ? payload.subscriptionId
        : typeof payload?.resourceId === "string"
          ? payload.resourceId
          : metadataId;

  if (directId) {
    return directId;
  }

  const items = payload?.items;
  if (Array.isArray(items)) {
    const firstItem = items.find(
      (item): item is { id: string } =>
        typeof item === "object" &&
        item !== null &&
        "id" in item &&
        typeof item.id === "string",
    );

    return firstItem?.id ?? null;
  }

  return null;
}

type GoToMessageSubscription = {
  channelId: string | null;
  eventTypes: string[];
  id: string;
  ownerPhoneNumber: string | null;
};

export type GoToFailureDetails = {
  constraintMessage: string | null;
  description: string | null;
  errorCode: string | null;
  message: string;
  providerMessage: string | null;
  status: number;
};

export const goToOauthScopes = [
  "identity:",
  "voice-admin.v1.read",
  "voice-admin.v1.write",
  "users.v1.lines.read",
  "calls.v2.initiate",
  "call-events.v1.events.read",
  "call-events.v1.notifications.manage",
  "cr.v1.read",
  "messaging.v1.send",
  "messaging.v1.read",
  "messaging.v1.notifications.manage",
];

export type GoToConnectionTestResult = {
  lineCount: number;
  matchedLineId: string | null;
  matchedLineName: string | null;
  message: string;
  ok: boolean;
  testedExtension: string | null;
  userCount: number;
};

export type GoToCallEventsReport = {
  accountKey?: string;
  aiAnalysis?: {
    summary?: string;
    topics?: string[];
  };
  callAnswered?: string;
  callCreated?: string;
  callEnded?: string;
  callStates?: Array<{
    type?: string;
  }>;
  caller?: {
    recordingId?: string;
  };
  callerOutcome?: string;
  conversationSpaceId?: string;
  direction?: string;
  participants?: Array<{
    recordingId?: string;
  }>;
};

export type ResolvedGoToLine = {
  lineId: string;
  lineName: string | null;
  number: string;
  userKey: string | null;
};

export type GoToAccountSummary = {
  key: string;
  name: string | null;
};

type NormalizedExtensionAliases = {
  canonical: string;
  zeroStripped: string | null;
};

function normalizeExtension(value: string | null | undefined) {
  if (!value) {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function getNormalizedExtensionAliases(
  value: string | null | undefined,
): NormalizedExtensionAliases | null {
  const canonical = normalizeExtension(value);

  if (!canonical) {
    return null;
  }

  return {
    canonical,
    zeroStripped: /^\d+$/.test(canonical) ? canonical.replace(/^0+/, "") || "0" : null,
  };
}

async function fetchGoToUsers(input: {
  accessToken: string | null;
  accountKey: string | null;
}) {
  if (!input.accessToken || !input.accountKey) {
    return {
      error: "Account Key and Access Token are required.",
      payload: null,
      response: null,
    };
  }

  const items: NonNullable<GoToUsersResponse["items"]> = [];
  const visitedMarkers = new Set<string>();
  let lastResponse: Response | null = null;
  let nextPageMarker: string | null = null;
  let pageCount = 0;

  while (pageCount < 50) {
    const url = new URL("https://api.goto.com/users/v1/users");
    url.searchParams.set("accountKey", input.accountKey);

    if (nextPageMarker) {
      url.searchParams.set("pageMarker", nextPageMarker);
    }

    const response = await fetch(url.toString(), {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${input.accessToken}`,
      },
      method: "GET",
    });

    lastResponse = response;

    if (!response.ok) {
      return {
        error: `GoTo lookup failed with status ${response.status}.`,
        payload: null,
        response,
      };
    }

    const payload = (await response.json()) as GoToUsersResponse;
    items.push(...(payload.items ?? []));
    pageCount += 1;

    const candidateMarker = payload.nextPageMarker ?? payload.nextPageToken ?? null;

    if (!candidateMarker || visitedMarkers.has(candidateMarker)) {
      return {
        error: null,
        payload: {
          items,
        },
        response,
      };
    }

    visitedMarkers.add(candidateMarker);
    nextPageMarker = candidateMarker;
  }

  return {
    error: null,
    payload: {
      items,
    },
    response: lastResponse,
  };
}

async function fetchGoToAccounts(input: {
  accessToken: string | null;
}) {
  if (!input.accessToken) {
    return {
      error: "Access Token is required.",
      payload: null,
    };
  }

  const response = await fetch("https://api.getgo.com/admin/rest/v1/me", {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${input.accessToken}`,
      "Content-Type": "application/json",
    },
    method: "GET",
  });

  if (!response.ok) {
    return {
      error: `GoTo account lookup failed with status ${response.status}.`,
      payload: null,
    };
  }

  const payload = (await response.json()) as {
    accounts?: Array<{
      key?: string;
      name?: string;
    }>;
  };

  return {
    error: null,
    payload: (payload.accounts ?? [])
      .filter((account): account is { key: string; name?: string } => Boolean(account.key))
      .map((account) => ({
        key: account.key,
        name: account.name ?? null,
      })),
  };
}

export async function listGoToAccounts(input: {
  accessToken: string | null;
}) {
  const result = await fetchGoToAccounts(input);

  if (result.error || !result.payload) {
    return {
      accounts: [] as GoToAccountSummary[],
      error: result.error ?? "Unable to load GoTo accounts.",
    };
  }

  return {
    accounts: result.payload,
    error: null,
  };
}

export async function resolveGoToAccount(input: {
  accessToken: string | null;
  accountKey?: string | null;
}) {
  const providedAccountKey = input.accountKey?.trim() || null;

  if (providedAccountKey) {
    return {
      account: {
        key: providedAccountKey,
        name: null,
      },
      error: null,
    };
  }

  const result = await fetchGoToAccounts({
    accessToken: input.accessToken,
  });

  if (result.error || !result.payload) {
    return {
      account: null,
      error: result.error ?? "Unable to discover the GoTo account.",
    };
  }

  if (result.payload.length === 0) {
    return {
      account: null,
      error: "No GoTo Connect accounts were found for this token.",
    };
  }

  if (result.payload.length > 1) {
    return {
      account: null,
      error:
        "This token can access multiple GoTo accounts. Open Advanced and enter the Account Key manually.",
    };
  }

  return {
    account: result.payload[0] ?? null,
    error: null,
  };
}

export function getGoToOauthRedirectUri(origin: string) {
  return `${origin.replace(/\/+$/, "")}/api/goto-connect/oauth/callback`;
}

export function getGoToNotificationWebhookUrl(input: {
  origin: string;
  webhookToken: string;
}) {
  const url = new URL(
    `${input.origin.replace(/\/+$/, "")}/api/goto-connect/notifications`,
  );
  url.searchParams.set("token", input.webhookToken);
  return url.toString();
}

export function buildGoToOauthAuthorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
}) {
  const url = new URL("https://authentication.logmeininc.com/oauth/authorize");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", goToOauthScopes.join(" "));
  url.searchParams.set("state", input.state);
  return url.toString();
}

async function exchangeGoToToken(input: {
  clientId: string;
  clientSecret: string;
  code?: string;
  redirectUri?: string;
  refreshToken?: string;
}) {
  const body = new URLSearchParams();

  if (input.code) {
    body.set("code", input.code);
    body.set("grant_type", "authorization_code");
  } else if (input.refreshToken) {
    body.set("grant_type", "refresh_token");
    body.set("refresh_token", input.refreshToken);
  } else {
    throw new Error("OAuth code or refresh token is required.");
  }

  if (input.redirectUri) {
    body.set("redirect_uri", input.redirectUri);
  }

  const authHeader = Buffer.from(`${input.clientId}:${input.clientSecret}`).toString("base64");
  const response = await fetch("https://authentication.logmeininc.com/oauth/token", {
    body,
    headers: {
      Accept: "application/json",
      Authorization: `Basic ${authHeader}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(`GoTo token exchange failed with status ${response.status}.`);
  }

  const payload = (await response.json()) as {
    access_token?: string;
    expires_in?: number;
    refresh_token?: string;
  };

  if (!payload.access_token) {
    throw new Error("GoTo token exchange did not return an access token.");
  }

  return {
    accessToken: payload.access_token,
    accessTokenExpiresAt:
      typeof payload.expires_in === "number"
        ? new Date(Date.now() + payload.expires_in * 1000)
        : null,
    refreshToken: payload.refresh_token ?? null,
  };
}

export async function exchangeGoToAuthorizationCode(input: {
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
}) {
  return exchangeGoToToken(input);
}

export async function refreshGoToAccessToken(input: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}) {
  return exchangeGoToToken(input);
}

function shouldRefreshGoToToken(expiresAt: Date | null) {
  if (!expiresAt) {
    return false;
  }

  return expiresAt.getTime() <= Date.now() + 60_000;
}

export async function getGoToConnectSettingsWithAccessToken(
  organizationId: string,
): Promise<GoToConnectSettingsValues> {
  const settings = await prisma.goToConnectSettings.findUnique({
    where: { organizationId },
  });

  if (!settings) {
    return defaultGoToConnectSettings;
  }

  if (
    settings.refreshToken &&
    settings.clientId &&
    settings.clientSecret &&
    shouldRefreshGoToToken(settings.accessTokenExpiresAt)
  ) {
    try {
      const refreshed = await refreshGoToAccessToken({
        clientId: settings.clientId,
        clientSecret: settings.clientSecret,
        refreshToken: settings.refreshToken,
      });

      const updated = await prisma.goToConnectSettings.update({
        where: { organizationId },
        data: {
          accessToken: refreshed.accessToken,
          accessTokenExpiresAt: refreshed.accessTokenExpiresAt,
          connectedAt: new Date(),
          refreshToken: refreshed.refreshToken ?? settings.refreshToken,
        },
      });

      return {
        accountKey: updated.accountKey,
        accountName: updated.accountName,
        accessToken: updated.accessToken,
        accessTokenExpiresAt: updated.accessTokenExpiresAt?.toISOString() ?? null,
        autoAnswer: updated.autoAnswer,
        callEventsConfiguredAt: updated.callEventsConfiguredAt?.toISOString() ?? null,
        callEventsReportSubscriptionId: updated.callEventsReportSubscriptionId,
        clientId: updated.clientId,
        clientSecret: updated.clientSecret,
        connectedAt: updated.connectedAt?.toISOString() ?? null,
        enabled: updated.enabled,
        launchUrlTemplate: updated.launchUrlTemplate,
        messagingSubscriptionConfiguredAt:
          updated.messagingSubscriptionConfiguredAt?.toISOString() ?? null,
        messagingSubscriptionId: updated.messagingSubscriptionId,
        notificationChannelId: updated.notificationChannelId,
        notificationWebhookToken: updated.notificationWebhookToken,
        organizationId: updated.goToOrganizationId,
        phoneNumberId: updated.phoneNumberId,
        recordingAwsRegion: updated.recordingAwsRegion,
        recordingIamAccessKeyId: updated.recordingIamAccessKeyId,
        recordingIamUserName: updated.recordingIamUserName,
        recordingProvisionedAt: updated.recordingProvisionedAt?.toISOString() ?? null,
        recordingS3Bucket: updated.recordingS3Bucket,
        refreshToken: updated.refreshToken,
        smsOwnerPhoneNumber: updated.smsOwnerPhoneNumber,
      };
    } catch {
      return getGoToConnectSettings(organizationId);
    }
  }

  return getGoToConnectSettings(organizationId);
}

function buildGoToLineMap(payload: GoToUsersResponse) {
  const exactLineMap = new Map<string, ResolvedGoToLine>();
  const zeroStrippedLineMap = new Map<string, ResolvedGoToLine | null>();

  for (const user of payload.items ?? []) {
    for (const line of user.lines ?? []) {
      const aliases = getNormalizedExtensionAliases(line.number);

      if (!aliases || !line.id) {
        continue;
      }

      const resolvedLine = {
        lineId: line.id,
        lineName: line.name ?? null,
        number: line.number ?? aliases.canonical,
        userKey: user.userKey ?? null,
      };

      exactLineMap.set(aliases.canonical, resolvedLine);

      if (!aliases.zeroStripped) {
        continue;
      }

      if (!zeroStrippedLineMap.has(aliases.zeroStripped)) {
        zeroStrippedLineMap.set(aliases.zeroStripped, resolvedLine);
        continue;
      }

      const existing = zeroStrippedLineMap.get(aliases.zeroStripped);

      if (!existing) {
        continue;
      }

      if (existing.lineId !== resolvedLine.lineId) {
        zeroStrippedLineMap.set(aliases.zeroStripped, null);
      }
    }
  }

  return {
    exact: exactLineMap,
    zeroStripped: zeroStrippedLineMap,
  };
}

function getDialString(phone: string | null | undefined) {
  const href = formatPhoneHref(phone);

  if (!href) {
    return null;
  }

  return href.replace(/^tel:/, "");
}

function applyTemplate(template: string, values: Record<string, string>) {
  return template.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_, key: string) =>
    encodeURIComponent(values[key] ?? ""),
  );
}

export function buildGoToConnectLaunchUrl(input: {
  asmExtension: string | null;
  asmNumber: number;
  customerName: string;
  phone: string | null;
  roNumber: number;
  settings: GoToConnectSettingsValues;
}) {
  if (
    !input.settings.enabled ||
    !input.settings.launchUrlTemplate ||
    !input.asmExtension
  ) {
    return null;
  }

  const dialString = getDialString(input.phone);

  if (!dialString) {
    return null;
  }

  return applyTemplate(input.settings.launchUrlTemplate, {
    asm_extension: input.asmExtension,
    asm_number: String(input.asmNumber),
    customer_name: input.customerName,
    customer_phone: dialString,
    organization_id: input.settings.organizationId ?? "",
    ro_number: String(input.roNumber),
  });
}

export function getGoToClickToCallPayload(input: {
  dialString: string | null;
  lineId: string | null;
  settings: GoToConnectSettingsValues;
}) {
  if (!input.settings.enabled || !input.settings.accessToken || !input.lineId || !input.dialString) {
    return null;
  }

  return {
    autoAnswer: input.settings.autoAnswer,
    dialString: input.dialString,
    from: {
      lineId: input.lineId,
    },
    ...(input.settings.phoneNumberId
      ? {
          phoneNumberId: input.settings.phoneNumberId,
        }
      : {}),
  };
}

export function normalizePhoneForGoToDialString(phone: string | null | undefined) {
  return getDialString(phone);
}

export async function resolveGoToLineByExtension(input: {
  accessToken: string | null;
  accountKey: string | null;
  extension: string | null;
}) {
  const aliases = getNormalizedExtensionAliases(input.extension);

  if (!input.accessToken || !input.accountKey || !aliases) {
    return null;
  }

  const result = await fetchGoToUsers({
    accessToken: input.accessToken,
    accountKey: input.accountKey,
  });

  if (result.error || !result.payload) {
    return null;
  }

  const lineMap = buildGoToLineMap(result.payload);
  const exactMatch = lineMap.exact.get(aliases.canonical);

  if (exactMatch) {
    return exactMatch;
  }

  if (!aliases.zeroStripped) {
    return null;
  }

  return lineMap.zeroStripped.get(aliases.zeroStripped) ?? null;
}

export async function resolveGoToLinesByExtensions(input: {
  accessToken: string | null;
  accountKey: string | null;
  extensions: Array<string | null | undefined>;
}) {
  const normalizedExtensions = input.extensions
    .map((extension) => getNormalizedExtensionAliases(extension))
    .filter((extension): extension is NormalizedExtensionAliases => Boolean(extension));

  if (
    normalizedExtensions.length === 0 ||
    !input.accessToken ||
    !input.accountKey
  ) {
    return new Map<string, ResolvedGoToLine>();
  }

  const result = await fetchGoToUsers({
    accessToken: input.accessToken,
    accountKey: input.accountKey,
  });

  if (result.error || !result.payload) {
    return new Map<string, ResolvedGoToLine>();
  }

  const lineMap = buildGoToLineMap(result.payload);

  return new Map(
    normalizedExtensions
      .map((extension) => {
        const line =
          lineMap.exact.get(extension.canonical) ??
          (extension.zeroStripped ? lineMap.zeroStripped.get(extension.zeroStripped) : null);
        return line ? [extension.canonical, line] : null;
      })
      .filter((entry): entry is [string, ResolvedGoToLine] => Boolean(entry)),
  );
}

export async function testGoToConnection(input: {
  accessToken: string | null;
  accountKey?: string | null;
  extension?: string | null;
}): Promise<GoToConnectionTestResult> {
  const testedExtension = normalizeExtension(input.extension);
  const resolvedAccount = await resolveGoToAccount({
    accessToken: input.accessToken,
    accountKey: input.accountKey ?? null,
  });

  if (resolvedAccount.error || !resolvedAccount.account) {
    return {
      lineCount: 0,
      matchedLineId: null,
      matchedLineName: null,
      message: resolvedAccount.error ?? "Unable to discover the GoTo account.",
      ok: false,
      testedExtension,
      userCount: 0,
    };
  }

  const result = await fetchGoToUsers({
    accessToken: input.accessToken,
    accountKey: resolvedAccount.account.key,
  });

  if (result.error || !result.payload) {
    return {
      lineCount: 0,
      matchedLineId: null,
      matchedLineName: null,
      message: result.error ?? "Unable to contact GoTo Connect.",
      ok: false,
      testedExtension,
      userCount: 0,
    };
  }

  const users = result.payload.items ?? [];
  let lineCount = 0;

  for (const user of users) {
    lineCount += user.lines?.length ?? 0;
  }

  if (!testedExtension) {
    return {
      lineCount,
      matchedLineId: null,
      matchedLineName: null,
      message: `Connected to GoTo Connect. Using account ${resolvedAccount.account.key}. Found ${users.length} users and ${lineCount} lines.`,
      ok: true,
      testedExtension: null,
      userCount: users.length,
    };
  }

  const resolvedLine = await resolveGoToLineByExtension({
    accessToken: input.accessToken,
    accountKey: resolvedAccount.account.key,
    extension: testedExtension,
  });

  if (!resolvedLine) {
    return {
      lineCount,
      matchedLineId: null,
      matchedLineName: null,
      message: `Connected to GoTo Connect using account ${resolvedAccount.account.key}, but extension ${testedExtension} did not resolve to a line.`,
      ok: false,
      testedExtension,
      userCount: users.length,
    };
  }

  return {
      lineCount,
      matchedLineId: resolvedLine.lineId,
      matchedLineName: resolvedLine.lineName,
      message: `Connected to GoTo Connect using account ${resolvedAccount.account.key} and resolved extension ${testedExtension} to line ${resolvedLine.lineId}.`,
      ok: true,
      testedExtension,
      userCount: users.length,
  };
}

export async function getGoToCallFailureMessage(response: Response) {
  let payload: GoToApiErrorResponse | null = null;

  try {
    payload = (await response.json()) as GoToApiErrorResponse;
  } catch {
    payload = null;
  }

  const constraintMessage = payload?.constraintViolations
    ?.map((violation) => {
      if (violation.field && violation.description) {
        return `${violation.field}: ${violation.description}`;
      }

      return violation.description ?? violation.field ?? null;
    })
    .filter((value): value is string => Boolean(value))
    .join("; ");

  if (response.status === 401) {
    return "GoTo Connect rejected the access token. Check the token and try again.";
  }

  if (response.status === 403) {
    return "GoTo Connect denied the call request. The token likely does not include the required scopes.";
  }

  if (response.status === 404) {
    return "GoTo Connect could not find the selected ASM line. Re-resolve the advisor extension in settings.";
  }

  if (response.status === 429) {
    return "GoTo Connect rate-limited the request. Try the call again in a moment.";
  }

  if (constraintMessage) {
    return `GoTo Connect rejected the call request: ${constraintMessage}`;
  }

  if (payload?.description) {
    return payload.description;
  }

  if (payload?.message) {
    return payload.message;
  }

  if (payload?.errorCode) {
    return `GoTo Connect returned ${payload.errorCode}.`;
  }

  return `GoTo Connect call request failed with status ${response.status}.`;
}

export function getGoToSmsPayload(input: {
  body: string;
  contactPhoneNumber: string | null;
  ownerPhoneNumber: string | null;
  userKey?: string | null;
}) {
  const body = input.body.trim();

  if (!body || !input.ownerPhoneNumber || !input.contactPhoneNumber) {
    return null;
  }

  return {
    body,
    contactPhoneNumbers: [input.contactPhoneNumber],
    ownerPhoneNumber: input.ownerPhoneNumber,
    ...(input.userKey ? { userKey: input.userKey } : {}),
  };
}

function getGoToConstraintMessage(payload: GoToApiErrorResponse | null) {
  return (
    payload?.constraintViolations
      ?.map((violation) => {
        if (violation.field && violation.description) {
          return `${violation.field}: ${violation.description}`;
        }

        return violation.description ?? violation.field ?? null;
      })
      .filter((value): value is string => Boolean(value))
      .join("; ") || null
  );
}

export async function getGoToMessageFailureDetails(response: Response): Promise<GoToFailureDetails> {
  const payload = await readGoToApiErrorPayload(response);
  const constraintMessage = getGoToConstraintMessage(payload);
  const description = payload?.description ?? null;
  const providerMessage = payload?.message ?? null;
  const errorCode = payload?.errorCode ?? null;
  let message: string;

  if (response.status === 401) {
    message = "GoTo Connect rejected the access token. Reconnect GoTo and try again.";
  } else if (response.status === 403 && constraintMessage) {
    message = `GoTo Connect denied the text request: ${constraintMessage}`;
  } else if (response.status === 403 && (description || providerMessage)) {
    message = `GoTo Connect denied the text request: ${description ?? providerMessage}`;
  } else if (response.status === 403 && errorCode) {
    message = `GoTo Connect denied the text request: ${errorCode}.`;
  } else if (response.status === 403) {
    message =
      "GoTo Connect denied the text request. Reconnect GoTo with the messaging.v1.send scope and confirm the sender number has SMS permission.";
  } else if (response.status === 429) {
    message = "GoTo Connect rate-limited the text request. Try again in a moment.";
  } else if (constraintMessage) {
    message = `GoTo Connect rejected the text request: ${constraintMessage}`;
  } else if (description) {
    message = description;
  } else if (providerMessage) {
    message = providerMessage;
  } else if (errorCode) {
    message = `GoTo Connect returned ${errorCode}.`;
  } else {
    message = `GoTo Connect text request failed with status ${response.status}.`;
  }

  return {
    constraintMessage,
    description,
    errorCode,
    message,
    providerMessage,
    status: response.status,
  };
}

export async function getGoToMessageFailureMessage(response: Response) {
  return (await getGoToMessageFailureDetails(response)).message;
}

export async function createGoToNotificationChannel(input: {
  accessToken: string;
  webhookUrl: string;
  channelNickname: string;
}) {
  logGoTo("info", "create-notification-channel:start", {
    channelNickname: input.channelNickname,
    webhookUrl: input.webhookUrl,
  });

  const response = await fetch(
    `https://api.goto.com/notification-channel/v1/channels/${encodeURIComponent(input.channelNickname)}`,
    {
      body: JSON.stringify({
        channelType: "Webhook",
        webhookChannelData: {
          webhook: {
            url: input.webhookUrl,
          },
        },
      }),
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        "Content-Type": "application/json",
      },
      method: "POST",
    },
  );

  if (!response.ok) {
    logGoTo("error", "create-notification-channel:failed", {
      channelNickname: input.channelNickname,
      status: response.status,
      webhookUrl: input.webhookUrl,
    });
    throw new Error(`GoTo notification channel creation failed with status ${response.status}.`);
  }

  const payload = (await response.json()) as {
    channelId?: string;
  };

  if (!payload.channelId) {
    logGoTo("error", "create-notification-channel:missing-channel-id", {
      channelNickname: input.channelNickname,
      webhookUrl: input.webhookUrl,
    });
    throw new Error("GoTo notification channel creation did not return a channel id.");
  }

  logGoTo("info", "create-notification-channel:success", {
    channelId: payload.channelId,
    channelNickname: input.channelNickname,
  });
  return payload.channelId;
}

export async function listGoToMessageSubscriptions(input: {
  accessToken: string;
  channelId?: string | null;
  ownerPhoneNumber?: string | null;
}) {
  const subscriptions: GoToMessageSubscription[] = [];
  let pageMarker: string | null = null;

  do {
    const url = new URL("https://api.goto.com/messaging/v1/subscriptions");
    url.searchParams.set("pageSize", "100");

    if (input.channelId) {
      url.searchParams.set("channelId", input.channelId);
    }

    if (input.ownerPhoneNumber) {
      url.searchParams.set("ownerPhoneNumber", input.ownerPhoneNumber);
    }

    if (pageMarker) {
      url.searchParams.set("pageMarker", pageMarker);
    }

    const response = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
      },
      method: "GET",
    });

    if (!response.ok) {
      const payload = await readGoToApiErrorPayload(response);
      logGoTo("error", "list-message-subscriptions:failed", {
        channelId: input.channelId ?? null,
        constraintMessage: getGoToConstraintMessage(payload),
        errorCode: payload?.errorCode ?? null,
        ownerPhoneNumber: input.ownerPhoneNumber ?? null,
        providerDescription: payload?.description ?? null,
        providerMessage: payload?.message ?? null,
        status: response.status,
      });
      throw new Error(`GoTo messaging subscription lookup failed with status ${response.status}.`);
    }

    const payload = (await response.json()) as {
      items?: Array<{
        channelId?: string;
        eventTypes?: string[];
        id?: string;
        ownerPhoneNumber?: string;
      }>;
      nextPageMarker?: string;
    };

    for (const item of payload.items ?? []) {
      if (!item.id) {
        continue;
      }

      subscriptions.push({
        channelId: item.channelId ?? null,
        eventTypes: item.eventTypes ?? [],
        id: item.id,
        ownerPhoneNumber: item.ownerPhoneNumber ?? null,
      });
    }

    pageMarker = payload.nextPageMarker ?? null;
  } while (pageMarker);

  logGoTo("info", "list-message-subscriptions:success", {
    channelId: input.channelId ?? null,
    count: subscriptions.length,
    ownerPhoneNumber: input.ownerPhoneNumber ?? null,
  });

  return subscriptions;
}

export async function subscribeToGoToMessages(input: {
  accessToken: string;
  channelId: string;
  ownerPhoneNumber: string;
}) {
  logGoTo("info", "subscribe-messages:start", {
    channelId: input.channelId,
    ownerPhoneNumber: input.ownerPhoneNumber,
  });

  const response = await fetch("https://api.goto.com/messaging/v1/subscriptions", {
    body: JSON.stringify({
      channelId: input.channelId,
      eventTypes: [
        "INCOMING_MESSAGE",
        "OUTGOING_MESSAGE",
        "DELIVERY_STATUS",
      ],
      ownerPhoneNumber: input.ownerPhoneNumber,
    }),
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      "Content-Type": "application/json",
    },
    method: "POST",
  });

  if (!response.ok) {
    const payload = await readGoToApiErrorPayload(response);
    const constraintMessage = getGoToConstraintMessage(payload);
    const errorCode = payload?.errorCode ?? null;
    const providerDescription = payload?.description ?? null;
    const providerMessage = payload?.message ?? null;

    if (response.status === 409) {
      const existingSubscriptionId =
        getGoToSubscriptionIdFromPayload(payload) ??
        (
          await listGoToMessageSubscriptions({
            accessToken: input.accessToken,
            channelId: input.channelId,
            ownerPhoneNumber: input.ownerPhoneNumber,
          })
        )[0]?.id ??
        null;

      logGoTo("warn", "subscribe-messages:already-exists", {
        channelId: input.channelId,
        constraintMessage,
        errorCode,
        existingSubscriptionId,
        ownerPhoneNumber: input.ownerPhoneNumber,
        providerDescription,
        providerMessage,
        status: response.status,
      });

      if (!existingSubscriptionId) {
        throw new Error(
          "GoTo says this advisor already has a text notification subscription, but the app could not find its subscription id. Confirm the connected GoTo user created the original subscription, then sync again.",
        );
      }

      return {
        alreadyExists: true,
        subscriptionId: existingSubscriptionId,
      };
    }

    logGoTo("error", "subscribe-messages:failed", {
      channelId: input.channelId,
      constraintMessage,
      errorCode,
      ownerPhoneNumber: input.ownerPhoneNumber,
      providerDescription,
      providerMessage,
      status: response.status,
    });
    throw new Error(`GoTo messaging subscription failed with status ${response.status}.`);
  }

  const payload = (await response.json()) as {
    id?: string;
  };

  if (!payload.id) {
    logGoTo("error", "subscribe-messages:missing-subscription-id", {
      channelId: input.channelId,
      ownerPhoneNumber: input.ownerPhoneNumber,
    });
    throw new Error("GoTo messaging subscription did not return an id.");
  }

  logGoTo("info", "subscribe-messages:success", {
    channelId: input.channelId,
    ownerPhoneNumber: input.ownerPhoneNumber,
    subscriptionId: payload.id,
  });

  return {
    alreadyExists: false,
    subscriptionId: payload.id,
  };
}

export async function unsubscribeFromGoToMessages(input: {
  accessToken: string;
  ownerPhoneNumber: string;
  subscriptionId: string;
}) {
  logGoTo("info", "unsubscribe-messages:start", {
    ownerPhoneNumber: input.ownerPhoneNumber,
    subscriptionId: input.subscriptionId,
  });

  const response = await fetch(
    `https://api.goto.com/messaging/v1/subscriptions/${encodeURIComponent(
      input.subscriptionId,
    )}`,
    {
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
      },
      method: "DELETE",
    },
  );

  if (response.ok || response.status === 404) {
    logGoTo(response.status === 404 ? "warn" : "info", "unsubscribe-messages:success", {
      alreadyMissing: response.status === 404,
      ownerPhoneNumber: input.ownerPhoneNumber,
      status: response.status,
      subscriptionId: input.subscriptionId,
    });
    return;
  }

  const payload = await readGoToApiErrorPayload(response);
  logGoTo("error", "unsubscribe-messages:failed", {
    constraintMessage: getGoToConstraintMessage(payload),
    errorCode: payload?.errorCode ?? null,
    ownerPhoneNumber: input.ownerPhoneNumber,
    providerDescription: payload?.description ?? null,
    providerMessage: payload?.message ?? null,
    status: response.status,
    subscriptionId: input.subscriptionId,
  });

  throw new Error(`GoTo messaging unsubscribe failed with status ${response.status}.`);
}

export async function subscribeToGoToCallEvents(input: {
  accessToken: string;
  accountKey: string;
  channelId: string;
}) {
  logGoTo("info", "subscribe-call-events:start", {
    accountKey: input.accountKey,
    channelId: input.channelId,
  });

  const response = await fetch("https://api.goto.com/call-events/v1/subscriptions", {
    body: JSON.stringify({
      accountKeys: [
        {
          events: ["STARTING", "ENDING"],
          id: input.accountKey,
        },
      ],
      channelId: input.channelId,
    }),
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      "Content-Type": "application/json",
    },
    method: "POST",
  });

  if (!response.ok) {
    logGoTo("error", "subscribe-call-events:failed", {
      accountKey: input.accountKey,
      channelId: input.channelId,
      status: response.status,
    });
    throw new Error(`GoTo call events subscription failed with status ${response.status}.`);
  }

  logGoTo("info", "subscribe-call-events:success", {
    accountKey: input.accountKey,
    channelId: input.channelId,
  });
}

export async function subscribeToGoToCallEventReports(input: {
  accessToken: string;
  accountKey: string;
  channelId: string;
}) {
  logGoTo("info", "subscribe-call-event-reports:start", {
    accountKey: input.accountKey,
    channelId: input.channelId,
  });

  const response = await fetch("https://api.goto.com/call-events-report/v1/subscriptions", {
    body: JSON.stringify({
      accountKeys: [input.accountKey],
      channelId: input.channelId,
      eventTypes: ["REPORT_SUMMARY"],
    }),
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      "Content-Type": "application/json",
    },
    method: "POST",
  });

  if (!response.ok) {
    logGoTo("error", "subscribe-call-event-reports:failed", {
      accountKey: input.accountKey,
      channelId: input.channelId,
      status: response.status,
    });
    throw new Error(
      `GoTo call events report subscription failed with status ${response.status}.`,
    );
  }

  const payload = (await response.json()) as {
    items?: Array<{
      id?: string;
    }>;
  };

  const subscriptionId = payload.items?.[0]?.id;

  if (!subscriptionId) {
    logGoTo("error", "subscribe-call-event-reports:missing-subscription-id", {
      accountKey: input.accountKey,
      channelId: input.channelId,
    });
    throw new Error("GoTo call events report subscription did not return an id.");
  }

  logGoTo("info", "subscribe-call-event-reports:success", {
    accountKey: input.accountKey,
    channelId: input.channelId,
    subscriptionId,
  });
  return subscriptionId;
}

export async function fetchGoToCallEventsReport(input: {
  accessToken: string;
  conversationSpaceId: string;
}) {
  logGoTo("info", "fetch-call-events-report:start", {
    conversationSpaceId: input.conversationSpaceId,
  });

  const response = await fetch(
    `https://api.goto.com/call-events-report/v1/reports/${encodeURIComponent(input.conversationSpaceId)}`,
    {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${input.accessToken}`,
      },
      method: "GET",
    },
  );

  if (!response.ok) {
    logGoTo("error", "fetch-call-events-report:failed", {
      conversationSpaceId: input.conversationSpaceId,
      status: response.status,
    });
    throw new Error(`GoTo call report lookup failed with status ${response.status}.`);
  }

  const payload = (await response.json()) as GoToCallEventsReport;
  logGoTo("info", "fetch-call-events-report:success", {
    callCreated: payload.callCreated ?? null,
    callEnded: payload.callEnded ?? null,
    conversationSpaceId: payload.conversationSpaceId ?? input.conversationSpaceId,
    direction: payload.direction ?? null,
    participantCount: payload.participants?.length ?? 0,
  });

  return payload;
}
