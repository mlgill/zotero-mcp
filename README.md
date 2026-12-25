# Local MCP server for Zotero

Connect an AI research assistant to the Zotero library on your own computer through the Model Context Protocol (MCP). The assistant can list and search your papers, read their metadata, notes, PDF pages and annotations, and propose changes that you approve before anything is written.

![A purple owl reading a book](docs/workflow.svg)

[Install](#install) · [Connect Zotero](docs/desktop.md) · [What you can do](#what-you-can-do)

## Install

Use Node.js 22.18 or later. Requires Zotero installed and running on the same computer as the MCP server.

### npm package (pending publication)

Once the package is published, install it with:

```sh
npm install --global @mlgill/zotero-mcp
```

[Connect Zotero](docs/desktop.md) and set your assistant’s launch command to `zotero-mcp`.

### From source

To use the server now or work on it locally:

```sh
git clone https://github.com/mlgill/zotero-mcp.git
cd zotero-mcp
npm ci --ignore-scripts
```

[Connect Zotero](docs/desktop.md) using `node` and the absolute path to `server.mjs`. To run the offline tests, install Poppler (`pdfinfo` and `pdftotext`) and run `npm test`. The tests use synthetic data and a real MCP client over stdio.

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

Zotero’s [local API](https://www.zotero.org/support/dev/web_api/v3/local_api) accepts reads without authentication. Forwarding Zotero’s port 23119 could expose your library to other computers. Tool results go to the assistant you connect, including any remote model service it uses.

## Limitations

Library reads and writes go through Zotero's local API, with direct reads of stored PDF files only when enabled. The server does not open Zotero's SQLite database, use the zotero.org web API, or see what is selected in the Zotero window. No MCP tool deletes items, tags or collections. The assistant handles screening, ranking and synthesis.

Use Zotero 10 or later. The server connects to your personal library by default. Choose a group with [the library setting](docs/desktop.md#choose-a-library).

Desktop use has been tested only on macOS with a personal library. Group access has been tested only with simulated responses. Reading stored PDFs is implemented for macOS and Linux. Terminal approval requires `/dev/tty` and `/usr/bin/python3`. Dialog approval, PDF uploads and the optional [foreground writer](docs/gate.md#foreground-host-modules) run only on macOS (macOS 14 or later for dialogs).

## Zotero’s own MCP server

Zotero has [proposed a native MCP server](https://github.com/zotero/zotero/pull/6111) that is not yet available in a production release. This implementation bridges that gap and will continue to be maintained while it provides features the native implementation lacks.

## License and attribution

The original code, documentation and artwork (`docs/workflow.svg`) in `@mlgill/zotero-mcp` are source-available under [Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International](LICENSE) ([CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)).

[Third-party materials](THIRD_PARTY.md) retain their own licenses. See the [API design notes](docs/api.md) for Zotero Local API references. This project is independent of the Zotero team.
