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

`writes` is `true` in a session that offers the change tools.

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

Versions are nonnegative safe integers. `title` is a required nonempty string; `doi` is `null` or a nonempty string. Maximum 50 records; an empty collection is valid. Responses omit filenames and login names. Failure returns `isError: true` with JSON `{"error":"reason"}`.

`connection` is the operator-pinned local server ID, and `library` is `users/0` or `groups/<numeric group ID>`. Use the same values in every call. Item identity is `(provider, connection, library, id)`, and revisions apply within that namespace only. Require a matching `library_capabilities` response before use, reject unknown contract versions, and stop on protocol or schema errors.

Both internal reads must agree on the library revision and projected rows. `records` preserves input key order; `collection` and `search` sort by ascending item key. `complete: true` covers only the direct nontrashed top-level items matching that selector, never the full library, with no recursive expansion or silent sampling. Non-bibliographic entries, missing titles, mismatched counts or identities, more than 50 results, or responses over 4 MiB fail the operation. `search` uses `titleCreatorYear` only; narrow broad queries explicitly instead of treating a search as a fixed list.

The host must bind `provider`, `connection`, `library` and `selector` before calling rather than deriving them from a result, and pass tool results directly through the trusted host. For `unavailable_or_invalid_response`, check that Zotero is running and the local API responds. Reject errors including `local_http_403` (local API disabled), `wrong_server_or_api` or `local_http_412` (recheck identity), `library_changed` (discard snapshot), and `incomplete_or_over_limit` or `selection_mismatch` (review scope). Do not retry with different permissions, servers or selectors; no result authorizes further access.

A snapshot accepts every top-level bibliographic item type. A case, statute or email reports its native title field (caseName, nameOfAct or subject) as title. A standalone note, file or annotation among the results fails the operation. Write actions on an existing item accept any top-level bibliographic item type (never standalone notes, files or annotations). For a case, statute or email, `repair_article` maps `title` to its native title field (`caseName`, `nameOfAct` or `subject`). Account IDs (including 0 for unsynced profiles) and collection revisions are checked internally and omitted from the result.
