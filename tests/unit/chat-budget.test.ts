import { computeFallbackBudgetMs } from "@/app/lib/chat-budget";

describe("computeFallbackBudgetMs", () => {
  it("calculates the remaining time from the route budget considering the buffer", () => {
    const startedAt = 1_000_000;
    const now = startedAt + 11_000; // 11s elapsed on primary
    expect(computeFallbackBudgetMs(startedAt, now, 30, 2000, 5000)).toBe(
      17_000,
    );
  });

  it("does not go below the minimum threshold", () => {
    const startedAt = 1_000_000;
    const now = startedAt + 29_500;
    expect(computeFallbackBudgetMs(startedAt, now, 30, 2000, 5000)).toBe(5000);
  });
});
