import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { type Registry, connectionAsJson, readConnection, usable } from "../src/connections/index.ts";
import { probe } from "../src/connections/probe.ts";
import { defencePlace, recordConsent, saveAnswer, transcribeTake } from "../src/defence.ts";
import { RecordedTransport } from "../src/lms/http.ts";
import { Sync } from "../src/model/sync.ts";
import { scanPlace, scanStatus } from "../src/scans.ts";
import {
  filesStatus,
  namesBearing,
  parseRef,
  pushFiles,
  readManifest,
  refFor,
  storageConnection,
} from "../src/storage/archive.ts";
import { runFiles } from "../src/storage/command.ts";
import { checkKey } from "../src/storage/driver.ts";
import { FolderDriver } from "../src/storage/folder.ts";
import { driverFor } from "../src/storage/index.ts";
import { ensureLocal, privateAvailable, refForPath, resolvePrivate } from "../src/storage/resolve.ts";

/**
 * BACKLOG E31, the dependency-free slice: a `storage` connection (STO-1), the
 * folder driver (STO-3), `files status|push` and its manifest (STO-2), and the
 * resolver that turns a `private://` ref back into a file (STO-6).
 *
 * Everything is under a temporary directory: the submissions folder, the
 * archive manifests, the store and the registry. Nothing reaches the network
 * and nothing reads `~/.ainar`.
 */

const RUN = "CSS-4008-2026-FALL";
const EXAM = "ASSESSMENT-MIDTERM";
const STUDENT = "STUDENT-4F2A7Q";

const scratch = (): string => mkdtempSync(join(tmpdir(), "ainar-storage-"));

const write = (path: string, content: string): string => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return path;
};

/** A submissions folder, an archive folder, a store, and a registry naming the store. */
const setup = (connection: Record<string, unknown> = {}) => {
  const root = scratch();
  const submissions = join(root, "submissions");
  const archive = join(root, "archive");
  const store = join(root, "store");
  const run = join(submissions, RUN);
  write(join(run, EXAM, STUDENT, "scan.pdf"), "%PDF scan of one student");
  write(join(run, EXAM, STUDENT, "transcript.yaml"), "answers: []\n");
  write(join(run, EXAM, "_inbox", "batch.pdf"), "%PDF the whole class, with names");
  write(join(run, EXAM, "_inbox", "plan.yaml"), "sources: []\n");
  write(join(run, "_recordings", "uploads.json"), "{}");
  write(join(run, "ASSESSMENT-HW1", STUDENT, "defence", "answers", "Q1-1.webm"), "audio bytes");
  const disk = readConnection("disk", { type: "storage", driver: "folder", path: store, encrypt: false, ...connection });
  const registry: Registry = { path: join(root, "connections.json"), present: true, connections: [disk], defaults: {}, error: null };
  writeFileSync(registry.path, JSON.stringify({ connections: { disk: connectionAsJson(disk) } }));
  return { root, submissions, archive, store, run, disk, registry };
};

// --------------------------------------------------------------------------
// STO-1: the connection type
// --------------------------------------------------------------------------

test("a storage connection reads its driver, place and encryption, and round-trips", () => {
  const folder = readConnection("disk", { type: "storage", driver: "folder", path: "~/archive", prefix: "ainar", encrypt: false });
  assert.ok(usable(folder));
  assert.equal(folder.driver, "folder");
  assert.equal(folder.path, "~/archive");
  assert.equal(folder.tokenEnv, "AINAR_STORAGE_TOKEN");
  assert.deepEqual(connectionAsJson(folder), {
    type: "storage",
    tokenEnv: "AINAR_STORAGE_TOKEN",
    driver: "folder",
    path: "~/archive",
    prefix: "ainar",
    encrypt: false,
  });

  const s3 = readConnection("r2", {
    type: "storage",
    driver: "s3",
    bucket: "ainar",
    region: "auto",
    baseUrl: "https://acct.r2.cloudflarestorage.com/",
    encrypt: true,
    keyEnv: "AINAR_ARCHIVE_KEY",
  });
  assert.ok(usable(s3));
  assert.equal(s3.baseUrl, "https://acct.r2.cloudflarestorage.com");
  assert.equal(readConnection("r2", connectionAsJson(s3)).keyEnv, "AINAR_ARCHIVE_KEY");
});

