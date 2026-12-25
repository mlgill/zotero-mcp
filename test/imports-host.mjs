import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";

export async function fixture(t, data) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "reviewed-")));
  const decision = join(dir, "decision"),
    library = join(dir, "library");
  const save = (db) => writeFile(library, JSON.stringify(db));
  await save(data);
  const client = new Client({ name: "fixture", version: "1" });
  t.after(async () => {
    await client.close();
    await rm(dir, { recursive: true, force: true });
  });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      cwd: dirname(import.meta.dirname),
      env: { ...getDefaultEnvironment(), TEST_APPROVAL: decision, TEST_LIBRARY: library },
      args: [
        "--import",
        "./test/gate-tty.mjs",
        "--import",
        "./test/imports-api.mjs",
        "server.mjs",
        "--local-read",
        "SERVERID",
        "--review-writes",
        dir,
      ],
    }),
  );
  async function call(name, fields, refuse) {
    const response = await client.callTool({
      name,
      arguments: { contract: 1, connection: "SERVERID", library: "users/0", ...fields },
    });
    assert.equal(response.isError === true, refuse, JSON.stringify(response.content));
    return JSON.parse(response.content[0].text);
  }
  const preview = (action, refuse = false) =>
    call("library_preview", { action, expiresAt: new Date(Date.now() + 60_000).toISOString() }, refuse);
  async function apply({ digest }, refuse = false) {
    await writeFile(decision, "y\n", { mode: 0o600 });
    return call("library_apply", { digest }, refuse);
  }
  return {
    inventory: (fields) => call("library_inventory", { fields }, false),
    save,
    load: async () => JSON.parse(await readFile(library, "utf8")),
    preview,
    apply,
  };
}
