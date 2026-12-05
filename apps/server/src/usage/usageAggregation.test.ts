import { describe, expect, it, vi } from "@effect/vitest";

import {
  makeUsageDayFormatter,
  preAggregateFileRecords,
  resolveModelAliases,
  UsageAggregator,
} from "./usageAggregation.ts";
import type { RateTable } from "./usagePricing.ts";
import type { UsageRecord } from "@t3tools/provider-core/server/usage";

const rates: RateTable = new Map([
  [
    "claude-fable-5",
    {
      inputCostPerToken: 1e-5,
      outputCostPerToken: 5e-5,
      cacheReadCostPerToken: 1e-6,
      cacheCreationCostPerToken: 1.25e-5,
      cacheCreation1hCostPerToken: 2e-5,
      fast: {
        inputCostPerToken: 2e-5,
        outputCostPerToken: 1e-4,
        cacheReadCostPerToken: 2e-6,
        cacheCreationCostPerToken: 2.5e-5,
        cacheCreation1hCostPerToken: 4e-5,
      },
      ultrafast: null,
      contextTiers: [],
    },
  ],
]);

function record(overrides: Partial<UsageRecord> = {}): UsageRecord {
  return {
    provider: "claude",
    timestampMs: Date.parse("2026-08-07T04:05:13.944Z"),
    model: "claude-fable-5",
    sessionId: "session-a",
    totals: {
      uncachedInputTokens: 100,
      cachedInputTokens: 1000,
      cacheCreationTokens: 10,
      outputTokens: 50,
      reasoningTokens: 0,
    },
    reportedCostUsd: null,
    speed: "standard",
    dedupeKey: null,
    ...overrides,
  };
}

function aggregate(
  records: readonly UsageRecord[],
  timeZone = "UTC",
  resolution: "day" | "hour" = "day",
) {
  const hourlyBounds =
    resolution === "hour"
      ? {
          sinceTimeMs: Date.parse("2026-08-06T04:37:00.000Z"),
          untilTimeMs: Date.parse("2026-08-07T04:37:00.000Z"),
        }
      : {};
  const aggregator = new UsageAggregator({
    timeZone,
    sinceDay: "2026-08-01",
    untilDay: "2026-08-31",
    resolution,
    ...hourlyBounds,
    rates,
  });
  for (const item of records) aggregator.add(item);
  return aggregator.finish();
}

