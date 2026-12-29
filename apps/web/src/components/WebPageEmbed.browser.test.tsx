import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { fakeTimers, render } from "../../test/render";
import { WebPageEmbedFrame } from "./WebPageEmbedFrame";

const TEST_CONFIG = {
  partition: "persist:test",
  webPreferences: "contextIsolation=yes",
} as const;

function clearEmbedStorage(): Disposable {
  localStorage.clear();
  return {
    [Symbol.dispose]() {
      localStorage.clear();
    },
  };
}

describe("WebPageEmbed scroll detent", () => {
  it("restores scroller overflowY when two embeds cross their fitted position on the same scroll", async () => {
    using _storage = clearEmbedStorage();
    using _timers = fakeTimers();

    await using screen = await render(
      <div
        className="messages-timeline-scroll"
        style={{ height: 320, width: 600, overflowY: "auto", position: "relative" }}
      >
        <div className="messages-timeline-row-frame" style={{ width: 560, paddingTop: 100 }}>
          <WebPageEmbedFrame
            url="https://app.notion.com/p/first-page"
            height={240}
            fullWidth
            config={TEST_CONFIG}
          />
          <WebPageEmbedFrame
            url="https://app.notion.com/p/second-page"
            height={240}
            fullWidth
            config={TEST_CONFIG}
          />
          <div style={{ height: 1200 }} />
        </div>
      </div>,
    );

    const scroller = screen.container.querySelector<HTMLElement>(".messages-timeline-scroll")!;
    const anchors = Array.from(
      screen.container.querySelectorAll<HTMLElement>("[data-web-embed-full-width]"),
    );
    expect(anchors).toHaveLength(2);

    // One fast wheel jump carries both embeds past the top FIT_GAP_PX (12px) threshold in a single scroll event.
    scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: 500, bubbles: true }));
    scroller.scrollTop = 600;
    scroller.dispatchEvent(new Event("scroll"));

    // First embed locks the scroller for its detent hold.
    expect(scroller.style.overflowY).toBe("hidden");

    // Once the hold expires, overflowY must return to "auto" (never stuck at "hidden").
    await vi.advanceTimersByTimeAsync(700);
    expect(scroller.style.overflowY).toBe("auto");
  });

  it("does not mark the title bar as hovered-over-webview or lock when minimizing collapses an embed", async () => {
    using _storage = clearEmbedStorage();
    using _timers = fakeTimers();

    await using screen = await render(
      <div
        className="messages-timeline-scroll"
        style={{ height: 320, width: 600, overflowY: "auto", position: "relative" }}
      >
        <div className="messages-timeline-row-frame" style={{ width: 560, paddingTop: 80 }}>
          <WebPageEmbedFrame
            url="https://app.notion.com/p/top-page"
            height={240}
            fullWidth
            config={TEST_CONFIG}
          />
          <WebPageEmbedFrame
            url="https://app.notion.com/p/bottom-page"
            height={240}
            fullWidth
            config={TEST_CONFIG}
          />
          <div style={{ height: 1200 }} />
        </div>
      </div>,
    );

    const scroller = screen.container.querySelector<HTMLElement>(".messages-timeline-scroll")!;

    const firstToggle = screen.container.querySelectorAll<HTMLButtonElement>("button")[0]!;
    firstToggle.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    expect(scroller.querySelector("[data-web-embed-hovered]")).toBeNull();

    // Hovering the live page container sets the attribute, and minimizing unmounts it.
    const firstPage = screen.container.querySelector<HTMLElement>("[data-web-embed-page]")!;
    firstPage.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    expect(scroller.querySelector("[data-web-embed-hovered]")).toBe(firstPage);

    firstToggle.click();
    await vi.waitFor(() => {
      expect(scroller.querySelector("[data-web-embed-hovered]")).toBeNull();
    });

    // A scroll event from layout clamping after minimizing must not lock the scroller.
    scroller.scrollTop = 300;
    scroller.dispatchEvent(new Event("scroll"));
    expect(scroller.style.overflowY).toBe("auto");
  });

  it("releases the scroller lock immediately when the locking embed is minimized", async () => {
    using _storage = clearEmbedStorage();
    using _timers = fakeTimers();

    await using screen = await render(
      <div
        className="messages-timeline-scroll"
        style={{ height: 320, width: 600, overflowY: "auto", position: "relative" }}
      >
        <div className="messages-timeline-row-frame" style={{ width: 560, paddingTop: 100 }}>
          <WebPageEmbedFrame
            url="https://app.notion.com/p/lock-a"
            height={240}
            fullWidth
            config={TEST_CONFIG}
          />
          <WebPageEmbedFrame
            url="https://app.notion.com/p/lock-b"
            height={240}
            fullWidth
            config={TEST_CONFIG}
          />
          <div style={{ height: 1200 }} />
        </div>
      </div>,
    );

    const scroller = screen.container.querySelector<HTMLElement>(".messages-timeline-scroll")!;

    scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: 500, bubbles: true }));
    scroller.scrollTop = 600;
    scroller.dispatchEvent(new Event("scroll"));
    expect(scroller.style.overflowY).toBe("hidden");

    // Minimizing the locking embed while locked restores overflowY immediately.
    const firstToggle = screen.container.querySelectorAll<HTMLButtonElement>("button")[0]!;
    firstToggle.click();
    await vi.waitFor(() => {
      expect(scroller.style.overflowY).toBe("auto");
    });

    // Even after the original detent timer window elapses, overflowY stays "auto".
    await vi.advanceTimersByTimeAsync(700);
    expect(scroller.style.overflowY).toBe("auto");
  });
});
