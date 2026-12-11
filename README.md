# RO Accountability

Next.js replacement for the original Power Apps workflow. The app provides:

- Dispatcher blocker entry and blocker clearing
- Advisor-only blocked RO board with customer-contact tracking
- Manager dashboard with daily CSV import, KPI rollups, skipped-row reporting, and audit history
- Manager user admin for creating dispatcher, advisor, and manager logins

## Stack

- Next.js App Router
- TypeScript
- Tailwind CSS
- Postgres
- Prisma
- NextAuth credentials login

## Local setup

1. Copy `.env.example` to `.env`.
2. Set `DATABASE_URL` to a Postgres database.
3. Set `AUTH_SECRET` to a long random string.
4. Run:

```bash
npm install
npx prisma migrate dev --name init
npm run db:seed
npm run dev
```

The seed creates the initial manager user from:

- `SEED_MANAGER_EMAIL`
- `SEED_MANAGER_PASSWORD`
- `SEED_MANAGER_NAME`

## EC2 deployment

The repo includes an EC2 deployment path using Next.js standalone output, `systemd`, and `nginx`.

See [`DEPLOY_EC2.md`](./DEPLOY_EC2.md) for the full runbook.

## Daily import contract

The manager import expects the exact Xtime CSV header:

```text
RO,Tag,Promised,Model,Year,Customer,Email,Phone,ASM,Tech,Mode,MT,TT
```

Required source fields:

- `RO`
- `ASM`
- `Customer`
- `Model`
- `Year`
- `Promised`
- `Mode`

`Promised` normalization rules:

- `M/D/YYYY` -> stored as a normalized date
- `W MM-DD-YY` -> stripped and parsed as a date
- `H:MM AM/PM` -> anchored to the import date
- `W H:MM am/pm` -> anchored to the import date

Blank trailer rows are skipped. Invalid rows are recorded in `ImportRowError` and shown in the manager import summary.

## Verification

```bash
npm run lint
npm run test
npm run build
```

### Dispatcher check-in rounds

Filter the dispatcher board by technician (and any other desired filters), then
select **Start check-ins**. The round captures the filtered RO order. Status,
action completed, blocker, and next step are required for each save; next update,
short details, and tech promised date are optional. Specific time requires a date
and time, entered in the dispatcher's browser timezone. Save & next RO advances
only after a successful save. Exit warns when the current form has unsaved edits.

Each save stores the latest summary on the RO and a full snapshot in the activity
log. Summaries appear on dispatcher, manager, and advisor boards. Existing blocker
state is synchronized for filters and reporting; selecting None clears it. Complete
is a check-in status and does not remove the RO from the active import list.

Before deploying this feature, apply the committed migration with
`npx prisma migrate deploy`, then regenerate the Prisma client and build the app.

### Advisor calls and SMS setup

Managers use **Settings → Integrations → GoTo Connect → Advisor connections**.
Load GoTo resources, select the existing GoTo user, direct extension, and optional
SMS number, then review and apply the changes. GoTo primary-assignment conflicts
require correction in GoTo Admin. Setup never buys numbers, creates users, moves
another user's primary extension, changes call routing, or sends a test call/text.

Deploy the `20261029120000_advisor_goto_setup` migration with
`npx prisma migrate deploy`, run `npx prisma generate`, and build before starting
the updated app. The migration adds an SMS resource ID, durable setup history,
and database enforcement of one line/normalized SMS number per advisor within an
organization. Existing duplicates remain visible for correction; no advisor is
automatically disconnected. This migration was exercised on a disposable local
PostgreSQL database, not the application's configured database.

Add `identity:`, `voice-admin.v1.read`, and `voice-admin.v1.write` to the GoTo OAuth
client, retaining its existing scopes, then reconnect with a super admin account.
The identity scope supplies searchable user names/email addresses from the Admin
API. Existing integrations can keep calling/texting while awaiting reconnect;
the new configuration flow reports missing permissions rather than guessing.
Set `NEXTAUTH_URL` to the reachable HTTPS app origin for incoming notifications.

**Recovery:** Every apply operation retains its review and completed steps in
Setup history. After a timeout or partial failure, use Check again and create a
fresh review; completed GoTo changes are inspected before another write. A
replacement SMS subscription is established before the saved mapping changes and
before the old subscription is retired. Retry pending cleanup from Setup history.
Local disconnect retains GoTo permissions and assignments. Setup requests are
serialized per organization with a ten-minute crash-recovery lease; a running
request has a bounded provider-request deadline. Status checks verify configuration,
not delivery or carrier approval. Confirm the advisor's device, registration,
outbound call/text, and correctly routed inbound reply using a designated test phone.

Provider contracts: [GoTo Connect API](https://developer.goto.com/GoToConnect/),
[Admin API](https://developer.goto.com/admin/), and
[SMS setup guide](https://developer.goto.com/guides/GoToConnect/12_Send_SMS/).

The provider and React tests run with `npm test`. For database-backed setup,
concurrency, and recovery tests, first migrate a **disposable local database** whose
name starts with `codex_goto_`, then run:

```bash
GOTO_TEST_DATABASE_URL='postgresql://USER@localhost:5432/codex_goto_test' \
  npx vitest run lib/goto-advisor-setup.integration.test.ts
```

Those tests simulate GoTo HTTP responses and create/delete only their own local
fixtures. Without `GOTO_TEST_DATABASE_URL`, database integration tests are skipped.

### Archived GoTo recordings and transcripts

Opening a call in Contact History discovers existing recordings in the organization's
configured S3 bucket under `archive/YYYY/MM/DD/*~call~<GoTo ID>.mp3`. It reads GoTo
transcript JSON from `YYYY/MM/DD/*~<GoTo ID>.json`, including final segments in time
order. Discovery uses exact recording/conversation/session identifiers, UTC date
folders around the call, and paginated listings. It does not guess by customer phone
or time alone, modify bucket contents, or regenerate existing transcripts.

The server uses the AWS credentials saved in Platform Integrations when both are
present; otherwise it uses the AWS SDK's server credential chain. Access must allow
listing and reading the organization's bucket. Existing READY assets remain supported.
Archive discovery runs when viewing a call and does not change the database's
background-processing status. Production database identifiers and saved settings must
correspond to the exported GoTo files; an unmatched call remains unavailable.
