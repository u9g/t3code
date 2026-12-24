import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { expect, it } from "vite-plus/test";

import { shouldShowInstanceBadge } from "./providerInstanceDisplay.ts";

it("marks Claude Cloud apart from local Claude, whose logo it shares", () => {
  const local = { driverKind: ProviderDriverKind.make("claudeAgent"), enabled: true };
  const cloud = { driverKind: ProviderDriverKind.make("claudeCloud"), enabled: true };
  expect(shouldShowInstanceBadge(cloud, [local, cloud])).toBe(true);
  expect(shouldShowInstanceBadge(local, [local, cloud])).toBe(false);
  expect(shouldShowInstanceBadge(cloud, [cloud])).toBe(false);
});
