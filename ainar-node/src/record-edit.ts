/**
 * Changing one field of one record, in a file a person also edits by hand.
 *
 * This is the machinery `src/lms/link.ts` grew and a second caller now needs:
 * `ainar publish` re-stamps a document's checksum when the file behind it has
 * been edited. The rules are the same in both cases and are the whole of the
 * difficulty, so they live here once:
 *
 * * **Find the file by the identifier, never by guessing the filename.** A
 *   record sits wherever it was authored or approved into — `documents.yaml`
 *   or `documents/generated.yaml`, and the loader reads both. Guessing
 *   `generated.yaml` is right until somebody hand-authors one, and then it
 *   silently edits the wrong record.
 * * **Refuse a multi-document file** rather than half-rewriting it.
 * * **Edit through `yaml`'s document API**, not by re-dumping a parsed object.
 *   These files are full of comments explaining why a weight is what it is,
 *   and a round trip through `parse` and `dump` deletes every one of them.
 * * **Keep the line endings the file arrived with.** A record edited on
 *   Windows would otherwise come back with every line changed, and a one-field
 *   change would show up in `git diff` as a rewrite of the whole file.
 * * **Refuse before writing anything.** A half-written change is worse than
 *   none, because the half that landed looks like the whole.
 *
 * What is NOT here is whether a given edit is allowed at all. `link.ts` argues
 * that a Canvas assignment id is a pointer at another system and not a
 * judgement anybody should have to re-accept; `freshness.ts` argues that a
 * checksum describes the bytes rather than claiming anything about them. Each
 * caller makes its own case, because each case is different.
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  Document,
  YAMLMap,
  YAMLSeq,
  isMap,
  isNode,
  isScalar,
  isSeq,
  parseDocument,
  visit,
} from "yaml";
import { AGENT_WRITABLE } from "./approval.ts";
// A cycle — records-write imports this file — that is safe because neither
// side uses the other at load time, only inside functions.
import { HEADER, floatPaths } from "./records-write.ts";
import { noteCourseWrite } from "./store/written.ts";
import { dump } from "./yaml-out.ts";

export interface EditResult {
  /** The files that were rewritten. */
  written: string[];
  /** How many records were touched. */
  count: number;
}

/**
 * Every file under a course that a collection's records could be in.
 *
 * `patterns` are the loader's own, from `COLLECTIONS` in `loader.ts`, so this
 * looks exactly where the record could have been read from. A `*` matches
 * within one path segment, in any segment — an assessment's own folder is a
 * `*` between `assessments/` and `/items.yaml` — the same rule the loader's
 * glob applies.
 */
export const candidateFiles = (root: string, courseId: string, patterns: string[]): string[] => {
  const base = join(root, "courses", courseId);
  const found: string[] = [];
  for (const pattern of patterns) {
    if (!pattern.includes("*")) {
      found.push(join(base, pattern));
      continue;
    }
    let paths = [base];
    for (const segment of pattern.split("/")) {
      if (!segment.includes("*")) {
        paths = paths.map((path) => join(path, segment));
        continue;
      }
      const star = segment.indexOf("*");
      const prefix = segment.slice(0, star);
      const suffix = segment.slice(star + 1);
      paths = paths.flatMap((path) => {
        try {
          return readdirSync(path)
            .sort()
            .filter((entry) => entry.startsWith(prefix) && entry.endsWith(suffix))
            .map((entry) => join(path, entry));
        } catch {
          // The directory does not exist, which is the single-file layout.
          return [];
        }
      });
    }
    // A `*` in a directory segment also matches files there
    // (`assessments/01.yaml` for `assessments/*/items.yaml`), which lead nowhere.
    found.push(...paths.filter((path) => existsSync(path)));
  }
  return found;
};

/** The record nodes in a parsed file, in the three shapes the loader accepts. */
const recordNodes = (contents: any, collection: string): any[] => {
  if (contents && Array.isArray(contents.items) && contents.items[0]?.key === undefined) {
    return contents.items;
  }
  if (contents && typeof contents.get === "function" && contents.get(collection)) {
    const inner = contents.get(collection);
    return Array.isArray(inner?.items) ? inner.items : [];
  }
  return contents ? [contents] : [];
};

