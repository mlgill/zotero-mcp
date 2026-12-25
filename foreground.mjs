// Called by a verified host with no CLI/API surface for arbitrary commands,
// URLs, approval, files or deletion. This module is never registered as a tool.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { PDFDocument } from "pdf-lib";
import { poppler } from "./papers.mjs";
import { imports } from "./imports.mjs";
import { organization } from "./organization.mjs";
import { bindHostGuard, flush, rememberedWarning } from "./gate.mjs";
import { checkLibrary } from "./canary.mjs";

const output = (file, ...args) =>
  execFileSync(file, args, { env: {}, stdio: "pipe", encoding: "utf8" }).trim();

// The child uses MCP pipes, but must remain in its original foreground group
// and attached to the same live parent and signed desktop throughout approval.
export function protectChild(pid, parent) {
  bindHostGuard(() => {
    assert.equal(process.ppid, parent);
    assert.equal(desktop(), pid);
  });
}

function desktop() {
  assert(process.platform === "darwin");
  const [group, active] = output("/bin/ps", "-p", String(process.pid), "-o", "pgid=", "-o", "tpgid=").split(/\s+/);
  assert(/^[1-9]\d*$/.test(group) && group === active);
  return signedDesktop(true, true);
}

// Every caller gets the signed app, one open database and one profile. A
// single versioned edit needs no more, as in terminal mode. The multi-step PDF
// transfer also needs automatic sync off. Foreground edit/check also pins the
// default ~/Zotero data folder because cleanup verifies ~/Zotero/storage.
export function signedDesktop(noSync = true, defaultData = false) {
  assert(process.platform === "darwin");
  const list = output("/usr/sbin/lsof", "-nP", "-iTCP:23119", "-sTCP:LISTEN", "-Fpfn").split("\n");
  assert(list.length === 3 && /^p\d+$/.test(list[0]) && list[2] === "n127.0.0.1:23119");
  const files = output("/usr/sbin/lsof", "-p", list[0].slice(1), "-Fn").split("\n");
  const app = [join(homedir(), "Applications/Zotero.app"), "/Applications/Zotero.app"]
    .find((path) => files.includes("n" + path + "/Contents/MacOS/zotero"));
  assert(app);
  assert.equal(fs.realpathSync.native(app), app);
  output("/usr/bin/codesign", "--verify", "--strict", "-R",
    '=anchor apple generic and identifier "org.zotero.zotero" and certificate leaf[subject.OU] = "8LAYR367YV"', app);

  const open = [...new Set(files.filter((f) => f.endsWith("/zotero.sqlite")))];
  assert.equal(open.length, 1);
  const data = open[0].slice(1);
  assert.equal(fs.realpathSync.native(data), data);
  const profiles = join(homedir(), "Library/Application Support/Zotero/Profiles");
  const dirs = fs.readdirSync(profiles).map((p) => join(profiles, p))
    .filter((p) => files.some((f) => f.startsWith("n" + p + "/")));
  assert.equal(dirs.length, 1);
  if (defaultData) assert.equal(data, join(homedir(), "Zotero/zotero.sqlite"));
  if (!noSync) return list[0];
  const prefs = join(dirs[0], "prefs.js");
  assert.equal(fs.realpathSync.native(prefs), prefs);
  const lines = fs.readFileSync(prefs, "utf8").split("\n");
  assert.deepEqual(lines.filter((s) => s.includes('"extensions.zotero.sync.autoSync"')),
    ['user_pref("extensions.zotero.sync.autoSync", false);']);
  return list[0];
}

function ask(prompt) {
  const buffer = Buffer.alloc(4096);
  const fd = fs.openSync("/dev/tty", "r");
  let n;
  try {
    flush(fd);
    fs.writeSync(1, prompt + " ");
    n = fs.readSync(fd, buffer);
  } finally {
    fs.closeSync(fd);
  }
  assert(n > 0 && buffer[n - 1] === 10);
  return buffer.toString("utf8", 0, n - 1).trim();
}

function choose() {
  const op = ask("Import, repair, collection, membership, tag or note?").toLowerCase();
  if (op === "collection") return { kind: "create_collection", name: ask("New collection name?") };
  if (op === "import") {
    const fields = { title: ask("Article title?") };
    const DOI = ask("DOI if known? Press Return to omit.");
    if (DOI) fields.DOI = DOI;
    return { kind: "import_article", fields, evidence: ask("Source?") };
  }
  assert(["repair", "tag", "membership", "note"].includes(op));
  const id = ask("Article key?").toUpperCase();
  const target = { id };
  if (op === "repair") {
    const entry = ask("Field (title, DOI, date, pages, publicationTitle, volume, issue)?").toLowerCase();
    const field = ["title","DOI","date","pages","publicationTitle","volume","issue"]
      .find((name) => name.toLowerCase() === entry);
    assert(field);
    return { ...target, kind: "repair_article", fields: { [field]: ask("New value?") }, evidence: ask("Source?") };
  }
  if (op === "tag") return { ...target, kind: "add_tag", tag: ask("Tag?") };
  if (op === "note") return { ...target, kind: "add_note", text: ask("Plain text?") };
  return { ...target, kind: "membership", collection: ask("Collection key?").toUpperCase(), operation: ask("add or remove?").toLowerCase() };
}

