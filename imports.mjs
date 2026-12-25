import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import { z } from "zod";

export const itemKey = z.string().regex(/^[A-Z0-9]{8}$/);
export const revision = z.number().int().nonnegative();
export const line = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u)
  .refine((v) => v === v.trim() && v === v.normalize("NFC"), "Use composed Unicode (NFC)");
const role = z.enum(["author", "contributor", "editor", "reviewedAuthor", "translator"]);
const creator = z.union([
  z.strictObject({ creatorType: role, lastName: line, firstName: z.union([line, z.literal("")]) }),
  z.strictObject({ creatorType: role, name: line }),
]);
const link = line.refine((value) => {
  try {
    const url = new URL(value);
    return /^https?:\/\//i.test(value) && !url.username && !url.password && !/[\s\\]/.test(value);
  } catch {
    return false;
  }
});
const metadata = z
  .strictObject({
    title: line,
    DOI: line.pipe(z.string().regex(/^10\.\d{4,9}\/\S+$/u)),
    creators: z.array(creator).min(1).max(1000),
    abstractNote: z
      .string()
      .min(1)
      .max(65536)
      .refine((v) => v.trim() === v && v === v.normalize("NFC"), "Use composed Unicode (NFC)")
      .regex(/^[^\p{Cf}\x00-\x09\x0b-\x1f\x7f-\x9f]+$/u),
    url: link,
    repository: line,
    archiveID: line,
    publicationTitle: line,
    date: line,
    volume: line,
    issue: line,
    pages: line,
  })
  .partial();
const hash = (value) =>
  createHash("sha256")
    .update(
      JSON.stringify(value, (_, v) =>
        v && typeof v === "object" && !Array.isArray(v)
          ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
          : v,
      ),
    )
    .digest("hex");

// Bound retained metadata by decoded response bytes, independent of record count.
// Full-text responses are processed one at a time and never retained in the scan.
export function metadataBudget(check) {
  let remaining = 128 * 1024 * 1024;
  return (bytes) => {
    remaining -= bytes;
    check(remaining >= 0, "metadata_budget_exceeded");
  };
}

// One version, one account and exactly one occurrence of every key. Do not retain other papers' metadata.
export async function inventory(ctx, path, inspect) {
  const charge = metadataBudget(ctx.requireState);
  const keys = new Set();
  const digest = createHash("sha256");
  let header,
    account = null;
  do {
    const { value, version, total, bytes } = await ctx.get(path + "?limit=100&start=" + keys.size);
    charge(bytes);
    if (!header) header = { version, total };
    ctx.requireState(
      /^(0|[1-9]\d*)$/.test(total) &&
        Number.isSafeInteger(Number(total)) &&
        header.version === version &&
        header.total === total &&
        Array.isArray(value) &&
        value.length === Math.min(100, Number(total) - keys.size),
      "inventory_incomplete",
    );
    for (const row of value) {
      ctx.verifyObject(row);
      const current = hash(row.library.id);
      if (account === null) account = current;
      ctx.requireState(
        account === current && !keys.has(row.key) && row.version <= version,
        "inventory_drift",
      );
      inspect(row);
      keys.add(row.key);
      digest.update(JSON.stringify([row.key, row.version]));
    }
  } while (keys.size < Number(header.total));
  return {
    account,
    version: header.version,
    count: keys.size,
    complete: true,
    fingerprint: digest.digest("hex"),
  };
}

export async function exact(ctx, path, id) {
  ctx.requireState(itemKey.safeParse(id).success, "invalid_key");
  const { value, version } = await ctx.get(path + "/" + id);
  ctx.verifyObject(value);
  ctx.requireState(value.key === id && value.version === version, "identity_mismatch");
  return { data: value.data, account: hash(value.library.id), version };
}

// Preserve unrelated fields without putting them in a preview, receipt or journal.
function unchanged(data, body) {
  return hash(
    Object.fromEntries(
      Object.entries(data).filter(
        ([key]) => !Object.hasOwn(body, key) && !["dateModified", "version"].includes(key),
      ),
    ),
  );
}
export function patchPlan(ctx, input, item, body) {
  const fields = Object.fromEntries(
    Object.keys(body).map((k) => [k, Object.hasOwn(item.data, k) ? item.data[k] : null]),
  );
  return {
    method: "PATCH",
    path: ctx.items + "/" + input.id,
    target: input.id,
    version: item.version,
    body,
    before: { account: item.account, fields, preserve: unchanged(item.data, body) },
  };
}
export async function readback(plan, key, ctx) {
  const patch = plan.method === "PATCH";
  const item = await exact(ctx, patch ? ctx.items : plan.path, key);
  ctx.requireState(
    item.version > plan.version &&
      (plan.before.account === null || item.account === plan.before.account) &&
      (!patch || (key === plan.target && unchanged(item.data, plan.body) === plan.before.preserve)),
    "unexpected_write_result",
  );
  return item.data;
}

