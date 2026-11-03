ALTER TABLE "User" ADD COLUMN "gotoConnectSmsPhoneNumberId" TEXT;
CREATE TABLE "GoToAdvisorSetupOperation" (
 "id" TEXT NOT NULL PRIMARY KEY, "organizationId" TEXT NOT NULL, "advisorId" TEXT NOT NULL,
 "managerId" TEXT NOT NULL, "accountKey" TEXT NOT NULL, "selection" JSONB NOT NULL,
 "snapshot" JSONB NOT NULL, "fingerprint" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'REVIEW',
 "progress" JSONB NOT NULL DEFAULT '[]', "cleanup" JSONB NOT NULL DEFAULT '[]',
 "activeOrganization" TEXT, "leaseExpiresAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "GoToAdvisorSetupOperation_activeOrganization_key" ON "GoToAdvisorSetupOperation"("activeOrganization");
CREATE INDEX "GoToAdvisorSetupOperation_organizationId_advisorId_createdAt_idx" ON "GoToAdvisorSetupOperation"("organizationId", "advisorId", "createdAt");
-- Keep existing duplicates visible for correction. Reject new duplicates across every write path.
CREATE FUNCTION enforce_advisor_goto_assignment() RETURNS trigger AS $$
BEGIN
 IF NEW."organizationId" IS NULL OR NEW.role <> 'ADVISOR' THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW."organizationId", 29102026));
 IF TG_OP = 'UPDATE' THEN
  IF NEW."organizationId" IS NOT DISTINCT FROM OLD."organizationId"
   AND NEW.role = OLD.role
   AND NEW."gotoConnectLineId" IS NOT DISTINCT FROM OLD."gotoConnectLineId"
   AND NEW."gotoConnectSmsPhoneNumber" IS NOT DISTINCT FROM OLD."gotoConnectSmsPhoneNumber" THEN RETURN NEW; END IF;
 END IF;
 IF EXISTS (SELECT 1 FROM "User" u WHERE u.id <> NEW.id AND u."organizationId" = NEW."organizationId" AND u.role = 'ADVISOR'
  AND ((NEW."gotoConnectLineId" IS NOT NULL AND u."gotoConnectLineId" = NEW."gotoConnectLineId")
   OR (NEW."gotoConnectSmsPhoneNumber" IS NOT NULL AND regexp_replace(u."gotoConnectSmsPhoneNumber", '[^0-9]', '', 'g') = regexp_replace(NEW."gotoConnectSmsPhoneNumber", '[^0-9]', '', 'g'))))
 THEN RAISE EXCEPTION 'This GoTo line or SMS number is assigned to another advisor.' USING ERRCODE = '23505'; END IF;
 RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER advisor_goto_assignment BEFORE INSERT OR UPDATE OF "organizationId", role, "gotoConnectLineId", "gotoConnectSmsPhoneNumber" ON "User" FOR EACH ROW EXECUTE FUNCTION enforce_advisor_goto_assignment();
