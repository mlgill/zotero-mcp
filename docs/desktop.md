# Connect Zotero Desktop

This server works only with [Zotero 10 or later](https://www.zotero.org/support/installation) installed and running locally; desktop use has been tested only on Mac. You also need Node.js 22.18 or later and an MCP host, which is the assistant application that will launch this server. Run Zotero, Node and the host as the same user on the same computer. The server reads My Library in the Zotero that is running, whether or not it syncs. Group libraries are not available.

## 1. Turn on the local API

In Zotero, open Settings → Advanced and tick **Allow other applications on this computer to communicate with Zotero**. From then on any program running on this computer can read your library without signing in. Keep it on this machine. Do not forward port 23119 or put a proxy in front of it.

Check that Zotero answers.

```sh
curl --noproxy '*' -sS -D - -o /dev/null http://127.0.0.1:23119/api/
```

The headers should include `Zotero-API-Version: 3` and a `Zotero-Server-ID`. Copy the ID for the next step. It names this Zotero database, and the server refuses every request if it finds a different one on the port. It prevents mix-ups between profiles. It is not a password. A 403 means the setting above is off. A missing ID means Zotero is too old.

## 2. Add the server to your MCP host

Configure the host to launch the server as a subprocess over [MCP stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). Hosts keep this setting in different places, but the launch looks like this. Replace the path and the ID.

```json
{
  "command": "node",
  "args": ["/absolute/path/to/server.mjs", "--local-read", "SERVERID"]
}
```

This launch offers metadata only, through `library_capabilities` and `library_snapshot`. To let the assistant also browse and search the library and read notes, PDF text and annotations, add your Zotero storage folder, a size limit per PDF in bytes and `--papers`.

```json
{
  "command": "node",
  "args": [
    "/absolute/path/to/server.mjs", "--local-read", "SERVERID",
    "--pdf-root", "/Users/you/Zotero/storage", "536870912", "--papers"
  ]
}
```

The storage folder is `storage` inside your Zotero data directory, `~/Zotero` by default. Write the path out in full. 536870912 bytes (512 MiB) is the largest limit accepted. Reading PDF text needs Poppler. See [stored PDFs](../attachments.md) for where the folder may live and what each tool returns.

The host starts the server and talks to it. If you run the command yourself, it only waits for protocol input.

## 3. Try a request

Ask the assistant to call `library_capabilities` with `{}`. It should report contract 1, provider `zotero`, your server ID, library `users/0` (My Library) and `writes: false`. Then call `library_snapshot` for one or two papers by their eight-character item keys. These arguments are **synthetic**. Replace the ID and keys with your own.

```json
{
  "contract": 1,
  "connection": "SERVERID",
  "library": "users/0",
  "selector": {"kind": "records", "ids": ["PAPR2345", "PAPR2346"]}
}
```

Expect two records in that order. For a collection, replace the selector with `{"kind":"collection","id":"CLST2345"}`. Only papers directly in that collection count, not those in its subcollections. For a quick title, creator and year search use `{"kind":"search","query":"optics"}`. The server cannot see what is selected in the Zotero window, so give it keys or a collection.

A snapshot fails instead of returning part of an answer. More than 50 matches, a standalone note or file among them, or an edit in Zotero during the read each return an error. In `--papers` mode, `library_browse` and `library_search` page through larger results and return the keys you need.

Each tool returns one JSON text result, or `isError: true` with a short reason. [Contract v1](../contract.md) defines the exact keys, limits and error names.

## 4. Go further

- [Find papers](../search.md) with combined filters, tag counts and duplicate candidates.
- [Read PDFs and annotations](../attachments.md#current-papers) page by page.
- [Make changes](../gate.md). See [article edits](../imports.md) and [organization](../organization.md) for what can be changed. Both [macOS dialog approval](../gate.md#macos-dialog-approval) and [separate terminal mode](../gate.md#separate-terminal-mode) launch from this checkout.

Every change is previewed, approved by you and confirmed in Zotero's own permission dialog. Choose **Allow** there, never **Always Allow**. Always Allow creates a standing key that can write to every editable library. The server refuses to use one and stops. In a synced library, an approved change syncs like any other edit.

This server uses only the [local API](https://www.zotero.org/support/dev/web_api/v3/local_api). It never contacts the zotero.org [web API](https://www.zotero.org/support/dev/web_api/v3/basics), and the item versions it reports are local ones. To disconnect, remove the server from your host and untick the Zotero setting.
