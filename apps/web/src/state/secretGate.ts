import { createEnvironmentRpcSubscriptionAtomFamily } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type { SecretGatePrompt } from "@t3tools/contracts/secretGate";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQuerySelector } from "./query";

/** The secretgate Touch ID prompt on the environment's machine screen. */
const secretGatePrompt = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "environment-data:secretgate:prompt",
  tag: WS_METHODS.subscribeSecretGatePrompt,
});

const selectThreadId = (result: AsyncResult.AsyncResult<SecretGatePrompt, unknown>) =>
  AsyncResult.getOrElse(result, () => null)?.threadId ?? null;

/** The thread whose secretgate Touch ID prompt is on screen, if any. */
export function useSecretGatePromptThreadId(environmentId: EnvironmentId | null): string | null {
  return useEnvironmentQuerySelector(
    environmentId === null ? null : secretGatePrompt({ environmentId, input: {} }),
    selectThreadId,
  );
}
