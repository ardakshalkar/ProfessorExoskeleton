/**
 * The records a skill shows are the records an agent writes. The model is
 * strict, so an example naming a field it does not have (`course_run_id`,
 * which went with the version/run merge) teaches the agent to write a record
 * the loader refuses. This holds every example to the model's field names, and
 * keeps out paths and tools that no longer exist.
 *
 *     node --experimental-strip-types --test test/skill-examples.test.ts
 */

import { strict as assert } from "node:assert";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

import { COLLECTION_SPECS, type CollectionName } from "../src/collections.ts";

const PLUGINS = resolve(process.cwd(), "..", "plugins");
const COURSE_SKILLS = join(PLUGINS, "professor-course-skills", "skills");
const SLIDE_SKILLS = join(PLUGINS, "professor-skills", "professor-slides-skills", "skills");

const texts = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(md|ya?ml)$/.test(entry.name))
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return { path: relative(PLUGINS, path), text: readFileSync(path, "utf-8").replace(/\r\n/g, "\n") };
    });

/** The YAML in a file: the whole of a template, each fence of a page. */
const examples = (path: string, text: string): string[] =>
  /\.ya?ml$/.test(path) ? [text] : [...text.matchAll(/^```yaml\n([\s\S]*?)^```/gm)].map((match) => match[1]!);

test("every record a course skill shows uses only fields the model has", () => {
  let checked = 0;
  const unknown = new Set<string>();
  for (const { path, text } of texts(COURSE_SKILLS)) {
    for (const example of examples(path, text)) {
      let document: any;
      try {
        document = parse(example.replace(/\{ \.\.\. \}/g, "{}"));
      } catch {
        continue; // a fragment with slots or elisions in it, not a whole record
      }
      for (const [name, records] of Object.entries(document ?? {})) {
        const shape = (COLLECTION_SPECS[name as CollectionName]?.model as any)?.shape;
        if (!shape || !Array.isArray(records)) continue;
        for (const record of records) {
          if (typeof record !== "object" || record === null) continue; // a list of ids
          for (const field of Object.keys(record)) {
            if (!(field in shape)) unknown.add(`${path}: ${name} has no field '${field}'`);
          }
          checked += 1;
        }
      }
    }
  }
  assert.ok(checked >= 10, `only ${checked} example records were read`);
  assert.deepEqual([...unknown], []);
});

test("no skill names a field, folder or tool that is gone", () => {
  const gone: [RegExp, string][] = [
    [/\bcourse_run_id\b/, "course_run_id is course_version_id"],
    [/versions\/<TERM>/, "assessments sit in courses/<COURSE>/assessments/"],
    [/\bexo (status|db)\b/, "exo was the Python tool"],
    [/^\s*weight: TODO/m, "a weight is a number; TODO makes the loader refuse the record"],
    [/\bwork\/(CSS|<COURSE|\.\.\.)/, "there is no work/ folder"],
    [/`samples\/[a-z]/, "a course's records are in records/"],
  ];
  for (const { path, text } of [...texts(COURSE_SKILLS), ...texts(SLIDE_SKILLS)]) {
    for (const [pattern, why] of gone) assert.doesNotMatch(text, pattern, `${path}: ${why}`);
  }
});