test("a storage connection says what it is missing, and never holds a key", () => {
  const codes = (raw: Record<string, unknown>) => readConnection("x", { type: "storage", ...raw }).issues.map((issue) => issue.code);
  assert.deepEqual(codes({}), ["bad_driver"]);
  assert.deepEqual(codes({ driver: "ftp" }), ["bad_driver"]);
  assert.deepEqual(codes({ driver: "folder" }), ["no_path"]);
  assert.deepEqual(codes({ driver: "s3" }), ["no_bucket"]);
  assert.deepEqual(codes({ driver: "rclone" }), ["no_remote"]);
  assert.deepEqual(codes({ driver: "s3", bucket: "b", baseUrl: "http://minio.example.com" }), ["bad_host"]);
  assert.deepEqual(codes({ driver: "folder", path: "/a", encrypt: true }), ["no_key_env"]);
  assert.deepEqual(codes({ driver: "folder", path: "/a", encrypt: "yes" }), ["bad_encrypt"]);
  assert.ok(codes({ driver: "folder", path: "/a", encrypt: true, keyEnv: "K", key: "hunter2" }).includes("secret_in_file"));
});

test("doctor proves a folder store by a round trip, and leaves nothing behind", async () => {
  const { disk, store } = setup();
  const saved = process.env.AINAR_STORAGE_TOKEN;
  delete process.env.AINAR_STORAGE_TOKEN;
  try {
    const result = await probe(disk, new RecordedTransport([]));
    assert.equal(result.ok, true, result.detail);
    assert.match(result.detail, /written, read back whole and deleted/);
    assert.deepEqual(readdirSync(join(store, ".ainar-probe")), []);
  } finally {
    if (saved !== undefined) process.env.AINAR_STORAGE_TOKEN = saved;
  }
});

test("doctor reports a store it may not use, and a driver not built yet, without crashing", async () => {
  const workspace = scratch();
  mkdirSync(join(workspace, "courses"));
  const inside = readConnection("bad", { type: "storage", driver: "folder", path: join(workspace, "backup") });
  const refused = await probe(inside, new RecordedTransport([]));
  assert.equal(refused.ok, false);
  assert.match(refused.detail, /inside the course workspace/);

  const rclone = readConnection("drive", { type: "storage", driver: "rclone", remote: "gdrive:" });
  const later = await probe(rclone, new RecordedTransport([]));
  assert.equal(later.ok, false);
  assert.match(later.detail, /STO-8/);
});

test("the sync vocabulary knows a store of private files", () => {
  const parsed = Sync.parse({ sync_id: "archive", service: "storage", role: "target", stream: "private-files", connection: "disk" });
  assert.equal(parsed.stream, "private-files");
});

// --------------------------------------------------------------------------
// STO-3: the folder driver
// --------------------------------------------------------------------------

test("the folder driver puts, gets, heads, lists and deletes, whole files only", async () => {
  const root = scratch();
  const driver = new FolderDriver(join(root, "store"));
  const source = write(join(root, "a.pdf"), "bytes");
  await driver.put("submissions/RUN/A/a.pdf", source);
  await driver.put("submissions/RUN/B/b.pdf", source);
  assert.deepEqual(await driver.head("submissions/RUN/A/a.pdf"), { key: "submissions/RUN/A/a.pdf", size: 5 });
  assert.equal(await driver.head("submissions/RUN/none.pdf"), null);
  assert.deepEqual(
    (await driver.list("submissions/RUN")).map((entry) => entry.key),
    ["submissions/RUN/A/a.pdf", "submissions/RUN/B/b.pdf"],
  );
  // No temporary is left beside a finished write.
  assert.deepEqual(readdirSync(join(root, "store", "submissions", "RUN", "A")), ["a.pdf"]);

  const back = join(root, "back", "a.pdf");
  assert.equal(await driver.get("submissions/RUN/A/a.pdf", back), true);
  assert.equal(readFileSync(back, "utf-8"), "bytes");
  assert.equal(await driver.get("submissions/RUN/none.pdf", join(root, "none")), false);
  assert.equal(existsSync(join(root, "none")), false);

  await driver.delete("submissions/RUN/A/a.pdf");
  assert.equal(await driver.head("submissions/RUN/A/a.pdf"), null);
});

