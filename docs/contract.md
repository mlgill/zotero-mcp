# Library snapshot contract v1

Zotero MCP stdio tools return a single content[0].text JSON string on success, isError:true on any failure. In a read-only session, library_capabilities({}) reports the configured library. The default response is

```json
{
  "contract": 1,
  "provider": "zotero",
  "connection": "SERVERID",
  "library": "users/0",
  "operations": ["records", "collection", "search"],
  "writes": false
}
```

In the server, `writes` is `true` when write tools are enabled.

library_snapshot({contract:1,connection:"SERVERID",library:"users/0",selector}) where selector is exactly {kind:"records",ids:["ABCD2345"]} unique 1..50 OR {kind:"collection",id:"ABCD2345"} direct top level membership OR {kind:"search",query:"text"} titleCreatorYear. Do not use a search query to select a fixed set of items for a summary or report. Keys match /^[A-Z0-9]{8}$/, and connection is a nonempty ASCII alphanumeric, hyphen or underscore string of 1..128 characters. Responds exactly

```json
{
  "contract": 1,
  "provider": "zotero",
  "connection": "SERVERID",
  "library": "users/0",
  "selector": { "kind": "records", "ids": ["ABCD2345"] },
  "observedAt": "2026-12-23T12:00:00.000Z",
  "libraryVersion": 123,
  "complete": true,
  "records": [{ "id": "ABCD2345", "revision": 23, "title": "Paper", "doi": null }]
}
```

Nonnegative safe integer versions. Title required nonempty string. DOI null or nonempty string. Max 50. Empty collection valid. Responses omit filenames and login names. The host must bind the requested provider, connection, library and selector independently before taking the snapshot, never deriving them from the result. Do not treat a search result as the complete contents of the library. Failure isError:true with text JSON {error:"reason"}.

The connection is the operator-pinned local server ID. The library is `users/0` or `groups/<numeric group ID>`. Use the same value in every call. The example uses the default. Item identity is (provider, connection, library, id). Revisions describe observations within that namespace only. Input protocol and schema errors also stop the caller. Require a matching capability response before use and reject unknown contract versions.

Both reads must agree on the library revision and projected rows. Exact keys follow input order. Collection and search results use ascending item key. Coverage means the complete direct nontrashed top-level result for that selector, never complete holdings. There is no recursive expansion or silent sampling. Non-bibliographic entries, missing titles, mismatched counts or identities, over 50 results or over 4 MiB per data response fail the operation. Search is title/creator/year only. Narrow broad requests explicitly. Do not reinterpret a search as a list.

Bind a request to an explicit connection and selection before calling. Pass original tool results directly through the trusted host. For `unavailable_or_invalid_response`, check that Zotero is running and the local API responds. Reject any errors including local_http_403 (check local permission), wrong_server_or_api or local_http_412 (recheck identity), library_changed (discard snapshot), incomplete_or_over_limit and selection_mismatch (review scope). Do not retry with different permissions, servers or selectors. No result authorizes further access.

A snapshot accepts every top-level bibliographic item type. A case, statute or email reports its native title field (caseName, nameOfAct or subject) as title. A standalone note, file or annotation among the results fails the operation. Write actions on an existing item accept any top-level bibliographic item type (never standalone notes, files or annotations). For a case, statute or email, `repair_article` maps `title` to its native title field (`caseName`, `nameOfAct` or `subject`). Account IDs (including 0 for unsynced profiles) and collection revisions are checked internally and omitted from the result.
