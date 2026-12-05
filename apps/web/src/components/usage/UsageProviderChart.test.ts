import { describe, expect, it } from "vite-plus/test";

import { buildChart } from "./UsageProviderChart";

describe("buildPeriodColumns", () => {
  const days = ["2026-08-01", "2026-08-02", "2026-08-03"];
  const byDay = new Map([
    [
      "2026-08-01",
      {
        day: "2026-08-01",
        costUsd: 42,
        totalTokens: 420,
        prompts: 0,
        scheduledPrompts: 0,
        delegatedPrompts: 0,
        byProvider: new Map([
          [
            "codex" as const,
            { costUsd: 10, totalTokens: 100, prompts: 0, scheduledPrompts: 0, delegatedPrompts: 0 },
          ],
          [
            "claude" as const,
            { costUsd: 20, totalTokens: 200, prompts: 9, scheduledPrompts: 4, delegatedPrompts: 3 },
          ],
          [
            "pi" as const,
            { costUsd: 5, totalTokens: 50, prompts: 0, scheduledPrompts: 0, delegatedPrompts: 0 },
          ],
          [
            "muse" as const,
            { costUsd: 7, totalTokens: 70, prompts: 0, scheduledPrompts: 0, delegatedPrompts: 0 },
          ],
        ]),
      },
    ],
    [
      "2026-08-03",
      {
        day: "2026-08-03",
        costUsd: 5,
        totalTokens: 50,
        prompts: 0,
        scheduledPrompts: 0,
        delegatedPrompts: 0,
        byProvider: new Map([
          [
            "claude" as const,
            { costUsd: 5, totalTokens: 50, prompts: 0, scheduledPrompts: 0, delegatedPrompts: 0 },
          ],
        ]),
      },
    ],
  ]);

  it("moves scheduled and delegated turns from their provider into their own series", () => {
    const {
      columns: [first],
    } = buildChart(days, byDay, "turns", ["claude"], new Set());

    expect(first?.bands.find((band) => band.provider === "claude")?.value).toBe(2);
    expect(first?.scheduled).toBe(4);
    expect(first?.delegated).toBe(3);
    expect(first?.total).toBe(9);
  });
});

describe("buildChart", () => {
  const byDay = new Map([
    [
      "2026-08-01",
      {
        day: "2026-08-01",
        costUsd: 2,
        totalTokens: 2,
        prompts: 2,
        scheduledPrompts: 0,
        delegatedPrompts: 0,
        byProvider: new Map([
          [
            "claude" as const,
            { costUsd: 2, totalTokens: 2, prompts: 2, scheduledPrompts: 0, delegatedPrompts: 0 },
          ],
        ]),
      },
    ],
  ]);

  it("keeps token and turn ticks on whole counts for low-volume periods", () => {
    const tokens = buildChart(["2026-08-01"], byDay, "tokens", ["claude"], new Set());
    const turns = buildChart(["2026-08-01"], byDay, "turns", ["claude"], new Set());
    const cost = buildChart(["2026-08-01"], byDay, "cost", ["claude"], new Set());

    expect(tokens.scale.ticks).toEqual([0, 1, 2]);
    expect(turns.scale.ticks).toEqual([0, 1, 2]);
    expect(cost.scale.ticks).toEqual([0, 0.5, 1, 1.5, 2]);
  });

  it("keeps cost ticks on whole cents so labels stay distinct", () => {
    const oneCentDay = new Map([
      [
        "2026-08-01",
        {
          day: "2026-08-01",
          costUsd: 0.01,
          totalTokens: 10,
          prompts: 0,
          scheduledPrompts: 0,
          delegatedPrompts: 0,
          byProvider: new Map([
            [
              "claude" as const,
              {
                costUsd: 0.01,
                totalTokens: 10,
                prompts: 0,
                scheduledPrompts: 0,
                delegatedPrompts: 0,
              },
            ],
          ]),
        },
      ],
    ]);
    const { scale } = buildChart(["2026-08-01"], oneCentDay, "cost", ["claude"], new Set());

    expect(scale.ticks).toEqual([0, 0.01]);
  });
});