test("the folder driver keeps a prefix, and refuses keys that climb", async () => {
  const root = scratch();
  const connection = readConnection("disk", { type: "storage", driver: "folder", path: join(root, "store"), prefix: "ainar/v1" });
  const driver = driverFor(connection);
  await driver.put("submissions/RUN/x.txt", write(join(root, "x.txt"), "x"));
  assert.ok(existsSync(join(root, "store", "ainar", "v1", "submissions", "RUN", "x.txt")));
  for (const bad of ["../escape", "/abs", "C:/abs", "a\\b", "a//b", ""]) {
    assert.throws(() => checkKey(bad), /not a store key/, bad);
  }
  await assert.rejects(driver.put("submissions/../../out", join(root, "x.txt")), /not a store key/);
});

test("the folder driver refuses a course workspace and the submissions folder", () => {
  const root = scratch();
  mkdirSync(join(root, "OneDrive", "AI Course", "courses"), { recursive: true });
  // A OneDrive folder is a fine target…
  assert.doesNotThrow(() => new FolderDriver(join(root, "OneDrive", "ainar-archive")));
  // …the course workspace in it is not, found by its courses/ folder…
  assert.throws(() => new FolderDriver(join(root, "OneDrive", "AI Course", "private")), /inside the course workspace/);
  // …or named by the command that runs in it.
  assert.throws(
    () => new FolderDriver(join(root, "work", "backup"), { workspaceRoot: join(root, "work") }),
    /inside the course workspace/,
  );
  const submissions = join(root, ".ainar", "submissions");
  assert.throws(() => new FolderDriver(join(submissions, "copy"), { submissions }), /overlaps the submissions folder/);
  assert.throws(() => new FolderDriver(join(root, ".ainar"), { submissions }), /overlaps the submissions folder/);
  assert.throws(
    () => driverFor(readConnection("s3", { type: "storage", driver: "s3", bucket: "b" })),
    /not built yet .*STO-4/,
  );
});

// --------------------------------------------------------------------------
// STO-2: status, push, the manifest
// --------------------------------------------------------------------------

test("names-bearing files are the unfiled inbox, the recordings inbox, uploads.json, plan.yaml and fork-activity.json", () => {
  assert.match(namesBearing(`${EXAM}/_inbox/batch.pdf`)!, /_inbox/);
  assert.match(namesBearing("_recordings/Aigerim Bekova.m4a")!, /_recordings/);
  assert.match(namesBearing("_recordings/uploads.json")!, /_recordings/);
  assert.match(namesBearing(`${EXAM}/uploads.json`)!, /uploads\.json/);
  assert.match(namesBearing(`${EXAM}/groups/plan.yaml`)!, /plan\.yaml/);
  assert.match(namesBearing(`${EXAM}/fork-activity.json`)!, /fork-activity\.json/);
  assert.equal(namesBearing(`${EXAM}/${STUDENT}/scan.pdf`), null);
  assert.equal(namesBearing(`${EXAM}/${STUDENT}/transcript.yaml`), null);
});