export const titleKey = (s) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
export function doiKey(value) {
  const raw = value
    .normalize("NFKC")
    .trim()
    .replace(/^doi\s*:\s*/i, "");
  if (/^https?:\/\/(?:dx\.)?doi\.org\//i.test(raw)) {
    try {
      return decodeURIComponent(new URL(raw).pathname.slice(1)).normalize("NFKC").toLowerCase();
    } catch {
      return raw.toLowerCase();
    }
  }
  return raw.toLowerCase();
}

export function identifiers(data, ctx) {
  const ids = new Set(
    [data.DOI, ...(data.extra?.match(/^[ \t]*DOI[ \t]*:.*$/gim) ?? [])]
      .filter(Boolean)
      .map(doiKey)
      .filter(Boolean),
  );
  let url;
  if (data.url && URL.canParse(data.url)) {
    const u = new URL(data.url);
    u.hash = "";
    if (/^(?:dx\.)?doi\.org$/.test(u.hostname)) {
      const id = doiKey(u.href);
      if (/^10\.\d{4,9}\/\S+$/u.test(id)) ids.add(id);
      else if (ctx) ctx.requireState(false, "invalid_doi_link");
    } else url = u.href;
  }
  return { ids, url };
}

// Zotero rejects a field outside the item type's schema only after approval,
// which leaves the journal blocked. Journal articles and preprints have fixed
// lists. Any other type takes the fields every supported type has, a field the
// item already carries and a creator role it already uses.
function checkFields(type, fields, ctx, current) {
  const has = (names) => names.some((k) => Object.hasOwn(fields, k));
  let invalid;
  if (type === "preprint") invalid = has(["publicationTitle", "volume", "issue", "pages"]);
  else if (type === "journalArticle") invalid = has(["repository", "archiveID"]);
  else {
    const roles = Array.isArray(current.creators) ? current.creators.map((c) => c?.creatorType) : [];
    invalid =
      Object.keys(fields).some(
        (k) => !["title", "abstractNote", "url", "creators"].includes(k) && !Object.hasOwn(current, k),
      ) ||
      (fields.creators ?? []).some((c) => c.creatorType !== "contributor" && !roles.includes(c.creatorType));
  }
  ctx.requireState(!invalid && identifiers(fields, ctx).ids.size <= 1, "conflicting_article_metadata");
}

// Zotero schema fields mapped to the base field "title" in native item JSON.
const titleFields = new Map([
  ["case", "caseName"],
  ["statute", "nameOfAct"],
  ["email", "subject"],
]);
export const titleField = (itemType) => titleFields.get(itemType) ?? "title";
// A citable record of any Zotero item type. Notes, files and annotations are not.
export const bibliographic = (data) =>
  typeof data.itemType === "string" &&
  Boolean(data.itemType) &&
  !["note", "attachment", "annotation"].includes(data.itemType);
// The title as Zotero stores it for this item type, never taken from an unrelated field.
export const nativeTitle = (data) => data[titleField(data.itemType)];

async function candidates(fields, ctx, repairing = false) {
  const requested = identifiers(fields, ctx);
  ctx.requireState(requested.ids.size <= 1, "identifier_conflict");
  const matches = [];
  const title = fields.title && titleKey(fields.title);
  ctx.requireState((repairing && !fields.title) || Boolean(title), "missing_title");
  const scan = await inventory(ctx, ctx.items + "/top", ({ data }) => {
    ctx.requireState(
      typeof data.itemType === "string" && data.itemType && !data.parentItem,
      "invalid_inventory_item",
    );
    if (!bibliographic(data)) return;
    const tf = titleField(data.itemType);
    const titles = [data[tf]];
    if (tf !== "title" && Object.hasOwn(data, "title")) titles.push(data.title);
    const keys = titles.map((s) => (typeof s === "string" && (repairing || s.length <= 4096) ? titleKey(s) : ""));
    ctx.requireState(
      (repairing || (keys[0] && keys.every((key) => key === keys[0]))) &&
        (!Object.hasOwn(data, "DOI") || typeof data.DOI === "string") &&
        (!Object.hasOwn(data, "extra") || typeof data.extra === "string"),
      "ambiguous_inventory_item",
    );
    const existing = identifiers(data, false);
    const byTitle = Boolean(title && keys.includes(title));
    const byDOI = [...requested.ids].some((id) => existing.ids.has(id));
    const byURL = Boolean(requested.url && requested.url === existing.url);
    if (byTitle || byDOI || byURL)
      matches.push({ id: data.key, revision: data.version, byTitle, byDOI, byURL });
  });
  return { scan, matches };
}

