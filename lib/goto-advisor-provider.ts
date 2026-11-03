/** Server-side GoTo setup client. Never pass this client or its token to React. */
export type GoToSetupUser = { key: string; email: string; name: string };
export type GoToSetupLine = { id: string; accountKey: string; number: string; name: string; type: string; assignedPrimaryUserKey?: string; assignedSecondaryUserKeys?: string[] };
export type GoToSetupNumber = { id: string; accountKey: string; number: string; name: string; status: string; smsEnabled?: boolean; isBeingPorted?: boolean; campaignStatus?: string | null };
export type GoToPermission = { userKey: string; permissions: string[] };
export type GoToDirectory = { users: GoToSetupUser[]; lines: GoToSetupLine[]; numbers: GoToSetupNumber[] };

export class GoToSetupError extends Error {
  constructor(message: string, public code = "SETUP_FAILED") { super(message); }
}

// Admin API keys are int64 values: preserve them before JSON.parse can round them.
export function parseGoToJson(text: string) {
  return JSON.parse(text.replace(/("(?:key|userKey|accountKey)"\s*:\s*)(\d+)(?=\s*[,}])/g, '$1"$2"'));
}

export class GoToAdvisorProvider {
  private deadline = Date.now() + 180_000;
  private membershipRequest?: Promise<{ userKey: string; lines?: { id: string; primary?: boolean }[] }[]>;
  private memberships() {
    return this.membershipRequest ??= this.pages<{ userKey: string; lines?: { id: string; primary?: boolean }[] }>(`/users/v1/users?accountKey=${encodeURIComponent(this.accountKey)}`);
  }
  constructor(private token: string, readonly accountKey: string) {}

