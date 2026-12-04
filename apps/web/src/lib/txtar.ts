import { parseDiffFromFile } from "@pierre/diffs";
import type { FileDiffMetadata } from "@pierre/diffs/types";

/**
 * A txtar archive (golang.org/x/tools/txtar), as testscript uses it: a script, then files that
 * each start at a whole line `-- NAME --`.
 */
interface TxtarArchive {
  /** Archive line (1-based) of the first file marker; the script is every line before it. */
  readonly firstMarker: number;
  readonly script: string;
  /** In archive order. A repeated name keeps its last copy, as testscript extracts it. */
  readonly files: ReadonlyMap<string, TxtarFile>;
}

interface TxtarFile {
  readonly name: string;
  /** Archive line (1-based) of the file's marker; body line k is archive line marker + k. */
  readonly marker: number;
  readonly lineCount: number;
  readonly contents: string;
}

export type TxtarSide = "old" | "new";

/** Highlights has no testscript lexer; its command lines read well as shell. */
const TXTAR_SCRIPT_LANGUAGE = "bash";

export function isTxtarPath(path: string): boolean {
  return path.endsWith(".txtar");
}

export function parseTxtar(text: string): TxtarArchive {
  const lines = text.split(/(?<=\n)/);
  const files = new Map<string, TxtarFile>();
  let firstMarker = lines.length + 1;
  let current: { name: string; marker: number; lines: string[] } | null = null;
  const close = () => {
    if (current === null) return;
    files.delete(current.name);
    files.set(current.name, {
      name: current.name,
      marker: current.marker,
      lineCount: current.lines.length,
      contents: current.lines.join(""),
    });
  };
  lines.forEach((line, index) => {
    const name = /^-- (.*) --\r?\n?$/.exec(line)?.[1]?.trim();
    if (!name) {
      current?.lines.push(line);
      return;
    }
    close();
    current = { name, marker: index + 1, lines: [] };
    firstMarker = Math.min(firstMarker, index + 1);
  });
  close();
  return { firstMarker, script: lines.slice(0, firstMarker - 1).join(""), files };
}

export function txtarEntryPath(archivePath: string, name: string): string {
  return `${archivePath}/${name}`;
}

/** One changed `.txtar` diff shown as its script plus each changed embedded file. */
export interface TxtarSplit {
  readonly path: string;
  /** The whole archive diffed from full contents, for comments that leave the app. */
  readonly archive: FileDiffMetadata;
  /** The script when it changed, then each changed embedded file at `<path>/<name>`. */
  readonly entries: ReadonlyArray<FileDiffMetadata>;
  /** Embedded file names that have an entry, for links from the script. */
  readonly linkedNames: ReadonlySet<string>;
  /** An entry's archive line; the script keeps its own lines, file line k is marker + k. */
  toArchiveLine(entryPath: string, side: TxtarSide, line: number): number | null;
  /** The entry and entry line an archive line falls in; null on a marker line. */
  toEntry(
    side: TxtarSide,
    archiveLine: number,
  ): { readonly path: string; readonly line: number } | null;
}

/**
 * Splits an archive's diff into its script and its embedded files, from both full versions.
 * Null when neither version has embedded files, so the archive keeps its own diff.
 */
