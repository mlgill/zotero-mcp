// Test preload only. The test operator writes the decision to a private file.
// Replace only the terminal I/O. The real gate still compares the typed answer.
import fs from "node:fs";
import tty from "node:tty";
import child from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
const run = child.execFileSync;
child.execFileSync = (bin, args, opts) => {
  if (bin === "/usr/bin/python3" && opts.stdio[0] === terminal) return;
  return run(bin, args, opts);
};
syncBuiltinESMExports();
const { openSync, writeSync, closeSync } = fs;
const { isatty } = tty;
let terminal;
fs.openSync = (path, ...args) => {
  if (path !== "/dev/tty") return openSync(path, ...args);
  terminal = openSync(process.env.TEST_APPROVAL, "r");
  return terminal;
};
tty.isatty = (fd) => fd === terminal || isatty(fd);
fs.writeSync = (fd, ...args) => (fd === terminal ? Buffer.byteLength(args[0]) : writeSync(fd, ...args));
fs.closeSync = (fd) => {
  if (fd === terminal) terminal = undefined;
  return closeSync(fd);
};
