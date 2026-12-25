import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { z } from "zod";
import { bibliographic, exact, inventory, itemKey, line, nativeTitle, readback, revision } from "./imports.mjs";

const items = "users/0/items";
const base = "http://127.0.0.1:23119/api/";
const contentType = "application/pdf";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const fold = (name) => name.normalize("NFC").toLowerCase();

// The host retains the selected bytes. The client supplies neither a path nor a URL.
async function prepare({ id, revision }, ctx, { filename, bytes }) {
  line.parse(filename);
  assert(!/^[.]|[/\\:?*"<>|\u2000-\u200a\u2028\u2029\ufffe\uffff]/u.test(filename) && /\.pdf$/i.test(filename) && Buffer.byteLength(filename) <= 255);
  assert(Buffer.isBuffer(bytes) && bytes.length <= ctx.maxBytes && bytes.subarray(0, 1024).includes("%PDF-"));
  const digest = sha256(bytes);
  const parent = await exact(ctx, items, id);
  assert(bibliographic(parent.data) && !parent.data.parentItem && parent.version === revision);
  const siblings = [];
  const children = await inventory(ctx, items + "/" + id + "/children", ({ data }) => {
    assert(data.parentItem === id && ["attachment", "note"].includes(data.itemType));
    if (data.itemType !== "attachment") return;
    if (data.filename) assert(fold(data.filename) !== fold(filename));
    if (data.contentType === contentType && ["imported_url", "imported_file"].includes(data.linkMode))
      siblings.push(data);
  });
  assert((children.account === null || children.account === parent.account) && revision <= children.version);
  for (const child of siblings) {
    // A missing local sibling cannot supply bytes for comparison. Check
    // stored transfer hashes too, and never ignore unsafe paths or drift.
    if (child.md5) assert(child.md5 !== createHash("md5").update(bytes).digest("hex"));
    try {
      const existing = await ctx.readPdf({ parent: id, parentRevision: revision, attachment: child.key,
        attachmentRevision: child.version, use: "local-evidence" });
      assert(existing.sha256 !== digest);
    } catch (err) {
      if (!["local_http_404", "file_missing"].includes(err.message)) throw err;
    }
  }
  return {
    path: items, target: items, method: "POST", version: children.version,
    body: [{ itemType: "attachment", parentItem: id, linkMode: "imported_file", title: filename, filename, contentType }],
    sha256: digest, size: bytes.length,
    before: { ...children, account: parent.account, parent: id, title: nativeTitle(parent.data), revision },
  };
}

// Do not retry, overwrite, or delete a partially created attachment. All
// post-creation failures retain the gate's exclusive reconciliation marker.
async function transfer(plan, written, ctx, { filename, bytes }, grantNext, log) {
  const { parent, revision: parentRevision, account } = plan.before;
  const created = await readback(plan, written, ctx);
  assert(Object.entries(plan.body[0]).every(([k, v]) => created[k] === v));
  assert(!created.md5 && !created.mtime && filename === created.filename);
  const route = items + "/" + written + "/file";
  // Zotero requires MD5 for its transfer protocol. SHA-256 binds the actual document.
  const md5 = createHash("md5").update(bytes).digest("hex");
  async function unchanged() {
    const article = await exact(ctx, items, parent);
    assert(article.version === parentRevision && article.account === account);
    assert.deepEqual(await readback(plan, written, ctx), created);
    assert(bytes.length === plan.size && sha256(bytes) === plan.sha256);
  }
  async function post(path, body, headers, status) {
    await unchanged();
    ctx.guard();
    const response = await fetch(base + path, {
      method: "POST", redirect: "error", credentials: "omit", body,
      headers: { ...headers, "Zotero-API-Version": "3", "Zotero-Server-ID": ctx.connection },
    });
    assert(response.status === status && response.headers.get("Zotero-Server-ID") === ctx.connection &&
      response.headers.get("Zotero-API-Version") === "3");
    return response;
  }
  async function form(label, fields, status) {
    const grant = await grantNext(label);
    log({ attachment: written, step: label });
    return post(route, new URLSearchParams(fields).toString(), {
      "Content-Type": "application/x-www-form-urlencoded", "If-None-Match": "*", "Zotero-API-Key": grant,
    }, status);
  }
  const upload = await (await form("stage PDF", {
    md5, filename, filesize: String(bytes.length), mtime: String(Date.now()), contentType,
  }, 200)).json();
  assert(typeof upload.uploadKey === "string" && /^[A-Za-z0-9]{32}$/.test(upload.uploadKey));
  const path = "local/uploads/" + upload.uploadKey;
  assert(upload.url === base + path && upload.prefix === "" && upload.suffix === "" && upload.contentType === contentType);
  await post(path, bytes, { "Content-Type": contentType }, 201);
  await form("register PDF", { upload: upload.uploadKey }, 204);
  const stored = await readback(plan, written, ctx);
  const { version, mtime } = stored;
  assert(version >= created.version && Number.isSafeInteger(mtime) && mtime > 0);
  const expected = { ...created, version, mtime, md5 };
  if ("dateModified" in stored) expected.dateModified = stored.dateModified;
  assert.deepEqual(stored, expected);
  const actual = await ctx.readPdf({ parent, parentRevision, attachment: written,
    attachmentRevision: version, use: "local-evidence" });
  ctx.guard();
  return actual.bytes === plan.size && actual.sha256 === plan.sha256;
}

export const intake = {
  kind: "attach_pdf",
  schema: z.strictObject({ kind: z.literal("attach_pdf"), id: itemKey, revision }),
  prepare, transfer,
};