export function splitTxtarDiff(
  fileDiff: FileDiffMetadata,
  oldContents: string | null,
  newContents: string | null,
  options: {
    readonly cacheKey: string;
    /** Applied to every parsed diff, as the view's own patches are (whitespace hiding). */
    readonly transform?: (file: FileDiffMetadata) => FileDiffMetadata;
  },
): TxtarSplit | null {
  const path = fileDiff.name;
  const renamed = fileDiff.prevName !== undefined && fileDiff.prevName !== path;
  const archives = {
    old: oldContents === null ? null : parseTxtar(oldContents),
    new: newContents === null ? null : parseTxtar(newContents),
  };
  if ((archives.old?.files.size ?? 0) === 0 && (archives.new?.files.size ?? 0) === 0) return null;
  const transform = options.transform ?? ((file: FileDiffMetadata) => file);
  const diff = (name: string, oldText: string | null, newText: string | null) => {
    const key = `${options.cacheKey}:txtar:${name}`;
    const file = parseDiffFromFile(
      oldText === null ? null : { name, contents: oldText, cacheKey: `${key}:old` },
      newText === null ? null : { name, contents: newText, cacheKey: `${key}:new` },
    );
    return { ...transform(file), cacheKey: key };
  };
  const keepRename = (file: FileDiffMetadata): FileDiffMetadata =>
    renamed ? { ...file, prevName: fileDiff.prevName! } : file;

  const archive = keepRename({ ...diff(path, oldContents, newContents), type: fileDiff.type });
  const entries: FileDiffMetadata[] = [];
  const script = diff(path, archives.old?.script ?? null, archives.new?.script ?? null);
  if (hasChanges(script)) {
    entries.push(
      keepRename({
        ...script,
        lang: TXTAR_SCRIPT_LANGUAGE,
        type: fileDiff.type === "rename-pure" ? "rename-changed" : fileDiff.type,
      }),
    );
  }
  const linkedNames = new Set<string>();
  const names = new Set([
    ...(archives.new?.files.keys() ?? []),
    ...(archives.old?.files.keys() ?? []),
  ]);
  for (const name of names) {
    const before = archives.old?.files.get(name)?.contents ?? null;
    const after = archives.new?.files.get(name)?.contents ?? null;
    if (before === after) continue;
    const entry = diff(txtarEntryPath(path, name), before, after);
    // Whitespace hiding can leave a file with nothing to show.
    if (!hasChanges(entry) && before !== null && after !== null) continue;
    entries.push(entry);
    linkedNames.add(name);
  }

  return {
    path,
    archive,
    entries,
    linkedNames,
    toArchiveLine(entryPath, side, line) {
      const sideArchive = archives[side];
      if (sideArchive === null || line < 1) return null;
      if (entryPath === path) return line < sideArchive.firstMarker ? line : null;
      if (!entryPath.startsWith(`${path}/`)) return null;
      const file = sideArchive.files.get(entryPath.slice(path.length + 1));
      return file && line <= file.lineCount ? file.marker + line : null;
    },
    toEntry(side, archiveLine) {
      const sideArchive = archives[side];
      if (sideArchive === null) return null;
      if (archiveLine < sideArchive.firstMarker) return { path, line: archiveLine };
      for (const file of sideArchive.files.values()) {
        if (archiveLine > file.marker && archiveLine <= file.marker + file.lineCount) {
          return { path: txtarEntryPath(path, file.name), line: archiveLine - file.marker };
        }
      }
      return null;
    },
  };
}

function hasChanges(file: FileDiffMetadata): boolean {
  return file.hunks.some((hunk) => hunk.additionLines > 0 || hunk.deletionLines > 0);
}

/** The archive a split entry path belongs to, if any. */
export function txtarSplitForPath(
  splits: ReadonlyMap<string, TxtarSplit>,
  entryPath: string,
): TxtarSplit | undefined {
  const direct = splits.get(entryPath);
  if (direct) return direct;
  for (const split of splits.values()) {
    if (entryPath.startsWith(`${split.path}/`)) return split;
  }
  return undefined;
}

/**
 * Words of a script line that name an embedded file, as testscript reads words: whitespace
 * separated, a single-quoted word unquoted, nothing after a `#` comment.
 */
export function txtarFileWords(
  line: string,
  names: ReadonlySet<string>,
): ReadonlyArray<{ readonly name: string; readonly start: number; readonly end: number }> {
  const words: { name: string; start: number; end: number }[] = [];
  const comment = /(?:^|\s)#/.exec(line);
  const end = comment ? comment.index + comment[0].length - 1 : line.length;
  for (const match of line.slice(0, end).matchAll(/\S+/g)) {
    const name = match[0].replace(/^'(.*)'$/, "$1");
    if (names.has(name)) {
      words.push({ name, start: match.index, end: match.index + match[0].length });
    }
  }
  return words;
}
