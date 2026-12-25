import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { dirname } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

test("late papers are searchable and grouped, while an incomplete PDF index cannot prove absence", async (t) => {
  const client = new Client({ name: "literature-scout", version: "1" });
  t.after(() => client.close());
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      cwd: dirname(import.meta.dirname),
      args: [
        "--import",
        "./test/search-api.mjs",
        "server.mjs",
        "--local-read",
        "SERVERID",
        "--pdf-root",
        realpathSync(import.meta.dirname),
        "536870912",
        "--papers",
      ],
    }),
  );
  async function call(query, error = false) {
    const result = await client.callTool({
      name: query.kind ? "library_catalog" : "library_search",
      arguments: { contract: 1, connection: "SERVERID", library: "users/0", start: 0, limit: 100, ...query },
    });
    assert.equal(result.isError === true, error);
    return JSON.parse(result.content[0].text);
  }
  const candidates = await call({ kind: "duplicates" });
  assert.deepEqual(candidates.rows.map((r) => r.field).sort(), ["doi", "title"]);
  for (const group of candidates.rows)
    assert.deepEqual(
      group.members.map((r) => r.id),
      ["P0000000", "P0000100"],
    );
  assert.deepEqual((await call({ kind: "tags" })).rows, [{ tag: "Bench", count: 2 }]);

  const filters = Object.entries({
    tag: "bench",
    creator: "lab",
    abstract: "comparison",
    year: "2023",
    collection: "ABCD2345",
    doi: "10.1000/EXAMPLE(x)",
    note: "salt & water H2O",
  }).map(([field, value]) => ({ field, value }));
  const late = await call({ filters, match: "all" });
  assert(late.complete);
  assert.deepEqual(
    late.rows.map((r) => r.id),
    ["P0000100"],
  );

  assert.equal(late.rows[0].sources[0].id, "NOTE2345");

  // A blog post and a statute neither drop out of a search nor make it partial.
  const act = await call({ match: "all", filters: [{ field: "title", value: "study 51" }] });
  assert(act.complete);
  assert.equal(act.coverage.unsupported, 0);
  assert.deepEqual(
    act.rows.map((r) => [r.id, r.type, r.title]),
    [["P0000051", "statute", "Study 51"]],
  );

  const nonWater = await call({ match: "all", filters: [{ field: "note", value: "H2O", exclude: true }] });
  assert.equal(nonWater.total, 100);
  assert(!nonWater.rows.some((row) => row.id === "P0000100"));
  const text = { match: "any", filters: [{ field: "text", value: "natural selection" }], limit: 1 };
  const first = await call(text);
  assert.deepEqual(
    [first.rows[0].id, first.coverage.status, first.coverage.unavailable],
    ["P0000000", "partial", 1],
  );
  const more = {
    ...text,
    start: first.next,
    libraryVersion: first.libraryVersion,
    indexDigest: first.indexDigest,
  };
  const last = await call(more);
  assert.equal(last.rows[0].id, "P0000100");
  assert.equal(last.rows[0].sources[0].id, "FILE2342");
  assert(last.next === null && !last.complete);
  await call({ ...more, libraryVersion: 41 }, true);
  await call({ ...more, indexDigest: "0".repeat(64) }, true);

  const negative = await call({
    match: "all",
    filters: [{ field: "text", value: "missing", exclude: true }],
  });
  assert.deepEqual(
    negative.rows.map((r) => r.id),
    ["P0000100"],
  );
  assert(!negative.complete);
});
