import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { checkLibrary } from "../src/canary.mjs";

test("a temporary paper can be removed without touching an existing paper, and a new child stops cleanup", async (t) => {
  const original = [{ itemType: "journalArticle", title: "Keep me", key: "PAPR3456", version: 1 }];
  const disk = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "check-zotero-")));
  t.after(() => fs.rmSync(disk, { recursive: true, force: true }));
  const connection = "FIXTURE";
  const row = (data) => ({ data, key: data.key, version: data.version, library: { type: "user", id: 0 } });
  let version = 1, bytes, grant, scenario = "normal";
  const db = { items: structuredClone(original), collections: [] };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const req = new Request(url, init);
    const { pathname, searchParams } = new URL(url);
    assert.equal(req.headers.get("Zotero-Server-ID"), connection);
    const headers = { "Zotero-API-Version": "3", "Zotero-Server-ID": connection, "Last-Modified-Version": String(version) };
    const result = (v) => Response.json(v, { headers });
    const empty = (status) => new Response(null, { headers, status });
    if (pathname === "/api/local/authorize") {
      if (scenario === "lost") throw Error("authorization reply lost");
      if (scenario === "swap" && (await req.json()).appName.includes("remove test article"))
        bytes = Buffer.from("Other document");
      grant = "Q".repeat(32);
      return result({ remember: false, key: grant });
    }
    if (pathname.startsWith("/api/local/uploads/")) {
      bytes = Buffer.from(await req.arrayBuffer());
      return empty(201);
    }
    const [, kind, id, sub] = /^\/api\/users\/0\/(items|collections)(?:\/(\w+)\/(\w+))?$/.exec(pathname);
    if (req.method === "GET") {
      let list = sub === "items" ? db.items.filter((x) => x.collections?.includes(id)) : db[kind];
      if (searchParams.has("tag")) list = list.filter((x) => x.tags?.some((t) => t.tag === searchParams.get("tag")));
      if (searchParams.has("itemType")) list = list.filter((x) => x.itemType === searchParams.get("itemType"));
      headers["Total-Results"] = String(list.length);
      return result(list.map(row));
    }
    assert(grant && req.headers.get("Zotero-API-Key") === grant);
    grant = null;
    if (sub === "file") {
      assert.equal(req.headers.get("If-None-Match"), "*");
      const fields = new URLSearchParams(await req.text());
      const uploadKey = "u".repeat(32);
      if (!fields.has("upload")) return result({ uploadKey, url: "http://127.0.0.1:23119/api/local/uploads/" + uploadKey,
        prefix: "", suffix: "", contentType: "application/pdf" });
      assert.equal(fields.get("upload"), uploadKey);
      Object.assign(db.items.find((x) => x.key === id), {
        version: ++version, mtime: Date.now(), md5: createHash("md5").update(bytes).digest("hex"),
      });
      if (scenario === "edit") {
        db.items[1].abstractNote = "Preserve user changes";
        db.items[1].version = ++version;
      }
      return empty(204);
    }
    assert.equal(req.headers.get("If-Unmodified-Since-Version"), String(version));
    if (req.method === "DELETE") {
      const keys = searchParams.get(kind === "items" ? "itemKey" : "collectionKey").split(",");
      if (db[kind].some((x) => keys.includes(x.key) && x.itemType === "attachment")) bytes = undefined;
      db[kind] = db[kind].filter((x) => !keys.includes(x.key));
      version++;
      return empty(204);
    }
    const successful = {};
    for (const [i, change] of (await req.json()).entries()) {
      const existing = db[kind].find((x) => x.key === change.key);
      const data = { ...change, version: ++version };
      if (existing) Object.assign(existing, data);
      else {
        data.key = "PAPR" + String(version).padStart(4, "2");
        db[kind].push(data);
      }
      successful[i] = row(data);
    }
    return result({ successful, failed: {}, unchanged: {} });
  });
  const options = {
    connection, directory: disk, guard() {}, pace() {},
    verifyRemoved() { assert.equal(bytes, undefined); },
    async inspect({ attachment }, expected) {
      assert(db.items.some((x) => x.key === attachment));
      assert.equal(createHash("sha256").update(bytes).digest("hex"), expected.sha256);
      assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
    },
  };
  await checkLibrary(options);
  assert.deepEqual(db, { items: original, collections: [] });
  const separate = () => ({ ...options, directory: fs.mkdtempSync(join(disk, "other-")) });
  scenario = "lost";
  const lost = separate();
  await assert.rejects(checkLibrary(lost));
  scenario = "normal";
  await assert.rejects(checkLibrary(lost));
  assert.deepEqual(db, { items: original, collections: [] });
  scenario = "edit";
  await assert.rejects(checkLibrary(separate()));
  assert.equal(db.items[1].abstractNote, "Preserve user changes");
  db.items = structuredClone(original);
  db.collections = [];
  scenario = "swap";
  await assert.rejects(checkLibrary(separate()));
  assert.equal(bytes.toString(), "Other document");
  assert.equal(db.items.length, 4);
  db.items = structuredClone(original);
  db.collections = [];
  scenario = "normal";
  const interrupted = { ...options, inspect({ parent }) {
    db.items.push({ key: "NOTE2345", version: ++version, parentItem: parent, itemType: "note", note: "Keep this too" });
  }};
  await assert.rejects(checkLibrary(interrupted));
  assert.equal(db.items.length, 5);
  assert.deepEqual(db.items[0], original[0]);
  await assert.rejects(checkLibrary(options));
  assert.equal(db.items.length, 5);
});
