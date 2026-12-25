# Local MCP server for Zotero

Connect an AI research assistant to the Zotero library on your own computer through the Model Context Protocol (MCP). The assistant can list and search your papers, read their metadata, notes, PDF pages and annotations, and propose changes that you approve before anything is written.

![A purple owl reading a book](docs/workflow.svg)

[Connect Zotero](docs/desktop.md) · [Try it offline](#try-it-offline) · [Contract v1](docs/contract.md)

## Try it offline

The server runs from a [source checkout](https://github.com/mlgill/zotero-mcp). With **Node.js 22.18 or later** and Poppler (`pdfinfo` and `pdftotext`), run these commands. Installation downloads the locked npm packages. Tests use synthetic responses and a real MCP client over standard input and output.

```sh
npm ci --ignore-scripts
npm test
```

The tests run without a Zotero account or desktop app. Look for the case that returns records in order and rejects partial or switched libraries, and the case where a write may have succeeded but its reply was lost.

## What you can do

| Task | Interface | Details |
| --- | --- | --- |
| List chosen papers | `library_capabilities`, `library_snapshot` | Up to 50 records by key, by collection, or by title, creator and year search. Each has its title, DOI and current revision. |
| Filter papers | [Search and catalog](docs/search.md) | Combine filters on fields, tags, collections, notes and Zotero's existing full-text index. Count tags and list possible duplicates. |
| Read a paper | [Current paper tools](docs/attachments.md#current-papers) | Browse collections and papers, read metadata and notes, read PDF text page by page, and list Zotero annotations and highlights embedded in the PDF. |
| Identify a stored PDF | [Attachment mode](docs/attachments.md) | The SHA-256, size and indexing status of a stored PDF, without its contents. |
| Check for duplicate articles | [Library inventory](docs/imports.md) | Title, DOI and URL matches for a paper you are about to add, checked against the whole library. |
| Make a change | [Preview and apply](docs/gate.md) | Add a journal article or preprint. On any existing top-level bibliographic item, correct supported fields, add a tag or child note, and add it to or remove it from a collection. Create a collection. With dialog approval, attach a PDF you pick. You approve each change, and the server reads it back from Zotero to confirm it. |

The [basic setup](docs/desktop.md) enables the first row (metadata only). Add `--papers` with your PDF folder in that guide to browse, search and read papers, or follow [Preview and apply](docs/gate.md) to check for duplicates and propose changes.

Turning on Zotero's local API lets any program on your computer read your library, so keep it on this machine and never forward its port. Tool results go to the assistant you connect. If that assistant runs on a remote service, the papers and notes it reads leave your computer, so connect only one you would trust with them.

## Limitations

The server talks only through Zotero's local API. It does not open Zotero's database file, use the zotero.org web API, or see what is selected in the Zotero window. No MCP tool deletes items, tags or collections. The assistant handles screening, ranking and synthesis.

Requires Zotero installed and running on the same computer as the MCP server. Use Zotero 10 or later. The server connects to your personal library by default. Choose a group with [the library setting](docs/desktop.md#choose-a-library).

Desktop use has been tested only on macOS with a personal library. Group access has been tested only with simulated responses. Reading stored PDFs is implemented for macOS and Linux. Dialog approval, PDF uploads and the optional [foreground writer](docs/gate.md#foreground-host-modules) run only on macOS.

## Zotero’s own MCP server

Zotero has [proposed a native MCP server](https://github.com/zotero/zotero/pull/6111). This independent bridge works through the existing local API and needs no native MCP support in Zotero.

## License and attribution

The original code, documentation and artwork (`docs/workflow.svg`) in `@mlgill/zotero-mcp` are source-available under [Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International](LICENSE) ([CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)). Sharing requires attribution, noncommercial use and share-alike for adaptations. The noncommercial restriction rules out [OSI open source](https://opensource.org/osd).

[Third-party materials](THIRD_PARTY.md) retain their own terms. The project license does not cover third-party code or documentation, trademarks, or library or research content. See the [API design references](docs/api.md). This project is independent of the Zotero team.
