import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Effect from "effect/Effect";
import { describe } from "@effect/vitest";

import { ClaudeCloudOrchestratorReplayHarness } from "../src/orchestration-v2/Adapters/ClaudeAdapter.testkit.ts";
import { itRunsReplayFixtures, runReplayFixture } from "./ProviderReplayFixtures.ts";

describe("Claude Cloud replay fixtures", () => {
  itRunsReplayFixtures("claudeCloud", (input) =>
    runReplayFixture({ ...input, harness: ClaudeCloudOrchestratorReplayHarness }).pipe(
      Effect.provide(NodeCrypto.layer),
    ),
  );
});
