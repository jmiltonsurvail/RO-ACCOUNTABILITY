"use server";

import { ActivityType, Role } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { redirect } from "next/navigation";
import { provisionGoToRecordingBucket } from "@/lib/aws-recording-provisioning";
import { requireOrganizationId, requireRole } from "@/lib/auth";
import { logGoTo } from "@/lib/goto-debug";
import {
  createGoToNotificationChannel,
  getGoToNotificationWebhookUrl,
  getGoToConnectSettings,
  getGoToConnectSettingsWithAccessToken,
  listGoToMessageSubscriptions,
  resolveGoToAccount,
  resolveGoToLineByExtension,
  resolveGoToLinesByExtensions,
  subscribeToGoToCallEventReports,
  subscribeToGoToCallEvents,
  subscribeToGoToMessages,
  testGoToConnection,
  unsubscribeFromGoToMessages,
} from "@/lib/goto-connect";
import { logActivity } from "@/lib/data";
import { getPlatformIntegrationSettings } from "@/lib/platform-integrations";
import { prisma } from "@/lib/prisma";
import {
  gotoConnectAdvisorExtensionSchema,
  gotoConnectSettingsSchema,
} from "@/lib/validation";

export type GoToConnectSettingsActionState = {
  error?: string;
  success?: string;
};

export type GoToConnectConnectionTestActionState = {
  error?: string;
  success?: string;
};

export type GoToRecordingProvisionActionState = {
  accessKeyId?: string;
  bucketName?: string;
  error?: string;
  iamUserName?: string;
  region?: string;
  secretAccessKey?: string;
  success?: string;
};

async function syncGoToCallTracking(input: {
  accessToken: string;
  accountKey: string;
  organizationId: string;
}) {
  logGoTo("info", "tracking-setup:start", {
    accountKey: input.accountKey,
    organizationId: input.organizationId,
  });
  const existing = await prisma.goToConnectSettings.findUnique({
    where: {
      organizationId: input.organizationId,
    },
    select: {
      callEventsConfiguredAt: true,
      callEventsReportSubscriptionId: true,
      notificationChannelId: true,
      notificationWebhookToken: true,
    },
  });

  if (
    existing?.notificationChannelId &&
    existing.callEventsReportSubscriptionId &&
    existing.callEventsConfiguredAt
  ) {
    logGoTo("info", "tracking-setup:already-configured", {
      callEventsReportSubscriptionId: existing.callEventsReportSubscriptionId,
      notificationChannelId: existing.notificationChannelId,
      organizationId: input.organizationId,
    });
    return {
      alreadyConfigured: true,
      callEventsReportSubscriptionId: existing.callEventsReportSubscriptionId,
      notificationChannelId: existing.notificationChannelId,
      notificationWebhookToken: existing.notificationWebhookToken,
    };
  }

  const origin = process.env.NEXTAUTH_URL?.trim();

  if (!origin) {
    throw new Error("NEXTAUTH_URL must be set before GoTo call tracking can be configured.");
  }

  const webhookToken = existing?.notificationWebhookToken ?? randomBytes(24).toString("hex");
  const webhookUrl = getGoToNotificationWebhookUrl({
    origin,
    webhookToken,
  });
  logGoTo("info", "tracking-setup:webhook-url", {
    organizationId: input.organizationId,
    tokenSuffix: webhookToken.slice(-8),
    webhookUrl,
  });
  const notificationChannelId =
    existing?.notificationChannelId ??
    (await createGoToNotificationChannel({
      accessToken: input.accessToken,
      channelNickname: `servicesyncnow-${input.organizationId.slice(0, 18)}`,
      webhookUrl,
    }));

  await subscribeToGoToCallEvents({
    accessToken: input.accessToken,
    accountKey: input.accountKey,
    channelId: notificationChannelId,
  });

  const reportSubscriptionId =
    existing?.callEventsReportSubscriptionId ??
    (await subscribeToGoToCallEventReports({
      accessToken: input.accessToken,
      accountKey: input.accountKey,
      channelId: notificationChannelId,
    }));

  await prisma.goToConnectSettings.update({
    where: {
      organizationId: input.organizationId,
    },
    data: {
      callEventsConfiguredAt: new Date(),
      callEventsReportSubscriptionId: reportSubscriptionId,
      notificationChannelId,
      notificationWebhookToken: webhookToken,
    },
  });

  return {
    alreadyConfigured: false,
    callEventsReportSubscriptionId: reportSubscriptionId,
    notificationChannelId,
    notificationWebhookToken: webhookToken,
  };
}

