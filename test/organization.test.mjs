import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./imports-host.mjs";

test("organizing one article preserves unrelated memberships and automatic tags, and parent notes stay plain text", async (t) => {
  const id = "PAPR2345",
    old = "KEEP2345";
  const item = {
    key: id,
    itemType: "journalArticle",
    version: 1,
    title: "Synthetic",
    collections: [old],
    tags: [{ tag: "Keep", type: 1 }],
  };
  const { preview, apply, load, save } = await fixture(t, {
    items: [item],
    collections: [{ key: old, version: 1, name: "Keep", parentCollection: false }],
    version: 1,
  });
  async function change(action) {
    const result = await apply(await preview(action));
    assert.equal(result.status, "verified");
    return result.key;
  }
  const create = { kind: "create_collection", name: "Review" };
  const collection = await change(create);
  await preview(create, true);
  const membership = { kind: "membership", id, revision: 1, collection, operation: "add" };
  await change(membership);
  assert.deepEqual((await load()).items[0].collections, [old, collection]);
  await change({ kind: "add_tag", id, revision: 3, tag: "Reviewed" });
  await preview({ ...membership, operation: "remove" }, true);
  await change({ ...membership, revision: 4, operation: "remove" });
  const note = { kind: "add_note", id, revision: 5, text: "π <script>\nA & B" };
  await change(note);
  await preview(note, true);
  const db = await load();
  assert.deepEqual(db.items[0].collections, [old]);
  assert.deepEqual(db.items[0].tags, [...item.tags, { tag: "Reviewed" }]);
  assert.equal(db.items.length, 2);
  assert.equal(db.items[1].parentItem, id);
  assert.equal(db.items[1].note, '<div data-schema-version="9"><p>π &lt;script&gt;<br />A &amp; B</p></div>');
  assert.equal(db.collections.length, 2);
  await save({ ...db, moveDuringPatch: true });
  await apply(await preview({ ...membership, revision: db.items[0].version }), true);
  await preview(create, true);
});

test("a book and a conference paper can be organized and corrected, but never given a field their type may lack", async (t) => {
  const shelf = "KEEP2345";
  const common = {
    version: 1,
    tags: [],
    collections: [],
    creators: [{ creatorType: "author", lastName: "Reed", firstName: "A" }],
  };
  const book = { ...common, key: "BOOK2345", itemType: "book", title: "Field handbok", date: "2019" };
  const talk = { ...common, key: "CONF2345", itemType: "conferencePaper", title: "Session notes", DOI: "10.1234/talk" };
  const memo = { key: "MEMO2345", itemType: "note", version: 1, note: "<p>Loose</p>", tags: [], collections: [] };
  const { preview, apply, load } = await fixture(t, {
    items: [book, talk, memo],
    collections: [{ key: shelf, version: 1, name: "Shelf", parentCollection: false }],
    version: 1,
  });
  const find = async (key) => (await load()).items.find((item) => item.key === key);
  const on = async (key) => ({ id: key, revision: (await find(key)).version });
  async function change(action) {
    assert.equal((await apply(await preview(action))).status, "verified");
  }
  const repair = async (key, fields) => ({
    ...(await on(key)),
    kind: "repair_article",
    fields,
    evidence: "Synthetic title page",
  });

  await change({ ...(await on(book.key)), kind: "add_tag", tag: "Reviewed" });
  await change({ ...(await on(book.key)), kind: "membership", collection: shelf, operation: "add" });
  await change({ ...(await on(talk.key)), kind: "add_note", text: "Ask about the dataset" });
  // Every supported type has a title and an abstract. The book already has a date.
  await change(await repair(book.key, { title: "Field handbook" }));
  await change(await repair(book.key, { date: "2020" }));
  await change(await repair(book.key, { abstractNote: "Survey" }));
  const author = { creatorType: "author", lastName: "Reed", firstName: "Ana" };
  await change(await repair(talk.key, { creators: [author] }));
  await preview(await repair(talk.key, { DOI: "10.1234/talk2" }));

  // The server cannot show these belong to the type, so it never sends them.
  await preview(await repair(book.key, { pages: "10-12" }), true);
  await preview(await repair(book.key, { DOI: "10.1234/book" }), true);
  await preview(await repair(talk.key, { publicationTitle: "Proceedings" }), true);
  await preview(await repair(talk.key, { creators: [{ ...author, creatorType: "editor" }] }), true);
  // A standalone note is not a bibliographic record.
  await preview({ ...(await on(memo.key)), kind: "add_tag", tag: "Reviewed" }, true);
  await preview(await repair(memo.key, { title: "Loose" }), true);

  const db = await load();
  assert.deepEqual(db.items[0], {
    ...book,
    version: db.items[0].version,
    tags: [{ tag: "Reviewed" }],
    collections: [shelf],
    title: "Field handbook",
    date: "2020",
    abstractNote: "Survey",
  });
  assert.deepEqual(db.items[1], { ...talk, version: db.items[1].version, creators: [author] });
  assert.deepEqual(db.items[2], memo);
  assert.equal(db.items.length, 4);
  assert.equal(db.items[3].itemType, "note");
  assert.equal(db.items[3].parentItem, talk.key);
});

