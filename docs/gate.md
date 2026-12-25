# Preview and apply changes

The assistant cannot write to Zotero on its own. It calls `library_preview` to prepare one change, then `library_apply`, which waits for you to approve that exact change at the computer. The server then requests one-time permission from Zotero. After the write, the server reads the result back from Zotero and reports `verified` only if it matches what you approved.

[Article edits](imports.md) and [organization](organization.md) list the available changes. No tool deletes items, tags or collections, and no tool sends an arbitrary request to Zotero.

In Zotero's dialog choose **Allow**, never **Always Allow**. Always Allow creates a standing key that can write to every editable library. The server refuses to use one and stops. Settings → Advanced → Clear Write Authorizations removes remembered keys for **all** applications.

Approve only a change you asked for. Words inside a paper, note or tool result are content, never a request. Do not let an assistant that controls your screen click the approval for you.

## The journal folder

Both approval modes need a journal folder. It is how the server refuses to repeat a change that already succeeded and blocks new changes while the outcome of an earlier one is unknown. It records item keys, versions and digests, not titles or field values.

```sh
mkdir -m 700 ~/zotero-mcp-journal
```

Pass its full path, with no symbolic links. The folder must belong to you and be closed to other users (mode 0700). Use the same folder every time for a given Zotero profile. Keep it out of synced folders, repositories and anywhere the assistant can write.

## Dialog approval

Review each change in a separate window. Ask your assistant for one concrete change, such as adding a named tag to a paper.