describe("UsageAggregator", () => {
  it("splits a bucket's cost by category and speed", () => {
    const [bucket] = aggregate([record(), record({ speed: "fast" })]).buckets;

    expect(bucket).toMatchObject({
      costUsd: expect.closeTo(0.016875),
      categoryCostUsd: {
        input: expect.closeTo(0.003),
        cacheRead: expect.closeTo(0.003),
        cacheWrite: expect.closeTo(0.000375),
        output: expect.closeTo(0.0075),
      },
      fastCostUsd: expect.closeTo(0.01125),
      speedPremiumUsd: expect.closeTo(0.005625),
    });
    expect(bucket).not.toHaveProperty("ultrafastCostUsd");
  });

  it("merges partial copies of a key by channel maximum in the first copy's bucket", () => {
    const zeroTotals = {
      uncachedInputTokens: 0,
      cachedInputTokens: 0,
      cacheCreationTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
    };
    const partial = record({
      dedupeKey: "msg_1:",
      speed: "fast",
      reportedCostUsd: 1,
      totals: { ...record().totals, cachedInputTokens: 1200, outputTokens: 3, reasoningTokens: 5 },
    });
    const complete = record({
      dedupeKey: "msg_1:",
      model: "claude-fable-5[1m]",
      timestampMs: Date.parse("2026-08-08T12:00:00Z"),
      sessionId: "session-fork",
      reportedCostUsd: 2,
      totals: {
        uncachedInputTokens: 2,
        cachedInputTokens: 1000,
        cacheCreationTokens: 40,
        outputTokens: 264,
        reasoningTokens: 135,
      },
    });
    const zero = { ...partial, totals: zeroTotals, reportedCostUsd: null };
    const merged = {
      reportedCostUsd: 2,
      totals: { ...complete.totals, uncachedInputTokens: 100, cachedInputTokens: 1200 },
    };

    for (const copies of [
      [zero, partial, complete, complete],
      [complete, partial, zero, zero],
    ]) {
      const aggregator = new UsageAggregator({
        timeZone: "UTC",
        sinceDay: "2026-08-01",
        untilDay: "2026-08-31",
        rates,
      });
      copies.forEach((copy, index) => aggregator.add(copy, `${index}.jsonl`));
      const result = aggregator.finish();
      const expected = aggregate([{ ...copies[0]!, ...merged }]).buckets[0];

      expect(result.buckets).toEqual([{ ...expected, sourcePath: "0.jsonl" }]);
    }
  });

  it("keeps a live Grok turn over a saved pre-v17 maximum in either source order", () => {
    const turn = (timestampMs: number, outputTokens: number) =>
      record({
        provider: "grok",
        model: "grok-4.5",
        timestampMs,
        dedupeKey: `s:p:${timestampMs}:grok-4.5`,
        reportedCostUsd: outputTokens / 10,
        totals: { ...record().totals, uncachedInputTokens: 0, outputTokens },
      });
    const first = { ...turn(Date.parse("2026-08-08T10:00:00Z"), 10), generationMs: 1000 };
    const resumed = turn(Date.parse("2026-08-08T11:00:00Z"), 20);
    const savedMaximum = { ...turn(first.timestampMs, 20), reportedCostUsd: 2 };

    const expected = aggregate([first, resumed]).buckets;

    for (const order of [
      [first, resumed, savedMaximum],
      [savedMaximum, first, resumed],
    ]) {
      const result = aggregate(order);
      expect(result.duplicatesDropped).toBe(1);
      expect(result.buckets).toEqual(expected);
    }
  });

  it("buckets by the day in the requested time zone", () => {
    const utc = aggregate([record()], "UTC");
    const losAngeles = aggregate([record()], "America/Los_Angeles");

    expect(utc.buckets[0]?.day).toBe("2026-08-07");
    expect(losAngeles.buckets[0]?.day).toBe("2026-08-06");
  });

  it("sums timed output by local hour of day and leaves untimed responses out", () => {
    const at = (iso: string, generationMs?: number) =>
      record({
        timestampMs: Date.parse(iso),
        ...(generationMs === undefined ? {} : { generationMs }),
      });
    const [bucket] = aggregate(
      [
        at("2026-08-07T13:05:00Z", 1000),
        at("2026-08-07T13:55:00Z", 4000),
        at("2026-08-07T15:30:00Z", 500),
        at("2026-08-07T16:00:00Z"),
      ],
      "America/New_York",
    ).buckets;

    expect(bucket?.speed).toEqual([
      { hour: 9, outputTokens: 100, generationMs: 5000 },
      { hour: 11, outputTokens: 50, generationMs: 500 },
    ]);
    expect(aggregate([record()]).buckets[0]).not.toHaveProperty("speed");
  });

  it("keeps prompt counts and speed tiers when merging daily rollups", () => {
    const files = [
      [record({ prompts: 2, generationMs: 1000 }), record({ generationMs: 500, speed: "fast" })],
      [record({ prompts: 1, generationMs: 300 })],
    ];
    const options = {
      timeZone: "UTC",
      sinceDay: "2026-08-01",
      untilDay: "2026-08-31",
      rates,
    };
    const aggregator = new UsageAggregator(options);
    for (const file of files) {
      for (const bucket of preAggregateFileRecords(file, options).buckets) {
        aggregator.addPreAggregated(bucket);
      }
    }

    const direct = aggregate(files.flat()).buckets;
    expect(aggregator.finish().buckets).toEqual(direct);
    expect(direct[0]?.prompts).toBe(3);
    expect(direct[0]?.speed?.map(({ tier, generationMs }) => ({ tier, generationMs }))).toEqual([
      { tier: undefined, generationMs: 1300 },
      { tier: "fast", generationMs: 500 },
    ]);
  });

  it("splits an hourly request into fixed buckets anchored to its exact start", () => {
    const result = aggregate(
      [
        record({ timestampMs: Date.parse("2026-08-07T02:40:13.944Z") }),
        record({ timestampMs: Date.parse("2026-08-07T03:40:13.944Z") }),
      ],
      "America/Los_Angeles",
      "hour",
    );

    expect(result.buckets.map((bucket) => [bucket.day, bucket.hourStart])).toEqual([
      ["2026-08-06", "2026-08-07T02:37:00.000Z"],
      ["2026-08-06", "2026-08-07T03:37:00.000Z"],
    ]);
  });

  it("keeps reported costs separate from cache savings coverage without a model rate", () => {
    const result = aggregate([record({ model: "kimi-k3" })]);

    expect(result.buckets[0]?.costUsd).toBe(0);
    expect(result.buckets[0]?.costSource).toBe("unpriced");
    expect(result.buckets[0]?.unpricedRecords).toBe(1);
    expect(result.buckets[0]?.totals.outputTokens).toBe(50);

    const reported = record({ model: "kimi-k3", reportedCostUsd: 2 });
    const rows = [reported, { ...reported, rateModel: "claude-fable-5" }];
    const options = { timeZone: "UTC", rates, sinceDay: "2026-08-01", untilDay: "2026-08-31" };
    const cached = new UsageAggregator(options);
    for (const entry of preAggregateFileRecords(rows, options).buckets) {
      cached.addPreAggregated(entry);
    }
    const direct = aggregate(rows).buckets;
    expect(cached.finish().buckets).toEqual(direct);
    expect(direct[0]).toMatchObject({
      costUsd: 4,
      unpricedRecords: 0,
      pricedCachedInputTokens: 1000,
      cacheSavingsUsd: expect.closeTo(0.009),
    });
  });

  it("folds a mapped model into its target and prices it there", () => {
    const aggregator = new UsageAggregator({
      timeZone: "UTC",
      sinceDay: "2026-08-01",
      untilDay: "2026-08-31",
      rates,
      modelAliases: resolveModelAliases({ "example-preview": "claude-fable-5" }),
      rateModel: () => "claude-fable",
    });
    aggregator.add(record());
    aggregator.add(record({ model: "example-preview", rateModel: "example-preview-high" }));
    const result = aggregator.finish();

    expect(result.buckets).toHaveLength(1);
    expect(result.buckets[0]?.model).toBe("claude-fable-5");
    expect(result.buckets[0]?.records).toBe(2);
    expect(result.buckets[0]?.costUsd).toBeCloseTo(0.00925, 9);
    expect(result.buckets[0]?.unpricedRecords).toBe(0);
  });

  it("keeps sessions when a file switches model and then returns", () => {
    const rows = [
      record(),
      record({ sessionId: "s2" }),
      record({ model: "other" }),
      record({ sessionId: "s3" }),
    ];
    const { buckets } = preAggregateFileRecords(rows, { rates, timeZone: "UTC" });
    expect(buckets.map((b) => [b.model, b.records, b.sessionIds])).toEqual([
      ["claude-fable-5", 3, ["session-a", "s2", "s3"]],
      ["other", 1, ["session-a"]],
    ]);
  });
});

