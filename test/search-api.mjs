// Synthetic v3 API only. Never forward a request to the desktop.
const common = { itemType: "journalArticle", tags: [], collections: [], creators: [] };
const papers = Array.from({ length: 101 }, (_, i) => ({
  ...common,
  key: "P" + String(i).padStart(7, "0"),
  title: "Study " + i,
}));
Object.assign(papers[0], { DOI: "https://doi.org/10.1000/Example%28x%29", tags: [{ tag: "Bench" }] });
Object.assign(papers[100], {
  itemType: "preprint",
  title: "Study: 0",
  extra: "DOI: 10.1000/example(x)",
  creators: [{ name: "Lab Two" }],
  date: "May 2023",
  abstractNote: "Comparison",
  tags: [{ tag: "Bench" }],
  collections: ["ABCD2345"],
});
// Other bibliographic types are ordinary papers. A statute keeps its title in nameOfAct.
papers[50].itemType = "blogPost";
papers[51] = { ...common, key: papers[51].key, itemType: "statute", nameOfAct: "Study 51" };
const children = [
  { key: "NOTE2345", itemType: "note", parentItem: papers[100].key, note: "<p>Salt &amp; water</p><p>H<sub>2</sub>O</p>" },
  ...[0, 1, 100].map((i, j) => ({
    key: "FILE234" + j,
    itemType: "attachment",
    parentItem: papers[i].key,
    linkMode: "imported_file",
    contentType: "application/pdf",
  })),
];
const response = (data) => ({
  key: data.key,
  version: 3,
  library: { type: "user", id: 1 },
  data: { ...data, version: 3 },
});
globalThis.fetch = async (url, init) => {
  const { pathname, searchParams } = new URL(url);
  const headers = { "Zotero-Server-ID": "SERVERID", "Zotero-API-Version": "3", "Last-Modified-Version": "42" };
  if (init.method !== "GET" || init.headers["Zotero-Server-ID"] !== "SERVERID") throw Error("bad request");
  if (pathname === "/api/") return new Response("", { headers });
  if (pathname.endsWith("/fulltext")) {
    if (pathname.endsWith("FILE2341/fulltext")) return new Response(null, { headers, status: 404 });
    const partial = pathname.endsWith("FILE2340/fulltext");
    return Response.json(
      { content: "Natural\nselection", indexedPages: partial ? 1 : 2, totalPages: 2 },
      { headers: { ...headers, "Last-Modified-Version": "1" } },
    );
  }
  if (!/^\/api\/users\/0\/items(\/top)?$/.test(pathname)) throw Error("unexpected route");
  const rows = pathname.endsWith("/top") ? papers : [...papers, ...children];
  const start = Number(searchParams.get("start")),
    limit = Number(searchParams.get("limit"));
  return Response.json(rows.slice(start, start + limit).map(response), {
    headers: { ...headers, "Total-Results": String(rows.length) },
  });
};
