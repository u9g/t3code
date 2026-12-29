import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { usePreviewWebviewConfig } from "~/browser/previewWebviewConfigState";
import { useSeenInViewport } from "~/hooks/useSeenInViewport";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { WebPageEmbedFrame } from "./WebPageEmbedFrame";

/**
 * The page a Claude artifact or Notion link points at, live in a webview below the link, in the
 * preview browser's default profile (whose logins it shares). Desktop only. Spans: it sits inside
 * paragraphs. `fullWidth` fits it to the visible timeline: the full width of its row, and the height
 * between the top of the timeline and the composer. `height` holds until that is measured.
 */
export function WebPageEmbed(props: { url: string; height: number; fullWidth?: boolean }) {
  const environmentId = usePrimaryEnvironmentId();
  const [viewportRef, seen] = useSeenInViewport();
  return (
    <span ref={viewportRef} className="block">
      {seen && environmentId !== null ? (
        <WebPageEmbedWebview {...props} environmentId={environmentId} />
      ) : null}
    </span>
  );
}

function WebPageEmbedWebview(props: {
  url: string;
  height: number;
  fullWidth?: boolean;
  environmentId: EnvironmentId;
}) {
  const config = usePreviewWebviewConfig(props.environmentId);
  if (config === null) return null;
  return (
    <WebPageEmbedFrame
      url={props.url}
      height={props.height}
      {...(props.fullWidth ? { fullWidth: true } : {})}
      config={config}
    />
  );
}