async function edit(scope, directory, guard, pid) {
  // Private stdin pipe for the pin. Use newline-delimited MCP directly, so
  // a client request deadline cannot interrupt an attended approval.
  let action;
  for (;;) {
    try {
      const input = choose();
      const spec = [...imports, ...organization].find((item) => item.kind === input.kind);
      spec.schema.parse(input.id !== undefined ? { ...input, revision: 0 } : input);
      action = input;
      break;
    } catch {
      console.error("Invalid action. Use eight-character keys, a supported field and nonempty values.");
      if (ask("Start the menu again? [y/N]").toLowerCase() !== "y") return;
    }
  }
  guard();
  const boot = `
    const {connection,pid,parent} = JSON.parse(require("node:fs").readFileSync(3, "utf8"));
    const file = process.cwd() + "/server.mjs";
    process.argv = [process.execPath, file, "--local-read", connection, "--review-writes", process.argv[1]];
    const uri = require("node:url").pathToFileURL;
    import(uri(process.cwd() + "/foreground.mjs").href).then(({protectChild}) => {
      protectChild(pid, parent);
      return import(uri(file).href);
    });
  `;
  const child = spawn(process.execPath, ["-e", boot, directory],
    { cwd: import.meta.dirname, stdio: ["pipe", "pipe", "ignore", "pipe"], env: {} });
  child.stdio[3].end(JSON.stringify({connection:scope.connection, pid, parent:process.pid}));
  return session(child, async (call) => {
    if (action.id) {
      const selection = await call("library_snapshot", { ...scope, selector: { kind: "records", ids: [action.id] } });
      const [record] = selection.records;
      assert(selection.complete && selection.records.length === 1 && record.id === action.id);
      action.revision = record.revision;
      console.log("Selected title (untrusted data)", JSON.stringify(record.title).replace(/[^\x20-\x7e]/g,
        (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")));
    }
    const expiresAt = new Date(Date.now() + 600000).toISOString();
    const { digest } = await call("library_preview", { ...scope, action, expiresAt });
    guard();
    const receipt = await call("library_apply", { ...scope, digest });
    assert(receipt.status === "verified" && receipt.digest === digest && /^[A-Z0-9]{8}$/.test(receipt.key));
    console.log("Verified by Zotero readback. Private key", receipt.key);
  });
}

// Both foreground routes use the same direct stdio exchange, with no SDK request deadline.
async function session(child, run) {
  const send = (msg) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function call(id, method, params) {
    send({ id, method, params });
    const reply = JSON.parse((await replies.next()).value);
    assert(reply.jsonrpc === "2.0" && reply.id === id && !reply.error);
    if (reply.result.isError) {
      let reason;
      try {
        reason = JSON.parse(reply.result.content[0].text).error;
      } catch {
        console.error("The tool refused the request. Check the selected keys, field names and values.");
        throw Error("invalid_tool_arguments");
      }
      const hint = new Map([
        ["remembered_grant", rememberedWarning],
        ["authorization_unknown", "Zotero authorization uncertain. Keep the journal and check for a remembered grant."],
        ["prompt_rate_limit", "Zotero limits native prompts to five a minute. No change dispatched."],
        ["approval_required", "Review canceled. No write sent."],
        ["dialog_not_confirmed", "Dialog not confirmed. No write sent."],
        ["already_verified", "This action already has a receipt. Check it before proceeding."],
        ["stale_plan", "The target or approval changed. Inspect the latest item."],
        ["preview_refused", "Check for a duplicate, incorrect key or unchanged field."],
        ["review_or_authorization_refused", "Check Zotero's authorization decision. No write confirmed."],
      ]).get(reason);
      console.error(hint ?? "Check the current record and private journal. Do not repeat an uncertain change.");
      throw Error("edit_stopped");
    }
    return reply.result;
  }
  let seq = 1;
  async function tool(name, args) {
    const result = await call(++seq, "tools/call", { name, arguments: args });
    return JSON.parse(result.content[0].text);
  }
  try {
    const init = await call(1, "initialize", { protocolVersion: "2025-11-25", capabilities: {},
      clientInfo: { name: "foreground", version: "1" } });
    assert.equal(init.serverInfo.name, "zotero-mcp");
    send({ method: "notifications/initialized" });
    return await run(tool, () => call(++seq, "tools/list", {}));
  } finally {
    child.stdin.end();
  }
}

function readSession(reader, run) {
  return session(spawn("/usr/bin/env", ["-i", process.execPath, reader], {
    env: {}, stdio: ["pipe", "pipe", "ignore"],
  }), run);
}

async function preflight(reader, connection) {
  try {
    output("/usr/bin/python3", "-I", "-S", "-c", "import termios; assert callable(termios.tcflush)");
    const doc = await PDFDocument.create();
    doc.addPage().drawText("Synthetic page", { x: 30, y: 600 });
    const input = Buffer.from(await doc.save());
    const parse = (cmd, args) => execFileSync(cmd, args, { env: {}, input, encoding: "utf8", stdio: "pipe" });
    const bin = poppler();
    assert.match(parse(bin + "pdfinfo", ["-"]), /^Pages:\s+1$/m);
    assert.match(parse(bin + "pdftotext", ["-", "-"]), /Synthetic page/);
    assert.equal(JSON.parse(parse(process.execPath, [join(import.meta.dirname, "page-worker.mjs")])).pageCount, 1);
    await readSession(reader, async (tool, list) => {
      const result = await list();
      assert(result.tools.some((t) => t.name === "library_pages" && t.annotations?.readOnlyHint));
      const identity = await tool("library_capabilities", {});
      assert(identity.connection === connection && identity.provider === "zotero" &&
        identity.library === "users/0" && identity.contract === 1 && identity.writes === false);
    });
  } catch {
    console.error("Preflight failed. Check the installed reader and profile, Python 3, pdfinfo and pdftotext.");
    throw Error("reader_preflight_failed");
  }
}

export async function foreground({ connection, journal, reader, action }) {
  process.umask(0o077);
  assert(process.execArgv.length === 0 && !process.env.NODE_OPTIONS && !process.env.NODE_USE_ENV_PROXY);
  assert(/^[A-Za-z0-9_-]{1,128}$/.test(connection));
  let pid;
  try {
    assert(process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY);
    pid = desktop();
  } catch {
    console.error("Check the terminal, signed Zotero.app in /Applications or ~/Applications, default ~/Zotero database, personal profile, local API and automatic sync off.");
    throw Error("desktop_unavailable");
  }
  const guard = () => assert.equal(desktop(), pid);
  const scope = { connection, library: "users/0", contract: 1 };
  if (action === "preflight" || action === "check") {
    await preflight(reader, connection);
    guard();
  }
  if(action==="preflight"){
    const response=await fetch("http://127.0.0.1:23119/api/",{
      redirect:"error",credentials:"omit",headers:{"Zotero-Server-ID":connection,"Zotero-API-Version":"3"}});
    assert(response.ok && response.headers.get("Zotero-Server-ID")===connection &&
      response.headers.get("Zotero-API-Version")==="3");
    await response.body?.cancel();
    guard();
    console.log("Signed desktop, identity and foreground ready. No authorization or change requested.");
    return;
  }
  if (action === "edit") return edit(scope, journal, guard, pid);
  assert.equal(action, "check");
  console.log("Temporary test only. Create a collection and one article, edit pages, add a tag, membership, note and PDF.");
  console.log("Verify original PDF text and then permanently remove only these test objects. Do not sync or edit during this test.");
  console.log("Choose Allow once for each of seven named Zotero prompts. Never Always Allow. Deny to stop.");
  if (ask("Type check to begin, or press Return to cancel.") !== "check") return;
  const prompts = [];
  function pace(step, label) {
    // Respect Zotero's five dialogs per minute. No retries or request deadline.
    if (step === 6) {
      const allowed = prompts[2] + 61000;
      while (Date.now() < allowed) {
        ask("PDF verified. Zotero limits prompts. Press Return after " + new Date(allowed).toLocaleTimeString() +
          " for the final two cleanup prompts.");
      }
    }
    console.log(step + "/7", label);
    prompts.push(Date.now());
  }
  async function inspect(ids, expected) {
    const page = await readSession(reader, (call) =>
      call("library_pages", { ...scope, ...ids, use: "local-evidence", page: 1 }));
    assert(page.sha256 === expected.sha256 && page.bytes === expected.bytes && page.page === 1 &&
      page.pageCount === 1 && page.complete && page.text.includes(expected.text));
  }
  function verifyRemoved(attachment, filename) {
    const storage = join(homedir(), "Zotero/storage");
    assert.equal(fs.realpathSync.native(storage), storage);
    const folder = join(storage, attachment);
    const info = fs.lstatSync(folder, { throwIfNoEntry: false });
    if (info) {
      assert(info.isDirectory() && fs.realpathSync.native(folder) === folder);
      assert(!fs.lstatSync(join(folder, filename), { throwIfNoEntry: false }));
    }
  }
  await checkLibrary({ connection, directory: journal, guard, inspect, pace, verifyRemoved });
  console.log("Verified all seven changes, original PDF page, complete cleanup and unchanged existing records.");
}