async function syncGoToMessaging(input: {
  accessToken: string;
  organizationId: string;
}) {
  logGoTo("info", "messaging-setup:start", {
    organizationId: input.organizationId,
  });

  const [existing, advisors] = await Promise.all([
    prisma.goToConnectSettings.findUnique({
    where: {
      organizationId: input.organizationId,
    },
    select: {
      notificationChannelId: true,
      notificationWebhookToken: true,
    },
    }),
    prisma.user.findMany({
      where: {
        active: true,
        gotoConnectSmsPhoneNumber: {
          not: null,
        },
        organizationId: input.organizationId,
        role: Role.ADVISOR,
      },
      select: {
        asmNumber: true,
        gotoConnectMessagingSubscriptionConfiguredAt: true,
        gotoConnectMessagingSubscriptionId: true,
        gotoConnectSmsPhoneNumber: true,
        id: true,
      },
    }),
  ]);

  const advisorsWithSms = advisors.filter((advisor) =>
    Boolean(advisor.gotoConnectSmsPhoneNumber?.trim()),
  );

  if (advisorsWithSms.length === 0) {
    throw new Error("Add at least one advisor SMS phone number before enabling text notifications.");
  }

  const origin = process.env.NEXTAUTH_URL?.trim();

  if (!origin) {
    throw new Error("NEXTAUTH_URL must be set before GoTo messaging can be configured.");
  }

  const webhookToken = existing?.notificationWebhookToken ?? randomBytes(24).toString("hex");
  const webhookUrl = getGoToNotificationWebhookUrl({
    origin,
    webhookToken,
  });
  const notificationChannelId =
    existing?.notificationChannelId ??
    (await createGoToNotificationChannel({
      accessToken: input.accessToken,
      channelNickname: `servicesyncnow-${input.organizationId.slice(0, 18)}`,
      webhookUrl,
    }));

  const results: Array<{
    advisorId: string;
    alreadyConfigured: boolean;
    asmNumber: number | null;
    ownerPhoneNumber: string;
    subscriptionId: string | null;
  }> = [];

  for (const advisor of advisorsWithSms) {
    const ownerPhoneNumber = advisor.gotoConnectSmsPhoneNumber!.trim();
    const hasLocalSubscription = Boolean(
      advisor.gotoConnectMessagingSubscriptionConfiguredAt,
    );
    const subscription = hasLocalSubscription
      ? {
          alreadyExists: true,
          subscriptionId: advisor.gotoConnectMessagingSubscriptionId,
        }
      : await subscribeToGoToMessages({
          accessToken: input.accessToken,
          channelId: notificationChannelId,
          ownerPhoneNumber,
        });
    const alreadyConfigured = hasLocalSubscription || subscription.alreadyExists;

    if (!hasLocalSubscription) {
      await prisma.user.update({
        where: {
          id: advisor.id,
        },
        data: {
          gotoConnectMessagingSubscriptionConfiguredAt: new Date(),
          gotoConnectMessagingSubscriptionId: subscription.subscriptionId,
        },
      });
    }

    results.push({
      advisorId: advisor.id,
      alreadyConfigured,
      asmNumber: advisor.asmNumber,
      ownerPhoneNumber,
      subscriptionId: subscription.subscriptionId,
    });
  }

  await prisma.goToConnectSettings.update({
    where: {
      organizationId: input.organizationId,
    },
    data: {
      notificationChannelId,
      notificationWebhookToken: webhookToken,
    },
  });

  return {
    alreadyConfigured: results.every((result) => result.alreadyConfigured),
    advisorCount: results.length,
    results,
    notificationChannelId,
    notificationWebhookToken: webhookToken,
  };
}

async function upsertGoToClientSettings(input: {
  autoAnswer: boolean;
  clientId: string | null;
  clientSecret: string | null;
  enabled: boolean;
  organizationId: string;
  phoneNumberId: string | null;
  smsOwnerPhoneNumber: string | null;
}) {
  const existing = await prisma.goToConnectSettings.findUnique({
    where: { organizationId: input.organizationId },
  });

  const result = await prisma.goToConnectSettings.upsert({
    create: {
      accessToken: existing?.accessToken ?? null,
      accessTokenExpiresAt: existing?.accessTokenExpiresAt ?? null,
      accountKey: existing?.accountKey ?? null,
      accountName: existing?.accountName ?? null,
      autoAnswer: input.autoAnswer,
      clientId: input.clientId ?? existing?.clientId ?? null,
      clientSecret: input.clientSecret ?? existing?.clientSecret ?? null,
      connectedAt: existing?.connectedAt ?? null,
      enabled: input.enabled,
      goToOrganizationId: existing?.goToOrganizationId ?? null,
      organizationId: input.organizationId,
      phoneNumberId: input.phoneNumberId,
      refreshToken: existing?.refreshToken ?? null,
      smsOwnerPhoneNumber: input.smsOwnerPhoneNumber,
    },
    update: {
      autoAnswer: input.autoAnswer,
      clientId: input.clientId ?? existing?.clientId ?? null,
      clientSecret: input.clientSecret ?? existing?.clientSecret ?? null,
      enabled: input.enabled,
      phoneNumberId: input.phoneNumberId,
      smsOwnerPhoneNumber: input.smsOwnerPhoneNumber,
    },
    where: { organizationId: input.organizationId },
  });

  return {
    existing,
    settings: result,
  };
}

