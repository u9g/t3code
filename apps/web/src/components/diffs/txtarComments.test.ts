import type { FileDiffMetadata } from "@pierre/diffs";
import { describe, expect, it } from "vite-plus/test";

import { splitTxtarDiff } from "~/lib/txtar";

import { placeTxtarComment, txtarArchiveComment } from "./txtarComments";

const before = "exec cat input.json\n-- input.json --\none\ntwo\n";
const after = "exec cat input.json\n-- input.json --\none\nTWO\n";
const split = splitTxtarDiff(
  { name: "deploy.txtar", type: "change", hunks: [] } as unknown as FileDiffMetadata,
  before,
  after,
  { cacheKey: "k" },
)!;
const entry = split.entries.find((file) => file.name === "deploy.txtar/input.json")!;

describe("txtar comments", () => {
  it("names the archive and its lines, and shows back on the entry", () => {
    const comment = txtarArchiveComment(split, {
      id: "c",
      sectionId: "s",
      sectionTitle: "Section",
      filePath: entry.name,
      fileDiff: entry,
      range: { start: 2, side: "additions", end: 2, endSide: "additions" },
      text: "why upper case?",
    })!;
    expect(comment).toMatchObject({
      filePath: "deploy.txtar",
      selection: { start: 4, side: "additions", end: 4, endSide: "additions" },
    });
    expect(comment.diff).toContain("+TWO");

    expect(placeTxtarComment(new Map([[split.path, split]]), comment)).toMatchObject({
      filePath: "deploy.txtar/input.json",
      selection: { start: 2, end: 2 },
    });
  });

  it("leaves a comment spanning two entries on the archive", () => {
    const comment = {
      id: "c",
      sectionId: "s",
      sectionTitle: "Section",
      filePath: "deploy.txtar",
      startIndex: 0,
      endIndex: 3,
      rangeLabel: "1 to 4",
      text: "",
      diff: "",
      selection: { start: 1, side: "additions", end: 4, endSide: "additions" },
    } as const;
    expect(placeTxtarComment(new Map([[split.path, split]]), comment)).toBe(comment);
  });
});