test("push sends what the store lacks, holds what carries names, and writes the manifest", async () => {
  const { submissions, archive, store, disk } = setup();
  const driver = driverFor(disk, { submissions });
  const result = await pushFiles({ submissions, archive, run: RUN, connection: disk, driver, now: () => "2026-10-13T10:00:00Z" });

  assert.deepEqual(
    result.pushed.map(({ file }) => file.relative).sort(),
    [`ASSESSMENT-HW1/${STUDENT}/defence/answers/Q1-1.webm`, `${EXAM}/${STUDENT}/scan.pdf`, `${EXAM}/${STUDENT}/transcript.yaml`],
  );
  assert.deepEqual(
    result.held.map((file) => file.relative).sort(),
    [`${EXAM}/_inbox/batch.pdf`, `${EXAM}/_inbox/plan.yaml`, "_recordings/uploads.json"],
  );
  assert.equal(readFileSync(join(store, "submissions", RUN, EXAM, STUDENT, "scan.pdf"), "utf-8"), "%PDF scan of one student");
  assert.equal(existsSync(join(store, "submissions", RUN, EXAM, "_inbox")), false);
  assert.equal(existsSync(join(store, "submissions", RUN, "_recordings")), false);

  const manifest = readManifest(archive, RUN);
  const scan = manifest.files.find((entry) => entry.ref === refFor(RUN, `${EXAM}/${STUDENT}/scan.pdf`))!;
  assert.match(scan.checksum, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual({ ...scan, checksum: "-" }, {
    ref: `private://submissions/${RUN}/${EXAM}/${STUDENT}/scan.pdf`,
    checksum: "-",
    size: 24,
    pushedAt: "2026-10-13T10:00:00Z",
    connection: "disk",
    local: true,
  });
  assert.equal(manifest.files.length, 3);
});

test("push is idempotent, re-sends a changed file and one the store lost", async () => {
  const { submissions, archive, store, disk, run } = setup();
  const driver = driverFor(disk, { submissions });
  const push = () => pushFiles({ submissions, archive, run: RUN, connection: disk, driver });
  await push();

  const again = await push();
  assert.equal(again.pushed.length, 0);
  assert.equal(again.already.length, 3);

  writeFileSync(join(run, EXAM, STUDENT, "transcript.yaml"), "answers: [changed]\n");
  rmSync(join(store, "submissions", RUN, EXAM, STUDENT, "scan.pdf"));
  const third = await push();
  assert.deepEqual(
    third.pushed.map(({ file, reason }) => [file.relative, reason]).sort(),
    [
      [`${EXAM}/${STUDENT}/scan.pdf`, "missing from the store"],
      [`${EXAM}/${STUDENT}/transcript.yaml`, "changed since it was pushed"],
    ],
  );
  assert.ok(existsSync(join(store, "submissions", RUN, EXAM, STUDENT, "scan.pdf")));
});

test("a dry run sends nothing and writes no manifest", async () => {
  const { submissions, archive, store, disk } = setup();
  const result = await pushFiles({ submissions, archive, run: RUN, connection: disk, driver: driverFor(disk), dryRun: true });
  assert.equal(result.pushed.length, 3);
  assert.equal(existsSync(store), false);
  assert.equal(existsSync(join(archive, `${RUN}.json`)), false);
});

test("a store that says encrypt is refused until encryption exists", async () => {
  const { submissions, archive, store, disk } = setup({ encrypt: true, keyEnv: "AINAR_ARCHIVE_KEY" });
  await assert.rejects(
    pushFiles({ submissions, archive, run: RUN, connection: disk, driver: driverFor(disk) }),
    /encryption is not built yet .*STO-5/,
  );
  assert.equal(existsSync(store), false);
});

test("status marks a file gone from here as evicted, and changes nothing", async () => {
  const { submissions, archive, disk, run } = setup();
  await pushFiles({ submissions, archive, run: RUN, connection: disk, driver: driverFor(disk) });
  rmSync(join(run, EXAM, STUDENT, "scan.pdf"));
  const before = readFileSync(join(archive, `${RUN}.json`), "utf-8");
  const status = await filesStatus({ submissions, archive, run: RUN, connection: disk });
  const states = Object.fromEntries(status.files.map((file) => [file.relative, file.state]));
  assert.equal(states[`${EXAM}/${STUDENT}/scan.pdf`], "evicted");
  assert.equal(states[`${EXAM}/${STUDENT}/transcript.yaml`], "archived");
  assert.equal(states[`${EXAM}/_inbox/batch.pdf`], "held");
  assert.equal(readFileSync(join(archive, `${RUN}.json`), "utf-8"), before);
});

test("the store is --connection, then the run's sync, then the one default", () => {
  const { registry, disk } = setup();
  const other = readConnection("nas", { type: "storage", driver: "folder", path: "/nas" });
  const two: Registry = { ...registry, connections: [disk, other] };
  assert.throws(() => storageConnection(two), /2 storage connections/);
  assert.equal(storageConnection(two, { name: "nas" }).name, "nas");
  const syncs = [{ sync_id: "archive", service: "storage", stream: "private-files", role: "target", connection: "nas" }];
  assert.equal(storageConnection(two, { syncs }).name, "nas");
  assert.equal(storageConnection(two, { name: "disk", syncs }).name, "disk");
  assert.throws(() => storageConnection(two, { name: "nowhere" }), /no connection by that name/);
  assert.equal(storageConnection(registry).name, "disk");
});

test("`files status` and `files push` speak through the sink", async () => {
  const { submissions, archive, registry, root } = setup();
  const lines: string[] = [];
  const base = {
    run: RUN,
    connection: null,
    connections: registry.path,
    submissions,
    archive,
    dryRun: false,
    json: false,
    workspaceRoot: root,
  };
  assert.equal(await runFiles({ ...base, subcommand: "push", dryRun: true }, { out: (line) => lines.push(line) }), 0);
  assert.match(lines.join("\n"), /Would send 3 file\(s\)/);
  assert.match(lines.join("\n"), /Held back 3/);

  lines.length = 0;
  assert.equal(await runFiles({ ...base, subcommand: "push" }, { out: (line) => lines.push(line) }), 0);
  assert.match(lines.join("\n"), /^Sent 3 file\(s\)/);

  lines.length = 0;
  assert.equal(await runFiles({ ...base, subcommand: "status" }, { out: (line) => lines.push(line) }), 0);
  assert.match(lines.join("\n"), /archived 3 · new 0 · changed 0 · held 3 · evicted 0/);

  assert.equal(await runFiles({ ...base, subcommand: "evict" }, { out: () => {} }), 1);
});

// --------------------------------------------------------------------------
// STO-6: the resolver
// --------------------------------------------------------------------------

test("a ref resolves to the local file when it is here", async () => {
  const { submissions, archive, registry, run } = setup();
  const ref = refFor(RUN, `${EXAM}/${STUDENT}/scan.pdf`);
  assert.equal(await resolvePrivate(ref, { submissions, archive, registry }), join(run, EXAM, STUDENT, "scan.pdf"));
  assert.equal(refForPath(join(run, EXAM, STUDENT, "scan.pdf"), submissions), ref);
  assert.equal(refForPath(join(tmpdir(), "elsewhere.pdf"), submissions), null);
  assert.throws(() => parseRef(`private://submissions/${RUN}/../../etc/passwd`), /climbs/);
});

test("an evicted file is fetched back, checked, and put where a reader expects it", async () => {
  const { submissions, archive, registry, disk, run } = setup();
  await pushFiles({ submissions, archive, run: RUN, connection: disk, driver: driverFor(disk) });
  const path = join(run, EXAM, STUDENT, "scan.pdf");
  rmSync(path);
  assert.equal(privateAvailable(path, { submissions, archive }), true);

  const ref = refFor(RUN, `${EXAM}/${STUDENT}/scan.pdf`);
  assert.equal(await resolvePrivate(ref, { submissions, archive, registry: registry.path }), path);
  assert.equal(readFileSync(path, "utf-8"), "%PDF scan of one student");
  assert.equal(readManifest(archive, RUN).files.find((entry) => entry.ref === ref)!.local, true);

  // ensureLocal does the same from a path.
  const audio = join(run, "ASSESSMENT-HW1", STUDENT, "defence", "answers", "Q1-1.webm");
  rmSync(audio);
  assert.equal(await ensureLocal(audio, { submissions, archive, registry }), audio);
  assert.equal(readFileSync(audio, "utf-8"), "audio bytes");
});

test("a copy whose checksum is wrong is discarded and named, never handed over", async () => {
  const { submissions, archive, registry, disk, run, store } = setup();
  await pushFiles({ submissions, archive, run: RUN, connection: disk, driver: driverFor(disk) });
  const path = join(run, EXAM, STUDENT, "scan.pdf");
  rmSync(path);
  writeFileSync(join(store, "submissions", RUN, EXAM, STUDENT, "scan.pdf"), "%PDF tampered, same len!");
  await assert.rejects(
    resolvePrivate(refFor(RUN, `${EXAM}/${STUDENT}/scan.pdf`), { submissions, archive, registry }),
    /was pushed as sha256:.*discarded/,
  );
  assert.equal(existsSync(path), false);
  assert.deepEqual(readdirSync(dirname(path)).filter((name) => name.startsWith(".ainar-")), []);
});

test("a file neither here nor archived, or archived to an unknown store, says so", async () => {
  const { submissions, archive, registry, disk, run } = setup();
  const missing = refFor(RUN, `${EXAM}/STUDENT-NOBODY/scan.pdf`);
  await assert.rejects(resolvePrivate(missing, { submissions, archive, registry }), /no record of it/);
  assert.equal(privateAvailable(join(run, EXAM, "STUDENT-NOBODY", "scan.pdf"), { submissions, archive }), false);

  await pushFiles({ submissions, archive, run: RUN, connection: disk, driver: driverFor(disk) });
  rmSync(join(run, EXAM, STUDENT, "scan.pdf"));
  const empty: Registry = { ...registry, connections: [] };
  await assert.rejects(
    resolvePrivate(refFor(RUN, `${EXAM}/${STUDENT}/scan.pdf`), { submissions, archive, registry: empty }),
    /archived to 'disk'.*no connection by that name/,
  );
});

test("scans status counts an archived, evicted scan as placed", async () => {
  const { submissions, archive, disk, run } = setup();
  await pushFiles({ submissions, archive, run: RUN, connection: disk, driver: driverFor(disk) });
  rmSync(join(run, EXAM, STUDENT, "scan.pdf"));
  const saved = process.env.AINAR_ARCHIVE_DIR;
  process.env.AINAR_ARCHIVE_DIR = archive;
  try {
    const status = scanStatus(scanPlace(submissions, RUN, EXAM), new Set([STUDENT]));
    assert.deepEqual(status.placed, [STUDENT]);
    assert.deepEqual(status.missing, []);
  } finally {
    if (saved === undefined) delete process.env.AINAR_ARCHIVE_DIR;
    else process.env.AINAR_ARCHIVE_DIR = saved;
  }
});

test("a defence take evicted after the push is fetched back before a provider hears it", async () => {
  const { submissions, archive, registry, disk } = setup();
  const place = defencePlace(submissions, "/ws", RUN, "ASSESSMENT-HW2", STUDENT);
  const ids = { submission_id: "SUB-1", assessment_id: "ASSESSMENT-HW2", student_id: STUDENT };
  recordConsent(place, ids, { agreed: true, at: "2026-10-06T10:00:00Z", statement: "s", provider: null });
  const { answer, path } = saveAnswer({ place, ids, questionId: "Q1", bytes: Buffer.from("spoken"), mime: "audio/webm" });
  await pushFiles({ submissions, archive, run: RUN, connection: disk, driver: driverFor(disk) });
  rmSync(path);

  const saved = { archive: process.env.AINAR_ARCHIVE_DIR, connections: process.env.AINAR_CONNECTIONS };
  process.env.AINAR_ARCHIVE_DIR = archive;
  process.env.AINAR_CONNECTIONS = registry.path;
  try {
    const heard = await transcribeTake({
      place,
      answer,
      transcribe: async (audio) => {
        assert.equal(readFileSync(audio.path, "utf-8"), "spoken");
        return { text: "Yes.", language: "en", seconds: 1, segments: [], timed: false, provider: "openai", model: "m", at: "t", cost_usd: null };
      },
    });
    assert.equal(heard.error, undefined);
    assert.equal(heard.transcript!.text, "Yes.");
  } finally {
    for (const [name, value] of [["AINAR_ARCHIVE_DIR", saved.archive], ["AINAR_CONNECTIONS", saved.connections]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
