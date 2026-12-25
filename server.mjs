import { registerSearch } from "./search.mjs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { registerAttachments } from "./attachments.mjs";
import { registerGate } from "./gate.mjs";
import { bibliographic, imports, itemKey as key, nativeTitle, registerInventory } from "./imports.mjs";
import { organization } from "./organization.mjs";
const [flag, connection, ...extra] = process.argv.slice(2);
const library = extra[0] === "--library" ? extra.splice(0, 2)[1] : "users/0";
const group = /^groups\/([1-9]\d*)$/.exec(library);
const agent = extra.length === 6 && extra[4] === "--agent-writes" && Boolean(extra[5]);
const papers = (extra.length === 4 || agent) && extra[3] === "--papers";
const selected = extra.length === 6 && extra[3] === "--selection" && /^[0-9a-f]{64}$/.test(extra[5]);
const review = extra.length === 2 && extra[0] === "--review-writes" && Boolean(extra[1]);
if (
  flag !== "--local-read" ||
  (library !== "users/0" && !(group && Number.isSafeInteger(Number(group[1])))) ||
  !connection ||
  !/^[A-Za-z0-9_-]{1,128}$/.test(connection) ||
  (!review &&
    extra.length &&
    ((!selected && !papers && extra.length !== 3) ||
      extra[0] !== "--pdf-root" ||
      !extra[1] ||
      !/^[1-9][0-9]{0,8}$/.test(extra[2]) ||
      Number(extra[2]) > 536870912))
) {
  console.error(
    "Expected --local-read SERVER_ID [--library users/0|groups/ID] [--pdf-root DIR MAX_BYTES [--papers [--agent-writes JOURNAL] | --selection FILE SHA256] | --review-writes JOURNAL]",
  );
  process.exit(1);
}

const scope = { contract: 1, provider: "zotero", connection, library };
const selection = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("records"), ids: z.array(key).min(1).max(50) }),
  z.strictObject({ kind: z.literal("collection"), id: key }),
  z.strictObject({ kind: z.literal("search"), query: z.string().min(1).max(200).regex(/\S/) }),
]);

class Refusal extends Error {}
function requireState(ok, reason) {
  if (!ok) throw new Refusal(reason);
}

async function request(path, method, payload, grant, version) {
  requireState(
    !process.env.NODE_USE_ENV_PROXY &&
      ![...process.execArgv, process.env.NODE_OPTIONS].some((option) => option?.includes("--use-env-proxy")),
    "proxy_configuration_unsupported",
  );
  const response = await fetch("http://127.0.0.1:23119/api/" + path, {
    method,
    body: payload === undefined ? undefined : JSON.stringify(payload),
    redirect: "error",
    credentials: "omit",
    headers: {
      "Zotero-API-Version": "3",
      "Zotero-Server-ID": connection,
      ...(method === "GET" ? {} : { "Content-Type": "application/json" }),
      ...(grant ? { "Zotero-API-Key": grant, "If-Unmodified-Since-Version": String(version) } : {}),
    },
  });
  const h = response.headers;
  requireState(
    h.get("Zotero-API-Version") === "3" && h.get("Zotero-Server-ID") === connection,
    "wrong_server_or_api",
  );
  requireState(response.status === (method === "PATCH" ? 204 : 200), "local_http_" + response.status);
  return response;
}

async function authorize(code) {
  const response = await request("local/authorize", "POST", {
    appName: `Zotero MCP ${code} reviewed change`,
  });
  const grant = await response.json();
  if (grant.remember === true) throw Error("remembered_grant");
  requireState(
    grant.remember === false && typeof grant.key === "string" && /^[A-Za-z0-9]{32}$/.test(grant.key),
    "single_use_grant_required",
  );
  return grant.key;
}

async function dispatch({ path, method, version, body }, grant) {
  const response = await request(path, method, body, grant, version);
  if (method === "PATCH") return path.split("/").at(-1);
  const result = await response.json();
  requireState(
    Object.keys(result.failed).length === 0 &&
      Object.keys(result.unchanged).length === 0 &&
      Object.keys(result.successful).length === 1 &&
      Object.hasOwn(result.successful, "0"),
    "partial_result",
  );
  return result.successful[0].key;
}

async function get(path, plain = false) {
  const response = await request(path, "GET");
  const h = response.headers;
  if (path === "") {
    await response.body?.cancel();
    return;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    requireState(size <= 4 * 1024 * 1024, "response_too_large");
    chunks.push(chunk);
  }
  if (plain) return Buffer.concat(chunks).toString();
  const version = h.get("Last-Modified-Version");
  requireState(/^\d+$/.test(version) && Number.isSafeInteger(Number(version)), "missing_version");
  return {
    bytes: size,
    version: Number(version),
    total: h.get("Total-Results"),
    value: JSON.parse(Buffer.concat(chunks).toString()),
  };
}

function verifyObject(row) {
  requireState(
    (group ? row.library?.type === "group" && row.library.id === Number(group[1]) : row.library?.type === "user") &&
      Number.isSafeInteger(row.library.id) &&
      row.library.id >= 0 &&
      key.safeParse(row.key).success &&
      row.key === row.data?.key &&
      row.version === row.data.version &&
      Number.isSafeInteger(row.version) &&
      row.version >= 0 &&
      !row.data.deleted,
    "invalid_identity",
  );
}

