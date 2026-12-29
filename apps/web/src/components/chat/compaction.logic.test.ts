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