describe("makeUsageDayFormatter", () => {
  it("reuses Intl results across a non-UTC day", () => {
    const dayStart = Date.UTC(2026, 9, 14);
    const timestamps = Array.from({ length: 96 }, (_, i) => dayStart + i * 15 * 60 * 1000 + 1000);
    const toDay = makeUsageDayFormatter("America/New_York");
    using format = vi.spyOn(Intl.DateTimeFormat.prototype, "formatToParts");
    const labels = timestamps.map(toDay);
    expect(new Set(labels)).toEqual(new Set(["2026-10-13", "2026-10-14"]));
    expect(format.mock.calls.length).toBeGreaterThan(0);
    expect(format.mock.calls.length).toBeLessThanOrEqual(8);
  });

  it("keeps exact labels when a clock rollback crosses back over midnight", () => {
    // St. John's fell back from 00:01 to 23:01 on 2010-11-07, re-entering November 6.
    const toDay = makeUsageDayFormatter("America/St_Johns");
    expect(toDay(Date.parse("2010-11-07T02:35:00Z"))).toBe("2010-11-06");
    expect(toDay(Date.parse("2010-11-07T02:00:00Z"))).toBe("2010-11-06");
    expect(toDay(Date.parse("2010-11-07T02:30:30Z"))).toBe("2010-11-07");
  });
});