async function reResolveAdvisorLines(input: {
  accountKey: string | null;
  accessToken: string | null;
  organizationId: string;
}) {
  const advisors = await prisma.user.findMany({
    where: {
      gotoConnectExtension: {
        not: null,
      },
      organizationId: input.organizationId,
      role: Role.ADVISOR,
    },
    select: {
      gotoConnectExtension: true,
      gotoConnectLineId: true,
      gotoConnectUserKey: true,
      id: true,
    },
  });

  const lineMap = await resolveGoToLinesByExtensions({
    accessToken: input.accessToken,
    accountKey: input.accountKey,
    extensions: advisors.map((advisor) => advisor.gotoConnectExtension),
  });

  let updatedCount = 0;
  let unresolvedCount = 0;

  await prisma.$transaction(
    advisors.map((advisor) => {
      const extension = advisor.gotoConnectExtension?.trim() ?? null;
      const resolvedLine = extension ? lineMap.get(extension) : null;
      const nextLineId = resolvedLine?.lineId ?? null;
      const nextUserKey = resolvedLine?.userKey ?? null;

      if (nextLineId !== advisor.gotoConnectLineId || nextUserKey !== advisor.gotoConnectUserKey) {
        updatedCount += 1;
      }

      if (extension && !nextLineId) {
        unresolvedCount += 1;
      }

      return prisma.user.update({
        where: {
          id: advisor.id,
        },
        data: {
          gotoConnectLineId: nextLineId,
          gotoConnectUserKey: nextUserKey,
        },
      });
    }),
  );

  return {
    advisorCount: advisors.length,
    unresolvedCount,
    updatedCount,
  };
}

export async function updateGoToConnectSettingsAction(
  _previousState: GoToConnectSettingsActionState,
  formData: FormData,
): Promise<GoToConnectSettingsActionState> {
  const session = await requireRole([Role.MANAGER]);
  const organizationId = requireOrganizationId(session);

  const parsed = gotoConnectSettingsSchema.safeParse({
    accountKey: formData.get("accountKey"),
    accessToken: null,
    autoAnswer: formData.get("autoAnswer") ?? "false",
    clientId: formData.get("clientId"),
    clientSecret: formData.get("clientSecret"),
    enabled: formData.get("enabled") ?? "false",
    launchUrlTemplate: formData.get("launchUrlTemplate"),
    organizationId: formData.get("organizationId"),
    phoneNumberId: formData.get("phoneNumberId"),
    smsOwnerPhoneNumber: formData.get("smsOwnerPhoneNumber"),
  });

  if (!parsed.success) {
    return { error: "Enter valid GoTo settings before saving." };
  }

  const { existing } = await upsertGoToClientSettings({
    autoAnswer: parsed.data.autoAnswer,
    clientId: parsed.data.clientId ?? null,
    clientSecret: parsed.data.clientSecret ?? null,
    enabled: parsed.data.enabled,
    organizationId,
    phoneNumberId: parsed.data.phoneNumberId ?? null,
    smsOwnerPhoneNumber: parsed.data.smsOwnerPhoneNumber ?? null,
  });

  const resolvedAccount = await resolveGoToAccount({
    accessToken: existing?.accessToken ?? null,
    accountKey: parsed.data.accountKey ?? existing?.accountKey ?? null,
  });

  if (!existing?.accessToken) {
    revalidatePath("/manager/settings/integrations/goto-connect");
    return {
      success:
        "OAuth settings saved. Click Connect GoTo to authorize the app and pull the account details.",
    };
  }

  if (resolvedAccount.error || !resolvedAccount.account) {
    return {
      error:
        resolvedAccount.error ??
        "GoTo authorization is saved, but the account could not be resolved.",
    };
  }

  const nextAccessToken = existing.accessToken;
  const nextAccountKey = resolvedAccount.account.key;
  const lookupInputsChanged =
    nextAccessToken !== (existing?.accessToken ?? null) ||
    nextAccountKey !== (existing?.accountKey ?? null);

  await prisma.goToConnectSettings.update({
    where: { organizationId },
    data: {
      accountKey: nextAccountKey,
      accountName: resolvedAccount.account.name,
      autoAnswer: parsed.data.autoAnswer,
      enabled: parsed.data.enabled,
      phoneNumberId: parsed.data.phoneNumberId ?? null,
      smsOwnerPhoneNumber: parsed.data.smsOwnerPhoneNumber ?? null,
    },
  });

  let reResolvedSummary:
    | {
        advisorCount: number;
        unresolvedCount: number;
        updatedCount: number;
      }
    | null = null;

  if (lookupInputsChanged && nextAccessToken && nextAccountKey) {
    reResolvedSummary = await reResolveAdvisorLines({
      accessToken: nextAccessToken,
      accountKey: nextAccountKey,
      organizationId,
    });
  }

  await logActivity({
    message: "Updated GoTo Connect settings.",
    metadata: {
      autoAnswer: parsed.data.autoAnswer,
      changedFields: {
        accessToken: nextAccessToken !== (existing?.accessToken ?? null),
        accountKey: nextAccountKey !== (existing?.accountKey ?? null),
        enabled: parsed.data.enabled !== (existing?.enabled ?? false),
        phoneNumberId:
          (parsed.data.phoneNumberId ?? null) !== (existing?.phoneNumberId ?? null),
        smsOwnerPhoneNumber:
          (parsed.data.smsOwnerPhoneNumber ?? null) !==
          (existing?.smsOwnerPhoneNumber ?? null),
      },
      resolvedAccountName: resolvedAccount.account.name,
      reResolvedSummary,
    },
    type: ActivityType.GOTO_CONNECT_SETTINGS_UPDATED,
    userId: session.user.id,
  });

  revalidatePath("/manager/settings");
  revalidatePath("/manager/settings/integrations");
  revalidatePath("/manager/settings/integrations/goto-connect");

  return {
    success: reResolvedSummary
      ? `GoTo Connect settings saved for account ${nextAccountKey}. Re-resolved ${reResolvedSummary.updatedCount} advisor line mappings.`
      : `GoTo Connect settings saved for account ${nextAccountKey}.`,
  };
}

