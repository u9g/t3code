import type { SelectionSide } from "@pierre/diffs";

import type { TxtarSide, TxtarSplit } from "~/lib/txtar";
import { buildDiffReviewComment, type ReviewCommentContext } from "~/reviewCommentContext";

export const txtarSide = (side: SelectionSide | undefined): TxtarSide =>
  side === "deletions" ? "old" : "new";

/**
 * A comment on a txtar entry names the archive and its lines, as the agent reads the file. This
 * builds it from the whole archive's diff; null when a line falls outside the entry.
 */
export function txtarArchiveComment(
  split: TxtarSplit,
  input: Parameters<typeof buildDiffReviewComment>[0],
): ReviewCommentContext | null {
  const { range } = input;
  const start = split.toArchiveLine(input.filePath, txtarSide(range.side), range.start);
  const end = split.toArchiveLine(
    input.filePath,
    txtarSide(range.endSide ?? range.side),
    range.end,
  );
  if (start === null || end === null) return null;
  return buildDiffReviewComment({
    ...input,
    filePath: split.path,
    fileDiff: split.archive,
    range: { ...range, start, end },
  });
}

/** Where a stored comment on a split archive shows: the entry both its ends fall in. */
export function placeTxtarComment(
  splits: ReadonlyMap<string, TxtarSplit>,
  comment: ReviewCommentContext,
): ReviewCommentContext {
  const split = splits.get(comment.filePath);
  const selection = comment.selection;
  if (!split || !selection) return comment;
  const start = split.toEntry(txtarSide(selection.side), selection.start);
  const end = split.toEntry(txtarSide(selection.endSide), selection.end);
  if (!start || !end || start.path !== end.path) return comment;
  return {
    ...comment,
    filePath: start.path,
    selection: { ...selection, start: start.line, end: end.line },
  };
}