it("counts a forked session's shared usage once, as T3 Code's when it ran either fork", () => {
  const aggregator = new UsageAggregator({
    timeZone: "UTC",
    sinceDay: "2026-08-01",
    untilDay: "2026-08-31",
    rates,
    t3Sessions: new Set(["t3-fork"]),
  });
  aggregator.add(record({ sessionId: "original", dedupeKey: "shared" }));
  aggregator.add(record({ sessionId: "t3-fork", dedupeKey: "shared" }));
  aggregator.add(record({ sessionId: "elsewhere", dedupeKey: "own" }));
  const [bucket] = aggregator.finish().buckets;
  expect(bucket?.records).toBe(2);
  expect(bucket?.t3CostUsd).toBeCloseTo(bucket!.costUsd / 2);
});

describe("server prompts", () => {
  it("keeps server timings inside the exact window, filtered before aliases and separated by tier", () => {
    for (const resolution of ["day", "hour"] as const) {
      const aggregator = new UsageAggregator({
        timeZone: "America/Los_Angeles",
        sinceDay: "2026-08-01",
        untilDay: "2026-08-01",
        resolution,
        sinceTimeMs: Date.parse("2026-08-01T07:00:00Z"),
        untilTimeMs: Date.parse("2026-08-02T07:00:00Z"),
        rates,
        modelAliases: resolveModelAliases({ preview: "aliased" }),
        modelFilter: { exclude: [{ model: "excluded" }] },
      });
      for (const [at, model, tier, ms] of [
        ["2026-08-01T06:59:59Z", "preview", "standard", 900],
        ["2026-08-01T07:00:00Z", "preview", "standard", 1000],
        ["2026-08-02T06:59:59Z", "preview", "fast", 2000],
        ["2026-08-02T07:00:00Z", "preview", "standard", 900],
        ["2026-08-01T08:00:00Z", "excluded", "standard", 900],
        ["2026-08-01T08:00:00Z", "preview", "standard", -1],
        ["2026-08-01T08:00:00Z", "preview", "standard", NaN],
      ] as const) {
        aggregator.addCompletedTurn(Date.parse(at), "codex", model, tier, ms);
        aggregator.addGenerationUsage(Date.parse(at), "cursor", model, tier, 100, ms);
      }
      const result = aggregator.finish();
      expect(result.turnTimings).toEqual([
        { provider: "codex", model: "aliased", tier: "standard", durationsMs: [1000] },
        { provider: "codex", model: "aliased", tier: "fast", durationsMs: [2000] },
      ]);
      expect(result.generationTimings).toEqual([
        {
          day: "2026-08-01",
          ...(resolution === "hour" ? { hourStart: "2026-08-01T07:00:00.000Z" } : {}),
          provider: "cursor",
          model: "aliased",
          hour: 0,
          outputTokens: 100,
          generationMs: 1000,
        },
        {
          day: "2026-08-01",
          ...(resolution === "hour" ? { hourStart: "2026-08-02T06:00:00.000Z" } : {}),
          provider: "cursor",
          model: "aliased",
          hour: 23,
          tier: "fast",
          outputTokens: 100,
          generationMs: 2000,
        },
      ]);
    }
  });

  it("counts each kind by day, provider and aliased model, inside the window only", () => {
    const aggregator = new UsageAggregator({
      timeZone: "UTC",
      sinceDay: "2026-08-01",
      untilDay: "2026-08-31",
      resolution: "day",
      rates,
      modelAliases: resolveModelAliases({ "claude-fable-5-preview": "claude-fable-5" }),
    });
    aggregator.addServerPrompt(
      "scheduledPrompts",
      Date.parse("2026-08-02T10:00:00Z"),
      "claude",
      "claude-fable-5-preview",
    );
    aggregator.addServerPrompt(
      "scheduledPrompts",
      Date.parse("2026-08-02T11:00:00Z"),
      "claude",
      "claude-fable-5",
    );
    aggregator.addServerPrompt(
      "scheduledPrompts",
      Date.parse("2026-09-02T10:00:00Z"),
      "claude",
      "claude-fable-5",
    );
    aggregator.addServerPrompt(
      "delegatedPrompts",
      Date.parse("2026-08-02T12:00:00Z"),
      "codex",
      "gpt-6-sol",
    );

    const result = aggregator.finish();
    expect(result.serverPrompts).toEqual({
      scheduledPrompts: [
        { day: "2026-08-02", provider: "claude", model: "claude-fable-5", count: 2 },
      ],
      delegatedPrompts: [{ day: "2026-08-02", provider: "codex", model: "gpt-6-sol", count: 1 }],
    });
    expect(result.buckets).toEqual([]);
  });
});