export async function provisionGoToRecordingBucketAction(
  _previousState: GoToRecordingProvisionActionState,
  _formData: FormData,
): Promise<GoToRecordingProvisionActionState> {
  void _previousState;
  void _formData;
  const session = await requireRole([Role.MANAGER]);
  const organizationId = requireOrganizationId(session);

  const [organization, settings, platformSettings] = await Promise.all([
    prisma.organization.findUnique({
      where: {
        id: organizationId,
      },
      select: {
        slug: true,
      },
    }),
    prisma.goToConnectSettings.findUnique({
      where: {
        organizationId,
      },
      select: {
        recordingIamAccessKeyId: true,
        recordingIamUserName: true,
        recordingS3Bucket: true,
      },
    }),
    getPlatformIntegrationSettings(),
  ]);

  if (!organization) {
    return {
      error: "Organization not found.",
    };
  }

  if (settings?.recordingS3Bucket && settings.recordingIamAccessKeyId) {
    return {
      accessKeyId: settings.recordingIamAccessKeyId,
      bucketName: settings.recordingS3Bucket,
      error:
        "A recording bucket is already provisioned for this org. Rotate credentials separately instead of provisioning again.",
      iamUserName: settings.recordingIamUserName ?? undefined,
      region: "us-east-1",
    };
  }

  if (
    !platformSettings.awsProvisioningAccessKeyId ||
    !platformSettings.awsProvisioningSecretAccessKey
  ) {
    return {
      error:
        "AWS provisioning credentials are missing in Platform Integrations. Save them from the ServiceSyncNow admin area first.",
    };
  }

  try {
    const provisioned = await provisionGoToRecordingBucket({
      organizationSlug: organization.slug,
      provisioningAccessKeyId: platformSettings.awsProvisioningAccessKeyId,
      provisioningSecretAccessKey: platformSettings.awsProvisioningSecretAccessKey,
    });

    await prisma.goToConnectSettings.upsert({
      where: {
        organizationId,
      },
      create: {
        organizationId,
        recordingAwsRegion: provisioned.region,
        recordingIamAccessKeyId: provisioned.accessKeyId,
        recordingIamUserName: provisioned.iamUserName,
        recordingProvisionedAt: new Date(),
        recordingS3Bucket: provisioned.bucketName,
      },
      update: {
        recordingAwsRegion: provisioned.region,
        recordingIamAccessKeyId: provisioned.accessKeyId,
        recordingIamUserName: provisioned.iamUserName,
        recordingProvisionedAt: new Date(),
        recordingS3Bucket: provisioned.bucketName,
      },
    });

    await logActivity({
      message: `Provisioned GoTo recording bucket ${provisioned.bucketName}.`,
      metadata: {
        iamAccessKeyId: provisioned.accessKeyId,
        iamUserName: provisioned.iamUserName,
        region: provisioned.region,
        recordingS3Bucket: provisioned.bucketName,
      },
      type: ActivityType.GOTO_CONNECT_SETTINGS_UPDATED,
      userId: session.user.id,
    });

    revalidatePath("/manager/settings/integrations/goto-connect");

    return {
      accessKeyId: provisioned.accessKeyId,
      bucketName: provisioned.bucketName,
      iamUserName: provisioned.iamUserName,
      region: provisioned.region,
      secretAccessKey: provisioned.secretAccessKey,
      success: "GoTo recording bucket provisioned. Copy the bucket name, key, and secret into GoTo now.",
    };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Unable to provision the GoTo recording bucket.",
    };
  }
}

