import { existsSync, renameSync } from "node:fs";
// Loaded by --import in the synthetic stdio test only. Nothing reaches a desktop.
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = process.argv[process.argv.indexOf("--pdf-root") + 1];
const row = (key, version, data) => ({
  key,
  version,
  library: { type: "user", id: 0 },
  data: { key, version, ...data },
});
// Any bibliographic type can hold a stored PDF.
const parent = row("PAPR2345", 2, {
  itemType: "presentation",
  title: "Synthetic",
  tags: [{ tag: "reading" }],
  collections: [],
});
const children = ["FILE2345", "HOST2345", "LINK2345"].map((key) =>
  row(key, 4, {
    itemType: "attachment",
    parentItem: parent.key,
    linkMode: key === "LINK2345" ? "linked_file" : "imported_file",
    contentType: "application/pdf",
  }),
);

globalThis.fetch = async (input, init) => {
  const { origin, pathname } = new URL(input);
  if (origin !== "http://127.0.0.1:23119" || init.method !== "GET" || init.redirect !== "error")
    throw Error("Unexpected request");
  const headers = { "Zotero-Server-ID": "SERVERID", "Zotero-API-Version": "3" };
  if (pathname === "/api/") return new Response("Zotero", { headers });
  const base = "/api/users/0/items/";
  if (pathname === "/api/users/0/items" && new URL(input).searchParams.get("itemType") === "annotation")
    return Response.json(
      [
        row("MARK2345", 5, {
          itemType: "annotation",
          annotationType: "highlight",
          annotationPosition: '{"pageIndex":1,"rects":[[1,1,9,9]]}',
          annotationText: "Exact",
          annotationComment: "review",
          parentItem: "FILE2345",
        }),
      ],
      { headers: { ...headers, "Last-Modified-Version": "6", "Total-Results": "1" } },
    );
  if (pathname === base + parent.key)
    return Response.json(parent, { headers: { ...headers, "Last-Modified-Version": "2" } });
  if (pathname === base + parent.key + "/children")
    return Response.json(children, {
      headers: { ...headers, "Last-Modified-Version": "6", "Total-Results": "3" },
    });
  if (pathname === base + "FILE2345/file/view/url")
    return new Response(pathToFileURL(join(root, "FILE2345", "private fixture.pdf")).href, { headers });
  if (pathname === base + "HOST2345/file/view/url" && existsSync(join(root, "HOST2345")))
    return new Response(pathToFileURL(join(root, "HOST2345", "private fixture.pdf")).href, { headers });
  if (pathname === base + "HOST2345/file/view/url")
    return new Response("file://remote.invalid/share/private%20fixture.pdf", { headers });
  if (pathname === base + "FILE2345/fulltext" && existsSync(join(root, "swap")))
    renameSync(join(root, "swap"), join(root, "FILE2345", "private fixture.pdf"));
  if (pathname === base + "FILE2345/fulltext" && existsSync(join(root, "other")))
    return new Response(null, { status: 404 });
  if (pathname === base + "FILE2345/fulltext")
    return Response.json(
      { content: "Confidential text", indexedPages: 1, totalPages: 3 },
      { headers: { ...headers, "Last-Modified-Version": "6" } },
    );
  return new Response(null, { status: 404, headers });
};
