import { SLACK_MESSAGE_LINKS } from "@t3tools/shared/slackMessageLinks";
import { WEB_EMBED_LINKS } from "@t3tools/shared/webEmbedLinks";
import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";

import { I18nProvider } from "~/i18n/I18nProvider";
import { AppAtomRegistryProvider } from "~/rpc/atomRegistry";

import { SlackMessageEmbed } from "./SlackMessageEmbed";
import { WebPageEmbed } from "./WebPageEmbed";

// Shorter than in chat, so a pasted link does not push the composer off screen.
const COMPOSER_WEB_EMBED_HEIGHT = 280;

const EMBEDS: ReadonlyArray<readonly [RegExp, (url: string) => ReactNode]> = [
  [SLACK_MESSAGE_LINKS, (url) => <SlackMessageEmbed url={url} />],
  [WEB_EMBED_LINKS, (url) => <WebPageEmbed url={url} height={COMPOSER_WEB_EMBED_HEIGHT} />],
];

const LinkEmbedPluginKey = new PluginKey<DecorationSet>("composer-link-embeds");

/** One embed's mounted React root, carried from decoration set to decoration set by key. */
interface EmbedMount {
  current: { host: HTMLElement; root: Root } | null;
}

function linkEmbedDecorations(doc: ProseMirrorNode, previous?: DecorationSet): DecorationSet {
  const mounts = new Map<string, EmbedMount>();
  for (const decoration of previous?.find() ?? []) {
    mounts.set(decoration.spec.key as string, decoration.spec.mount as EmbedMount);
  }
  const occurrences = new Map<string, number>();
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText) return;
    for (const [links, render] of EMBEDS) {
      for (const match of node.text!.matchAll(links)) {
        const url = match[0];
        const occurrence = occurrences.get(url) ?? 0;
        occurrences.set(url, occurrence + 1);
        const key = `${occurrence}:${url}`;
        const mount: EmbedMount = mounts.get(key) ?? { current: null };
        decorations.push(
          Decoration.widget(
            pos + match.index + url.length,
            () => {
              // ProseMirror redraws a widget whenever typing touches it, so hand back the mounted
              // embed rather than a new one that would load and blink in on every keystroke.
              if (mount.current === null) {
                const host = document.createElement("span");
                host.contentEditable = "false";
                const root = createRoot(host);
                root.render(
                  <I18nProvider>
                    <AppAtomRegistryProvider>{render(url)}</AppAtomRegistryProvider>
                  </I18nProvider>,
                );
                mount.current = { host, root };
              }
              return mount.current.host;
            },
            {
              key,
              mount,
              side: 1,
              // A redraw puts the host straight back, so unmount only once it has left the page.
              // Deferred, since ProseMirror can drop a widget inside a React commit.
              destroy: (host) =>
                queueMicrotask(() => {
                  if (host.isConnected || mount.current?.host !== host) return;
                  mount.current.root.unmount();
                  mount.current = null;
                }),
            },
          ),
        );
      }
    }
  });
  return DecorationSet.create(doc, decorations);
}

/**
 * Shows what each Slack message, Claude artifact or Notion link in the prompt points at, below the
 * link; the prompt text is untouched.
 */
export const ComposerLinkEmbedExtension = Extension.create({
  name: "composer-link-embeds",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: LinkEmbedPluginKey,
        state: {
          init: (_, { doc }) => linkEmbedDecorations(doc),
          apply: (tr, old) => (tr.docChanged ? linkEmbedDecorations(tr.doc, old) : old),
        },
        props: { decorations: (state) => LinkEmbedPluginKey.getState(state) },
      }),
    ];
  },
});