  async request<T>(path: string, method = "GET", body?: unknown, admin = false): Promise<T> {
    const remaining = this.deadline - Date.now();
    if (remaining <= 0) throw new GoToSetupError("Setup timed out. Check again before retrying; some changes may already be applied.", "TIMEOUT");
    let response: Response;
    try {
      response = await fetch(`${admin ? "https://api.getgo.com/admin/rest/v1" : "https://api.goto.com"}${path}`, {
        method, cache: "no-store", signal: AbortSignal.timeout(Math.min(15_000, remaining)),
        headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch { throw new GoToSetupError("GoTo did not respond. Check again before retrying; the last change may have succeeded.", "TIMEOUT"); }
    const raw = await response.text();
    const data = raw ? parseGoToJson(raw) : null;
    if (!response.ok) {
      const code = data?.errorCode || `HTTP_${response.status}`;
      const message = response.status === 401 || response.status === 403
        ? "Reconnect GoTo with a super admin account and the identity:, Voice Admin read/write, calling, and messaging scopes."
        : code === "USER_ALREADY_HAS_PRIMARY_EXTENSION" ? "This GoTo user already has a primary extension. Resolve the assignment in GoTo Admin, then check again."
        : code === "SMS_NOT_SUPPORTED" ? "This number does not support texting. Choose another number or finish SMS setup in GoTo Admin."
        : response.status === 429 ? "GoTo is rate limiting requests. Wait a moment, then check again."
        : `GoTo could not complete setup (${code}). Check the selected resources in GoTo Admin, then retry.`;
      throw new GoToSetupError(message, code);
    }
    return data as T;
  }

  async pages<T>(path: string): Promise<T[]> {
    const items: T[] = []; const seen = new Set<string>(); let marker = "";
    for (let page = 0; page < 100; page++) {
      const result = await this.request<{ items: T[]; nextPageMarker?: string }>(`${path}${path.includes("?") ? "&" : "?"}pageSize=100${marker ? `&pageMarker=${encodeURIComponent(marker)}` : ""}`);
      if (!Array.isArray(result.items)) throw new GoToSetupError("GoTo returned an incomplete resource list. Try again.");
      items.push(...result.items);
      if (!result.nextPageMarker) return items;
      if (seen.has(result.nextPageMarker)) throw new GoToSetupError("GoTo repeated a results page. Refresh the available resources.");
      marker = result.nextPageMarker; seen.add(marker);
    }
    throw new GoToSetupError("GoTo returned too many pages. Contact support before assigning resources.");
  }

  async directory(): Promise<GoToDirectory> {
    const account = encodeURIComponent(this.accountKey);
    const [lines, numbers, users, memberships] = await Promise.all([
      this.pages<GoToSetupLine>(`/voice-admin/v1/extensions?accountKey=${account}&type=DIRECT_EXTENSION`),
      this.pages<GoToSetupNumber>(`/voice-admin/v1/phone-numbers?accountKey=${account}`), this.users(),
      this.memberships(),
    ]);
    for (const line of lines) {
      const owners = memberships.filter(u => u.lines?.some(l => l.id === line.id && l.primary));
      if (owners.length === 1) line.assignedPrimaryUserKey = owners[0].userKey;
    }
    return {
      users,
      lines: [...new Map(lines.filter(l => l.accountKey === this.accountKey && l.type === "DIRECT_EXTENSION").map(l => [l.id, l])).values()].sort((a,b) => a.number.localeCompare(b.number, undefined, { numeric: true })),
      numbers: [...new Map(numbers.filter(n => n.accountKey === this.accountKey).map(n => [n.id, n])).values()],
    };
  }

  async users(): Promise<GoToSetupUser[]> {
    const users: GoToSetupUser[] = [];
    const members = new Set((await this.memberships()).map(u => u.userKey));
    for (let offset = 0; offset < 10000; offset += 100) {
      const result = await this.request<{ results: { key: string; email: string; firstName?: string; lastName?: string; status?: string }[]; total: number }>(`/accounts/${encodeURIComponent(this.accountKey)}/users?offset=${offset}&pageSize=100`, "GET", undefined, true);
      if (!Array.isArray(result.results)) throw new GoToSetupError("GoTo returned an incomplete user list.");
      users.push(...result.results.filter(u => u.status === "ACTIVE" && members.has(String(u.key))).map(u => ({ key: String(u.key), email: u.email, name: [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email })));
      if (offset + result.results.length >= result.total || result.results.length < 100) return users;
    }
    throw new GoToSetupError("GoTo returned too many users.");
  }

  async line(id: string) {
    const line = await this.request<GoToSetupLine>(`/voice-admin/v1/extensions/${encodeURIComponent(id)}`);
    if (line.accountKey !== this.accountKey || line.type !== "DIRECT_EXTENSION") throw new GoToSetupError("Select a direct extension from this GoTo account.");
    return line;
  }
  async number(id: string) {
    const number = await this.request<GoToSetupNumber>(`/voice-admin/v1/phone-numbers/${encodeURIComponent(id)}`);
    if (number.accountKey !== this.accountKey) throw new GoToSetupError("Select a phone number from this GoTo account.");
    return number;
  }
  permissions(id: string) { return this.pages<GoToPermission>(`/voice-admin/v1/phone-numbers/${encodeURIComponent(id)}/permissions`); }
  assign(lineId: string, userKey: string) { return this.request(`/voice-admin/v1/extensions/${encodeURIComponent(lineId)}`, "PATCH", { assignedPrimaryUserKey: userKey }); }
  grantTexting(numberId: string, userKey: string) { return this.request(`/voice-admin/v1/phone-numbers/${encodeURIComponent(numberId)}/permissions`, "POST", { userKey, permissions: ["TEXTING"] }); }
}

export function assessGoToSetup(line: GoToSetupLine, number: GoToSetupNumber | null, permissions: GoToPermission[], userKey: string) {
  const blockers: string[] = [];
  if (line.assignedPrimaryUserKey && line.assignedPrimaryUserKey !== userKey) blockers.push("The extension belongs to another GoTo user. Resolve ownership in GoTo Admin first.");
  if (number && (!number.smsEnabled || number.status !== "ACTIVE" || number.isBeingPorted)) blockers.push("This number is not active and ready for SMS. Finish number activation/texting setup in GoTo Admin or choose another number.");
  const hasTexting = permissions.some(p => p.userKey === userKey && p.permissions.includes("TEXTING"));
  return { blockers, assignPrimary: !line.assignedPrimaryUserKey, grantTexting: Boolean(number && !hasTexting), hasTexting };
}
