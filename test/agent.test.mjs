import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, writeFileSync, readFileSync, rmSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { PDFDocument } from "pdf-lib";

test("an agent can organize a paper and attach a chosen PDF, but cannot write after denial or replay a lost result", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "agent-")));
  const library = join(dir, "db"),
    storage = join(dir, "storage"),
    pdf = join(dir, "selected.pdf");
  mkdirSync(storage);
  const doc = await PDFDocument.create();
  doc.addPage().drawText("Synthetic PDF");
  writeFileSync(pdf, await doc.save());
  const id = "PAPR3456";
  const db = () => JSON.parse(readFileSync(library));
  const save = (value) => writeFileSync(library, JSON.stringify(value));
  save({
    version: 1,
    collections: [],
    items: [
      { key: id, itemType: "journalArticle", version: 1, title: "Original", tags: [], collections: [] },
    ],
  });
  const scope = { contract: 1, connection: "SERVERID", library: "users/0" };
  const clients = [];
  t.after(async () => {
    await Promise.all(clients.map((client) => client.close()));
    rmSync(dir, { recursive: true, force: true });
  });
  async function connect(name) {
    const client = new Client({ name, version: "1" });
    clients.push(client);
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        cwd: dirname(import.meta.dirname),
        args: [
          "--import",
          "./test/agent-host.mjs",
          "server.mjs",
          "--local-read",
          scope.connection,
          "--pdf-root",
          storage,
          "536870912",
          "--papers",
          "--agent-writes",
          dir,
        ],
        env: {
          TEST_LIBRARY: library,
          TEST_APPROVAL: join(dir, "decision"),
          TEST_STORAGE: storage,
          TEST_PDF: pdf,
        },
      }),
    );
    return client;
  }
  const scout = await connect("literature-scout");
  const readTools = (await scout.listTools()).tools;
  assert(readTools.length === 10 && readTools.every((tool) => tool.annotations.readOnlyHint));
  const caps = async (client) =>
    JSON.parse((await client.callTool({ name: "library_capabilities", arguments: {} })).content[0].text);
  assert.equal((await caps(scout)).writes, false);
  let agent = await connect("assistant");
  const { tools } = await agent.listTools();
  assert(tools.some((tool) => tool.name === "library_preview"));
  assert(tools.some((tool) => tool.name === "library_apply" && tool.annotations.readOnlyHint === false));
  assert.equal((await caps(agent)).writes, true);
  async function call(name, fields, refused = false) {
    const result = await agent.callTool({ name, arguments: { ...scope, ...fields } });
    assert.equal(result.isError === true, refused, JSON.stringify(result.content));
    return JSON.parse(result.content[0].text);
  }
  const preview = (action, refused) => call("library_preview", { action }, refused);
  async function change(action, decision) {
    save({ ...db(), decision });
    const { digest } = await preview(action);
    const result = await call("library_apply", { digest }, !!decision);
    if (decision) return result.error;
    assert.equal(result.status, "verified");
    return result.key;
  }
  const article = { kind: "import_article", fields: { title: "New paper" }, evidence: "Publisher" };
  await change(article, "cancel");
  await change(article, "deny");
  assert.equal(db().items.length, 1);
  const added = await change(article);
  assert(db().items.some((p) => p.key === added && p.title === article.fields.title));
  const preprint = {
    kind: "import_article",
    itemType: "preprint",
    evidence: "Public metadata",
    fields: {
      title: "Early findings",
      repository: "Fixture",
      archiveID: "v1",
      url: "https://doi.org/10.1234/early",
      creators: [
        { creatorType: "author", name: "Study Group" },
        { creatorType: "author", lastName: "Person", firstName: "A" },
      ],
      abstractNote: "First observation.\nSecond observation.",
    },
  };
  await preview({ ...preprint, fields: { ...preprint.fields, issue: "2" } }, true);
  const decomposed = { ...preprint, fields: { ...preprint.fields, abstractNote: "Cafe\u0301" } };
  assert.equal(
    (await agent.callTool({ name: "library_preview", arguments: { ...scope, action: decomposed } })).isError,
    true,
  );
  const draft = await change(preprint);
  const { metadata } = await call("library_paper", {
    parent: draft,
    parentRevision: db().items.find((x) => x.key === draft).version,
  });
  assert.equal(metadata.repository, preprint.fields.repository);
  assert.equal(metadata.archiveID, preprint.fields.archiveID);
  assert.deepEqual(db().items.find((x) => x.key === draft).creators, preprint.fields.creators);
  await preview({ ...article, fields: { title: "Different", DOI: "10.1234/EARLY" } }, true);
  await change({
    kind: "repair_article",
    id: draft,
    revision: db().items.find((x) => x.key === draft).version,
    fields: { abstractNote: "Revised" },
    evidence: "Fixture revision",
  });
  assert.equal(db().items.find((x) => x.key === draft).abstractNote, "Revised");
  const target = () => ({ id, revision: db().items[0].version });
  await change({ ...target(), kind: "repair_article", fields: { pages: "7" }, evidence: "Publisher" });
  const early = () => ({ id: draft, revision: db().items.find((x) => x.key === draft).version });
  await change({ ...early(), kind: "add_tag", tag: "Reading" });
  const collection = await change({ kind: "create_collection", name: "Review" });
  await change({ ...early(), kind: "membership", operation: "add", collection });
  await change({ ...early(), kind: "add_note", text: "Read me" });
  const attach = { ...early(), kind: "attach_pdf" };
  await change(attach, "skipRegistration");
  assert(!db().items.some((row) => row.itemType === "attachment"));
  const attachment = await change(attach);
  const [original, , paper, note, file] = db().items;
  assert.equal(original.pages, "7");
  assert.equal(paper.key, draft);
  assert.deepEqual(paper.tags, [{ tag: "Reading" }]);
  assert.deepEqual(paper.collections, [collection]);
  assert.equal(note.parentItem, draft);
  assert.match(note.note, /Read me/);
  assert.equal(file.parentItem, draft);
  assert.equal(file.key, attachment);
  assert.deepEqual(readFileSync(join(storage, attachment, "sample.pdf")), readFileSync(pdf));
  assert.equal(
    await change({ ...target(), kind: "add_tag", tag: "Uncertain" }, "lost"),
    "reconciliation_required",
  );
  assert.equal(db().items[0].tags.at(-1).tag, "Uncertain");
  const snapshot = db();
  // A case is compared by its native title. A record with no title at all
  // still joins DOI groups and makes duplicate coverage partial.
  snapshot.items.push(
    { key: "CASE2345", version: ++snapshot.version, itemType: "case", caseName: "Early findings", tags: [], collections: [] },
    { key: "BARE2345", version: ++snapshot.version, itemType: "document", tags: [], collections: [], DOI: "10.1234/early" },
  );
  save(snapshot);
  const catalog = await call("library_catalog", { kind: "duplicates", start: 0, limit: 10 });
  assert.equal(catalog.complete, false);
  assert.equal(catalog.coverage.status, "partial");
  assert.equal(catalog.coverage.unsupported, 1);
  assert(catalog.rows.some((row) => row.field === "doi" && row.members.some((m) => m.id === "BARE2345")));
  assert(catalog.rows.some((row) => row.field === "title" && row.members.some((m) => m.id === "CASE2345")));
  agent = await connect("assistant");
  await preview({ ...target(), kind: "add_tag", tag: "Blocked" }, true);
});

