# Article import and repair

These actions add a journal article or preprint and correct the fields of an existing record. Supply one action in `library_preview`, review the full change, then approve it through a separate `library_apply` as described in [gate.md](gate.md).

`evidence` is a short note on where the values came from, such as the publisher's record. It is shown to you in the review. It is not stored in Zotero, and the server does not check it.

```json
{"kind":"import_article","fields":{"title":"Synthetic paper","DOI":"10.1234/example","date":"2025"},"evidence":"Synthetic publisher fixture A, version 2"}
```

Before creating a journal article or preprint, the server checks every top-level item in the configured library that is not in the trash for duplicates. It reads the items in pages of 100 under a single library version and verifies the counts and keys. The preview returns only the item count, version and a fingerprint of the scan alongside the proposed change. The server repeats the scan before writing. A selection, collection or search cannot stand in for it.

Creation is refused when an existing item has the same normalized title, a matching DOI (including a DOI field, a DOI line in Extra, or a DOI resolver link), or a matching URL ignoring its fragment. Resolve possible duplicates and preprint and published versions yourself. There is no automatic merge. The check cannot recognize alternative spellings, or a different title for the same work without a matching DOI or URL. It compares `title` and the native title field of a case (`caseName`), statute (`nameOfAct`) or email (`subject`). The scan and the import stop if a top-level bibliographic record lacks a usable title or its two title fields disagree after normalization. An incomplete or over-budget scan also stops the import. A refusal does not mean the library is free of duplicates.

```json
{"kind":"repair_article","id":"ABCD2345","revision":12,"fields":{"pages":"14-29"},"evidence":"Synthetic journal issue A, pages confirmed"}
```

A repair needs the current item key and revision of any top-level bibliographic item in the configured library. The accepted `fields` keys are `title`, `DOI`, `creators`, `abstractNote`, `url`, `date`, `publicationTitle`, `volume`, `issue`, `pages`, `repository` and `archiveID`. The item type determines which apply. Submit nonempty trimmed strings, a bare DOI if provided and a title on creation. The server sends a partial PATCH of the changed fields only, then verifies both the result and that unrelated metadata is preserved. A lost response or mismatch [blocks further changes](gate.md#interrupted-work) until you have checked the item. Never retry such a request automatically.

On any bibliographic type other than `journalArticle` or `preprint`, a repair takes only fields the server can show belong to that type. These are `title` (mapped to `caseName`, `nameOfAct` or `subject` for a case, statute or email), `abstractNote`, `url`, any other field above that the item's Zotero record already includes (Zotero's local API returns every schema field for a type even when empty), and creators whose role is `contributor` or a role the record already uses. Zotero rejects a field outside a type's schema only after you have approved the change, which would block the journal, so the server refuses such a request at preview. Fill in an unsupported field or creator role in Zotero itself. Import creates only journal articles and preprints.

A write session also has the read-only `library_inventory` tool. Supply contract 1, the connection, the configured library and the proposed fields, including a title. It runs the same scan and returns the candidate, the IDs and revisions of matching items, title, DOI and URL match indicators, the item count, library version, observation time and scan fingerprint. A match is a lead to review, and an empty list does not create anything. The server scans again when previewing and applying. Once an import is verified, an identical import is refused, even if the item's title is later edited in Zotero.

## Reviewed preprints and richer records

Set itemType on import_article to preprint or journalArticle. Without it the item is a journal article. Both support URL metadata (http or https without credentials, never fetched), DOI, ordered creators and abstractNote. Supply creatorType plus name for institutions or lastName and firstName for people. Preprints accept repository and archiveID in place of `publicationTitle`, `volume`, `issue` and `pages`. Repair preserves type. A matching normalized title, DOI including a DOI resolver link, or URL ignoring its fragment blocks the import until you have resolved it. No merge, external lookup or inferred publication.

An edit to title, DOI or URL scans other records for matches on the changed normalized identifiers only. Formatting alone can be corrected even for an existing same-title pair. A sibling sharing the old title or a stale DOI in Extra does not block a separate correction. Review any legacy conflicts in the original record. The edit leaves Extra untouched.

If changing the dedicated DOI or URL, correct a conflicting DOI resolver link in the same request. The retained and submitted values must agree. Creator roles follow the [item type schema](https://www.zotero.org/support/dev/web_api/v3/types_and_fields). The accepted roles are author, contributor, editor, reviewedAuthor and translator, which the local v3 itemTypeCreatorTypes endpoint reports for both types on Zotero 11. Submit composed Unicode (NFC) for single-line fields and abstracts. Normalize pasted metadata before requesting a preview and review the exact values.

The duplicate scan has the same 128 MiB metadata budget as [search](search.md#page-and-check-coverage). Exceeding it stops the operation. A refusal is not a clear inventory.