async function read(selector) {
  const params = new URLSearchParams({ limit: "51", start: "0" });
  const accounts = new Set();
  let collectionVersion = null;
  let base = library + "/";
  if (selector.kind === "records") {
    requireState(new Set(selector.ids).size === selector.ids.length, "duplicate_key");
    params.set("itemKey", selector.ids.join(","));
  } else if (selector.kind === "collection") {
    base += "collections/" + selector.id + "/";
    const collection = await get(base.slice(0, -1));
    verifyObject(collection.value);
    accounts.add(collection.value.library.id);
    collectionVersion = collection.version;
    requireState(
      collection.value.key === selector.id && collection.version === collection.value.version,
      "wrong_collection",
    );
  } else {
    params.set("q", selector.query);
    params.set("qmode", "titleCreatorYear");
  }
  const { value, version, total } = await get(base + "items/top?" + params);
  requireState(
    Array.isArray(value) && value.length <= 50 && total === String(value.length),
    "incomplete_or_over_limit",
  );
  const byId = new Map();
  for (const row of value) {
    verifyObject(row);
    accounts.add(row.library.id);
    const data = row.data;
    requireState(row.version <= version, "invalid_revision");
    const title = nativeTitle(data);
    requireState(
      !byId.has(row.key) &&
        !data.parentItem &&
        bibliographic(data) &&
        typeof title === "string" &&
        title.trim(),
      "unsupported_or_duplicate_record",
    );
    if (selector.kind === "collection") {
      requireState(
        Array.isArray(data.collections) && data.collections.includes(selector.id),
        "wrong_membership",
      );
    }
    requireState(data.DOI == null || typeof data.DOI === "string", "invalid_doi_field");
    byId.set(row.key, {
      id: row.key,
      revision: row.version,
      title,
      doi: data.DOI?.trim() || null,
    });
  }
  const ids = selector.kind === "records" ? selector.ids : [...byId.keys()].sort();
  requireState(ids.length === byId.size && ids.every((id) => byId.has(id)), "selection_mismatch");
  requireState(
    accounts.size <= 1 && (collectionVersion === null || collectionVersion <= version),
    "inconsistent_library",
  );
  return {
    account: [...accounts][0],
    collectionVersion,
    result: { libraryVersion: version, records: ids.map((id) => byId.get(id)) },
  };
}

let enabled = review;
const server = new McpServer({ name: "zotero-mcp", version: "0.1.0" });
function tool(name, description, inputSchema, run) {
  server.registerTool(
    name,
    { description, inputSchema, annotations: { readOnlyHint: true, openWorldHint: false } },
    async (input) => {
      try {
        await get("");
        return { content: [{ type: "text", text: JSON.stringify(await run(input)) }] };
      } catch (err) {
        const error = err instanceof Refusal ? err.message : "unavailable_or_invalid_response";
        return { isError: true, content: [{ type: "text", text: JSON.stringify({ error }) }] };
      }
    },
  );
}
tool(
  "library_capabilities",
  "Probe the configured local library and report contract v1 support.",
  z.strictObject({}),
  async () => {
    if (group) requireState((await get(library)).value.id === Number(group[1]), "invalid_identity");
    return { ...scope, operations: ["records", "collection", "search"], writes: enabled };
  },
);
tool(
  "library_snapshot",
  "Read 1–50 ordered keys, a direct collection or a title/creator/year search. No UI selection or file access.",
  z.strictObject({
    contract: z.literal(1),
    connection: z.literal(connection),
    library: z.literal(scope.library),
    selector: selection,
  }),
  async ({ selector }) => {
    const first = await read(selector);
    const second = await read(selector);
    requireState(JSON.stringify(first) === JSON.stringify(second), "library_changed");
    return { ...scope, selector, observedAt: new Date().toISOString(), complete: true, ...second.result };
  },
);
const ctx = { items: library + "/items", collections: library + "/collections", get, verifyObject, requireState, connection, maxBytes: Number(extra[2]) };
function offerChanges(directory, operations, native) {
  registerGate({ server, scope, directory, authorize, dispatch, operations, ctx, native });
  registerInventory({ tool, scope, ctx });
  enabled = true;
}
if (review) offerChanges(extra[1], [...imports, ...organization]);
else if (extra.length)
  ctx.readPdf = registerAttachments({
    tool,
    scope,
    key,
    get,
    verifyObject,
    requireState,
    papers,
    root: extra[1],
    maxBytes: Number(extra[2]),
    selectionDigest: selected ? extra[5] : null,
    selectionPath: selected ? extra[4] : null,
  });
if (papers) registerSearch({ tool, scope, get, verifyObject, requireState });
if (agent) {
  const native = await import("./native.mjs");
  const { intake } = await import("./intake.mjs");
  // Client name can only reduce capability. It can never authorize an action.
  let initialized = false;
  server.server.oninitialized = () => {
    if (initialized) return;
    initialized = true;
    const name = server.server.getClientVersion()?.name;
    if (!name || ["literature-scout", "foreground"].includes(name)) return;
    try {
      offerChanges(extra[5], [...imports, ...organization, intake], native);
    } catch {
      // A bad journal must not take down the installed paper reader.
      console.error("Attended changes unavailable. Check the protected journal directory.");
    }
  };
}
await server.connect(new StdioServerTransport());