/**
 * Apply one edit per identifier, and say which files changed.
 *
 * `edits` maps an identifier to a function handed that record's YAML node —
 * `node.setIn([...], value)` and `node.deleteIn([...])` are the two things a
 * caller does with it. Throws rather than returning a partial result; every
 * refusal happens before any file is opened for writing, so a throw means
 * nothing was touched.
 */
export const editRecords = (options: {
  root: string;
  courseId: string;
  /** The loader's patterns for this collection, e.g. `["documents.yaml", "documents/*.yaml"]`. */
  patterns: string[];
  /** The key a record is identified by, e.g. `document_id`. */
  idField: string;
  /** The key a file's list of these records sits under, e.g. `documents`. */
  collection: string;
  /**
   * One function per identifier, handed the record's node — and the document it
   * sits in, for `document.createNode` when a value needs a node of its own.
   */
  edits: Map<string, (node: any, document: any) => void>;
}): EditResult => {
  const { root, courseId, patterns, idField, collection, edits } = options;
  if (!edits.size) return { written: [], count: 0 };

  const byFile = new Map<string, string[]>();
  const unplaced = new Set(edits.keys());
  for (const path of candidateFiles(root, courseId, patterns)) {
    if (!unplaced.size) break;
    let text: string;
    try {
      text = readFileSync(path, "utf-8");
    } catch {
      continue;
    }
    for (const id of [...unplaced]) {
      if (!new RegExp(`^\\s*-?\\s*${idField}:\\s*["']?${id}["']?\\s*$`, "m").test(text)) continue;
      if (!byFile.has(path)) byFile.set(path, []);
      byFile.get(path)!.push(id);
      unplaced.delete(id);
    }
  }
  if (unplaced.size) {
    throw new Error(
      `No record file under courses/${courseId}/ holds ` +
        `${[...unplaced].sort().join(", ")}. Nothing was written.`,
    );
  }

  const written: string[] = [];
  let count = 0;
  for (const [path, ids] of byFile) {
    const original = readFileSync(path, "utf-8");
    // Before parsing, so that this sentence is the one the reader gets. `yaml`
    // refuses a multi-document file too, and its advice — call
    // `parseAllDocuments()` — is addressed to whoever wrote this code rather
    // than to whoever has to fix the file.
    if (/^---\s*$/m.test(original.replace(/^---\s*\n/, ""))) {
      throw new Error(
        `${path} holds more than one YAML document, which this cannot rewrite ` +
          "safely. Change it there by hand.",
      );
    }
    const document = parseDocument(original);
    if (document.errors?.length) {
      throw new Error(`${path} will not parse: ${document.errors[0]!.message}`);
    }

    const nodes = recordNodes(document.contents, collection);
    for (const id of ids) {
      const node = nodes.find(
        (entry: any) => typeof entry?.get === "function" && String(entry.get(idField)) === id,
      );
      if (!node) {
        throw new Error(
          `${id} was found in ${path} but not as a record this can edit. ` +
            "Change it there by hand.",
        );
      }
      edits.get(id)!(node, document);
      count += 1;
    }

    // The padding comes from the file rather than from the library. `yaml`
    // re-pads every flow sequence by default — `[LO-02, LO-04]` comes back as
    // `[ LO-02, LO-04 ]` — so a one-field edit arrived as twenty changed lines
    // in a file nobody had touched. Unpadded unless the file is consistently
    // padded, because `yaml-out.ts`, the emitter every record writer uses, is a
    // PyYAML transcription with `default_flow_style=False` and emits no flow
    // collections at all: the hand-authored files are the only ones with an
    // opinion here.
    //
    // Line wrapping is left at the default. It only reaches the lines
    // `spliceEdits` below renders, and the whole file only when the splice
    // cannot be proved — see its header.
    const padded = / \S/.test(original.match(/\[\s?\S/)?.[0] ?? "");
    // A file the record writer produced — it opens with its header — is
    // written again by the same emitter, `yaml-out.ts`, which reproduces every
    // line it did not change byte for byte. Rendering it through `yaml`
    // instead re-indented every list and re-folded every long description:
    // adding one field to a quiz rewrote 280 of its lines.
    //
    // A hand-authored file keeps the document API, which keeps its comments,
    // and whether its block lists put `- ` at the key's column is read off it.
    // The width stays the library's 80: what was folded in such a file was
    // folded by an earlier edit through this same API, and a guessed width
    // re-folded it.
    const normalised = original.replace(/\r\n/g, "\n");
    let rendered: string;
    if (normalised.startsWith(HEADER)) {
      const schema = (AGENT_WRITABLE as Record<string, any>)[collection];
      const floats = schema ? floatPaths(schema, [collection]) : new Set<string>();
      rendered = HEADER + dump(document.toJS(), (path_: string[]) => floats.has(path_.join(".")));
    } else {
      const indentSeq = !/^( *)[^\s#-][^\n]*:[ \t]*\n\1- /m.test(normalised);
      const style = { flowCollectionPadding: padded, indentSeq };
      const whole = document.toString(style);
      rendered = spliceEdits(normalised, document, style, whole) ?? whole;
    }
    // Whichever way it was rendered, it is read back before it is written.
    const reread = parseDocument(rendered);
    if (reread.errors?.length || !isDeepStrictEqual(reread.toJS(), document.toJS())) {
      throw new Error(
        `the edit to ${path} did not read back as the values it set. Nothing was written.`,
      );
    }
    const text = /\r\n/.test(original) ? rendered.replace(/\r?\n/g, "\r\n") : rendered;
    writeFileSync(path, text, "utf-8");
    noteCourseWrite();
    written.push(path);
  }

  return { written, count };
};

// --------------------------------------------------------------------------
// Re-emitting only what an edit changed
// --------------------------------------------------------------------------

/**
 * The edited document as the original text with only the changed values
 * re-rendered, or `null` when that cannot be proved.
 *
 * `document.toString()` re-emits every line, and no width reproduces a hand-
 * written file: setting `extensions.lms.canvas_sections` on the real course's
 * `version.yaml` re-folded forty-two lines of grading history nobody touched.
 * So the original is parsed a second time, the two trees are walked side by
 * side, and only where they differ is anything rendered:
 *
 * * a key whose value changed has its lines — from the key to the end of its
 *   value — replaced by that one key rendered on its own, at its column;
 * * a key that went away loses those lines, and the comment directly above it,
 *   which is where the document API keeps that comment too;
 * * a key that is new is rendered after the map's last key;
 * * in a list, the items both versions share at the start and at the end stay,
 *   and the ones between are rendered in their place — an appended history
 *   entry is the lines of that entry.
 *
 * Two maps, or one changed list item that is a map, are walked into rather
 * than rendered, so a nested set reaches down to the line it sets.
 *
 * Anything this does not model — a flow collection on the way down, an alias,
 * keys that changed order, a deletion that would empty a map — gives up, and
 * the caller renders the whole document as before. And the result is proved
 * before it is returned: it must parse, read back as exactly the edited
 * document's values, and hold the same comment lines the whole-document
 * rendering (`whole`) holds. A splice that fails any of those is `null`.
 */
const spliceEdits = (
  text: string,
  edited: Document,
  style: { flowCollectionPadding: boolean; indentSeq: boolean },
  whole: string,
): string | null => {
  const pristine = parseDocument(text);
  if (pristine.errors?.length) return null;
  let aliased = false;
  for (const doc of [pristine, edited]) {
    visit(doc, {
      Alias() {
        aliased = true;
        return visit.BREAK;
      },
    });
  }
  if (aliased) return null;

  const lines = text.split("\n");
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  const lineOf = (at: number): number => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid]! <= at) low = mid;
      else high = mid - 1;
    }
    return low;
  };
  /** The line after the one an end offset closes. */
  const after = (end: number): number => lineOf(Math.max(0, end - 1)) + 1;
  const columnOf = (at: number): number => at - starts[lineOf(at)]!;

  const splices: { from: number; to: number; lines: string[] }[] = [];
  const js = (node: unknown, doc: Document): unknown =>
    isNode(node) ? node.toJS(doc) : node;
  const block = (node: unknown): node is YAMLMap | YAMLSeq =>
    (isMap(node) || isSeq(node)) && !node.flow && node.items.length > 0;

  /** Comments directly before a node stay where they were, so they are not rendered again. */
  const strip = (node: unknown) => {
    if (!isNode(node)) return;
    node.commentBefore = undefined;
    node.spaceBefore = false;
    if (isMap(node) && node.items[0]) strip(node.items[0].key);
  };
  const render = (contents: YAMLMap | YAMLSeq, column: number): string[] => {
    const doc = new Document(null);
    doc.contents = contents;
    // The width the whole-document rendering would have folded at, here.
    const out = doc.toString({ ...style, lineWidth: Math.max(40, 80 - column) });
    return out
      .replace(/\n$/, "")
      .split("\n")
      .map((line) => (line === "" ? line : " ".repeat(column) + line));
  };
  const renderPairs = (pairs: any[], column: number): string[] => {
    const map = new YAMLMap(edited.schema);
    for (const pair of pairs) {
      const clone = pair.clone();
      strip(clone.key);
      // A collection's trailing comment sits after the lines being replaced.
      if (isMap(clone.value) || isSeq(clone.value)) clone.value.comment = undefined;
      map.items.push(clone);
    }
    return render(map, column);
  };

  const keyOf = (pair: any): string => String(isScalar(pair.key) ? pair.key.value : pair.key);
  /** The lines a pair occupies, from its key to the end of its value. */
  const pairLines = (pair: any): [number, number] => {
    const end = Math.max(pair.key.range[1], isNode(pair.value) ? (pair.value.range?.[1] ?? 0) : 0);
    return [lineOf(pair.key.range[0]), after(end)];
  };

  const diffValue = (p: unknown, e: unknown): boolean => {
    if (isMap(p) && isMap(e) && block(p) && block(e)) return diffMap(p, e);
    if (isSeq(p) && isSeq(e) && block(p) && block(e)) return diffSeq(p, e);
    return false;
  };

  const diffMap = (p: YAMLMap, e: YAMLMap): boolean => {
    if (!p.items.every((pair: any) => isNode(pair.key) && pair.key.range)) return false;
    const pKeys = p.items.map(keyOf);
    const eKeys = e.items.map(keyOf);
    if (new Set(pKeys).size !== pKeys.length || new Set(eKeys).size !== eKeys.length) return false;
    // Kept keys keep their order, and new keys come after all of them.
    const kept = eKeys.filter((key) => pKeys.includes(key));
    if (kept.join("\0") !== pKeys.filter((key) => eKeys.includes(key)).join("\0")) return false;
    const added = eKeys.findIndex((key) => !pKeys.includes(key));
    if (added !== -1 && eKeys.slice(added).some((key) => pKeys.includes(key))) return false;
    if (!kept.length) return false;

    const firstKey = (p.items[0] as any).key;
    const column = columnOf(firstKey.range[0]);
    for (const pair of p.items as any[]) {
      if (columnOf(pair.key.range[0]) !== column) return false;
      const [from, to] = pairLines(pair);
      const prefix = lines[from]!.slice(0, column);
      const twin = (e.items as any[]).find((other) => keyOf(other) === keyOf(pair));
      if (!twin) {
        // The `- ` of a list item cannot go with its first key.
        if (prefix.trim()) return false;
        let start = from;
        if (pair.key.commentBefore) {
          while (start > 0 && new RegExp(`^ {${column}}#`).test(lines[start - 1]!)) start -= 1;
        }
        splices.push({ from: start, to, lines: [] });
        continue;
      }
      if (isDeepStrictEqual(js(pair.value, pristine), js(twin.value, edited))) continue;
      if (diffValue(pair.value, twin.value)) continue;
      const rendered = renderPairs([twin], column);
      rendered[0] = prefix + rendered[0]!.slice(column);
      splices.push({ from, to, lines: rendered });
    }
    if (added !== -1) {
      const at = pairLines(p.items[p.items.length - 1])[1];
      splices.push({ from: at, to: at, lines: renderPairs(e.items.slice(added), column) });
    }
    return true;
  };

  const diffSeq = (p: YAMLSeq, e: YAMLSeq): boolean => {
    // Every item on its own `- ` line, all at one column.
    let column = -1;
    for (const item of p.items as any[]) {
      if (!isNode(item) || !item.range) return false;
      const prefix = lines[lineOf(item.range[0])]!.slice(0, columnOf(item.range[0]));
      if (!/^ *- +$/.test(prefix)) return false;
      if (column === -1) column = prefix.indexOf("-");
      else if (prefix.indexOf("-") !== column) return false;
    }
    const same = (a: unknown, b: unknown) => isDeepStrictEqual(js(a, pristine), js(b, edited));
    let head = 0;
    while (head < p.items.length && head < e.items.length && same(p.items[head], e.items[head])) {
      head += 1;
    }
    let tail = 0;
    while (
      tail < p.items.length - head &&
      tail < e.items.length - head &&
      same(p.items[p.items.length - 1 - tail], e.items[e.items.length - 1 - tail])
    ) {
      tail += 1;
    }
    const was = p.items.slice(head, p.items.length - tail) as any[];
    const now = e.items.slice(head, e.items.length - tail);
    if (!was.length && !now.length) return true;
    if (was.length === 1 && now.length === 1 && diffValue(was[0], now[0])) return true;

    let from: number;
    let to: number;
    if (was.length) {
      from = lineOf(was[0].range[0]);
      to = after(was[was.length - 1].range[1]);
    } else if (head > 0) {
      from = to = after((p.items[head - 1] as any).range[1]);
    } else {
      from = to = lineOf((p.items[0] as any).range[0]);
    }
    let rendered: string[] = [];
    if (now.length) {
      const seq = new YAMLSeq(edited.schema);
      seq.items = now.map((item) => (isNode(item) ? item.clone() : item));
      strip(seq.items[0]);
      rendered = render(seq, column);
    }
    splices.push({ from, to, lines: rendered });
    return true;
  };

  if (!diffValue(pristine.contents, edited.contents)) return null;

  // In order of position; at one position, in the order they were found,
  // which puts a nested map's new key before its parent's.
  const ordered = splices
    .map((splice, index) => ({ ...splice, index }))
    .sort((a, b) => a.from - b.from || a.index - b.index);
  const out: string[] = [];
  let cursor = 0;
  for (const splice of ordered) {
    if (splice.from < cursor) return null;
    out.push(...lines.slice(cursor, splice.from), ...splice.lines);
    cursor = splice.to;
  }
  out.push(...lines.slice(cursor));
  const result = out.join("\n");

  const reread = parseDocument(result);
  if (reread.errors?.length || !isDeepStrictEqual(reread.toJS(), edited.toJS())) return null;
  const comments = (source: string) =>
    source
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("#"))
      .sort();
  if (!isDeepStrictEqual(comments(result), comments(whole))) return null;
  return result;
};