test("a checkout launch with no managed launcher can tag a book and a case under the same review and readback", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "unmanaged-")));
  const library = join(dir, "db"),
    storage = join(dir, "storage");
  mkdirSync(storage);
  const id = "BOOK3456";
  writeFileSync(
    library,
    JSON.stringify({
      version: 1,
      collections: [],
      items: [
        { key: id, itemType: "book", version: 1, title: "Handbook", tags: [], collections: [] },
        { key: "CASE3456", itemType: "case", version: 1, caseName: "Reed v. Vale", tags: [], collections: [] },
      ],
    }),
  );
  const client = new Client({ name: "assistant", version: "1" });
  t.after(async () => {
    await client.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      cwd: dirname(import.meta.dirname),
      args: [
        "--import",
        "./test/agent-host.mjs",
        "server.mjs",
        "--local-read",
        "SERVERID",
        "--pdf-root",
        storage,
        "536870912",
        "--papers",
        "--agent-writes",
        dir,
      ],
      env: {
        TEST_LIBRARY: library,
        TEST_APPROVAL: join(dir, "decision"),
        TEST_STORAGE: storage,
        TEST_UNMANAGED: "1",
      },
    }),
  );
  assert((await client.listTools()).tools.some((tool) => tool.name === "library_apply"));
  async function call(name, fields) {
    const result = await client.callTool({
      name,
      arguments: { contract: 1, connection: "SERVERID", library: "users/0", ...fields },
    });
    assert.notEqual(result.isError, true, JSON.stringify(result.content));
    return JSON.parse(result.content[0].text);
  }
  const { digest } = await call("library_preview", { action: { kind: "add_tag", id, revision: 1, tag: "Shelf" } });
  assert.equal((await call("library_apply", { digest })).status, "verified");
  assert.deepEqual(JSON.parse(readFileSync(library)).items[0].tags, [{ tag: "Shelf" }]);
  const law = await call("library_preview", {
    action: { kind: "add_tag", id: "CASE3456", revision: 1, tag: "Bench" },
  });
  assert.equal(law.plan.before.title, "Reed v. Vale");
  assert.equal((await call("library_apply", { digest: law.digest })).status, "verified");
  assert.deepEqual(JSON.parse(readFileSync(library)).items[1].tags, [{ tag: "Bench" }]);
});