export function registerInventory({ tool, scope, ctx }) {
  tool(
    "library_inventory",
    "Check one candidate against all nontrashed top-level records. Return only scoped matches and completeness.",
    z.strictObject({
      contract: z.literal(scope.contract),
      connection: z.literal(scope.connection),
      library: z.literal(scope.library),
      fields: metadata.required({ title: true }),
    }),
    async ({ fields }) => {
      const { scan, matches } = await candidates(fields, ctx);
      return {
        ...scope,
        fields,
        observedAt: new Date().toISOString(),
        complete: true,
        libraryVersion: scan.version,
        count: scan.count,
        fingerprint: scan.fingerprint,
        matches,
      };
    },
  );
}
async function create({ fields, evidence, itemType }, ctx) {
  // Existing import_article requests without a type refer to journal articles.
  const type = itemType === undefined ? "journalArticle" : itemType;
  checkFields(type, fields, ctx);
  const { scan, matches } = await candidates(fields, ctx);
  ctx.requireState(!matches.length, "possible_duplicate");
  return {
    method: "POST",
    path: ctx.items,
    target: ctx.items,
    version: scan.version,
    body: [{ itemType: type, ...fields }],
    before: { ...scan, evidence },
  };
}

async function repair(input, ctx) {
  const row = await exact(ctx, ctx.items, input.id);
  ctx.requireState(
    bibliographic(row.data) && !row.data.parentItem && row.version === input.revision,
    "stale_or_wrong_article",
  );
  checkFields(row.data.itemType, input.fields, ctx, row.data);
  const tf = titleField(row.data.itemType);
  const body = Object.fromEntries(
    Object.entries(input.fields)
      .map(([k, v]) => [k === "title" ? tf : k, v])
      .filter(([k, v]) => !isDeepStrictEqual(v, row.data[k])),
  );
  if (body.DOI || body.url) {
    const { DOI, url } = { ...row.data, ...body };
    ctx.requireState(identifiers({ DOI, url }, ctx).ids.size <= 1, "conflicting_article_metadata");
  }
  if (body.DOI || body.url || body[tf]) {
    // A formatting-only repair does not introduce a collision. Preserve every
    // requested byte in the PATCH while comparing only newly introduced keys.
    const changed = { ...body };
    if (body[tf]) {
      delete changed[tf];
      const prior = nativeTitle(row.data);
      if (typeof prior !== "string" || titleKey(body[tf]) !== titleKey(prior)) changed.title = body[tf];
    }
    if (body.DOI && row.data.DOI && doiKey(body.DOI) === doiKey(row.data.DOI)) delete changed.DOI;
    if (body.url && row.data.url) {
      const prior = identifiers({ url: row.data.url }, false);
      if (isDeepStrictEqual(identifiers({ url: body.url }, ctx), prior)) delete changed.url;
    }
    if (changed.DOI || changed.url || changed.title) {
      const { matches } = await candidates(changed, ctx, true);
      ctx.requireState(!matches.some((m) => m.id !== input.id), "possible_duplicate");
    }
  }
  ctx.requireState(Object.keys(body).length > 0, "no_change");
  const plan = patchPlan(ctx, input, row, body);
  plan.before.evidence = input.evidence;
  plan.before.itemType = row.data.itemType;
  return plan;
}

async function verify(plan, key, ctx) {
  const data = await readback(plan, key, ctx);
  const fields = plan.method === "PATCH" ? plan.body : plan.body[0];
  return (
    data.itemType === (plan.method === "PATCH" ? plan.before.itemType : fields.itemType) &&
    !data.parentItem &&
    Object.entries(fields).every(([k, v]) => isDeepStrictEqual(data[k], v))
  );
}

export const imports = [
  {
    kind: "import_article",
    schema: z.strictObject({
      kind: z.literal("import_article"),
      itemType: z.enum(["journalArticle", "preprint"]).optional(),
      fields: metadata.required({ title: true }),
      evidence: line,
    }),
    prepare: create,
    verify,
  },
  {
    kind: "repair_article",
    schema: z.strictObject({
      kind: z.literal("repair_article"),
      id: itemKey,
      revision,
      fields: metadata,
      evidence: line,
    }),
    prepare: repair,
    verify,
  },
];
