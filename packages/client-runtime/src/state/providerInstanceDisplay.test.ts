import { ProviderDriverKind } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { shouldShowInstanceBadge } from "./providerInstanceDisplay.ts";

  it("marks Claude Cloud apart from local Claude, whose logo it shares", () => {
    const local = { driverKind: ProviderDriverKind.make("claudeAgent"), enabled: true };
    const cloud = { driverKind: ProviderDriverKind.make("claudeCloud"), enabled: true };
    expect(shouldShowInstanceBadge(cloud, [local, cloud])).toBe(true);
    expect(shouldShowInstanceBadge(local, [local, cloud])).toBe(false);
    expect(shouldShowInstanceBadge(cloud, [cloud])).toBe(false);
  });

  it("ignores disabled siblings for enabled instances while distinguishing historical owners", () => {
    const enabled = { driverKind: codex, enabled: true };
    const disabled = { driverKind: codex, enabled: false };

    expect(shouldShowInstanceBadge(enabled, [enabled, disabled])).toBe(false);
    expect(shouldShowInstanceBadge(disabled, [enabled, disabled])).toBe(true);
    expect(shouldShowInstanceBadge(disabled, [disabled, { ...disabled }])).toBe(true);
    expect(shouldShowInstanceBadge(disabled, [disabled])).toBe(false);
  });