// --------------------------------------------------------------------------
// Setting a scalar without reformatting anything
// --------------------------------------------------------------------------

/**
 * Set a few top-level scalar fields on one record, as a text edit.
 *
 * `editRecords` above goes through the YAML document API, which is the only
 * way to set a nested key or delete one, and it pays for that: re-emitting the
 * document re-wraps scalars the library would have wrapped differently. No
 * setting avoids it. A real course's `documents.yaml` mixes hand-written lines
 * of 105 characters with block scalars folded at 76, so the default width
 * re-wraps the long ones, `lineWidth: 0` joins the folded ones, and 88 — the
 * width `yaml-out.ts` emits at — does both somewhere. The first time this was
 * used to stamp two checksums, it rewrote twenty-four lines nobody had asked
 * it to touch. (`editRecords` now splices only what changed — `spliceEdits` —
 * and re-emits the whole document only when it cannot prove the splice, which
 * is the case this text edit still never reaches.)
 *
 * Setting a scalar needs none of that. The line is found, the line is
 * replaced, and every other byte of the file is the byte it was — including
 * the comments, the wrapping, the flow style and the line endings. The result
 * is then **parsed and checked** before it is written: if the edit did not
 * produce exactly the values asked for, nothing is written and the caller is
 * told, because a text edit that lands somewhere unexpected in a professor's
 * record is worse than a refusal.
 *
 * Only top-level fields of a record, and only scalars. Anything else is
 * `editRecords`.
 */
