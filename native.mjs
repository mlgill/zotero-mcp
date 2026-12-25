import { homedir } from "node:os";
import { poppler } from "./papers.mjs";
import { execFileSync, execFile } from "node:child_process";
import { basename, join } from "node:path";
import fs from "node:fs";
import assert from "node:assert/strict";
export { signedDesktop as desktop } from "./foreground.mjs";

// Swift runs only this fixed, package-verified AppKit script. No shell or model-supplied code.
function dialog(mode, input, signal) {
  return new Promise((resolve, reject) => {
    const child = execFile("/usr/bin/swift", [join(import.meta.dirname, "review.swift"), mode],
      { signal, env: { HOME: homedir(), TMPDIR: execFileSync("/usr/bin/getconf", ["DARWIN_USER_TEMP_DIR"],
        { encoding: "utf8", env: {} }).trim() }, encoding: "utf8" }, (err, out) => err ? reject(Error("dialog_closed")) : resolve(out));
    child.stdin.on("error", reject);
    child.stdin.end(input);
  });
}

export async function choosePDF(maxBytes, signal) {
  const path = await dialog("pdf", "", signal);
  assert(fs.realpathSync.native(path) === path);
  const fd = fs.openSync(path, 0x20000000 | fs.constants.O_NONBLOCK); // macOS O_NOFOLLOW_ANY
  try {
    const info = fs.fstatSync(fd, { bigint: true });
    assert(info.isFile() && info.nlink === 1n && info.size > 0 && info.size <= BigInt(maxBytes));
    const bytes = Buffer.alloc(Number(info.size));
    let offset = 0;
    while (offset < bytes.length) {
      const n = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
      assert(n > 0);
      offset += n;
    }
    const end = fs.statSync(path, { bigint: true });
    for (const k of ["dev","ino","size","mtimeNs","ctimeNs","nlink"]) assert(end[k] === info[k]);
    const infoText = execFileSync(poppler() + "pdfinfo", ["-"], {
      input: bytes, env: {}, encoding: "utf8", stdio: "pipe",
    });
    assert(/^Pages:\s+[1-9]\d*$/m.test(infoText));
    return { filename: basename(path).normalize("NFC"), bytes };
  } finally {
    fs.closeSync(fd);
  }
}

export async function reviewChange({ scope, action, plan }, code, signal) {
  const header = action.kind === "attach_pdf"
    ? "Copy selected PDF • Three permissions: create attachment, stage bytes, register."
    : "One change • One Zotero permission";
  const text = JSON.stringify({ action, article: plan.before.title, collection: plan.before.collection,
    previous: plan.before.fields, change: plan.body, bytes: plan.size, sha256: plan.sha256 }, null, 2)
    .replace(/[\p{Cf}\p{Zl}\p{Zp}\u007f-\u009f]/gu, c => "\\u{" + c.codePointAt(0).toString(16) + "}");
  return (await dialog("review", "Library: " + scope.library + "\n" + header + "\nOnly allow matching Zotero MCP " + code + " prompts.\n\n" + text, signal)) === "confirmed\n";
}