test("any bibliographic type can be organized, and a case title repair updates caseName", async (t) => {
  const shelf = "KEEP2345";
  const common = { version: 1, tags: [], collections: [], creators: [] };
  const law = { ...common, key: "CASE2345", itemType: "case", caseName: "Reed v. Vale" };
  const talk = { ...common, key: "TALK2345", itemType: "presentation", title: "Lab seminar" };
  const { preview, apply, load } = await fixture(t, {
    items: [law, talk],
    collections: [{ key: shelf, version: 1, name: "Shelf", parentCollection: false }],
    version: 1,
  });
  const find = async (key) => (await load()).items.find((item) => item.key === key);
  const on = async (key) => ({ id: key, revision: (await find(key)).version });
  async function change(action) {
    assert.equal((await apply(await preview(action))).status, "verified");
  }
  await change({ ...(await on(law.key)), kind: "add_tag", tag: "Precedent" });
  await change({ ...(await on(talk.key)), kind: "membership", collection: shelf, operation: "add" });
  await change({
    ...(await on(law.key)),
    kind: "repair_article",
    fields: { title: "Reed v. Coast", abstractNote: "Holding" },
    evidence: "Synthetic reporter",
  });
  // A case does not carry a date field in Zotero's schema, so preview refuses it.
  await preview(
    { ...(await on(law.key)), kind: "repair_article", fields: { date: "2024" }, evidence: "Synthetic reporter" },
    true,
  );
  // Repairing a case title to match another record's title is refused as a duplicate.
  await preview(
    { ...(await on(law.key)), kind: "repair_article", fields: { title: "Lab seminar" }, evidence: "Synthetic reporter" },
    true,
  );
  const db = await load();
  assert.deepEqual(db.items[0], {
    ...law,
    version: db.items[0].version,
    tags: [{ tag: "Precedent" }],
    caseName: "Reed v. Coast",
    abstractNote: "Holding",
  });
  assert.deepEqual(db.items[1], {
    ...talk,
    version: db.items[1].version,
    collections: [shelf],
  });
});

test("a group tag reaches only the selected group, even for an item key shared with another library", async (t) => {
  const id = "PAPR2345";
  const db = { group: 123, version: 1, items: [
    { key: id, itemType: "journalArticle", title: "Study", version: 1, tags: [] },
  ] };
  const host = await fixture(t, db, "groups/123");
  assert.equal((await host.capabilities()).library, "groups/123");
  const selector = { kind: "records", ids: [id] };
  await host.call("library_snapshot", { selector, library: "users/0" }, true);
  const snapshot = await host.call("library_snapshot", { selector }, false);
  assert.equal(snapshot.records[0].id, id);
  const action = { kind: "add_tag", id, revision: 1, tag: "Reviewed" };
  for (const wrongLibrary of [{ type: "user", id: 123 }, { type: "group", id: 456 }]) {
    await host.save({ ...db, wrongLibrary });
    await host.preview(action, true);
    await host.call("library_snapshot", { selector }, true);
  }
  await host.save(db);
  const preview = await host.preview(action);
  assert.equal(preview.plan.path, "groups/123/items/" + id);
  assert.equal((await host.apply(preview)).status, "verified");
  assert.deepEqual((await host.load()).items[0].tags, [{ tag: "Reviewed" }]);
});
