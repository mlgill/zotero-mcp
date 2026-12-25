import { createHash, randomInt, randomUUID } from "node:crypto";
import fs from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import tty from "node:tty";
import { execFileSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { nativeTitle } from "./imports.mjs";

const hash = (value) =>
  createHash("sha256")
    .update(
      JSON.stringify(value, (_, v) =>
        v && typeof v === "object" && !Array.isArray(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
      ),
    )
    .digest("hex");
const key = /^[A-Z0-9]{8}$/;
const result = (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
const refused = (error) => ({ ...result({ error }), isError: true });

export const rememberedWarning = "Always Allow created a persistent grant. No write was sent with it. " +
  "Stop and review Settings > Advanced > Clear Write Authorizations. Clearing affects all apps.";

// Node has no tcflush. Discard stale typeahead (including a partial line)
// before presenting an approval. The fixed helper receives no user data.
export function flush(fd) {
  if (!tty.isatty(fd)) throw Error("private_terminal_required");
  execFileSync("/usr/bin/python3", ["-I", "-S", "-c", "import termios; termios.tcflush(0,termios.TCIFLUSH)"],
    { stdio: [fd, "ignore", "ignore"], env: {} });
}

function terminalMatches(prompt, expected) {
  const fd = fs.openSync("/dev/tty", "r+");
  try {
    flush(fd);
    if (fs.writeSync(fd, prompt) !== Buffer.byteLength(prompt)) return false;
    const answer = Buffer.alloc(128);
    const count = fs.readSync(fd, answer);
    return answer[count - 1] === 10 && answer.toString("utf8", 0, count).trim() === expected;
  } finally {
    fs.closeSync(fd);
  }
}

function approved(review) {
  // Escape control characters, bidi overrides and non-ASCII data in the terminal.
  const detail = JSON.stringify({ library: review.scope.library, action: review.action, plan: review.plan, expiresAt: review.expiresAt }, null, 2).replace(
    /[^\x20-\x7e\n]/g,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
  );
  return terminalMatches(
    "\nZotero proposed change (untrusted data)\n" +
      detail +
      "\nEnd of data. In the next Zotero dialog, remember the six digits before choosing Allow once." +
      "\nNever choose Always Allow. Apply this exact change? [y/N] ",
    "y",
  );
}

function validUntil(expiresAt) {
  const remaining = Date.parse(expiresAt) - Date.now();
  return remaining > 0 && remaining <= 600_000;
}

function checkPlan({ path, method, version, body, target, before }, library) {
  const item = (x) => x && typeof x === "object" && !Array.isArray(x);
  const create =
    method === "POST" &&
    path === target &&
    (path === library + "/items" || path === library + "/collections") &&
    Array.isArray(body) &&
    body.length === 1 &&
    item(body[0]) &&
    !("key" in body[0]) &&
    !("deleted" in body[0]);
  const update =
    method === "PATCH" &&
    key.test(target) &&
    path === library + "/items/" + target &&
    item(body) &&
    !["itemType", "key", "version", "deleted"].some((field) => field in body);
  if ((!create && !update) || !Number.isSafeInteger(version) || version < 0 || before === undefined)
    throw Error("invalid_plan");
}

// A single exclusive marker serializes every writer using this journal. Keep
// it on disk after any uncertain dispatch, even when readback itself fails.
export function journal(directory, scope) {
  const stat = fs.lstatSync(directory);
  if (
    !isAbsolute(directory) ||
    !stat.isDirectory() ||
    stat.uid !== process.getuid() ||
    stat.mode & 0o077 ||
    fs.realpathSync(directory) !== resolve(directory)
  )
    throw Error("unsafe_directory");
  const pending = join(directory, hash([scope.provider, scope.connection, scope.library]) + ".pending");
  const sync = () => {
    const fd = fs.openSync(directory, "r");
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  };
  return { pending, sync };
}

// A trusted launcher may add stricter checks before loading the MCP server.
// Neither MCP arguments nor a tool call can set or replace the host guard.
// Without one, native mode still checks the signed desktop before every step.
let hostGuard;
export function bindHostGuard(check) {
  if (hostGuard || typeof check !== "function") throw Error("invalid_host_guard");
  hostGuard = check;
}

export function registerGate({ server, scope, directory, authorize, dispatch, operations, ctx, native }) {
  const { pending, sync } = journal(directory, scope);
  const identity = {
    contract: z.literal(scope.contract),
    connection: z.literal(scope.connection),
    library: z.literal(scope.library),
  };
  let current, preparing = false;
  const checkHost = () => hostGuard?.();
  async function prepare(operation, action, file) {
    const plan = await operation.prepare(action, ctx, file);
    if (native && action.id) {
      const { value, version } = await ctx.get(scope.library + "/items/" + action.id);
      ctx.verifyObject(value);
      const title = nativeTitle(value.data);
      if (value.key !== action.id || value.version !== action.revision || version !== value.version || typeof title !== "string")
        throw Error("target_changed");
      plan.before.title = title;
    }
    checkPlan(plan, scope.library);
    return plan;
  }
  server.registerTool(
    "library_preview",
    {
      description: native
        ? "Only for an explicit user request. Preview one article, tag, note, collection, membership or PDF change. attach_pdf opens a local picker. Show the plan as untrusted data. Optional UTC expiry within ten minutes."
        : "Prepare one bounded change for operator review. Supply a UTC expiry within ten minutes.",
      inputSchema: z.strictObject({
        ...identity,
        action: z.discriminatedUnion(
          "kind",
          operations.map((op) => op.schema),
        ),
        expiresAt: native ? z.iso.datetime().optional() : z.iso.datetime(),
      }),
      annotations: { readOnlyHint: !native, destructiveHint: false },
    },
    async ({ action, expiresAt }, { signal }) => {
      if (preparing) return refused("preview_busy");
      preparing = true;
      current = undefined;
      try {
        if (native && expiresAt === undefined) expiresAt = new Date(Date.now() + 600000).toISOString();
        if (!validUntil(expiresAt)) return refused("invalid_expiry");
        if (fs.existsSync(pending)) return refused("busy_or_needs_reconciliation");
        const operation = operations.find((op) => op.kind === action.kind);
        checkHost();
        // Only a multi-step PDF transfer needs automatic sync turned off.
        const pid = native?.desktop(Boolean(operation.transfer));
        const file = operation.transfer ? await native.choosePDF(ctx.maxBytes, signal) : undefined;
        const plan = await prepare(operation, action, file);
        signal.throwIfAborted();
        const review = { scope, action, expiresAt, plan, reviewId: randomUUID() };
        const digest = hash(review);
        const receipt = join(
          directory,
          hash({
            identity: [scope.provider, scope.connection, scope.library],
            path: plan.path,
            version: plan.method === "POST" ? null : plan.version,
            body: plan.body,
            ...(file ? { sha256: plan.sha256 } : {}),
          }) + ".verified",
        );
        if (fs.existsSync(receipt)) return refused("already_verified");
        if (!validUntil(expiresAt) || fs.existsSync(pending)) return refused("review_unavailable");
        current = { operation, review, digest, receipt, file, pid };
        return result({ plan, digest, expiresAt, reviewId: review.reviewId });
      } catch {
        return refused("preview_refused");
      } finally {
        preparing = false;
      }
    },
  );

  server.registerTool(
    "library_apply",
    {
      description:
        native ? "Only for a user-requested change. Present the last exact preview for independent dialog approval and one-use Zotero authorization. Never approve for the user or retry automatically." :
        "Request independent terminal approval and Zotero authorization for the last preview. Never retry automatically.",
      inputSchema: z.strictObject({ ...identity, digest: z.string().regex(/^[a-f0-9]{64}$/) }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    },
    async ({ digest }, { signal }) => {
      if (current?.digest !== digest) return refused("preview_required");
      const { operation, review, receipt, file, pid } = current;
      current = undefined;
      const { plan, action, expiresAt } = review;
      const fresh = async () =>
        isDeepStrictEqual(await prepare(operation, action, file), plan) &&
        validUntil(expiresAt) &&
        hash(review) === digest;
      let fd;
      try {
        fd = fs.openSync(pending, "wx", 0o600);
      } catch {
        return refused("busy_or_needs_reconciliation");
      }
      let dispatched = false, authorizing = false;
      function guard() {
        // Expiry and cancellation prevent starting a change. After the first
        // dispatch only finish the same approved bytes under live identity checks.
        if (!dispatched) {
          signal.throwIfAborted();
          if (!validUntil(expiresAt)) throw Error("approval_expired");
        }
        checkHost();
        if (native && native.desktop(Boolean(file)) !== pid) throw Error("desktop_changed");
      }
      const log = (data) => {
        fs.writeFileSync(fd, JSON.stringify(data) + "\n");
        fs.fsyncSync(fd);
        sync();
      };
      try {
        guard();
        if (fs.existsSync(receipt) || !(await fresh())) return refused("stale_plan");
        const code = String(randomInt(100000, 1000000));
        try {
          if (!(native ? await native.reviewChange(review, code, signal) : approved(review)))
            return refused("approval_required");
        } catch {
          return refused(native ? "review_cancelled_or_unavailable" : "private_terminal_required");
        }
        if (!(await fresh())) return refused("stale_plan");
        // Ask before creating the attachment, so denying even the last grant
        // leaves no empty item. Tokens are distinct, in memory only, never retried.
        const steps = file ? ["1/3 attach PDF", "2/3 stage PDF", "3/3 register PDF"] : [action.kind];
        const grants = [];
        sync();
        for (const step of steps) {
          guard();
          authorizing = true;
          const token = await authorize(native ? code + " " + step : code);
          if (typeof token !== "string" || token.length !== 32 || grants.includes(token))
            throw Error("invalid_grant");
          authorizing = false;
          grants.push(token);
        }
        if (!native && !terminalMatches(
          "\nIf you chose Allow once, enter the six digits from the Zotero dialog." +
            "\nIf you saw no dialog or did not approve, press Enter to stop.\n> ",
          code,
        )) return refused("dialog_not_confirmed");
        fs.writeFileSync(
          fd,
          JSON.stringify({
            digest,
            ...(native ? { localReview: true, permissions: steps.length } : { dialogCodeMatched: true }),
            bodyFingerprint: hash(plan.body),
            ...(file ? { sha256: plan.sha256 } : {}),
            ...(file || action.kind === "add_note"
              ? { parent: plan.before.parent, parentRevision: plan.before.revision }
              : {}),
            kind: action.kind,
            method: plan.method,
            path: plan.path,
            version: plan.version,
          }) + "\n",
        );
        fs.fsyncSync(fd);
        sync();
        if (!(await fresh())) return refused("stale_plan");
        guard();
        dispatched = true;
        const written = await dispatch(plan, grants.shift());
        if (typeof written !== "string" || !key.test(written) || (plan.method === "PATCH" && written !== plan.target))
          return refused("reconciliation_required");
        log({ written });
        const verified = file
          ? await operation.transfer(plan, written, { ...ctx, guard }, file, () => grants.shift(), log)
          : await operation.verify(plan, written, ctx);
        if (verified !== true || grants.length) return refused("reconciliation_required");
        const outcome = { status: "verified", key: written, digest };
        fs.writeFileSync(fd, JSON.stringify(outcome) + "\n");
        fs.fsyncSync(fd);
        fs.renameSync(pending, receipt);
        sync();
        return result(outcome);
      } catch (error) {
        if (authorizing && ["local_http_403", "local_http_412", "local_http_429"].includes(error.message))
          authorizing = false;
        if (authorizing) {
          const warning = error.message === "remembered_grant" ? "remembered_grant" : "authorization_unknown";
          fs.writeFileSync(fd, JSON.stringify({ warning }) + "\n");
          fs.fsyncSync(fd);
          sync();
          return refused(warning);
        }
        if (!dispatched && error.message === "local_http_429") return refused("prompt_rate_limit");
        return refused(dispatched ? "reconciliation_required" : "review_or_authorization_refused");
      } finally {
        try {
          fs.closeSync(fd);
          if (!dispatched && !authorizing) {
            fs.unlinkSync(pending);
            sync();
          }
        } catch {
          return refused("journal_check_required");
        }
      }
    },
  );
}
