import { describe, expect, it } from "vite-plus/test";

import { rankProvidersByMetric } from "./usageProviders";

describe("rankProvidersByMetric", () => {
  it("ranks the Turns tab by prompts sent", () => {
    const totals = [
      { provider: "codex" as const, totalTokens: 100, costUsd: 20, prompts: 9 },
      { provider: "claude" as const, totalTokens: 200, costUsd: 10, prompts: 3 },
    ];

    expect(rankProvidersByMetric(["claude", "codex"], totals, "turns")).toEqual([
      "codex",
      "claude",
    ]);
  });

});