export async function testGoToConnectSettingsAction(
  _previousState: GoToConnectConnectionTestActionState,
  formData: FormData,
): Promise<GoToConnectConnectionTestActionState> {
  const session = await requireRole([Role.MANAGER]);
  const organizationId = requireOrganizationId(session);

  const parsed = gotoConnectSettingsSchema.safeParse({
    accountKey: formData.get("accountKey"),
    accessToken: null,
    autoAnswer: formData.get("autoAnswer") ?? "false",
    clientId: formData.get("clientId"),
    clientSecret: formData.get("clientSecret"),
    enabled: formData.get("enabled") ?? "false",
    launchUrlTemplate: formData.get("launchUrlTemplate"),
    organizationId: formData.get("organizationId"),
    phoneNumberId: formData.get("phoneNumberId"),
    smsOwnerPhoneNumber: formData.get("smsOwnerPhoneNumber"),
  });

  if (!parsed.success) {
    return { error: "Enter valid GoTo settings before testing." };
  }

  const { settings } = await upsertGoToClientSettings({
    autoAnswer: parsed.data.autoAnswer,
    clientId: parsed.data.clientId ?? null,
    clientSecret: parsed.data.clientSecret ?? null,
    enabled: parsed.data.enabled,
    organizationId,
    phoneNumberId: parsed.data.phoneNumberId ?? null,
    smsOwnerPhoneNumber: parsed.data.smsOwnerPhoneNumber ?? null,
  });

  const runtimeSettings = await getGoToConnectSettingsWithAccessToken(organizationId);

  if (!runtimeSettings.accessToken) {
    return { error: "Click Connect GoTo first so the app can obtain an access token." };
  }

  const testExtensionValue = formData.get("testExtension");
  const testExtension =
    typeof testExtensionValue === "string" && testExtensionValue.trim().length > 0
      ? testExtensionValue.trim()
      : null;

  const result = await testGoToConnection({
    accessToken: runtimeSettings.accessToken,
    accountKey: parsed.data.accountKey ?? settings.accountKey ?? null,
    extension: testExtension,
  });

  if (!result.ok) {
    return { error: result.message };
  }

  return { success: result.message };
}

