// Disposable API fixture. Never connect to a desktop.
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
const file = process.env.TEST_LIBRARY;

let grant;
globalThis.fetch = async (url, init) => {
  const req = new Request(url, init);
  const { pathname, searchParams } = new URL(req.url);
  const db = JSON.parse(await readFile(file, "utf8"));
  const expected = db.group ? "/api/groups/" + db.group : "/api/users/0";
  const library = db.group ? { type: "group", id: db.group } : { type: "user", id: 0 };
  const row = (data) => ({ key: data.key, version: data.version, data, library: db.wrongLibrary ?? library });
  const headers = {
    "Zotero-API-Version": "3",
    "Zotero-Server-ID": "SERVERID",
    "Last-Modified-Version": String(db.version),
  };
  if (pathname === "/api/") return new Response("Nothing to see here.", { headers });
  if (pathname === "/api/local/authorize") {
    // The synthetic operator can answer only when the fake desktop shows the code.
    const { appName } = await req.json();
    const code = appName.match(/\b[0-9]{6}\b/)?.[0];
    if (!code) throw Error("Missing dialog code");
    await writeFile(process.env.TEST_APPROVAL, db.hiddenDialog ? "\n" : code + "\n");
    if (db.lostGrant) throw Error("lost response");
    grant = randomUUID().replaceAll("-", "");
    return Response.json({ key: grant, remember: db.always === true }, { headers });
  }
  if (db.group && pathname === expected) return Response.json({ id: db.group }, { headers });
  if (!pathname.startsWith(expected + "/")) throw Error("Wrong library");
  const [, group, id, sub] = /^\/(items|collections)(?:\/([^/]+))?(?:\/(children))?$/.exec(
    pathname.slice(expected.length),
  );
  const records = db[group];
  const item = records.find((r) => r.key === id);
  if (req.method === "GET") {
    if (id && id !== "top" && !sub)
      return Response.json(row(item), {
        headers: { ...headers, "Last-Modified-Version": String(item.version) },
      });
    const list = records.filter((r) => (sub ? r.parentItem === id : !r.parentItem));
    const start = Number(searchParams.get("start"));
    headers["Total-Results"] = String(list.length);
    return Response.json(list.slice(start, start + Number(searchParams.get("limit"))).map(row), { headers });
  }
  if (
    !grant ||
    req.headers.get("Zotero-API-Key") !== grant ||
    req.headers.get("If-Unmodified-Since-Version") !== String(id ? item.version : db.version)
  )
    return new Response(null, { status: 412, headers });
  grant = null;
  const body = await req.json();
  headers["Last-Modified-Version"] = String(++db.version);
  if (req.method === "POST" && !id && body.length === 1) {
    const key = "TEST" + db.version.toString().padStart(4, "2");
    const data = { ...body[0], key, version: db.version };
    if (["journalArticle", "preprint"].includes(data.itemType)) {
      data.tags = [];
      data.collections = [];
    }
    if (data.itemType === "note")
      data.note = '<div data-schema-version="9">' + data.note.replaceAll("<br>", "<br />") + "</div>";
    records.push(data);
    await writeFile(file, JSON.stringify(db));
    return Response.json(
      { success: { 0: key }, successful: { 0: row(data) }, unchanged: {}, failed: {} },
      { headers },
    );
  }
  if (req.method === "PATCH" && item && !body.itemType) {
    if (db.moveDuringPatch && body.collections) db.collections[1].parentCollection = db.collections[0].key;
    Object.assign(item, body, { version: db.version });
    await writeFile(file, JSON.stringify(db));
    return new Response(null, { status: 204, headers });
  }
  throw Error("Unexpected write");
};