export const setRecordFields = (options: {
  root: string;
  courseId: string;
  patterns: string[];
  idField: string;
  collection: string;
  /** Per identifier, the fields to set. */
  edits: Map<string, Record<string, string | number>>;
}): EditResult => {
  const { root, courseId, patterns, idField, collection, edits } = options;
  if (!edits.size) return { written: [], count: 0 };

  const written: string[] = [];
  let count = 0;
  const unplaced = new Set(edits.keys());

  for (const path of candidateFiles(root, courseId, patterns)) {
    if (!unplaced.size) break;
    let original: string;
    try {
      original = readFileSync(path, "utf-8");
    } catch {
      continue;
    }

    const eol = /\r\n/.test(original) ? "\r\n" : "\n";
    let lines = original.split(/\r?\n/);
    let touched = 0;

    for (const id of [...unplaced]) {
      const marker = new RegExp(`^(\\s*)(-\\s+)?${idField}:\\s*["']?${id}["']?\\s*$`);
      const at = lines.findIndex((line) => marker.test(line));
      if (at === -1) continue;

      // The column the record's own keys start at — after the `- ` when the
      // identifier opens a list item, and its own indent when it does not.
      const found = marker.exec(lines[at]!)!;
      const indent = " ".repeat((found[1] ?? "").length + (found[2] ?? "").length);

      // The record runs until something outdents past its keys. A blank line
      // or a comment inside it is part of it; the next `- ` at a shallower
      // column is the next record.
      let end = at + 1;
      while (end < lines.length) {
        const line = lines[end]!;
        if (line.trim() === "" || line.trimStart().startsWith("#")) {
          end += 1;
          continue;
        }
        if (!line.startsWith(indent)) break;
        end += 1;
      }
      // Back off any trailing blanks or comments, so an inserted field lands
      // inside the record rather than after the comment that follows it.
      let insertAt = end;
      while (insertAt > at + 1) {
        const line = lines[insertAt - 1]!;
        if (line.trim() === "" || line.trimStart().startsWith("#")) insertAt -= 1;
        else break;
      }

      for (const [field, value] of Object.entries(edits.get(id)!)) {
        const rendered = `${indent}${field}: ${plainScalar(value)}`;
        const existing = lines.findIndex(
          (line, index) =>
            index > at && index < end && new RegExp(`^${indent}${field}:`).test(line),
        );
        if (existing === -1) {
          lines = [...lines.slice(0, insertAt), rendered, ...lines.slice(insertAt)];
          insertAt += 1;
          end += 1;
        } else {
          lines[existing] = rendered;
        }
      }
      touched += 1;
      unplaced.delete(id);
    }

    if (!touched) continue;

    // Checked before it is written. A text edit is only as good as its own
    // proof that it landed where it was aimed.
    const candidate = lines.join(eol);
    const reparsed = parseDocument(candidate);
    if (reparsed.errors?.length) {
      throw new Error(
        `setting those fields would not leave ${path} as valid YAML ` +
          `(${reparsed.errors[0]!.message}). Nothing was written.`,
      );
    }
    for (const node of recordNodes(reparsed.contents, collection)) {
      if (typeof node?.get !== "function") continue;
      const id = String(node.get(idField));
      const wanted = edits.get(id);
      if (!wanted) continue;
      for (const [field, value] of Object.entries(wanted)) {
        if (String(node.get(field)) !== String(value)) {
          throw new Error(
            `${id}.${field} did not come back as ${value} after the edit to ${path}. ` +
              "Nothing was written.",
          );
        }
      }
    }

    writeFileSync(path, candidate, "utf-8");
    noteCourseWrite();
    written.push(path);
    count += touched;
  }

  if (unplaced.size) {
    throw new Error(
      `No record file under courses/${courseId}/ holds ` +
        `${[...unplaced].sort().join(", ")}. Nothing was written.`,
    );
  }

  return { written, count };
};

/**
 * A value as YAML, quoted only when it has to be.
 *
 * `sha256:abc…` is a plain scalar — the colon is only a key separator when a
 * space follows it — and writing it quoted would make a file this touched
 * distinguishable from one the record writer wrote.
 */
const plainScalar = (value: string | number): string => {
  if (typeof value === "number") return String(value);
  return /^[A-Za-z0-9][\w.:+/@-]*$/.test(value) ? value : JSON.stringify(value);
};
