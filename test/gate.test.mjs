import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";

for (const failure of ["lost", "partial"])
  test(
    "a denied or stale edit never replaces a paper, and an uncertain edit blocks replay after restart (" +
      failure +
      ")",
    async (t) => {
      const dir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "zotero-review-")));
      t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
      const paper = join(dir, "paper");
      const read = () => JSON.parse(fs.readFileSync(paper, "utf8"));
      fs.writeFileSync(paper, JSON.stringify({ version: 1, title: "Original" }));
      const decision = join(dir, "decision");
      const scenario = (value) => fs.writeFileSync(join(dir, "scenario"), value);
      let client;
      async function start(mode) {
        client = new Client({ name: "test", version: "1" });
        await client.connect(
          new StdioClientTransport({
            command: process.execPath,
            cwd: dirname(import.meta.dirname),
            args: ["--import", "./test/gate-tty.mjs", "test/gate-host.mjs", dir, mode],
            env: { ...getDefaultEnvironment(), TEST_APPROVAL: decision },
          }),
        );
      }
      await start("initial");
      try {
        const scope = { contract: 1, connection: "SERVERID", library: "users/0" };
        const call = async (name, args) => {
          const result = await client.callTool({ name, arguments: { ...scope, ...args } });
          assert.doesNotMatch(JSON.stringify(result), /X{32}/);
          return JSON.parse(result.content[0].text);
        };
        const preview = (title) =>
          call("library_preview", {
            action: { kind: "title", title },
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          });
        const apply = async (title, allow) => {
          const { digest } = await preview(title);
          assert.ok(digest);
          fs.writeFileSync(decision, allow ? "y\n" : "deny\n");
          return call("library_apply", { digest });
        };
        scenario("accept");
        assert.ok((await apply("Unapproved", false)).error);
        scenario("deny");
        assert.ok((await apply("Denied", true)).error);
        assert.deepEqual(read(), { version: 1, title: "Original" });
        scenario("conflict");
        assert.ok((await apply("Stale", true)).error);
        assert.equal(read().title, "Independent edit");
        scenario("accept");
        const outcome = await apply("Approved", true);
        assert.equal(outcome.status, "verified");
        assert.ok((await call("library_apply", { digest: outcome.digest })).error);
        assert.deepEqual(read(), { version: 3, title: "Approved" });
        scenario(failure);
        assert.ok((await apply("Uncertain", true)).error);
        await client.close();
        await start("restart");
        assert.ok((await preview("Repeat")).error);
        assert.deepEqual(read(), { version: 4, title: failure === "lost" ? "Uncertain" : "Other" });
        for (const name of fs.readdirSync(dir))
          assert.doesNotMatch(fs.readFileSync(join(dir, name), "utf8"), /X{32}/);
      } finally {
        await client.close();
      }
    },
  );