export async function updateGoToConnectAdvisorExtensionAction(formData: FormData) {
  const session = await requireRole([Role.MANAGER]);
  const organizationId = requireOrganizationId(session);

  const parsed = gotoConnectAdvisorExtensionSchema.safeParse({
    gotoConnectExtension: formData.get("gotoConnectExtension"),
    gotoConnectSmsPhoneNumber: formData.get("gotoConnectSmsPhoneNumber"),
    userId: formData.get("userId"),
  });

  if (!parsed.success) {
    return;
  }

  const settings = await getGoToConnectSettings(organizationId);
  const runtimeSettings = await getGoToConnectSettingsWithAccessToken(organizationId);
  const existingAdvisor = await prisma.user.findFirst({
    where: {
      id: parsed.data.userId,
      organizationId,
    },
    select: {
      asmNumber: true,
      gotoConnectExtension: true,
      gotoConnectLineId: true,
      gotoConnectSmsPhoneNumber: true,
      gotoConnectUserKey: true,
      id: true,
    },
  });

  if (!existingAdvisor) {
    return;
  }

  const nextExtension = parsed.data.gotoConnectExtension ?? null;
  const nextSmsPhoneNumber = parsed.data.gotoConnectSmsPhoneNumber ?? null;
  const resolvedLine = await resolveGoToLineByExtension({
    accessToken: runtimeSettings.accessToken,
    accountKey: settings.accountKey,
    extension: nextExtension,
  });

  await prisma.user.update({
    where: { id: existingAdvisor.id },
    data: {
      gotoConnectExtension: nextExtension,
      gotoConnectLineId: resolvedLine?.lineId ?? null,
      gotoConnectUserKey: resolvedLine?.userKey ?? null,
      gotoConnectMessagingSubscriptionConfiguredAt:
        nextSmsPhoneNumber === existingAdvisor.gotoConnectSmsPhoneNumber
          ? undefined
          : null,
      gotoConnectMessagingSubscriptionId:
        nextSmsPhoneNumber === existingAdvisor.gotoConnectSmsPhoneNumber
          ? undefined
          : null,
      gotoConnectSmsPhoneNumber: nextSmsPhoneNumber,
    },
  });

  await logActivity({
    message: `Updated GoTo line mapping for ASM ${existingAdvisor.asmNumber}.`,
    metadata: {
      asmNumber: existingAdvisor.asmNumber,
      previousExtension: existingAdvisor.gotoConnectExtension,
      previousLineId: existingAdvisor.gotoConnectLineId,
      previousSmsPhoneNumber: existingAdvisor.gotoConnectSmsPhoneNumber,
      previousUserKey: existingAdvisor.gotoConnectUserKey,
      resolvedLineId: resolvedLine?.lineId ?? null,
      resolvedLineName: resolvedLine?.lineName ?? null,
      resolvedUserKey: resolvedLine?.userKey ?? null,
      updatedExtension: nextExtension,
      updatedSmsPhoneNumber: nextSmsPhoneNumber,
    },
    type: ActivityType.GOTO_CONNECT_LINE_MAPPING_UPDATED,
    userId: session.user.id,
  });

  revalidatePath("/manager/settings/integrations/goto-connect");

  if (!nextExtension) {
    redirect(
      "/manager/settings/integrations/goto-connect?extensionStatus=success&extensionMessage=" +
        encodeURIComponent(`Saved GoTo settings for ASM ${existingAdvisor.asmNumber}.`),
    );
  }

  if (!runtimeSettings.accessToken || !settings.accountKey) {
    redirect(
      "/manager/settings/integrations/goto-connect?extensionStatus=error&extensionMessage=" +
        encodeURIComponent(
          `Saved extension ${nextExtension} for ASM ${existingAdvisor.asmNumber}, but GoTo is not fully connected yet. Connect GoTo and confirm the account key, then re-resolve the advisor mappings.`,
        ),
    );
  }

  if (!resolvedLine) {
    redirect(
      "/manager/settings/integrations/goto-connect?extensionStatus=error&extensionMessage=" +
        encodeURIComponent(
          `Saved extension ${nextExtension} for ASM ${existingAdvisor.asmNumber}, but no matching GoTo line was found. Check the extension in GoTo exactly, including any leading zeroes.`,
        ),
    );
  }

  redirect(
    "/manager/settings/integrations/goto-connect?extensionStatus=success&extensionMessage=" +
      encodeURIComponent(
        `Resolved ASM ${existingAdvisor.asmNumber} to GoTo line ${resolvedLine.lineId}${resolvedLine.lineName ? ` (${resolvedLine.lineName})` : ""}.`,
      ),
  );
}

export async function reResolveGoToConnectAdvisorExtensionsAction() {
  const session = await requireRole([Role.MANAGER]);
  const organizationId = requireOrganizationId(session);
  const settings = await getGoToConnectSettingsWithAccessToken(organizationId);

  if (!settings.accessToken || !settings.accountKey) {
    return;
  }

  const summary = await reResolveAdvisorLines({
    accessToken: settings.accessToken,
    accountKey: settings.accountKey,
    organizationId,
  });

  await logActivity({
    message: "Re-resolved GoTo advisor line mappings.",
    metadata: summary,
    type: ActivityType.GOTO_CONNECT_LINE_MAPPINGS_RERESOLVED,
    userId: session.user.id,
  });

  revalidatePath("/manager/settings/integrations/goto-connect");
}

