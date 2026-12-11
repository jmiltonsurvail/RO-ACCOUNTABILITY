import { S3Client } from "@aws-sdk/client-s3";
import { prisma } from "@/lib/prisma";

export async function getRecordingS3Client(region: string) {
  const settings = await prisma.platformIntegrationSettings.findUnique({
    where: { id: "default" },
    select: { awsProvisioningAccessKeyId: true, awsProvisioningSecretAccessKey: true },
  });
  return new S3Client({
    region,
    maxAttempts: 2,
    ...(settings?.awsProvisioningAccessKeyId && settings.awsProvisioningSecretAccessKey
      ? { credentials: {
          accessKeyId: settings.awsProvisioningAccessKeyId,
          secretAccessKey: settings.awsProvisioningSecretAccessKey,
        } }
      : {}),
  });
}
