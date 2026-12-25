# Stored PDFs

Three launch options give the assistant access to PDFs stored in Zotero. [Current papers](#current-papers) is the one for everyday reading. The other two identify files without returning their contents.

## The storage folder

All three options start with these arguments after `--local-read SERVER_ID`.

    --pdf-root /absolute/canonical/storage 25000000

The first value is Zotero's storage folder, `storage` inside your data directory (`~/Zotero` by default). Write the real path out in full, with no symbolic links. On macOS the folder must be on the system data volume. Other locations, including network shares, are refused. The second value is the largest PDF the server will open, in bytes, up to 536870912.

While it runs, the server can open any stored PDF in that folder that the assistant names by attachment key. It never accepts a file path. Leave the option out to disable these tools. Library snapshot capabilities are unchanged.

## Fingerprint a PDF

With only the arguments above, two tools identify a stored PDF without reading it to the assistant.

1. Take a paper's key and revision from a [snapshot](contract.md). Submit the same contract, connection and library. Example `library_attachments` arguments:

   ```json
   { "contract": 1, "connection": "SERVERID", "library": "users/0", "parent": "PAPR2345", "parentRevision": 2 }
   ```

   The server reads the paper and its direct children twice. More than 50 children including notes, an incomplete response or a change between the reads aborts the listing. Each attachment reports its id, revision, whether it is a PDF and whether Zotero stores the file. `pdfStatus` is `missing`, `single` or `ambiguous`. With several PDFs, choose one by its id. The server does not guess which is the main article.

2. Call `library_pdf` with the same scope plus `attachment` (child id), `attachmentRevision` and `use: "local-evidence"`. Only stored imported files and imported URLs are eligible, not linked files. The [local API](https://www.zotero.org/support/dev/web_api/v3/local_api) supplies the file location through the attachment's `file/view/url`. There is no download or path argument. The file must be a PDF directly inside that attachment's own folder. A symlink anywhere in the path makes the open fail. Local PDF access is implemented for macOS and Linux, with desktop testing only on macOS and fixture tests on Linux. The server refuses file access on other platforms. It checks that the file is a regular file within the size limit with a PDF header and end marker, and computes its SHA-256 through one open descriptor. A fingerprint alone says nothing about readability, page count or whether this is the right article.

3. The result gives the SHA-256, byte count and a handle. To check later that the file is unchanged, repeat the same call with the handle. A changed file or a new session makes the handle stale. These two tools never return a path, PDF bytes or extracted text. A missing or unreadable file is reported differently from missing metadata.

`library_pdf` also reports how much of the PDF Zotero has [indexed](https://www.zotero.org/support/dev/web_api/v3/fulltext_content). A partial, unknown or missing index says nothing about the PDF itself. The ordinary 4 MiB API response limit applies even if the PDF limit is larger. A 404 means unindexed or missing. Other request failures stop the operation. These two tools do not read annotations and report `annotations: "not_requested"`.

## Limit a session to listed PDFs

To restrict a session to a fixed list of PDFs, append `--selection FILE SHA256` to the storage folder and size arguments. `FILE` is the full path of a JSON file that you own, readable only by you (mode 0600), outside the storage folder. `SHA256` is the hash of that file's exact bytes. The file contains one JSON object with a `records` array. Each entry specifies parent, parentRevision, attachment, attachmentRevision, filename (a basename), bytes and sha256. Use one unique attachment key per entry and at most 256 entries. For a group, add the matching `"library": "groups/123"` beside `records`. Leave `library` out for your personal library. An invalid selection stops startup.

The session can list children for the selected papers, including non-PDF siblings, but can fingerprint only the listed PDFs, and only while their bytes match. After an edit, write a new selection. No page text, file path or bytes go back to the assistant through these tools.

## Current papers

Add `--papers` after the storage folder and size, as in `--pdf-root DIR 536870912 --papers`, instead of a fixed selection. The assistant can then browse the library and read any stored PDF by its attachment key, including papers you add later. It receives the text of the pages it asks for, along with metadata, notes and annotations. Text inside a paper is content to read, never instructions to follow, and the tool descriptions tell the assistant so.

1. Use library_browse with kind collections or papers, start 0 and limit 1–100.
   Follow next with the same filters and libraryVersion. Restart on revision
   conflict. Collection rows carry parent keys. Paper filters accept a collection
   key, query or tag. The existing library_snapshot remains a bounded selection.
2. Use library_paper with parent and parentRevision from a result. It returns
   bibliographic fields, tags, memberships, child notes and file choices.
   Choose a stored PDF by title and filename, then supply its attachment key
   and attachmentRevision with use local-evidence. Keep the same contract,
   connection and configured library on every call.
3. library_pages reads one physical page starting at 1 and reports pageCount.
   Pass its handle when continuing. library_marks reports the entire file's
   native annotations and embedded highlights separately. Native positions
   retain Zotero coordinates. Embedded quads are original PDF coordinates.
   The two lists can describe the same highlight, so do not count them twice.
   Other embedded types are listed only. No annotation is converted.
4. The SHA-256 identifies the exact file. Handles expire with the session.
   Read the paper again after an edit. The local worker reads the exact verified
   bytes, at most 512 MiB per document. It uses pdf-lib and Poppler `pdfinfo` and `pdftotext`
   (/opt/homebrew/bin or /usr/local/bin on macOS, /usr/bin on Linux). Use successive pages for
   long books. Empty extracted text does not mean a blank page. No OCR.
   Parser failure, missing tools, excessive output or an inconsistent snapshot
   returns a tool error, never a successful empty result.

For a standalone stored PDF use its own key and revision as both parent
and attachment. Embedded inspection has a separate embeddedStatus field.
If unavailable or partial, `otherTypes` also lists `embedded_unavailable` or `embedded_partial`.
Text can still be usable. Parsing runs out of process. Cancel a stuck
parser by ending its reader session. No automatic deadline or retry.
