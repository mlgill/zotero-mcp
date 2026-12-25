// One foreground smoke test. No caller-provided titles, paths, targets or content.
// DELETE is confined to this routine and gated by the complete before/after inventory.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { journal, rememberedWarning } from "./gate.mjs";

const base = "http://127.0.0.1:23119/api/";
const key = /^[A-Z0-9]{8}$/;
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const labels = [
  "create test collection",
  "create test article",
  "update test article, add note and PDF record",
  "stage test PDF",
  "register test PDF",
  "remove test article and children",
  "remove empty test collection",
];

export async function checkLibrary({ connection, directory, guard, inspect, pace, verifyRemoved }) {
  guard();
  const { pending, sync } = journal(directory, { provider: "zotero", library: "users/0", connection });
  const id = randomUUID();
  const title = "Zotero MCP test " + id;
  const text = "Synthetic evidence " + id;
  const filename = "synthetic.pdf";
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText(text, { x: 32, y: 640, size: 12 });
  const bytes = Buffer.from(await pdf.save());
  const sha256 = hash(bytes);
  const token = /^[A-Za-z0-9]{32}$/;
  async function request(path, method, body, headers, status) {
    if (method !== "GET") guard();
    const response = await fetch(base + path, {
      redirect: "error", credentials: "omit", method, body,
      headers: { ...headers, "Zotero-API-Version": "3", "Zotero-Server-ID": connection },
    });
    if (response.status !== status) {
      console.error("Local Zotero HTTP", response.status,
        response.status === 429 ? "Prompt limit. Stop and reconcile before proceeding." :
        response.status === 403 ? "Permission denied." :
        response.status === 412 ? "Profile or revision changed." : "Unexpected response.");
    }
    assert(response.headers.get("Zotero-Server-ID") === connection && response.headers.get("Zotero-API-Version") === "3");
    if (path === "local/authorize" && [403, 412, 429].includes(response.status)) authorizing = false;
    assert(response.status === status);
    return response;
  }

  // Versions include trash and the separate annotation query. No unrelated
  // content leaves memory. Abort if a concurrent change could affect cleanup.
  async function snapshot() {
    let version;
    const objects = new Map();
    for (const route of ["items", "items?itemType=annotation", "collections"]) {
      let n = 0, total;
      const seen = new Set();
      do {
        const url = "users/0/" + route + (route.includes("?") ? "&" : "?") +
          "includeTrashed=1&limit=100&start=" + n;
        const res = await request(url, "GET", undefined, {}, 200);
        const v = res.headers.get("Last-Modified-Version"), size = res.headers.get("Total-Results");
        assert(/^\d+$/.test(v) && /^\d+$/.test(size) && Number.isSafeInteger(Number(v)));
        if (version === undefined) version = Number(v);
        if (total === undefined) total = Number(size);
        const rows = await res.json();
        assert(Number(size) === total && Number.isSafeInteger(total) && version === Number(v) &&
          Array.isArray(rows) && rows.length === Math.min(100, total - n));
        for (const row of rows) {
          assert(row.library.type === "user" && key.test(row.key) && row.key === row.data.key &&
            Number.isSafeInteger(row.version) && row.version === row.data.version &&
            row.version <= version && !seen.has(row.key));
          seen.add(row.key);
          const path = (route === "collections" ? "collections/" : "items/") + row.key;
          if (objects.has(path)) assert.deepEqual(objects.get(path), row.data);
          objects.set(path, row.data);
        }
        n += rows.length;
      } while (n < total);
    }
    return { version, objects };
  }

  const start = await snapshot();
  for (const data of start.objects.values()) assert(data.name !== title && data.title !== title);
  const original = new Map([...start.objects].map(([path, data]) => [path, data.version]));
  let current = start, step = 0, attempted = false, authorizing = false;
  const own = new Map();
  const fd = fs.openSync(pending, "wx", 0o600);
  const log = (entry) => {
    fs.writeFileSync(fd, JSON.stringify(entry) + "\n");
    fs.fsyncSync(fd);
    sync();
  };
  const unchanged = async () => assert.deepEqual(await snapshot(), current);
  async function readback(uploadPath) {
    const next = await snapshot();
    assert(next.objects.size === original.size + own.size);
    for (const [path, data] of start.objects) assert.deepEqual(next.objects.get(path), data);
    for (const [path, expected] of own) {
      const actual = next.objects.get(path);
      assert(actual && !actual.deleted);
      if (path === uploadPath) {
        // Zotero reports the local file timestamp, not the submitted mtime.
        const { version, dateModified, md5, mtime } = actual;
        assert(version >= expected.version && Number.isSafeInteger(mtime) && mtime > 0);
        assert.equal(md5, createHash("md5").update(bytes).digest("hex"));
        const registered = { ...expected, version, md5, mtime };
        if ("dateModified" in actual) registered.dateModified = dateModified;
        assert.deepEqual(actual, registered);
        own.set(path, registered);
      } else assert.deepEqual(actual, expected);
    }
    current = next;
  }
  const json = { "Content-Type": "application/json" };
  const form = { "Content-Type": "application/x-www-form-urlencoded", "If-None-Match": "*" };
  async function write(path, method, body, status, file, revalidate) {
    const label = labels[step++];
    await pace(step, label);
    guard();
    await unchanged();
    authorizing = true;
    const r = await request("local/authorize", "POST", JSON.stringify({ appName: "Zotero MCP " + label }), json, 200);
    const { key: grant, remember } = await r.json();
    if (remember === true) {
      console.error(rememberedWarning);
      log({ step, warning: "remembered_grant" });
    }
    assert(remember === false && typeof grant === "string" && token.test(grant));
    authorizing = false;
    await unchanged();
    guard();
    if (revalidate) await revalidate();
    log({ step, path, method, version: current.version });
    attempted = true;
    return request("users/0/" + path, method, body, {
      ...(file ? form : { ...(method === "POST" ? json : {}), "If-Unmodified-Since-Version": String(current.version) }),
      "Zotero-API-Key": grant,
    }, status);
  }

  async function post(route, changes) {
    const response = await write(route, "POST", JSON.stringify(changes), 200, false);
    const { successful, failed, unchanged } = await response.json();
    assert(!Object.keys(failed).length && !Object.keys(unchanged).length &&
      Object.keys(successful).length === changes.length);
    const added = changes.map((change, index) => {
      const k = successful[index].key;
      const path = route + "/" + k;
      assert(key.test(k) && !original.has(path));
      const { data, version } = successful[index];
      assert(data.key === k && data.version === version && version > current.version);
      if (change.key) {
        assert(own.has(path) && change.key === k);
        const updated = { ...own.get(path), ...change, version };
        if ("dateModified" in data) updated.dateModified = data.dateModified;
        assert.deepEqual(data, updated);
      } else assert(!own.has(path));
      own.set(path, data);
      return k;
    });
    log({ step, keys: added });
    await readback();
    return added;
  }

  try {
    log({ id, sha256, initialVersion: start.version });
    const [folder] = await post("collections", [{ name: title, parentCollection: false }]);
    const collection = "collections/" + folder;
    const checkFolder = () => {
      const data = current.objects.get(collection);
      assert(data.name === title && data.parentCollection === false);
    };
    checkFolder();
    const [paper] = await post("items", [{ itemType: "journalArticle", title }]);
    const article = () => current.objects.get("items/" + paper);
    assert(article().title === title && article().itemType === "journalArticle" && !article().parentItem);
    const version = article().version;
    const [, note, attachment] = await post("items", [
      { itemType: "journalArticle", title, key: paper, version, pages: "1-1", tags: [{ tag: title }], collections: [folder] },
      { itemType: "note", parentItem: paper, note: "<p>" + text + "</p>" },
      { itemType: "attachment", parentItem: paper, linkMode: "imported_file",
        title: filename, contentType: "application/pdf", filename },
    ]);
    function checkObjects() {
      checkFolder();
      const item = article();
      assert(item.title === title && item.itemType === "journalArticle" && !item.parentItem &&
        item.pages === "1-1" && item.version > version && item.tags.length === 1 && item.tags[0].tag === title);
      assert.deepEqual(item.collections, [folder]);
      const message = current.objects.get("items/" + note);
      assert(message.itemType === "note" && message.parentItem === paper &&
        message.note.trim().replace(/^<div data-schema-version="\d+">([\s\S]*)<\/div>$/, "$1").trim() === "<p>" + text + "</p>");
      const file = current.objects.get("items/" + attachment);
      assert(file.itemType === "attachment" && file.parentItem === paper && file.linkMode === "imported_file" &&
        file.filename === filename && file.contentType === "application/pdf");
      return file;
    }
    checkObjects();
    const path = "items/" + attachment + "/file";
    // MD5 is required by Zotero's file transfer protocol. Verify the original
    // independently with SHA-256 through the registered reader before cleanup.
    const fields = new URLSearchParams({ md5: createHash("md5").update(bytes).digest("hex"), filename,
      filesize: String(bytes.length), mtime: String(Date.now()), contentType: "application/pdf" });
    const upload = await (await write(path, "POST", fields.toString(), 200, true)).json();
    const target = "local/uploads/" + upload.uploadKey;
    assert(token.test(upload.uploadKey) && upload.url === base + target &&
      upload.prefix === "" && upload.suffix === "" && upload.contentType === "application/pdf");
    await request(target, "POST", bytes, { "Content-Type": "application/pdf" }, 201);
    await write(path, "POST", new URLSearchParams({ upload: upload.uploadKey }).toString(), 204, true);
    await readback("items/" + attachment);
    const file = checkObjects();
    const verifyPDF = () => inspect({ parent: paper, parentRevision: article().version, attachment, attachmentRevision: file.version },
      { sha256, text, bytes: bytes.length });
    await verifyPDF();
    log({ step, verified: "article, edit, tag, membership, note, stored PDF and original page" });
    await write("items?itemKey=" + [note, attachment, paper].join(","), "DELETE", undefined, 204, false, verifyPDF);
    for (const k of [note, attachment, paper]) assert(own.delete("items/" + k));
    await readback();
    checkFolder();
    const members = await request("users/0/" + collection + "/items?limit=1&includeTrashed=1", "GET", undefined, {}, 200);
    assert(members.headers.get("Total-Results") === "0" && (await members.json()).length === 0);
    await write("collections?collectionKey=" + folder, "DELETE", undefined, 204, false);
    assert(own.delete(collection));
    await readback();
    await unchanged();
    const tagged = await request("users/0/items?tag=" + encodeURIComponent(title) +
      "&includeTrashed=1&limit=1", "GET", undefined, {}, 200);
    assert(tagged.headers.get("Total-Results") === "0" && (await tagged.json()).length === 0);
    verifyRemoved(attachment, filename);
    log({ step, verified: "clean", testTagAssignments: 0, storedFileGone: true, finalVersion: current.version });
    fs.renameSync(pending, join(dirname(pending), id + ".verified"));
    sync();
  } catch (error) {
    if (authorizing) {
      console.error("Check for a persistent grant before reconciling authorization.");
      log({ step, warning: "check_authorization" });
    }
    if (attempted || authorizing) console.error("Stopped at step", step,
      "of 7. Preserve the journal. Check only the test objects named", title,
      "and reconcile before any further writes. Do not rerun or empty Trash.");
    throw error;
  } finally {
    fs.closeSync(fd);
    if (!attempted && !authorizing) {
      fs.unlinkSync(pending);
      sync();
    }
  }
}
