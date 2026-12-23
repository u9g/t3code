import type { FileDiffContentsLoader, FileDiffMetadata } from "@pierre/diffs";
import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";

import {
  buildFileDiffContentVersion,
  buildFileDiffRenderKey,
  hideWhitespaceChanges,
  resolveFileDiffPath,
} from "~/lib/diffRendering";
import { isTxtarPath, splitTxtarDiff, type TxtarSplit } from "~/lib/txtar";

type SplitState =
  | { readonly status: "loading" }
  | { readonly status: "done"; readonly split: TxtarSplit | null };

// Splits outlive the view so reopening a diff, or a refresh that keeps a file, reuses them. Only
// splits no mounted view shows are evicted, or a view showing more than the cap would reload forever.
const MAX_CACHED_SPLITS = 64;
let splitStates: ReadonlyMap<string, SplitState> = new Map();
const shownKeys = new Map<object, ReadonlySet<string>>();
const listeners = new Set<() => void>();

function setSplitState(key: string, state: SplitState) {
  const next = new Map(splitStates);
  next.delete(key);
  next.set(key, state);
  for (const stale of next.keys()) {
    if (next.size <= MAX_CACHED_SPLITS) break;
    if ([...shownKeys.values()].some((keys) => keys.has(stale))) continue;
    next.delete(stale);
  }
  splitStates = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getSplitStates = () => splitStates;

function splitKey(scope: string, ignoreWhitespace: boolean, file: FileDiffMetadata) {
  return `${scope}:${ignoreWhitespace ? "w" : ""}:${buildFileDiffRenderKey(file)}:${buildFileDiffContentVersion(file)}`;
}

// A placeholder or a pure rename has no lines to split; the server's patch already says so.
function isSplittable(file: FileDiffMetadata) {
  return (
    isTxtarPath(resolveFileDiffPath(file)) &&
    file.type !== "rename-pure" &&
    file.hunks.length > 0 &&
    file.cacheKey?.endsWith(":pending") !== true
  );
}

const NO_SPLITS: ReadonlyMap<string, TxtarSplit> = new Map();

/**
 * Shows each changed `.txtar` as its script plus its changed embedded files, read from both full
 * versions through the view's own contents loader. An archive keeps its own diff while loading,
 * and for good if the load fails or it has no embedded files.
 */
export function useTxtarSplits({
  files,
  loadDiffFiles,
  scope,
  ignoreWhitespace,
}: {
  files: ReadonlyArray<FileDiffMetadata>;
  loadDiffFiles: FileDiffContentsLoader | undefined;
  scope: string;
  ignoreWhitespace: boolean;
}): { files: ReadonlyArray<FileDiffMetadata>; splits: ReadonlyMap<string, TxtarSplit> } {
  const states = useSyncExternalStore(subscribe, getSplitStates);
  const [owner] = useState(() => ({}));
  const pathCounts = new Map<string, number>();
  if (loadDiffFiles) {
    for (const file of files) {
      const path = resolveFileDiffPath(file);
      pathCounts.set(path, (pathCounts.get(path) ?? 0) + 1);
    }
  }
  // A type change can have two blocks for one path. A split's line map needs a single archive.
  const candidates = loadDiffFiles
    ? files.flatMap((file) =>
        isSplittable(file) && pathCounts.get(resolveFileDiffPath(file)) === 1
          ? [{ file, key: splitKey(scope, ignoreWhitespace, file) }]
          : [],
      )
    : [];
  const loadPending = useEffectEvent(() => {
    for (const { file, key } of candidates) {
      if (!loadDiffFiles || splitStates.has(key)) continue;
      setSplitState(key, { status: "loading" });
      loadDiffFiles(file).then(
        ({ oldFile, newFile }) =>
          setSplitState(key, {
            status: "done",
            split: splitTxtarDiff(
              file,
              file.type === "new" ? null : (oldFile?.contents ?? null),
              file.type === "deleted" ? null : newFile.contents,
              {
                cacheKey: key,
                ...(ignoreWhitespace ? { transform: hideWhitespaceChanges } : {}),
              },
            ),
          }),
        () => setSplitState(key, { status: "done", split: null }),
      );
    }
  });
  const candidateKeys = candidates.map(({ key }) => key).join("\n");
  const pendingKey = candidates.some(({ key }) => !states.has(key)) ? candidateKeys : "";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds this view's txtars in the shared split cache while mounted, reading each new one's two versions through the view's contents command, which has no query atom
  useEffect(() => {
    if (candidateKeys === "") return;
    shownKeys.set(owner, new Set(candidateKeys.split("\n")));
    if (pendingKey !== "") loadPending();
    return () => {
      shownKeys.delete(owner);
    };
  }, [owner, candidateKeys, pendingKey]);

  const splits = new Map<string, TxtarSplit>();
  for (const { file, key } of candidates) {
    const state = states.get(key);
    // Whitespace hiding can leave an archive no entries; it keeps its own diff then.
    if (state?.status === "done" && state.split && state.split.entries.length > 0) {
      splits.set(resolveFileDiffPath(file), state.split);
    }
  }
  if (splits.size === 0) return { files, splits: NO_SPLITS };
  return {
    files: files.flatMap((file) => splits.get(resolveFileDiffPath(file))?.entries ?? [file]),
    splits,
  };
}
