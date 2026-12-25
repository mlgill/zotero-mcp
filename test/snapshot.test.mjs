import assert from "node:assert/strict";
import { dirname } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

test("readers get the requested records in order and cannot mistake partial or switched libraries for complete evidence", async (t) => {
  const client = new Client({ name: "fixture", version: "1" });
  t.after(() => client.close());
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      cwd: dirname(import.meta.dirname),
      args: ["--import", "./test/local-api.mjs", "server.mjs", "--local-read", "SERVERID"],
    }),
  );
  const scope = { contract: 1, connection: "SERVERID", library: "users/0" };
  const snapshot = (selector) => client.callTool({ name: "library_snapshot", arguments: { ...scope, selector } });
  const read = (result) => {
    assert.notEqual(result.isError, true, JSON.stringify(result.content));
    assert.doesNotMatch(JSON.stringify(result), /Private fixture/);
    return JSON.parse(result.content[0].text);
  };
  const { tools } = await client.listTools();
  for (const name of ["library_capabilities", "library_snapshot"])
    assert.ok(tools.some((tool) => tool.name === name));
  const capabilities = read(await client.callTool({ name: "library_capabilities", arguments: {} }));
  assert.equal(capabilities.writes, false);
  const ids = ["ABCD2345", "EFGH6789"];
  const selected = read(await snapshot({ kind: "records", ids }));
  assert.equal(selected.libraryVersion, 123);
  assert.deepEqual(selected.records, [
    { id: ids[0], revision: 23, title: "Paper", doi: null },
    { id: ids[1], revision: 24, title: "Second paper", doi: "10.1000/example" },
  ]);
  const collection = read(await snapshot({ kind: "collection", id: "CLST2345" }));
  assert.deepEqual(
    collection.records.map((r) => r.id),
    ids,
  );
  const search = read(await snapshot({ kind: "search", query: "Second" }));
  assert.deepEqual(search.records, selected.records.slice(1));
  // A blog post and a case are ordinary library records. A standalone note is not.
  const shelf = read(await snapshot({ kind: "search", query: "ledger" }));
  assert.deepEqual(shelf.records, [
    { id: "BLOG2345", revision: 25, title: "Field ledger", doi: null },
    { id: "CASE2345", revision: 26, title: "Reed v. Vale", doi: null },
  ]);
  for (const selector of [
    { kind: "records", ids: ["ABCD2345", "MISSING2"] },
    { kind: "search", query: "loose" },
    { kind: "search", query: "mixed" },
    { kind: "search", query: "partial" },
    { kind: "search", query: "switched" },
  ])
    assert.equal((await snapshot(selector)).isError, true);
});
