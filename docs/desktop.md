# Connect Zotero Desktop

This server requires [Zotero 10 or later](https://www.zotero.org/support/installation) installed and running on the same computer. You also need Node.js 22.18 or later and an MCP host (the assistant app that launches this server). Run Zotero, Node and the host as the same user on the same computer.

Follow the [installation instructions](../README.md#install) before configuring your host.

## 1. Turn on the local API

In Zotero, open Settings → Advanced and tick **Allow other applications on this computer to communicate with Zotero**. Zotero serves its [local API](https://www.zotero.org/support/dev/web_api/v3/local_api) on localhost port 23119. Any local program can read your library without signing in. Keep this port local because forwarding it could give other computers the same access. Writes require separate authorization from Zotero.

Check that Zotero answers.

```sh
curl --noproxy '*' -sS -D - -o /dev/null http://127.0.0.1:23119/api/
```

The headers should include `Zotero-API-Version: 3` and a `Zotero-Server-ID`. Copy the ID for the next step. It identifies this Zotero database so the server can reject requests if a different profile answers on the port, though it is not a password. A `403` means the setting above is off. A missing ID means Zotero is too old.

## 2. Add the server to your MCP host

Configure the host to launch the server as a subprocess over [MCP stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). Replace `SERVERID` with the ID from step 1.

**Installed package** (once published):

```json
{
  "command": "zotero-mcp",
  "args": ["--local-read", "SERVERID"]
}
```

**Source checkout** (replace the path with your own):

```json
{
  "command": "node",
  "args": ["/absolute/path/to/server.mjs", "--local-read", "SERVERID"]
}
```

The examples below and in the [write guide](gate.md) use the source checkout. For the installed package, use `zotero-mcp` instead of `node` and omit the path to `server.mjs`. Keep the arguments starting with `--local-read`.

### Choose a library

The server opens your personal library (My Library, `users/0`) by default. For a group already in Zotero, add `"--library", "groups/123"` immediately after the server ID, before any other options. Replace `123` with the group's numeric ID, shown in its zotero.org URL or as `id` in the local [groups endpoint](http://127.0.0.1:23119/api/users/0/groups), not Zotero's internal database ID.

Each launch connects to one library. Pass the library returned by `library_capabilities` in each request. Changes to group items reach other members when Zotero syncs. Zotero enforces your editing and file permissions only when a change is sent, after you have approved it, and the server does not check them first. A change Zotero rejects at that point leaves the [journal blocked](gate.md#interrupted-work), so propose changes only in groups you can edit.

### Read papers

The basic launch offers metadata only, through `library_capabilities` and `library_snapshot`. To let the assistant also browse and search the library and read notes, PDF text and annotations, add your Zotero storage folder, a size limit per PDF in bytes and `--papers`.

```json
{
  "command": "node",
  "args": [
    "/absolute/path/to/server.mjs", "--local-read", "SERVERID",
    "--pdf-root", "/absolute/path/to/Zotero/storage", "536870912", "--papers"
  ]
}
```

The storage folder is `storage` inside your Zotero data directory (`~/Zotero` by default). Write the full real path with no symlinks. The maximum PDF size limit is `536870912` bytes (512 MiB), and reading PDF text needs Poppler's `pdfinfo` and `pdftotext` in `/opt/homebrew/bin` or `/usr/local/bin` on macOS, or `/usr/bin` on Linux. See [stored PDFs](attachments.md) for path rules and what each tool returns.

The host starts the server and talks to it. If you run the command yourself, it only waits for protocol input.

## 3. Try a request

Ask your assistant to call `library_capabilities` with `{}` to verify the connection. It should report contract `1`, provider `zotero`, your server ID, the configured library and `writes: false`. Then run your first paper lookup with `library_snapshot` using a word from a title in your library (replace `SERVERID` and `"optics"`):

```json
{
  "contract": 1,
  "connection": "SERVERID",
  "library": "users/0",
  "selector": {"kind": "search", "query": "optics"}
}
```

Each match returns an eight-character item key (`id`). If you enabled `--papers`, follow up by asking: “Find the paper we just looked up and show me the text on the first page of its PDF.”

To fetch specific papers in `library_snapshot`, replace `selector` with `{"kind":"records","ids":["PAPR2345","PAPR2346"]}` using keys from your results. For a collection, use `{"kind":"collection","id":"CLST2345"}` (direct items only, not subcollections). The server cannot see which rows are selected in the Zotero window.

A snapshot fails instead of returning a partial answer. More than 50 matches, a standalone note or file among them, or an edit in Zotero during the read each return an error. In `--papers` mode, `library_browse` and `library_search` page through larger results and return the keys you need.

Each tool returns one JSON text result, or `isError: true` with a short reason. [Contract v1](contract.md) defines the exact keys, limits and error names.

## 4. Go further

- [Find papers](search.md) with combined filters, tag counts and duplicate candidates.
- [Read PDFs and annotations](attachments.md#current-papers) page by page.
- [Make changes](gate.md). See [article edits](imports.md) and [organization](organization.md) for what can be changed. Approve them in a [dialog](gate.md#dialog-approval) or a [terminal](gate.md#separate-terminal-mode).

When approving a change in Zotero, always choose **Allow**—never **Always Allow**. The server rejects remembered keys and stops. In a synced library, approved changes sync like any other edit.

This server uses only the [local API](https://www.zotero.org/support/dev/web_api/v3/local_api). It never contacts the zotero.org [web API](https://www.zotero.org/support/dev/web_api/v3/basics), and the item versions it reports are local ones. To disconnect, remove the server from your host and untick the Zotero setting.
