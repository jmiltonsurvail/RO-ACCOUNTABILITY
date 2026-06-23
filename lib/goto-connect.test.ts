import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getGoToCallFailureMessage,
  getGoToMessageFailureDetails,
  getGoToMessageFailureMessage,
  getGoToSmsPayload,
  listGoToMessageSubscriptions,
  resolveGoToAccount,
  resolveGoToLineByExtension,
  resolveGoToLinesByExtensions,
  subscribeToGoToMessages,
  testGoToConnection,
  unsubscribeFromGoToMessages,
} from "./goto-connect";

describe("GoTo Connect helpers", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reports a successful connection and resolves an extension", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      json: async () => ({
        items: [
          {
            lines: [
              {
                id: "line_123",
                name: "Advisor Desk",
                number: "1545",
              },
            ],
          },
        ],
      }),
      ok: true,
      status: 200,
    } as Response);

    await expect(
      testGoToConnection({
        accessToken: "token",
        accountKey: "account",
        extension: "1545",
      }),
    ).resolves.toEqual({
      lineCount: 1,
      matchedLineId: "line_123",
      matchedLineName: "Advisor Desk",
      message:
        "Connected to GoTo Connect using account account and resolved extension 1545 to line line_123.",
      ok: true,
      testedExtension: "1545",
      userCount: 1,
    });
  });

  it("discovers the GoTo account from the token when no account key is supplied", async () => {
    const fetchMock = vi.spyOn(global, "fetch");

    fetchMock
      .mockResolvedValueOnce({
        json: async () => ({
          accounts: [
            {
              key: "account_123",
              name: "My Service Drive",
            },
          ],
        }),
        ok: true,
        status: 200,
      } as Response)
      .mockResolvedValueOnce({
        json: async () => ({
          items: [],
        }),
        ok: true,
        status: 200,
      } as Response);

    await expect(
      testGoToConnection({
        accessToken: "token",
      }),
    ).resolves.toEqual({
      lineCount: 0,
      matchedLineId: null,
      matchedLineName: null,
      message:
        "Connected to GoTo Connect. Using account account_123. Found 0 users and 0 lines.",
      ok: true,
      testedExtension: null,
      userCount: 0,
    });
  });

  it("requires a manual account key when the token can access multiple accounts", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      json: async () => ({
        accounts: [
          {
            key: "account_123",
            name: "Org One",
          },
          {
            key: "account_456",
            name: "Org Two",
          },
        ],
      }),
      ok: true,
      status: 200,
    } as Response);

    await expect(
      resolveGoToAccount({
        accessToken: "token",
      }),
    ).resolves.toEqual({
      account: null,
      error:
        "This token can access multiple GoTo accounts. Open Advanced and enter the Account Key manually.",
    });
  });

  it("returns a failure when the API rejects the lookup", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      ok: false,
      status: 403,
    } as Response);

    await expect(
      testGoToConnection({
        accessToken: "token",
        accountKey: "account",
      }),
    ).resolves.toEqual({
      lineCount: 0,
      matchedLineId: null,
      matchedLineName: null,
      message: "GoTo lookup failed with status 403.",
      ok: false,
      testedExtension: null,
      userCount: 0,
    });
  });

  it("resolves a line by extension from the user payload", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      json: async () => ({
        items: [
          {
            lines: [
              {
                id: "line_123",
                name: "Advisor Desk",
                number: "1545",
              },
            ],
          },
        ],
      }),
      ok: true,
      status: 200,
    } as Response);

    await expect(
      resolveGoToLineByExtension({
        accessToken: "token",
        accountKey: "account",
        extension: "1545",
      }),
    ).resolves.toEqual({
      lineId: "line_123",
      lineName: "Advisor Desk",
      number: "1545",
      userKey: null,
    });
  });

  it("keeps the GoTo user key when resolving a line by extension", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      json: async () => ({
        items: [
          {
            userKey: "user_123",
            lines: [
              {
                id: "line_123",
                name: "Advisor Desk",
                number: "1545",
              },
            ],
          },
        ],
      }),
      ok: true,
      status: 200,
    } as Response);

    await expect(
      resolveGoToLineByExtension({
        accessToken: "token",
        accountKey: "account",
        extension: "1545",
      }),
    ).resolves.toEqual({
      lineId: "line_123",
      lineName: "Advisor Desk",
      number: "1545",
      userKey: "user_123",
    });
  });

  it("follows GoTo user pagination when the matching line is on a later page", async () => {
    const fetchMock = vi.spyOn(global, "fetch");

    fetchMock
      .mockResolvedValueOnce({
        json: async () => ({
          items: [
            {
              lines: [
                {
                  id: "line_1000",
                  name: "Page One",
                  number: "1000",
                },
              ],
            },
          ],
          nextPageMarker: "page-2",
        }),
        ok: true,
        status: 200,
      } as Response)
      .mockResolvedValueOnce({
        json: async () => ({
          items: [
            {
              lines: [
                {
                  id: "line_2001",
                  name: "Page Two",
                  number: "2001",
                },
              ],
            },
          ],
        }),
        ok: true,
        status: 200,
      } as Response);

    await expect(
      resolveGoToLineByExtension({
        accessToken: "token",
        accountKey: "account",
        extension: "2001",
      }),
    ).resolves.toEqual({
      lineId: "line_2001",
      lineName: "Page Two",
      number: "2001",
      userKey: null,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "https://api.goto.com/users/v1/users?accountKey=account",
      expect.any(Object),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "https://api.goto.com/users/v1/users?accountKey=account&pageMarker=page-2",
      expect.any(Object),
    );
  });

  it("resolves a numeric extension when GoTo returns a leading zero", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      json: async () => ({
        items: [
          {
            lines: [
              {
                id: "line_523",
                name: "Advisor Zero",
                number: "0523",
              },
            ],
          },
        ],
      }),
      ok: true,
      status: 200,
    } as Response);

    await expect(
      resolveGoToLineByExtension({
        accessToken: "token",
        accountKey: "account",
        extension: "523",
      }),
    ).resolves.toEqual({
      lineId: "line_523",
      lineName: "Advisor Zero",
      number: "0523",
      userKey: null,
    });
  });

  it("does not guess when zero-stripped numeric extensions are ambiguous", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      json: async () => ({
        items: [
          {
            lines: [
              {
                id: "line_0523",
                name: "Advisor Zero",
                number: "0523",
              },
              {
                id: "line_523",
                name: "Advisor Plain",
                number: "523",
              },
            ],
          },
        ],
      }),
      ok: true,
      status: 200,
    } as Response);

    await expect(
      resolveGoToLineByExtension({
        accessToken: "token",
        accountKey: "account",
        extension: "00523",
      }),
    ).resolves.toBeNull();
  });

  it("resolves multiple extensions from one GoTo lookup", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      json: async () => ({
        items: [
          {
            lines: [
              {
                id: "line_123",
                name: "Advisor Desk",
                number: "1545",
              },
              {
                id: "line_456",
                name: "Advisor Two",
                number: "2001",
              },
            ],
          },
        ],
      }),
      ok: true,
      status: 200,
    } as Response);

    const result = await resolveGoToLinesByExtensions({
      accessToken: "token",
      accountKey: "account",
      extensions: ["1545", "2001", "9999"],
    });

    expect(Array.from(result.entries())).toEqual([
      [
        "1545",
        {
          lineId: "line_123",
          lineName: "Advisor Desk",
          number: "1545",
          userKey: null,
        },
      ],
      [
        "2001",
        {
          lineId: "line_456",
          lineName: "Advisor Two",
          number: "2001",
          userKey: null,
        },
      ],
    ]);
  });

  it("formats GoTo call auth failures into a user-facing message", async () => {
    await expect(
      getGoToCallFailureMessage(
        new Response(
          JSON.stringify({
            errorCode: "AUTHN_EXPIRED_TOKEN",
          }),
          {
            headers: {
              "Content-Type": "application/json",
            },
            status: 401,
          },
        ),
      ),
    ).resolves.toBe(
      "GoTo Connect rejected the access token. Check the token and try again.",
    );
  });

  it("formats GoTo call constraint violations into a user-facing message", async () => {
    await expect(
      getGoToCallFailureMessage(
        new Response(
          JSON.stringify({
            constraintViolations: [
              {
                description: "The value is malformed.",
                field: "from.lineId",
              },
            ],
          }),
          {
            headers: {
              "Content-Type": "application/json",
            },
            status: 400,
          },
        ),
      ),
    ).resolves.toBe(
      "GoTo Connect rejected the call request: from.lineId: The value is malformed.",
    );
  });

  it("keeps GoTo text denial details when a 403 response includes a provider message", async () => {
    await expect(
      getGoToMessageFailureMessage(
        new Response(
          JSON.stringify({
            errorCode: "SENDER_NOT_SMS_ENABLED",
            message: "Owner phone number cannot send SMS.",
          }),
          {
            headers: {
              "Content-Type": "application/json",
            },
            status: 403,
          },
        ),
      ),
    ).resolves.toBe("GoTo Connect denied the text request: Owner phone number cannot send SMS.");
  });

  it("returns sanitized GoTo text failure details for logging", async () => {
    await expect(
      getGoToMessageFailureDetails(
        new Response(
          JSON.stringify({
            constraintViolations: [
              {
                description: "The value is malformed.",
                field: "ownerPhoneNumber",
              },
            ],
            errorCode: "INVALID_REQUEST",
          }),
          {
            headers: {
              "Content-Type": "application/json",
            },
            status: 400,
          },
        ),
      ),
    ).resolves.toEqual({
      constraintMessage: "ownerPhoneNumber: The value is malformed.",
      description: null,
      errorCode: "INVALID_REQUEST",
      message:
        "GoTo Connect rejected the text request: ownerPhoneNumber: The value is malformed.",
      providerMessage: null,
      status: 400,
    });
  });

  it("includes the GoTo user key in SMS payloads when available", () => {
    expect(
      getGoToSmsPayload({
        body: "Hello",
        contactPhoneNumber: "+15555550199",
        ownerPhoneNumber: "+15555550100",
        userKey: "user_123",
      }),
    ).toEqual({
      body: "Hello",
      contactPhoneNumbers: ["+15555550199"],
      ownerPhoneNumber: "+15555550100",
      userKey: "user_123",
    });
  });

  it("returns a GoTo messaging subscription id after subscribing", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      json: async () => ({
        id: "subscription_123",
      }),
      ok: true,
      status: 201,
    } as Response);

    await expect(
      subscribeToGoToMessages({
        accessToken: "token",
        channelId: "channel_123",
        ownerPhoneNumber: "+15555550100",
      }),
    ).resolves.toEqual({
      alreadyExists: false,
      subscriptionId: "subscription_123",
    });
  });

  it("recovers the subscription id from a GoTo messaging subscription conflict", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          errorCode: "CONFLICT",
          id: "subscription_123",
          message: "Subscription already exists.",
        }),
        {
          headers: {
            "Content-Type": "application/json",
          },
          status: 409,
        },
      ),
    );

    await expect(
      subscribeToGoToMessages({
        accessToken: "token",
        channelId: "channel_123",
        ownerPhoneNumber: "+15555550100",
      }),
    ).resolves.toEqual({
      alreadyExists: true,
      subscriptionId: "subscription_123",
    });
  });

  it("looks up the existing GoTo messaging subscription after a conflict without an id", async () => {
    const fetchMock = vi.spyOn(global, "fetch");

    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            errorCode: "CONFLICT",
            message: "Subscription already exists.",
          }),
          {
            headers: {
              "Content-Type": "application/json",
            },
            status: 409,
          },
        ),
      )
      .mockResolvedValueOnce({
        json: async () => ({
          items: [
            {
              channelId: "channel_123",
              eventTypes: ["INCOMING_MESSAGE"],
              id: "subscription_123",
              ownerPhoneNumber: "+15555550100",
            },
          ],
        }),
        ok: true,
        status: 200,
      } as Response);

    await expect(
      subscribeToGoToMessages({
        accessToken: "token",
        channelId: "channel_123",
        ownerPhoneNumber: "+15555550100",
      }),
    ).resolves.toEqual({
      alreadyExists: true,
      subscriptionId: "subscription_123",
    });

    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "https://api.goto.com/messaging/v1/subscriptions?pageSize=100&channelId=channel_123&ownerPhoneNumber=%2B15555550100",
      {
        headers: {
          Authorization: "Bearer token",
        },
        method: "GET",
      },
    );
  });

  it("lists existing GoTo messaging subscriptions", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      json: async () => ({
        items: [
          {
            channelId: "channel_123",
            eventTypes: ["INCOMING_MESSAGE", "DELIVERY_STATUS"],
            id: "subscription_123",
            ownerPhoneNumber: "+15555550100",
          },
        ],
      }),
      ok: true,
      status: 200,
    } as Response);

    await expect(
      listGoToMessageSubscriptions({
        accessToken: "token",
        channelId: "channel_123",
        ownerPhoneNumber: "+15555550100",
      }),
    ).resolves.toEqual([
      {
        channelId: "channel_123",
        eventTypes: ["INCOMING_MESSAGE", "DELIVERY_STATUS"],
        id: "subscription_123",
        ownerPhoneNumber: "+15555550100",
      },
    ]);
  });

  it("deletes a GoTo messaging subscription", async () => {
    const fetchMock = vi.spyOn(global, "fetch").mockResolvedValue({
      ok: true,
      status: 204,
    } as Response);

    await expect(
      unsubscribeFromGoToMessages({
        accessToken: "token",
        ownerPhoneNumber: "+15555550100",
        subscriptionId: "subscription_123",
      }),
    ).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.goto.com/messaging/v1/subscriptions/subscription_123",
      {
        headers: {
          Authorization: "Bearer token",
        },
        method: "DELETE",
      },
    );
  });

  it("treats a missing GoTo messaging subscription as already unsubscribed", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      ok: false,
      status: 404,
    } as Response);

    await expect(
      unsubscribeFromGoToMessages({
        accessToken: "token",
        ownerPhoneNumber: "+15555550100",
        subscriptionId: "subscription_123",
      }),
    ).resolves.toBeUndefined();
  });
});
