import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { bibliographic, itemKey, revision, line, inventory, exact, patchPlan, readback } from "./imports.mjs";

const collections = "users/0/collections";
const items = "users/0/items";
const fold = (s) => s.normalize("NFKC").trim().toLowerCase();
const target = { id: itemKey, revision };

// Tags, collections and child notes exist on every top-level bibliographic type.
async function article({ id, revision }, ctx) {
  const row = await exact(ctx, items, id);
  ctx.requireState(
    row.version === revision && bibliographic(row.data) && !row.data.parentItem,
    "stale_or_wrong_article",
  );
  return row;
}

async function create({ name }, ctx) {
  const scan = await inventory(ctx, collections, ({ data }) => {
    ctx.requireState(
      typeof data.name === "string" && fold(data.name) && fold(data.name) !== fold(name),
      "ambiguous_collection",
    );
  });
  return {
    method: "POST",
    path: collections,
    target: collections,
    version: scan.version,
    body: [{ name, parentCollection: false }],
    before: scan,
  };
}

async function tag(input, ctx) {
  const row = await article(input, ctx);
  const tags = z
    .array(z.strictObject({ tag: line, type: z.union([z.literal(0), z.literal(1)]).optional() }))
    .max(199)
    .parse(row.data.tags);
  ctx.requireState(!tags.some((t) => fold(t.tag) === fold(input.tag)), "already_tagged");
  return patchPlan(input, row, { tags: [...tags, { tag: input.tag }] });
}

async function membership(input, ctx) {
  const row = await article(input, ctx);
  const collection = await exact(ctx, collections, input.collection);
  const ids = z
    .array(itemKey)
    .max(input.operation === "add" ? 199 : 200)
    .parse(row.data.collections);
  const adding = input.operation === "add";
  ctx.requireState(
    collection.account === row.account &&
      (collection.data.parentCollection === false ||
        itemKey.safeParse(collection.data.parentCollection).success) &&
      typeof collection.data.name === "string" &&
      collection.data.name.trim() &&
      new Set(ids).size === ids.length &&
      adding !== ids.includes(input.collection),
    "invalid_membership",
  );
  const next = adding ? [...ids, input.collection] : ids.filter((id) => id !== input.collection);
  const plan = patchPlan(input, row, { collections: next });
  plan.before.collection = {
    id: input.collection,
    name: collection.data.name,
    parent: collection.data.parentCollection,
    revision: collection.version,
  };
  return plan;
}

// Only text inside a paragraph. No caller-supplied tags, attributes or links.
function encode(text) {
  return (
    "<p>" +
    text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\n", "<br>") +
    "</p>"
  );
}
function normalize(html) {
  return html
    .trim()
    .replace(/^<div data-schema-version="\d+">([\s\S]*)<\/div>$/, "$1")
    .trim()
    .replace(/<br\s*\/?>(?:\r?\n)?/g, "<br>")
    .replaceAll("&quot;", '"')
    .replace(/&#(?:39|x27);/gi, "'");
}

async function note(input, ctx) {
  const row = await article(input, ctx);
  const html = encode(input.text);
  const children = await inventory(ctx, items + "/" + input.id + "/children", ({ data }) => {
    ctx.requireState(
      data.parentItem === input.id && ["note", "attachment"].includes(data.itemType),
      "wrong_child",
    );
    if (data.itemType === "note") ctx.requireState(normalize(data.note) !== html, "existing_note");
  });
  ctx.requireState(
    (children.account === null || children.account === row.account) && row.version <= children.version,
    "wrong_parent",
  );
  return {
    method: "POST",
    path: items,
    target: items,
    version: children.version,
    body: [{ itemType: "note", parentItem: input.id, note: html }],
    before: { ...children, account: row.account, parent: input.id, revision: row.version },
  };
}

async function verify(plan, key, ctx) {
  const data = await readback(plan, key, ctx);
  if (plan.path === collections) return data.name === plan.body[0].name && data.parentCollection === false;
  if (plan.method === "POST") {
    return (
      data.itemType === "note" &&
      data.parentItem === plan.before.parent &&
      normalize(data.note) === plan.body[0].note
    );
  }
  if (plan.body.tags) {
    const sorted = (tags) =>
      tags.map((t) => [t.tag, t.type ?? 0]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return isDeepStrictEqual(sorted(data.tags), sorted(plan.body.tags));
  }
  const collection = await exact(ctx, collections, plan.before.collection.id);
  return (
    collection.account === plan.before.account &&
    collection.data.name === plan.before.collection.name &&
    collection.data.parentCollection === plan.before.collection.parent &&
    collection.version === plan.before.collection.revision &&
    isDeepStrictEqual(data.collections.toSorted(), plan.body.collections.toSorted())
  );
}

const text = z
  .string()
  .min(1)
  .max(4000)
  .refine((s) => Boolean(s.trim()) && !/[\p{Cc}\p{Cf}]/u.test(s.replaceAll("\n", "")));
function operation(kind, fields, prepare) {
  return { kind, schema: z.strictObject({ kind: z.literal(kind), ...fields }), prepare, verify };
}
export const organization = [
  operation("create_collection", { name: line }, create),
  operation("membership", { ...target, collection: itemKey, operation: z.enum(["add", "remove"]) }, membership),
  operation("add_tag", { ...target, tag: line }, tag),
  operation("add_note", { ...target, text }, note),
];
