import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

test("only the selected stored PDF can back evidence, and changed or redirected bytes invalidate the handle", async (t) => {
  const tmp = await realpath(await mkdtemp(join(tmpdir(), "pdf-fixture-")));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const root = join(tmp, "storage");
  const path = join(root, "FILE2345", "private fixture.pdf");
  await mkdir(dirname(path), { recursive: true });
  const bytes = "%PDF-1.7\n% synthetic marker-only test bytes\n%%EOF\n";
  await writeFile(path, bytes);
  const client = new Client({ name: "fixture", version: "1" });
  t.after(() => client.close());
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      cwd: dirname(import.meta.dirname),
      args: [
        "--import",
        "./test/attachments-api.mjs",
        "server.mjs",
        "--local-read",
        "SERVERID",
        "--pdf-root",
        root,
        "512",
      ],
    }),
  );
  const scope = {
    contract: 1,
    connection: "SERVERID",
    library: "users/0",
    parent: "PAPR2345",
    parentRevision: 2,
  };
  const call = async (name, args, refused = false) => {
    const result = await client.callTool({ name, arguments: { ...scope, ...args } });
    assert.doesNotMatch(JSON.stringify(result), /private|Confidential|remote\.invalid|pdf-fixture/i);
    assert.equal(result.isError === true, refused, JSON.stringify(result.content));
    return JSON.parse(result.content[0].text);
  };
  const list = await call("library_attachments", {});
  assert.equal(list.pdfStatus, "ambiguous");
  const pdf = { attachment: "FILE2345", attachmentRevision: 4, use: "local-evidence" };
  const first = await call("library_pdf", pdf);
  assert.equal(first.sha256, createHash("sha256").update(bytes).digest("hex"));
  assert.equal(first.index.status, "partial");
  assert.ok(first.handle);
  const bound = { ...pdf, handle: first.handle };
  await call("library_pdf", bound);
  for (const change of [
    { parent: "ELSE2345" },
    { attachment: "HOST2345" },
    { attachment: "LINK2345" },
    { attachmentRevision: 3 },
  ])
    await call("library_pdf", { ...pdf, ...change }, true);
  await writeFile(join(root, "other"), "");
  await call("library_pdf", pdf, true);
  await unlink(join(root, "other"));
  await writeFile(join(root, "swap"), bytes);
  await call("library_pdf", pdf, true);
  await writeFile(path, bytes.replace("test", "edit"));
  await call("library_pdf", bound, true);
  await writeFile(join(tmp, "outside.pdf"), bytes);
  await unlink(path);
  await symlink(join(tmp, "outside.pdf"), path);
  await call("library_pdf", bound, true);
});

test("a pinned selection refuses other stored PDFs and changed bytes even on first use", async (t) => {
  const tmp = await realpath(await mkdtemp(join(tmpdir(), "selected-")));
  const root = join(tmp, "storage");
  const name = "private fixture.pdf",
    file = join(root, "FILE2345", name);
  const bytes = "%PDF-1.7\nOne\n%%EOF\n";
  const sha = (value) => createHash("sha256").update(value).digest("hex");
  for (const key of ["FILE2345", "HOST2345"]) {
    await mkdir(join(root, key), { recursive: true });
    await writeFile(join(root, key, name), bytes);
  }
  const scope = {
    contract: 1,
    connection: "SERVERID",
    library: "users/0",
    parent: "PAPR2345",
    parentRevision: 2,
  };
  const pdf = { ...scope, attachment: "FILE2345", attachmentRevision: 4, use: "local-evidence" };
  const manifest = JSON.stringify({
    records: [
      {
        parent: pdf.parent,
        parentRevision: 2,
        attachment: pdf.attachment,
        attachmentRevision: 4,
        filename: name,
        bytes: bytes.length,
        sha256: sha(bytes),
      },
    ],
  });
  const path = join(tmp, "grant");
  await writeFile(path, manifest, { mode: 0o600 });
  const client = new Client({ name: "selected", version: "1" });
  t.after(async () => {
    await client.close();
    await rm(tmp, { recursive: true, force: true });
  });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      cwd: dirname(import.meta.dirname),
      args: [
        "--import",
        "./test/attachments-api.mjs",
        "server.mjs",
        "--local-read",
        "SERVERID",
        "--pdf-root",
        root,
        "512",
        "--selection",
        path,
        sha(manifest),
      ],
    }),
  );
  const read = (fields) => client.callTool({ name: "library_pdf", arguments: { ...pdf, ...fields } });
  assert.equal(JSON.parse((await read({})).content[0].text).sha256, sha(bytes));
  for (const change of [{ attachment: "HOST2345" }, { parentRevision: 3 }, { attachmentRevision: 3 }])
    assert.equal((await read(change)).isError, true);
  await writeFile(file, bytes.replace("One", "Two"));
  assert.equal((await read({})).isError, true);
});

test("a new stored paper opens by physical page, with native and embedded marks separate and no stale text", async (t) => {
  const { PDFDocument, PDFName } = await import("pdf-lib");
  const root = await realpath(await mkdtemp(join(tmpdir(), "pages-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const client = new Client({ name: "future-paper", version: "1" });
  t.after(() => client.close());
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      cwd: dirname(import.meta.dirname),
      args: [
        "--import",
        "./test/attachments-api.mjs",
        "server.mjs",
        "--local-read",
        "SERVERID",
        "--pdf-root",
        root,
        "536870912",
        "--papers",
      ],
    }),
  );
  const scope = {
    contract: 1,
    connection: "SERVERID",
    library: "users/0",
    parent: "PAPR2345",
    parentRevision: 2,
  };
  const call = async (name, args) => client.callTool({ name, arguments: { ...scope, ...args } });
  const file = join(root, "FILE2345", "private fixture.pdf");
  const doc = await PDFDocument.create();
  doc.addPage().drawText("Front matter");
  const p = doc.addPage();
  p.drawText("Exact page evidence");
  p.node.set(
    PDFName.of("Annots"),
    doc.context.obj([
      { Type: "Annot", Subtype: "Highlight", Rect: [1, 1, 9, 9], QuadPoints: [1, 9, 9, 9, 1, 1, 9, 1] },
    ]),
  );
  await mkdir(dirname(file));
  await writeFile(file, await doc.save());
  const paper = JSON.parse((await call("library_paper", {})).content[0].text);
  assert.deepEqual(paper.tags, ["reading"]);
  const request = { attachment: "FILE2345", attachmentRevision: 4, use: "local-evidence", page: 2 };
  const result = JSON.parse((await call("library_pages", request)).content[0].text);
  assert.match(result.text, /Exact page evidence/);
  assert.doesNotMatch(result.text, /Front matter/);
  assert.equal(result.native[0].comment, "review");
  assert.equal(result.embedded[0].quads.length, 8);
  doc.addPage();
  await writeFile(file, await doc.save());
  assert((await call("library_pages", { ...request, handle: result.handle })).isError);
  const fresh = JSON.parse((await call("library_pages", request)).content[0].text);
  assert.equal(fresh.pageCount, 3);
});
