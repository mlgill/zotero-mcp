# Tags, notes and collection membership

Each change is one action, previewed and approved on its own as described in [gate.md](gate.md). Actions on a paper need its current item key and revision. The revision changes with every successful edit, so read it again before the next one. These actions work on any top-level bibliographic item in the configured library (not standalone notes, files or annotations). There are no batch actions and no saved searches, and nothing deletes a tag, collection or item.

```json
{"kind":"create_collection","name":"Review"}
{"kind":"membership","id":"PAPR2345","revision":12,"collection":"CLST2345","operation":"add"}
{"kind":"add_tag","id":"PAPR2345","revision":13,"tag":"Reviewed"}
{"kind":"add_note","id":"PAPR2345","revision":14,"text":"α < β\nNext step"}
```

Collection creation is top-level only and scans existing collections for same-name conflicts. Membership requires the exact collection key (not a saved search) and changes only that membership. Set `operation` to `remove` to take the paper out of that collection without deleting the paper. Adding a tag preserves existing automatic tags. Tags and memberships are replaced as whole lists. The server refuses malformed existing tags or memberships and any paper that has, or would have, more than 200 tags or collections. Notes are new child items with escaped plain text and LF line breaks, up to 4,000 characters. The server compares readback allowing only narrow HTML serialization differences. It refuses an identical generated note among the current children. The collection and children scans have the same count, version and page checks as [imports](imports.md).

When you ask for several changes in a row, each is applied and confirmed separately. If one stops on a conflict, an interruption or an uncertain response, the earlier ones stay in place. Check the collection, paper and its notes in Zotero before continuing, and do not resubmit or undo the whole series.
