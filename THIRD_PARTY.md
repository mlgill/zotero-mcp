# Third-party notices

This repository is private. The [project license](LICENSE) (CC BY-NC-SA 4.0) applies only to the [project's original code, documentation and artwork](README.md#license-and-attribution). It does not change the terms or attribution of any third-party work.

This independent MCP server communicates with the desktop application over the [Zotero Local API](https://www.zotero.org/support/dev/web_api/v3/local_api). Install the application separately. [Zotero’s source](https://github.com/zotero/zotero/blob/9007b363d8f61e855a8b455442c39ac133188fb9/COPYING) is distributed under AGPLv3. [Zotero](https://www.zotero.org/support/terms/trademark) is a registered trademark of the Corporation for Digital Scholarship. This project has no affiliation with or endorsement from that organization.

## Attribution and artwork

Credit `mlgill/zotero-mcp` and retain the contributor credits in the project history. The workflow illustration (`docs/workflow.svg`) is covered by the project license. Agent-generated artwork.

## Installed packages

| Package | Role | License |
| --- | --- | --- |
| [@modelcontextprotocol/sdk](https://www.npmjs.com/package/@modelcontextprotocol/sdk/v/1.32.0) | MCP client and server transport | MIT · © 2024 Anthropic, PBC |
| [pdf-lib](https://www.npmjs.com/package/pdf-lib/v/1.17.1) | PDF parsing and synthetic fixtures | MIT · © 2019 Andrew Dillon |
| [Zod](https://www.npmjs.com/package/zod/v/4.6.6) | Input validation | MIT · © 2025 Colin McDonnell |

The source checkout’s `package-lock.json` records the exact npm dependency tree. The source checkout excludes installed packages. If distributing an installed copy, bundle or image, retain the applicable copyright notices, license texts, conditions and disclaimers for every included package, including indirect dependencies. Review the separate terms for any Node.js binary you distribute.

## Design references

The [API notes](api.md) explain how these projects informed the design. Neither project ships with this server.

- [54yyyu/zotero-mcp](https://github.com/54yyyu/zotero-mcp/tree/896282dfdf8bf8b5e8b3921f278ee7ba68edfc1c) informed the separation of local access from web access. Its [root license](https://github.com/54yyyu/zotero-mcp/blob/896282dfdf8bf8b5e8b3921f278ee7ba68edfc1c/LICENSE) is MIT. Its [desktop plugin](https://github.com/54yyyu/zotero-mcp/blob/896282dfdf8bf8b5e8b3921f278ee7ba68edfc1c/plugin/LICENSE) carries AGPLv3.
- [tiagojct/zotero-local-mcp](https://github.com/tiagojct/zotero-local-mcp/tree/8c584fea8d88ad91760f288e5c133cd2bc8bbfa5) informed the use of previews and recovery records. Its [license](https://github.com/tiagojct/zotero-local-mcp/blob/8c584fea8d88ad91760f288e5c133cd2bc8bbfa5/LICENSE) is MIT.

These licenses concern the respective upstream works. Access to a library, PDF or annotation does not itself confer permission to redistribute its contents.

PDF inspection uses the host’s separately installed Poppler `pdfinfo` and `pdftotext` executables over local pipes. No Poppler binary is distributed here.