export async function unsubscribeGoToConnectAdvisorMessagingAction(formData: FormData) {
  const session = await requireRole([Role.MANAGER]);
  const organizationId = requireOrganizationId(session);
  const userId = String(formData.get("userId") || "");

  if (!userId) {
    redirect(
      "/manager/settings/integrations/goto-connect?extensionStatus=error&extensionMessage=" +
        encodeURIComponent("Select an advisor before unsubscribing from GoTo text notifications."),
    );
  }

  try {
    const advisor = await prisma.user.findFirst({
      where: {
        id: userId,
        organizationId,
        role: Role.ADVISOR,
      },
      select: {
        asmNumber: true,
        gotoConnectMessagingSubscriptionConfiguredAt: true,
        gotoConnectMessagingSubscriptionId: true,
        gotoConnectSmsPhoneNumber: true,
        id: true,
      },
    });

    if (!advisor) {
      redirect(
        "/manager/settings/integrations/goto-connect?extensionStatus=error&extensionMessage=" +
          encodeURIComponent("Advisor not found for this organization."),
      );
    }

    let subscriptionId = advisor.gotoConnectMessagingSubscriptionId?.trim() ?? null;
    const ownerPhoneNumber = advisor.gotoConnectSmsPhoneNumber?.trim() ?? null;

    if (!advisor.gotoConnectMessagingSubscriptionConfiguredAt && !subscriptionId) {
      redirect(
        "/manager/settings/integrations/goto-connect?extensionStatus=error&extensionMessage=" +
          encodeURIComponent(`ASM ${advisor.asmNumber ?? "advisor"} is not subscribed.`),
      );
    }

    if (subscriptionId || ownerPhoneNumber) {
      const settings = await getGoToConnectSettingsWithAccessToken(organizationId);

      if (!settings.accessToken) {
        redirect(
          "/manager/settings/integrations/goto-connect?extensionStatus=error&extensionMessage=" +
            encodeURIComponent("Connect GoTo before unsubscribing text notifications."),
        );
      }

      if (!subscriptionId && ownerPhoneNumber && settings.notificationChannelId) {
        subscriptionId =
          (
            await listGoToMessageSubscriptions({
              accessToken: settings.accessToken,
              channelId: settings.notificationChannelId,
              ownerPhoneNumber,
            })
          )[0]?.id ?? null;
      }

      if (subscriptionId) {
        await unsubscribeFromGoToMessages({
          accessToken: settings.accessToken,
          ownerPhoneNumber: ownerPhoneNumber ?? "unknown",
          subscriptionId,
        });
      }
    }

    await prisma.user.update({
      where: {
        id: advisor.id,
      },
      data: {
        gotoConnectMessagingSubscriptionConfiguredAt: null,
        gotoConnectMessagingSubscriptionId: null,
      },
    });

    await logActivity({
      message: `Unsubscribed GoTo text notifications for ASM ${advisor.asmNumber}.`,
      metadata: {
        asmNumber: advisor.asmNumber,
        hadRemoteSubscriptionId: Boolean(subscriptionId),
        ownerPhoneNumber,
        subscriptionId,
      },
      type: ActivityType.GOTO_CONNECT_SETTINGS_UPDATED,
      userId: session.user.id,
    });

    revalidatePath("/manager/settings/integrations/goto-connect");
    redirect(
      "/manager/settings/integrations/goto-connect?extensionStatus=success&extensionMessage=" +
        encodeURIComponent(
          subscriptionId
            ? `Unsubscribed ASM ${advisor.asmNumber} from GoTo text notifications.`
            : `Cleared local GoTo text subscription state for ASM ${advisor.asmNumber}.`,
        ),
    );
  } catch (error) {
    if (isRedirectError(error)) {
      throw error;
    }

    logGoTo("error", "messaging-unsubscribe:failed", {
      error: error instanceof Error ? error.message : String(error),
      organizationId,
      userId,
    });

    redirect(
      "/manager/settings/integrations/goto-connect?extensionStatus=error&extensionMessage=" +
        encodeURIComponent(
          error instanceof Error
            ? error.message
            : "Unable to unsubscribe GoTo text notifications.",
        ),
    );
  }
}

export async function syncGoToCallTrackingAction() {
  const session = await requireRole([Role.MANAGER]);
  const organizationId = requireOrganizationId(session);
  const settings = await getGoToConnectSettingsWithAccessToken(organizationId);

  if (!settings.accessToken || !settings.accountKey) {
    redirect(
      "/manager/settings/integrations/goto-connect?tracking=error&trackingMessage=Connect+GoTo+and+resolve+the+account+before+enabling+call+tracking.",
    );
  }

  try {
    const result = await syncGoToCallTracking({
      accessToken: settings.accessToken,
      accountKey: settings.accountKey,
      organizationId,
    });
    logGoTo("info", "tracking-setup:complete", {
      alreadyConfigured: result.alreadyConfigured,
      callEventsReportSubscriptionId: result.callEventsReportSubscriptionId,
      notificationChannelId: result.notificationChannelId,
      organizationId,
      tokenSuffix: result.notificationWebhookToken?.slice(-8) ?? null,
    });

    await logActivity({
      message: result.alreadyConfigured
        ? "GoTo call tracking was already configured."
        : "Configured GoTo call tracking notifications.",
      metadata: {
        callEventsReportSubscriptionId: result.callEventsReportSubscriptionId,
        notificationChannelId: result.notificationChannelId,
      },
      type: ActivityType.GOTO_CONNECT_SETTINGS_UPDATED,
      userId: session.user.id,
    });

    revalidatePath("/manager/settings/integrations/goto-connect");
    redirect(
      `/manager/settings/integrations/goto-connect?tracking=success&trackingMessage=${encodeURIComponent(
        result.alreadyConfigured
          ? "GoTo call tracking is already configured."
          : "GoTo call tracking is configured.",
      )}`,
    );
  } catch (error) {
    if (isRedirectError(error)) {
      throw error;
    }

    logGoTo("error", "tracking-setup:failed", {
      accountKey: settings.accountKey,
      message: error instanceof Error ? error.message : "Unknown error",
      organizationId,
    });

    redirect(
      `/manager/settings/integrations/goto-connect?tracking=error&trackingMessage=${encodeURIComponent(
        error instanceof Error ? error.message : "Unable to configure GoTo call tracking.",
      )}`,
    );
  }
}

