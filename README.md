# Local MCP server for Zotero

Connect an AI research assistant to the Zotero library on your own computer through the Model Context Protocol (MCP). The assistant can list and search your papers, read their metadata, notes, PDF pages and annotations, and propose changes that you approve before anything is written. It returns a complete answer or an error, never a silently shortened list.

![A purple owl reading a book](docs/workflow.svg)

[Try it offline](#try-it-offline) · [Connect Zotero](docs/desktop.md) · [Contract v1](contract.md) · [Contribute](CONTRIBUTING.md)

## Try it offline

From a checkout with **Node.js 22.18 or later** and Poppler (`pdfinfo` and `pdftotext`), run these commands. Installation downloads the locked npm packages. Tests use synthetic responses and a real MCP client over standard input and output.

```sh
npm ci --ignore-scripts
npm test
```

No account or running desktop is needed. Look for the case that returns records in order and rejects partial or switched libraries. The suite also checks what happens when a write may have succeeded but its reply was lost.

## What you can do

| Task | Interface | What comes back |
| --- | --- | --- |
| List chosen papers | `library_capabilities`, `library_snapshot` | Up to 50 records by key, collection or title, creator and year search. Each has its title, DOI and current revision. |
| Filter papers | [Search and catalog](search.md) | Combine filters on fields, tags, collections, notes and Zotero's existing full-text index. Count tags and list possible duplicates. |
| Read a paper | [Current paper tools](attachments.md#current-papers) | Browse collections and papers, read metadata and notes, read PDF text page by page, and list Zotero annotations and highlights embedded in the PDF. |
| Identify a stored PDF | [Attachment mode](attachments.md) | The SHA-256, size and indexing status of a stored PDF, without its contents. |
| Check for duplicate articles | [Library inventory](imports.md) | Title, DOI and URL matches for a paper you are about to add, checked against the whole library. |
| Make a change | [Preview and apply](gate.md) | Add a journal article or preprint. On any existing top-level bibliographic item, correct supported fields, add a tag or child note, and add it to or remove it from a collection. Create a collection. With macOS dialog approval, attach a PDF you pick. You approve each change, and the server reads it back from Zotero to confirm it. |

Each row is switched on by a launch option described in the [setup guide](docs/desktop.md). The plain launch gives the first row only.

Turning on Zotero's local API lets any program on your computer read your library, so keep it on this machine and never forward its port. Tool results go to the assistant you connect. If that assistant runs on a remote service, the papers and notes it reads leave your computer, so connect only one you would trust with them.

## Where it fits

[Connect Zotero](docs/desktop.md) covers desktop setup with a worked request. The server talks only through Zotero's local API. It does not open Zotero's database file, use the zotero.org web API, or see what is selected in the Zotero window. No MCP tool deletes items, tags or collections. The only deletion code is a separate self-test module (`canary.mjs`) that removes only the temporary records it created. Screening, ranking and synthesis are left to the assistant.

**Limitations.** Requires Zotero installed and running on the same computer as the MCP server. Desktop use tested only on Mac. My Library only. Every write needs your approval at the computer. Dialog approval, attaching a PDF and the foreground writer require macOS.

## License and attribution

This repository is private.

The original code, documentation and artwork (`docs/workflow.svg`) in `@mlgill/zotero-mcp` are source-available under [Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International](LICENSE) ([CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)). Sharing requires attribution, noncommercial use and share-alike for adaptations. The noncommercial restriction rules out [OSI open source](https://opensource.org/osd).

[Third-party materials](THIRD_PARTY.md) retain their own terms. The project license does not cover third-party code or documentation, trademarks, or library or research content. See the [API design references](api.md). This project is independent of the Zotero team.
