# Find papers in the configured library

A server launched with [`--papers`](attachments.md#current-papers) has two read-only search tools. Both read the configured library over the [Zotero local API](https://www.zotero.org/support/dev/web_api/v3/local_api) and scan bibliographic items of every type that are not in the trash. A case, statute or email is matched and reported by its native title field. Standalone notes and files are outside this paper search. Supply the same contract, connection and library as in every other call.

## Search with filters

For example, call `library_search` with these synthetic arguments to find papers tagged Bench that mention salt in a child note and exclude a specific year.

```json
{
  "contract": 1, "connection": "SERVERID", "library": "users/0",
  "start": 0, "limit": 25, "match": "all",
  "filters": [
    { "field": "tag", "value": "Bench" },
    { "field": "note", "value": "salt" },
    { "field": "year", "value": "2019", "exclude": true }
  ]
}
```

Use `all` for AND or `any` for OR with 1–32 filters of up to 512 characters each. Negation applies to the individual filter. The MCP evaluates the filters locally, without creating a native saved search. Matching folds Unicode compatibility characters, case and whitespace except for direct collection keys.

| Field | Match |
| --- | --- |
| title, abstract, creator | Substring of a title, abstract or individual creator name |
| year | First four-digit year in the date |
| doi | Exact DOI after removing common prefixes, including DOI lines in Extra |
| tag, collection | Exact tag or direct collection key |
| note | Substring of child note text after stripping markup and decoding common entities |
| text | Substring of the [existing Zotero index](https://www.zotero.org/support/dev/web_api/v3/fulltext_content) for a stored child PDF |

A result names the paper, its revision and the conditions that matched. Positive note and text hits also identify matching children and revisions in `sources`. Different filters may match different children. An index hit is a lead. Check the original through `library_paper` and `library_pages` before citing a page. No OCR, linked-file reads, index writes or file downloads occur.

## Check tags and duplicate candidates

Call `library_catalog` with the same scope, start and limit. Replace `match` and `filters` with `kind` set to `tags` or `duplicates`. Tag counts use exact spelling and count each paper once per tag. Duplicate groups identify keys and revisions sharing a normalized DOI or a title after stripping markup, punctuation and spacing. A record without a usable title still participates in DOI matching, but makes duplicate coverage partial. In duplicate scans, `coverage.papers` includes those records counted in `coverage.unsupported`. The same pair can appear under both rules. Inspect editions, versions and author details before deciding. These groups suggest candidates only and cannot merge records or authorize an import.

## Page and check coverage

Start at zero with a limit of 1–100. Repeat the same request with `start` set to `next`, the returned `libraryVersion` and any `indexDigest`. Each call scans current data. Restart on drift and discard old pages. A null next cursor ends the known matches. Only the final page with complete coverage returns `complete: true`.

Inspect `coverage.status`. Partial results include known matches even when records without a usable title, counted in `coverage.unsupported`, or incomplete indexes could hide others. Text searches count PDFs separately from papers without a PDF. Unavailable means no usable index content across the searched papers. A partial or missing index cannot establish that a term is absent. A positive hit in indexed text does not establish that adjacent pages are indexed. Recheck before relying on a result because indexing can change independently of the library version.

With all conditions required, PDF coverage counts only papers satisfying the other conditions. The paper count still includes every paper with a usable title.

Metadata scans have a 128 MiB aggregate response budget per scan in addition to the 4 MiB per-response bound. This limits in-memory expansion of JSON and derived indexes without imposing a paper count cutoff. Full-text content is inspected one attachment at a time outside the metadata budget. Exceeding a budget stops the operation. A refusal does not mean there are no matches.
