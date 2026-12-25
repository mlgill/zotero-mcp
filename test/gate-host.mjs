// An isolated SDK server and a synthetic library. No network or real authorization.
import fs from "node:fs";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { registerGate } from "../src/gate.mjs";

const directory = process.argv[2];
const paper = join(directory, "paper");
const behavior = () => fs.readFileSync(join(directory, "scenario"), "utf8");
const read = () => JSON.parse(fs.readFileSync(paper, "utf8"));
const server = new McpServer({ name: "fixture", version: "1" });
const operation = {
  kind: "title",
  schema: z.strictObject({ kind: z.literal("title"), title: z.string() }),
  prepare({ title }) {
    const before = read();
    return {
      path: "users/0/items/ABCD2345",
      target: "ABCD2345",
      method: "PATCH",
      version: before.version,
      before,
      body: { title },
    };
  },
  verify(plan) {
    const after = read();
    return after.title === plan.body.title && after.version > plan.version;
  },
};
registerGate({
  server,
  directory,
  scope:
    process.argv[3] === "restart"
      ? { provider: "zotero", library: "users/0", connection: "SERVERID", contract: 1 }
      : { contract: 1, provider: "zotero", connection: "SERVERID", library: "users/0" },
  operations: [operation],
  authorize(code) {
    if (behavior() === "deny") throw Error("local_http_403");
    if (behavior() === "conflict")
      fs.writeFileSync(paper, JSON.stringify({ version: 2, title: "Independent edit" }));
    fs.writeFileSync(process.env.TEST_APPROVAL, code + "\n");
    return "X".repeat(32);
  },
  dispatch(plan, grant) {
    if (grant !== "X".repeat(32) || read().version !== plan.version) throw Error("no grant or stale");
    fs.writeFileSync(
      paper,
      JSON.stringify({ version: plan.version + 1, title: behavior() === "partial" ? "Other" : plan.body.title }),
    );
    if (behavior() === "lost") throw Error(grant);
    return plan.target;
  },
});
await server.connect(new StdioServerTransport());
