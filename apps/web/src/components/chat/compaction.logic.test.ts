import { shouldOfferResumeCompaction } from "@t3tools/client-runtime/state/context-window";
import { describe, expect, it } from "vite-plus/test";

describe("shouldOfferResumeCompaction", () => {
  it("offers it for Claude Cloud sessions, which share Claude's prompt cache", () => {
    expect(
      shouldOfferResumeCompaction({
        provider: "claudeCloud",
        usedTokens: 200_000,
        updatedAt: "2026-08-24T10:50:00.000Z",
        now: "2026-08-24T12:00:00.000Z",
      }),
    ).toBe(true);
  });
});

describe("hasDismissedResumeCompaction", () => {
  it("recognizes the native resume dialog's permanent dismissal", () => {
    expect(
      hasDismissedResumeCompaction([
        {
          kind: "user-input.resolved",
          payload: {
            answers: {
              "This session is 2h 0m old and uses 250,000 tokens. Compact it before continuing?":
                "Don't ask again",
            },
          },
        },
      ]),
    ).toBe(true);
  });

  it("ignores unrelated questions that end with Claude's compaction prompt", () => {
    expect(
      hasDismissedResumeCompaction([
        {
          kind: "user-input.resolved",
          payload: {
            answers: {
              "The build cache is large. Compact it before continuing?": "Don't ask again",
            },
          },
        },
      ]),
    ).toBe(false);
  });
});