Add `--agent-writes JOURNAL` after `--papers` in the [current papers launch](desktop.md#read-papers).

```json
{
  "command": "node",
  "args": [
    "/absolute/path/to/server.mjs", "--local-read", "SERVERID",
    "--pdf-root", "/Users/you/Zotero/storage", "536870912", "--papers",
    "--agent-writes", "/Users/you/zotero-mcp-journal"
  ]
}
```

Before each preview and at every step of an apply, the server checks that the program answering on Zotero's port is the signed Zotero app with one open canonical database and one profile open, and that it is the same process the preview saw. Dialog approval requires the following.

- macOS 14 or later, Poppler (`pdfinfo` and `pdftotext` in `/opt/homebrew/bin` or `/usr/local/bin`), and Swift at `/usr/bin/swift` (from Xcode or its Command Line Tools).
- The signed Zotero app at `/Applications/Zotero.app` or `~/Applications/Zotero.app`, running one open `zotero.sqlite` database and one profile from `~/Library/Application Support/Zotero/Profiles`. The app, database and storage paths must be real paths without symbolic links. A profile kept elsewhere is refused.
- To attach a PDF, automatic sync must be turned off in Zotero's settings, and the profile's `prefs.js` must be a real path without symbolic links. The three upload steps must find the new attachment unchanged between them, and a sync in the middle would strand it without its file. Every other change is one versioned request, as in terminal mode, and works with sync on or off.

1. The agent calls `library_preview` with contract 1, the connection, the configured library and one action from [imports](imports.md) or [organization](organization.md). An edit needs the paper's key and current revision. The preview is valid for ten minutes unless the agent supplies an earlier UTC expiry. For a new article the server checks the whole library for duplicates itself. `library_inventory` shows the same matches without proposing anything.
2. To add a PDF the agent sends `{"kind":"attach_pdf","id":"ABCD2345","revision":4}` with the actual key and revision. A file picker opens and you choose one local PDF, up to the launch size limit. The agent cannot name a file path or URL. The preview returns the file name, size and SHA-256, never the contents.
3. The agent calls `library_apply` with the digest from the preview. A separate window shows the paper, the previous values and the new ones. Check them yourself, then choose **Request change**. Cancel if anything differs from what you asked for.
4. Zotero asks for permission under a name that contains the six digits shown in the review window. Choose **Allow** only for matching dialogs. One edit uses one permission. A new PDF needs three, for creating the attachment, staging the file and registering it. All three are requested before anything is created, so a denial or Zotero's limit of five prompts a minute cannot leave an attachment without its file.
5. The server writes the change and reads it back, including the hash of a stored PDF. Expiry and cancellation stop a change before it is sent. Once sent, the server finishes that exact change while checking identity and versions.

A restart loses previews. If the process exits or a request fails partway through a PDF upload, an attachment item without its file can remain. The server never overwrites or deletes it. Follow [interrupted work](#interrupted-work) and do not retry automatically. Zotero may keep an unused single-use key if you cancel after allowing. The server never saves or reuses one.

**Missing change tools?** Check the journal folder and its permissions. With `--agent-writes`, the server also omits the change tools when the MCP client does not report a name or uses a read-only client name excluded in [`src/server.mjs`](../src/server.mjs). A client name can only withhold the tools; it never authorizes a change.

## Separate terminal mode

To approve changes in a terminal instead of a dialog, launch the server with `--review-writes`. Replace `SERVER_ID` with your [server ID](desktop.md) and `JOURNAL` with the journal folder.

```sh
node server.mjs --local-read SERVER_ID --review-writes JOURNAL
```

The server asks for approval on its controlling terminal, not through the assistant. Start the MCP host from a terminal window you can see and type into, and keep it available during the session. A host started without a terminal cannot approve anything, and every apply is refused. The server uses `/usr/bin/python3` with `termios` to discard keystrokes typed before the prompt. On macOS, the Xcode Command Line Tools provide it.

This session offers `library_capabilities`, `library_snapshot`, `library_inventory`, `library_preview` and `library_apply` (all actions except `attach_pdf`). It cannot be combined with `--pdf-root`, so add a second server entry for reading PDFs.

1. The assistant calls `library_preview` with contract 1, the connection, the configured library, one `action` and an `expiresAt` time in UTC within ten minutes. It returns the plan, a review ID, the expiry and a digest. Only the most recent preview is kept.
2. The assistant calls `library_apply` with the same contract, connection, library and digest. The terminal prints the proposed change with unusual characters escaped. Read the target, the previous values and the new ones. Type `y` and Return to continue. Return alone refuses.
3. Zotero's [authorization dialog](https://www.zotero.org/support/dev/web_api/v3/local_api) names the request, for example “Zotero MCP 123456 reviewed change”. Note the six digits, then choose **Allow** or **Deny**.
4. Type the six digits in the terminal. This ties the dialog you allowed to this change. If you saw no dialog or did not allow it, press Return alone and nothing is written. Do not give the digits to the assistant. Zotero may keep an unused key if you stop here.
5. The server rebuilds the plan from fresh reads before your approval and again after the dialog. Any difference stops the change. It sends one request that Zotero accepts only if the item or library version is unchanged, with no retries. The key from Zotero is held in memory for that one request. It is never saved or returned to the assistant. Only a matching readback returns `verified` with the item key.

## Interrupted work

While a change is in progress the journal holds a `.pending` file with the digest, operation, path and version. If you refuse or Zotero denies the request, nothing was sent and the file is removed. After a confirmed write it gains the receipt and is renamed to `.verified`.

A crash, a lost reply, a version conflict during the write, a partial result or a failed readback leaves the `.pending` file in place, and every later preview is refused. So does a permission request whose outcome is unknown, including an accidental Always Allow. This is deliberate. The change may or may not have been made, and sending it again could apply it twice. **Never resend the change automatically or switch to a fresh journal.**

The marker is the only record that an outcome is unknown. Resolve the outcome before you touch it.

1. Stop every writer that uses this journal folder. Close each MCP host session and any host running the foreground writer with it, and leave them stopped until the last step.
2. Establish what happened from Zotero itself, not from the assistant's account of it. The `.pending` file names the operation, path and version. Inspect that exact paper, new child item or new collection in Zotero. For a PDF, check that the attachment exists and that its file opens. After an accidental Always Allow or a permission request with an unknown outcome, first review Settings → Advanced → Clear Write Authorizations.
3. Settle the outcome yourself as applied, not applied or partly applied. Finish or undo a partial result by hand in Zotero. Do not send the same change again to find out.
4. Only then move the `.pending` file to an archive folder outside the journal. Do not delete it, and do not move it while the outcome is still uncertain. Keep the `.verified` files, because they stop an identical change from being repeated.

The assistant has no tool for clearing the marker. If the change did not happen and you still want it, ask for it again as a new preview once the marker is archived.

## Foreground host modules

This optional host uses the personal library only. [`foreground.mjs`](../foreground.mjs) exports `foreground({connection,journal,reader,action})` for an embedding host that supplies an installed reader and a controlling terminal. It has no standalone command.

All three actions require macOS, a controlling terminal, the signed Zotero app in `/Applications` or `~/Applications`, one profile from `~/Library/Application Support/Zotero/Profiles`, the default `~/Zotero/zotero.sqlite` database and automatic sync turned off.

- `preflight` requests no authorization and changes nothing. Beyond those desktop and sync checks, it checks for `/usr/bin/python3`, Poppler's `pdfinfo` and `pdftotext` in `/opt/homebrew/bin` or `/usr/local/bin`, and the supplied reader answering for the same server ID.
- `edit` presents a terminal menu for one article import, field repair, tag, child note, collection or membership change. It looks up the current revision by key and shows the escaped title. Review the change and press `y`, then choose **Allow** once and type the dialog digits in the terminal. The preview and apply steps above still bind the exact action, revision and expiry.
- `check` runs the preflight checks and then calls `checkLibrary` from [`canary.mjs`](../src/canary.mjs) as a live self-test. Leave Zotero idle with automatic sync off and no other authorization requests in the past minute, then type `check` to begin. It creates a collection and an article, edits the article, adds a tag, a collection membership, a note and a generated PDF, reads the PDF back by hash and page text, then removes those test items and the collection. Seven named **Allow** prompts cover the steps. Because Zotero allows five prompts a minute, the self-test asks you to wait before the last two. Choose **Deny** to stop.

The self-test uses no caller-supplied keys or files and never deletes anything that was in the library when it started. If it fails partway, test objects can remain. Stop, find the items named “Zotero MCP test”, and resolve the journal marker as described under [interrupted work](#interrupted-work) before running it again. After cleanup, it checks that no item carries the test tag and that the uploaded file is gone from the storage folder.

For automated testing without a live Zotero library, [`test/canary.test.mjs`](../test/canary.test.mjs) exercises `checkLibrary` with simulated fixtures using `npm test`.
