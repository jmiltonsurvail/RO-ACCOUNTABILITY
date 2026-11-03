import { afterEach, describe, expect, it, vi } from "vitest";
import { assessGoToSetup, GoToAdvisorProvider, parseGoToJson } from "./goto-advisor-provider";
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
afterEach(() => vi.restoreAllMocks());

describe("GoTo advisor provider", () => {
  it("preserves int64 user keys instead of rounding identity", () => {
    expect(parseGoToJson('{"key":7888888601101397288,"userKey":7888888601101397289,"total":2}')).toEqual({ key: "7888888601101397288", userKey: "7888888601101397289", total: 2 });
  });
  it("follows resource pagination and preserves exact extensions", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(response({ items: [{ id: "a", number: "0012" }], nextPageMarker: "next" })).mockResolvedValueOnce(response({ items: [{ id: "b", number: "12" }] }));
    expect(await new GoToAdvisorProvider("secret", "account").pages("/users/v1/users?accountKey=account")).toEqual([{ id: "a", number: "0012" }, { id: "b", number: "12" }]);
    expect(fetch.mock.calls[1][0]).toContain("pageMarker=next");
    expect(fetch.mock.calls[0][1]).toMatchObject({ cache: "no-store", headers: { Authorization: "Bearer secret" } });
  });
  it("rejects looping pagination instead of accepting an incomplete list", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => response({ items: [], nextPageMarker: "same" }));
    await expect(new GoToAdvisorProvider("token", "account").pages("/example")).rejects.toThrow("repeated");
  });
  it("rejects another account's line and phone number", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => response({ accountKey: "other", type: "DIRECT_EXTENSION" }));
    const provider = new GoToAdvisorProvider("token", "account");
    await expect(provider.line("line")).rejects.toThrow("this GoTo account");
    await expect(provider.number("number")).rejects.toThrow("this GoTo account");
  });
  it.each([401, 403])("explains reconnection when GoTo returns %s", async status => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(response({}, status));
    await expect(new GoToAdvisorProvider("token", "account").line("line")).rejects.toThrow("Reconnect GoTo with a super admin");
  });
  it("adds only TEXTING permission", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
    await new GoToAdvisorProvider("token", "account").grantTexting("number", "user");
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: "POST", body: JSON.stringify({ userKey: "user", permissions: ["TEXTING"] }) });
  });
  it("blocks takeover and unsupported SMS while recognizing existing permissions", () => {
    const state = assessGoToSetup({ id: "line", accountKey: "a", name: "Desk", number: "0012", type: "DIRECT_EXTENSION", assignedPrimaryUserKey: "other" }, { id: "number", accountKey: "a", name: "SMS", number: "+15555550100", status: "ACTIVE", smsEnabled: false }, [{ userKey: "user", permissions: ["TEXTING", "OUTBOUND_CALLER_ID"] }], "user");
    expect(state.blockers).toHaveLength(2); expect(state.grantTexting).toBe(false); expect(state.assignPrimary).toBe(false);
  });
  it("reports uncertain network outcomes without blindly retrying writes", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("timeout"));
    await expect(new GoToAdvisorProvider("token", "account").assign("line", "user")).rejects.toThrow("last change may have succeeded");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
