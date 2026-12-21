import { assert, it as effectIt } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vite-plus/test";

import { decodeJsonReply, fromRunner } from "./textGenerationOperations.ts";

const cleanupPromptSentBy = (options?: { readonly enforcesOutputSchema?: boolean }) => {
  let prompt = "";
  const textGeneration = fromRunner(
    "test",
    (request) => {
      prompt = request.prompt;
      return decodeJsonReply(request, "test", '{"transcription":"Hello world."}');
    },
    options,
  );
  return textGeneration
    .generateTranscriptionPostProcessing({
      cwd: "/",
      prompt: "Clean up the transcript.",
      modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "test" },
    })
    .pipe(
      Effect.map(() => prompt),
      Effect.runPromise,
    );
};

describe("generateTranscriptionPostProcessing", () => {
  it("asks prompt-only runners for the JSON reply they decode", async () => {
    expect(await cleanupPromptSentBy()).toContain(
      'Return only a JSON object with a single "transcription"',
    );
  });

  it("does not ask for JSON when the runner enforces the output schema", async () => {
    expect(await cleanupPromptSentBy({ enforcesOutputSchema: true })).toBe(
      "Clean up the transcript.",
    );
  });
});

effectIt.effect(
  "returns the icon picked with a title, and drops one that is not an icon name",
  () =>
    Effect.gen(function* () {
      const titleWithIcon = (icon: string) =>
        fromRunner("Stub", (request) =>
          decodeJsonReply(
            request,
            "Stub",
            JSON.stringify({ title: "Claude Sign-In Failure", needsRefinement: false, icon }),
          ),
        ).generateThreadTitle({
          cwd: process.cwd(),
          message: "why does claude sign-in fail?",
          modelSelection: {
            instanceId: ProviderInstanceId.make("pi"),
            model: "anthropic/claude-haiku-4-5",
          },
        });

      assert.strictEqual((yield* titleWithIcon(" Key-Round ")).icon, "key-round");
      assert.isUndefined((yield* titleWithIcon("a key")).icon);
      assert.isUndefined((yield* titleWithIcon("")).icon);
    }),
);
