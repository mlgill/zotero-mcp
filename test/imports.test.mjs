import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./imports-host.mjs";

test("a grant without a visible Zotero dialog must not create the paper", async (t) => {
  const { preview, apply, load } = await fixture(t, { version: 1, items: [], hiddenDialog: true });
  const plan = await preview({
    kind: "import_article",
    fields: { title: "Disposable acceptance" },
    evidence: "Synthetic record",
  });
  const refusal = await apply(plan, true);
  assert.equal(refusal.error, "dialog_not_confirmed");
  assert.deepEqual((await load()).items, []);
});

test("an existing DOI on a later page prevents a duplicate, and a reviewed repair preserves unrelated data", async (t) => {
  const items = Array.from({ length: 101 }, (_, i) => ({
    itemType: "journalArticle",
    version: 1,
    key:
      "ABCDE" +
      i
        .toString(8)
        .padStart(3, "0")
        .replace(/\d/g, (d) => String(Number(d) + 2)),
    title: "Study " + i,
    tags: [],
  }));
  const existing = items.at(-1);
  existing.extra = "  DOI : https://doi.org/10.1234/Study%28X%29";
  existing.DOI = "10.1234/legacy";
  existing.url = "https://doi.org/10.1234/legacy";
  items[0].title = existing.title;
  items[0].DOI = existing.DOI;
  items[0].url = existing.url;
  items[1].url = "https://doi.org/10.1234/cafe%CC%81";
  existing.tags = [{ tag: "Keep" }];
  const { inventory, preview, apply, load, save } = await fixture(t, { version: 2, items });
  const candidate = {
    kind: "import_article",
    fields: { title: "Another report", DOI: "10.1234/study(x)" },
    evidence: "Reviewed title page",
  };
  const report = await inventory(candidate.fields);
  assert.equal(report.complete, true);
  assert.equal(report.count, 101);
  assert.equal(report.matches[0].id, existing.key);
  await preview(candidate, true);
  const alternate = { title: "Alternate", DOI: "10.1234/café" };
  assert.deepEqual(
    (await inventory(alternate)).matches.map((m) => m.id),
    [items[1].key],
  );
  await preview({ ...candidate, fields: alternate }, true);
  candidate.fields.DOI = "10.1234/other";
  const stale = await preview(candidate);
  await save({ version: 3, items });
  await apply(stale, true);
  assert.equal((await load()).items.length, 101);
  const receipt = await apply(await preview(candidate));
  assert.equal(receipt.status, "verified");
  assert.equal((await load()).items.at(-1).key, receipt.key);
  await preview(candidate, true);
  const repair = {
    kind: "repair_article",
    id: existing.key,
    revision: 1,
    fields: { title: "Corrected" },
    evidence: "Checked publisher record",
  };
  await preview({ ...repair, fields: { DOI: "10.1234/other", url: "https://doi.org/10.1234/other" } }, true);
  await preview({ ...repair, fields: { DOI: "10.1234/new" } }, true);
  await preview({ ...repair, fields: { url: "https://doi.org/%XX" } }, true);
  await preview({
    ...repair,
    fields: { title: "STUDY: 100", DOI: "10.1234/LEGACY", url: "https://doi.org/10.1234/LEGACY" },
  });
  await preview(
    {
      ...repair,
      fields: { title: "STUDY: 100", DOI: "10.1234/other", url: "https://doi.org/10.1234/other" },
    },
    true,
  );
  await apply(await preview(repair));
  await apply(
    await preview({ ...repair, id: receipt.key, revision: 4, fields: { title: "Different wording" } }),
  );
  await preview(candidate, true);
  const db = await load();
  assert.equal(db.items.length, 102);
  assert.deepEqual(db.items[100], { ...existing, title: "Corrected", version: 5 });
  await preview(repair, true);
});

test("accidental Always Allow warns the operator and prevents further changes", async (t) => {
  const { preview, apply, load } = await fixture(t, { version: 1, items: [], always: true });
  const action = { kind: "import_article", fields: { title: "Test paper" }, evidence: "Synthetic record" };
  assert.equal((await apply(await preview(action), true)).error, "remembered_grant");
  await preview(action, true);
  assert.deepEqual((await load()).items, []);
});

test("a lost authorization response keeps the journal blocked until reconciled", async (t) => {
  const { preview, apply, load } = await fixture(t, { version: 1, items: [], lostGrant: true });
  const action = { kind: "import_article", fields: { title: "Synthetic paper" }, evidence: "Test" };
  assert.equal((await apply(await preview(action), true)).error, "authorization_unknown");
  await preview(action, true);
  assert.deepEqual((await load()).items, []);
});

test("a case, statute and email allow unrelated imports but still block duplicates", async (t) => {
  const items = [
    { key: "CASE2222", itemType: "case", caseName: "Reed v. Vale", court: "Example Court" },
    { key: "LAWS2222", itemType: "statute", nameOfAct: "River Act", code: "Example Code" },
    { key: "MEMS2222", itemType: "email", subject: "River Act", extra: "DOI: 10.1234/river" },
    { key: "PAPR2222", itemType: "journalArticle", title: "Water quality" },
  ].map((row) => ({ ...row, version: 1, tags: [], collections: [], creators: [] }));
  const { inventory, preview, apply, load, save } = await fixture(t, { version: 1, items });
  const action = (fields) => ({ kind: "import_article", fields, evidence: "Synthetic journal entry" });
  const fresh = { title: "Coastal erosion" };
  for (const [fields, keys] of [
    [{ title: "Reed v Vale" }, ["CASE2222"]],
    [{ title: "RIVER ACT" }, ["LAWS2222", "MEMS2222"]],
    [{ ...fresh, DOI: "10.1234/River" }, ["MEMS2222"]],
    [{ title: "Water quality" }, ["PAPR2222"]],
  ]) {
    const report = await inventory(fields);
    assert.equal(report.count, items.length);
    assert.deepEqual(report.matches.map((m) => m.id), keys);
    await preview(action(fields), true);
  }
  assert.equal((await apply(await preview(action(fresh)))).status, "verified");
  assert.equal((await load()).items.at(-1).title, fresh.title);
  for (const invalid of [
    { caseName: "", subject: "Unrelated" },
    { title: "Conflicting title" },
    { caseName: undefined, title: "Bogus" },
  ]) {
    await save({ version: 3, items: [{ ...items[0], ...invalid }] });
    await preview(action({ title: "New study" }), true);
  }
});
