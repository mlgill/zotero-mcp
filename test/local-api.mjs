// Only loaded by the test's --import. Never forward a request to a running desktop.
const library = { type: "user", id: 123, name: "Private fixture" };
const collection = "CLST2345";
const wrap = (item) => ({
  key: item.key,
  version: item.version,
  library,
  data: { itemType: "journalArticle", ...item, collections: [collection], extra: "Private fixture" },
});
const papers = [
  { key: "EFGH6789", version: 24, title: "Second paper", DOI: "10.1000/example" },
  { key: "ABCD2345", version: 23, title: "Paper" },
].map(wrap);
// Any bibliographic type belongs in a snapshot. A case keeps its title in caseName.
const shelf = [
  { key: "CASE2345", version: 26, itemType: "case", caseName: "Reed v. Vale" },
  { key: "BLOG2345", version: 25, itemType: "blogPost", title: "Field ledger" },
].map(wrap);
const loose = wrap({ key: "NOTE2345", version: 27, itemType: "note", note: "<p>Loose</p>" });

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const { origin, pathname, searchParams: params } = new URL(request.url);
  const headers = { "Zotero-Server-ID": "SERVERID", "Zotero-API-Version": "3" };
  if (origin !== "http://127.0.0.1:23119" || request.method !== "GET" || request.redirect !== "error")
    throw new Error("Unexpected network access");
  if (pathname === "/api/") return new Response("Zotero Local API", { headers });
  if (request.headers.get("Zotero-Server-ID") !== "SERVERID" || request.headers.get("Zotero-API-Version") !== "3")
    return new Response(null, { status: 412, headers });
  const path = "/api/users/0/";
  if (pathname === path + "collections/" + collection) {
    const data = { key: collection, version: 9, name: "Reading", parentCollection: false };
    return Response.json(
      { key: collection, version: 9, library, data },
      { headers: { ...headers, "Last-Modified-Version": "9" } },
    );
  }
  const query = params.get("q");
  const keys = params.get("itemKey")?.split(",");
  let rows;
  if (pathname === path + "collections/" + collection + "/items/top") rows = papers;
  else if (pathname === path + "items/top" && keys) rows = papers.filter((p) => keys.includes(p.key));
  else if (pathname === path + "items/top" && query && params.get("qmode") === "titleCreatorYear")
    rows = papers.filter((p) => p.data.title.toLowerCase().includes(query.toLowerCase()));
  else throw new Error("Unexpected local API route");
  if (query === "mixed") rows = [papers[0], { ...papers[1], library: { ...library, id: 456 } }];
  if (query === "ledger") rows = shelf;
  if (query === "loose") rows = [papers[0], loose];
  headers["Last-Modified-Version"] = "123";
  headers["Total-Results"] = String(rows.length);
  if (query === "partial") headers["Total-Results"] = "51";
  if (query === "switched") headers["Zotero-Server-ID"] = "DIFFERENT";
  return Response.json(rows, { headers });
};