export async function syncGoToMessagingAction() {
  const session = await requireRole([Role.MANAGER]);
  const organizationId = requireOrganizationId(session);
  const settings = await getGoToConnectSettingsWithAccessToken(organizationId);

  if (!settings.accessToken) {
    redirect(
      "/manager/settings/integrations/goto-connect?messaging=error&messagingMessage=Connect+GoTo+before+enabling+text+notifications.",
    );
  }

  try {
    const result = await syncGoToMessaging({
      accessToken: settings.accessToken,
      organizationId,
    });

    logGoTo("info", "messaging-setup:complete", {
      alreadyConfigured: result.alreadyConfigured,
      advisorCount: result.advisorCount,
      notificationChannelId: result.notificationChannelId,
      organizationId,
      tokenSuffix: result.notificationWebhookToken?.slice(-8) ?? null,
    });

    await logActivity({
      message: result.alreadyConfigured
        ? "GoTo text notifications were already configured."
        : "Configured GoTo text notifications.",
      metadata: {
        advisorCount: result.advisorCount,
        advisorSubscriptions: result.results,
        notificationChannelId: result.notificationChannelId,
      },
      type: ActivityType.GOTO_CONNECT_SETTINGS_UPDATED,
      userId: session.user.id,
    });

    revalidatePath("/manager/settings/integrations/goto-connect");
    redirect(
      `/manager/settings/integrations/goto-connect?messaging=success&messagingMessage=${encodeURIComponent(
        result.alreadyConfigured
          ? `GoTo text notifications are already configured for ${result.advisorCount} advisor numbers.`
          : `GoTo text notifications are configured for ${result.advisorCount} advisor numbers.`,
      )}`,
    );
  } catch (error) {
    if (isRedirectError(error)) {
      throw error;
    }

    logGoTo("error", "messaging-setup:failed", {
      message: error instanceof Error ? error.message : "Unknown error",
      organizationId,
    });

    redirect(
      `/manager/settings/integrations/goto-connect?messaging=error&messagingMessage=${encodeURIComponent(
        error instanceof Error ? error.message : "Unable to configure GoTo text notifications.",
      )}`,
    );
  }
}

export async function connectGoToOauthAction(
  _previousState: GoToConnectSettingsActionState,
  formData: FormData,
): Promise<GoToConnectSettingsActionState> {
  const session = await requireRole([Role.MANAGER]);
  const organizationId = requireOrganizationId(session);

  const parsed = gotoConnectSettingsSchema.safeParse({
    accountKey: formData.get("accountKey"),
    accessToken: null,
    autoAnswer: formData.get("autoAnswer") ?? "false",
    clientId: formData.get("clientId"),
    clientSecret: formData.get("clientSecret"),
    enabled: formData.get("enabled") ?? "false",
    launchUrlTemplate: null,
    organizationId: null,
    phoneNumberId: formData.get("phoneNumberId"),
    smsOwnerPhoneNumber: formData.get("smsOwnerPhoneNumber"),
  });

  if (!parsed.success || !parsed.data.clientId || !parsed.data.clientSecret) {
    return { error: "Enter the GoTo OAuth Client ID and Client Secret before connecting." };
  }

  await upsertGoToClientSettings({
    autoAnswer: parsed.data.autoAnswer,
    clientId: parsed.data.clientId,
    clientSecret: parsed.data.clientSecret,
    enabled: parsed.data.enabled,
    organizationId,
    phoneNumberId: parsed.data.phoneNumberId ?? null,
    smsOwnerPhoneNumber: parsed.data.smsOwnerPhoneNumber ?? null,
  });

  redirect("/api/goto-connect/oauth/start");
}
