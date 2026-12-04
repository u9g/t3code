import type { AnnotationSide, FileDiffMetadata, TokenEventBase } from "@pierre/diffs";

import { resolveFileDiffPath } from "~/lib/diffRendering";
import { txtarEntryPath, txtarFileWords, type TxtarSplit } from "~/lib/txtar";

const LINK_HIGHLIGHT = "t3-txtar-file-link";

/** For the viewer's shadow root, where the hovered link's range lives. */
export const TXTAR_FILE_LINK_CSS = `::highlight(${LINK_HIGHLIGHT}) {
  text-decoration: underline;
  text-underline-offset: 2px;
}`;

type LinkWord = { readonly name: string; readonly start: number; readonly end: number };
// Pierre shares token callbacks between file and diff items; only a diff's carries a side.
type TokenProps = TokenEventBase & { readonly side?: AnnotationSide };
type ItemContext = { readonly item: { readonly type: string } };

function scriptSplit(
  splits: ReadonlyMap<string, TxtarSplit>,
  fileDiff: FileDiffMetadata,
): TxtarSplit | undefined {
  const split = splits.get(resolveFileDiffPath(fileDiff));
  return split && split.linkedNames.size > 0 ? split : undefined;
}

function lineText(fileDiff: FileDiffMetadata, props: TokenProps): string {
  const lines = props.side === "deletions" ? fileDiff.deletionLines : fileDiff.additionLines;
  return lines[props.lineNumber - 1] ?? props.tokenText;
}

// Highlights merges a shell command's plain words into one token, so a link is a word inside it.
function tokenLinks(split: TxtarSplit, fileDiff: FileDiffMetadata, props: TokenProps) {
  return txtarFileWords(lineText(fileDiff, props), split.linkedNames).filter(
    (word) => word.start < props.lineCharEnd && word.end > props.lineCharStart,
  );
}

function textRange(element: HTMLElement, start: number, end: number): Range | null {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let offset = 0;
  let started = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0;
    if (!started && start <= offset + length) {
      range.setStart(node, start - offset);
      started = true;
    }
    if (started && end <= offset + length) {
      range.setEnd(node, end - offset);
      return range;
    }
    offset += length;
  }
  return null;
}

// The character under the pointer, so a token naming two files opens the one clicked.
function pointerOffset(element: HTMLElement, event: MouseEvent): number | null {
  const root = element.getRootNode();
  const caret = document.caretPositionFromPoint?.(
    event.clientX,
    event.clientY,
    root instanceof ShadowRoot ? { shadowRoots: [root] } : undefined,
  );
  if (!caret || !element.contains(caret.offsetNode)) return null;
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let offset = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node === caret.offsetNode) return offset + caret.offset;
    offset += node.textContent?.length ?? 0;
  }
  return null;
}

function setHoveredLinks(
  element: HTMLElement | null,
  words: ReadonlyArray<LinkWord>,
  tokenStart = 0,
) {
  if (typeof Highlight === "undefined") return;
  const ranges = element
    ? words.flatMap((word) => {
        const range = textRange(
          element,
          Math.max(0, word.start - tokenStart),
          word.end - tokenStart,
        );
        return range ? [range] : [];
      })
    : [];
  if (ranges.length === 0) CSS.highlights.delete(LINK_HIGHLIGHT);
  else CSS.highlights.set(LINK_HIGHLIGHT, new Highlight(...ranges));
}

/**
 * Viewer options that turn a txtar script's words naming an embedded file into links: hovering
 * underlines them, clicking reveals that file's entry.
 */
export function txtarFileLinkOptions(
  splits: ReadonlyMap<string, TxtarSplit>,
  reveal: (path: string) => void,
) {
  const linksFor = (props: TokenProps, item: { readonly type: string }) => {
    if (item.type !== "diff" || !("fileDiff" in item)) return null;
    const fileDiff = item.fileDiff as FileDiffMetadata;
    const split = scriptSplit(splits, fileDiff);
    if (!split) return null;
    const words = tokenLinks(split, fileDiff, props);
    return words.length === 0 ? null : { split, words };
  };
  return {
    onTokenEnter: (props: TokenProps, _event: PointerEvent, context: ItemContext) => {
      const links = linksFor(props, context.item);
      if (!links) return;
      props.tokenElement.style.cursor = "pointer";
      setHoveredLinks(props.tokenElement, links.words, props.lineCharStart);
    },
    onTokenLeave: (props: TokenProps) => {
      props.tokenElement.style.removeProperty("cursor");
      setHoveredLinks(null, []);
    },
    onTokenClick: (props: TokenProps, event: MouseEvent, context: ItemContext) => {
      const links = linksFor(props, context.item);
      if (!links) return;
      const offset = pointerOffset(props.tokenElement, event);
      const at = offset === null ? null : props.lineCharStart + offset;
      const word =
        links.words.find(
          (candidate) => at !== null && at >= candidate.start && at < candidate.end,
        ) ?? (links.words.length === 1 ? links.words[0] : undefined);
      if (!word) return;
      event.preventDefault();
      reveal(txtarEntryPath(links.split.path, word.name));
    },
  };
}
