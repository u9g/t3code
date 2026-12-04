import type { FileDiffMetadata } from "@pierre/diffs";
import { describe, expect, it } from "vite-plus/test";

import { getRenderablePatch, resolveFileDiffPath } from "./diffRendering";
import { parseTxtar, splitTxtarDiff, txtarFileWords } from "./txtar";

const oldArchive = `# deploy writes the config
exec lk agent deploy
cmp stdout want.txt

-- want.txt --
deployed
-- input.json --
{"a": 1}
-- gone.txt --
bye
`;

const newArchive = `# deploy writes the config
exec lk agent deploy --yes
cmp stdout want.txt

-- want.txt --
deployed
-- input.json --
{"a": 2}
-- added/dir/new.txt --
hello
`;

function archiveDiff(type: FileDiffMetadata["type"] = "change"): FileDiffMetadata {
  const patch = getRenderablePatch(
    [
      "diff --git a/script/deploy.txtar b/script/deploy.txtar",
      "--- a/script/deploy.txtar",
      "+++ b/script/deploy.txtar",
      "@@ -1,2 +1,2 @@",
      " # deploy writes the config",
      "-exec lk agent deploy",
      "+exec lk agent deploy --yes",
      "",
    ].join("\n"),
  );
  if (patch?.kind !== "files") throw new Error("unparsed");
  return { ...patch.files[0]!, type };
}

describe("parseTxtar", () => {
  it("splits the script from files at whole-line markers", () => {
    const archive = parseTxtar(oldArchive);
    expect(archive.firstMarker).toBe(5);
    expect(archive.script).toBe(
      "# deploy writes the config\nexec lk agent deploy\ncmp stdout want.txt\n\n",
    );
    expect(
      [...archive.files.values()].map(({ name, marker, contents }) => [name, marker, contents]),
    ).toEqual([
      ["want.txt", 5, "deployed\n"],
      ["input.json", 7, '{"a": 1}\n'],
      ["gone.txt", 9, "bye\n"],
    ]);
  });

  it("ignores lines that only look like markers and keeps the last repeated file", () => {
    const archive = parseTxtar("x -- a --\n-- --\n-- a --\none\n-- a --\ntwo\n");
    expect(archive.firstMarker).toBe(3);
    expect(archive.script).toBe("x -- a --\n-- --\n");
    expect(archive.files.get("a")).toMatchObject({ marker: 5, contents: "two\n" });
  });
});

describe("splitTxtarDiff", () => {
  it("shows the script and each changed embedded file as its own diff", () => {
    const split = splitTxtarDiff(archiveDiff(), oldArchive, newArchive, { cacheKey: "k" });
    expect(split?.entries.map((file) => [resolveFileDiffPath(file), file.type, file.lang])).toEqual(
      [
        ["script/deploy.txtar", "change", "bash"],
        ["script/deploy.txtar/input.json", "change", undefined],
        ["script/deploy.txtar/added/dir/new.txt", "new", undefined],
        ["script/deploy.txtar/gone.txt", "deleted", undefined],
      ],
    );
    expect([...split!.linkedNames]).toEqual(["input.json", "added/dir/new.txt", "gone.txt"]);
  });

  it("leaves out an unchanged script", () => {
    const split = splitTxtarDiff(
      archiveDiff(),
      oldArchive,
      oldArchive.replace('{"a": 1}', '{"a": 3}'),
      { cacheKey: "k" },
    );
    expect(split?.entries.map(resolveFileDiffPath)).toEqual(["script/deploy.txtar/input.json"]);
  });

  it("keeps an archive with no embedded files whole", () => {
    expect(
      splitTxtarDiff(archiveDiff(), "exec true\n", "exec false\n", { cacheKey: "k" }),
    ).toBeNull();
  });

  it("splits an added archive into added files", () => {
    const split = splitTxtarDiff(archiveDiff("new"), null, newArchive, { cacheKey: "k" });
    expect(split?.entries.map((file) => file.type)).toEqual(["new", "new", "new", "new"]);
  });

  it("maps lines between the archive and its entries on each side", () => {
    const split = splitTxtarDiff(archiveDiff(), oldArchive, newArchive, { cacheKey: "k" })!;
    expect(split.toArchiveLine("script/deploy.txtar", "new", 2)).toBe(2);
    expect(split.toArchiveLine("script/deploy.txtar/input.json", "old", 1)).toBe(8);
    expect(split.toArchiveLine("script/deploy.txtar/added/dir/new.txt", "new", 1)).toBe(10);
    expect(split.toArchiveLine("script/deploy.txtar/gone.txt", "new", 1)).toBeNull();
    expect(split.toEntry("new", 10)).toEqual({
      path: "script/deploy.txtar/added/dir/new.txt",
      line: 1,
    });
    expect(split.toEntry("old", 3)).toEqual({ path: "script/deploy.txtar", line: 3 });
    expect(split.toEntry("old", 7)).toBeNull();
  });
});

describe("txtarFileWords", () => {
  const names = new Set(["want.txt", "input.json"]);

  it("finds bare and quoted file names before a comment", () => {
    expect(txtarFileWords("cmp stdout 'want.txt' input.json # want.txt", names)).toEqual([
      { name: "want.txt", start: 11, end: 21 },
      { name: "input.json", start: 22, end: 32 },
    ]);
  });

  it("does not match part of a word", () => {
    expect(txtarFileWords("exists sub/want.txt", names)).toEqual([]);
  });
});
