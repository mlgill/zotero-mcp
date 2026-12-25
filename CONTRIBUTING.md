# Working on the local provider

Start with the [offline suite](README.md#try-it-offline). Use the locked dependencies. CI runs on Ubuntu. Exercise native filesystem changes on macOS too and record any platform you cannot verify. The suite uses synthetic responses and never contacts Zotero. When you try unfinished write code against a real desktop, use a spare Zotero profile, not your working library.

## Follow the data

1. `server.mjs` binds one instance, negotiates contract v1, validates the loopback response and compares two reads. Treat titles, notes and filenames as untrusted input.
2. `attachments.mjs` checks stored-file identity and fingerprints the opened descriptor. Keep local paths out of responses. Fingerprinting and fixed selections exclude extracted text. In current paper mode, `library_pages` returns the requested page text.
3. `imports.mjs` and `organization.mjs` build narrowly scoped plans. `gate.mjs` owns independent approval, freshness, dispatch, durable intent and reconciliation.

For a new operation, document its exact scope, permissions, failure states and readback invariant. Advertise only supported capabilities and check the caller can handle them. Version incompatible changes on both sides. Never silently broaden a selector, reuse a web version, or collapse two provider records because they share a DOI. Existing clients should continue with the same keys and connection. A changed profile needs a new explicit binding.

## Submit a change

Explain what a reader would lose or misinterpret. Exercise the public MCP entry point with synthetic inputs, fake only the external boundary and retain a minimal reproduction. Check that refusal leaves no misleading partial result. For writes, prove an ambiguous reply cannot cause a second change after restart. Include the exact commit, OS, Node and desktop versions, checks and known gaps.

Use a private reporting channel for sensitive findings. Never attach library exports, response headers, journals, credentials, local identifiers or files from users. Check [notices](THIRD_PARTY.md) before reusing dependencies or artwork.
