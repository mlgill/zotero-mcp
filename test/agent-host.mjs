// Preloaded in a disposable child only. Keep the real MCP server and gates,
// replace macOS dialogs, file picker and local Zotero transport.
import { registerHooks } from "node:module";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import "./imports-api.mjs";

const db = () => JSON.parse(readFileSync(process.env.TEST_LIBRARY));
const root = process.env.TEST_STORAGE;
registerHooks({
  load(url, context, nextLoad) {
    if (url !== new URL("../src/native.mjs", import.meta.url).href) return nextLoad(url, context);
    return { shortCircuit: true, format: "module", source: `
      import { readFileSync } from "node:fs";
      export const desktop = () => "p123";
      export async function reviewChange() {
        if (JSON.parse(readFileSync(process.env.TEST_LIBRARY)).decision === "cancel") throw Error("dialog_closed");
        return true;
      }
      export const choosePDF = async () => ({ filename: "sample.pdf", bytes: readFileSync(process.env.TEST_PDF) });
    ` };
  },
});

// A managed launcher binds a guard. A plain checkout launch binds none.
const { bindHostGuard } = await import("../gate.mjs");
if (!process.env.TEST_UNMANAGED) bindHostGuard(() => {});

const api = globalThis.fetch;
const uploadKey = "u".repeat(32), upload = "http://127.0.0.1:23119/api/local/uploads/" + uploadKey;
const grants = new Set();
let latest, file, bytes;
globalThis.fetch = async (url, init) => {
  const req = new Request(url, init);
  const path = new URL(req.url).pathname;
  const library = db();
  const headers = { "Zotero-API-Version": "3", "Zotero-Server-ID": "SERVERID" };
  const empty = status => new Response(null, { status, headers });
  if (path === "/api/local/authorize") {
    if (library.decision === "deny" || (library.decision === "skipRegistration" && grants.size === 2)) {
      grants.clear();
      return empty(403);
    }
    const response = await api(url, init);
    latest = (await response.clone().json()).key;
    grants.add(latest);
    return response;
  }
  if (url === upload) {
    assert(file && !bytes);
    bytes = Buffer.from(await req.arrayBuffer());
    // Expiry between staging and registration used to strand the user's PDF.
    const now = Date.now;
    Date.now = () => now() + 900000;
    return empty(201);
  }
  if (path.endsWith("/fulltext")) return empty(404);
  const match = path.match(/^\/api\/users\/0\/items\/(\w+)\/file(\/view\/url)?$/);
  if (match) {
    const item = library.items.find(r => r.key === match[1]);
    const folder = join(root, item.key), target = join(folder, item.filename);
    if (match[2]) return new Response(pathToFileURL(target).href, { headers });
    assert(grants.delete(req.headers.get("Zotero-API-Key")));
    assert.equal(req.headers.get("If-None-Match"), "*");
    const fields = new URLSearchParams(await req.text());
    if (!fields.has("upload")) {
      file = fields;
      return Response.json({ uploadKey, url: upload, prefix: "", suffix: "", contentType: "application/pdf" }, { headers });
    }
    assert.equal(fields.get("upload"), uploadKey);
    const md5 = createHash("md5").update(bytes).digest("hex");
    assert.equal(file.get("md5"), md5);
    mkdirSync(folder);
    writeFileSync(target, bytes);
    Object.assign(item, { version: ++library.version, mtime: Number(file.get("mtime")), md5 });
    writeFileSync(process.env.TEST_LIBRARY, JSON.stringify(library));
    return empty(204);
  }
  if (req.method !== "GET") {
    assert(grants.delete(req.headers.get("Zotero-API-Key")));
    // The existing terminal fixture can track only one outstanding grant.
    const headers = new Headers(init.headers);
    headers.set("Zotero-API-Key", latest);
    init = { ...init, headers };
  }
  const reply = await api(url, init);
  if (req.method === "PATCH" && library.decision === "lost") throw Error("Response lost after commit");
  return reply;
};
