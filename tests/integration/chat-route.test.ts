/** @jest-environment node */

import type { UIMessage } from "ai";

async function* createAsyncStream<T>(items: T[]) {
  for (const item of items) {
    yield item;
  }
}

jest.mock("@ai-sdk/google", () => ({
  google: jest.fn(() => ({ provider: "google", modelId: "gemini-3.8-flash" })),
}));

jest.mock("@ai-sdk/groq", () => ({
  groq: jest.fn(() => ({ provider: "groq", modelId: "qwen/qwen3.8-27b" })),
}));

const mockRunNewRelicNrql = jest.fn();
jest.mock("@/app/utils/newRelic", () => ({
  isQuotaOrRateLimitError: jest.fn((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    return msg.includes("429") || msg.toLowerCase().includes("quota");
  }),
  runNewRelicNrql: (...args: unknown[]) => mockRunNewRelicNrql(...args),
}));

const mockStreamText = jest.fn();
const mockConvertToModelMessages = jest.fn(async (msgs: UIMessage[]) => msgs);
const mockWriterMerge = jest.fn();

jest.mock("ai", () => ({
  stepCountIs: jest.fn((n: number) => ({ type: "stepCount", count: n })),
  tool: jest.fn((config) => config),
  convertToModelMessages: (...args: unknown[]) =>
    mockConvertToModelMessages(...(args as [UIMessage[]])),
  streamText: (...args: unknown[]) => mockStreamText(...args),
  createUIMessageStream: jest.fn(
    ({
      execute,
    }: {
      execute: (ctx: { writer: { merge: jest.Mock } }) => Promise<void>;
    }) => {
      return { execute };
    },
  ),
  createUIMessageStreamResponse: jest.fn(
    async ({
      stream,
    }: {
      stream: {
        execute: (ctx: { writer: { merge: jest.Mock } }) => Promise<void>;
      };
    }) => {
      await stream.execute({ writer: { merge: mockWriterMerge } });
      return new Response("ok", { status: 200 });
    },
  ),
}));

describe("POST /api/chat integration", () => {
  const createRequest = () =>
    new Request("http://localhost:3000/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [
          {
            id: "1",
            role: "user",
            parts: [
              {
                type: "text",
                text: "Fetch real-time web performance metrics from New Relic",
              },
            ],
          },
        ],
      }),
    });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, "warn").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("uses primary model, if no errors occur", async () => {
    const consumePrimary = jest.fn(async () => {});
    const primaryUIStream = { id: "primary-ui-stream" };

    mockStreamText.mockReturnValueOnce({
      fullStream: createAsyncStream([
        { type: "text-delta", textDelta: "Metrics loaded." },
      ]),
      toUIMessageStream: () => primaryUIStream,
      consumeStream: consumePrimary,
    });

    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(createRequest());

    expect(res.status).toBe(200);
    expect(mockStreamText).toHaveBeenCalledTimes(1);
    expect(mockStreamText.mock.calls[0][0].model).toEqual({
      provider: "google",
      modelId: "gemini-3.8-flash",
    });
    expect(mockWriterMerge).toHaveBeenCalledWith(primaryUIStream);
    expect(consumePrimary).toHaveBeenCalledTimes(1);
  });

  it("switches to fallback (Groq) when primary returns a 429 error before content is available", async () => {
    const consumeFallback = jest.fn(async () => {});
    const fallbackUIStream = { id: "fallback-ui-stream" };

    // 1st call (primary) — emulate 429 / quota error
    mockStreamText.mockReturnValueOnce({
      fullStream: createAsyncStream([
        {
          type: "error",
          error: new Error("429 Too Many Requests: quota exceeded"),
        },
      ]),
      toUIMessageStream: jest.fn(),
      consumeStream: jest.fn(),
    });

    // 2nd call (fallback) — successful response
    mockStreamText.mockReturnValueOnce({
      fullStream: createAsyncStream([]),
      toUIMessageStream: () => fallbackUIStream,
      consumeStream: consumeFallback,
    });

    const { POST } = await import("@/app/api/chat/route");
    const res = await POST(createRequest());

    expect(res.status).toBe(200);
    expect(mockStreamText).toHaveBeenCalledTimes(2);

    // Check that the second call went to Groq and without unnecessary retries
    const fallbackCallOptions = mockStreamText.mock.calls[1][0];
    expect(fallbackCallOptions.model).toEqual({
      provider: "groq",
      modelId: "qwen/qwen3.8-27b",
    });
    expect(fallbackCallOptions.maxRetries).toBe(0);

    expect(mockWriterMerge).toHaveBeenCalledWith(fallbackUIStream);
    expect(consumeFallback).toHaveBeenCalledTimes(1);
  });

  it("does not switch to fallback, if primary fails with TimeoutError", async () => {
    const timeoutErr = new Error("The operation was aborted due to timeout");
    timeoutErr.name = "TimeoutError";

    mockStreamText.mockReturnValueOnce({
      fullStream: createAsyncStream([{ type: "error", error: timeoutErr }]),
      toUIMessageStream: jest.fn(),
      consumeStream: jest.fn(),
    });

    const { POST } = await import("@/app/api/chat/route");

    await expect(POST(createRequest())).rejects.toThrow(
      "The operation was aborted due to timeout",
    );
    expect(mockStreamText).toHaveBeenCalledTimes(1);
    expect(mockWriterMerge).not.toHaveBeenCalled();
  });

  it("correctly handles getNewRelicErrorsAndSlowPages when one of the NRQL requests fails", async () => {
    mockStreamText.mockReturnValueOnce({
      fullStream: createAsyncStream([{ type: "text-delta", textDelta: "ok" }]),
      toUIMessageStream: () => ({ id: "ok-stream" }),
      consumeStream: jest.fn(async () => {}),
    });

    const { POST } = await import("@/app/api/chat/route");
    await POST(createRequest());

    // Take the tool passed to streamText and call it directly
    const tools = mockStreamText.mock.calls[0][0].tools;

    mockRunNewRelicNrql
      .mockResolvedValueOnce([{ errorCount: 7 }]) // request for errors successful
      .mockRejectedValueOnce(new Error("NRQL timeout")); // request for slow pages failed

    const result = await tools.getNewRelicErrorsAndSlowPages.execute({
      sinceMinutes: 60,
    });

    expect(result.errorCount).toBe(7);
    expect(result.slowestPages).toEqual([]);
    expect(result.region).toBe("EU");
    expect(result.windowMinutes).toBe(60);
  });
});
