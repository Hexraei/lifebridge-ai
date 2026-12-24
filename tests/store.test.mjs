import test from "node:test";
import assert from "node:assert/strict";
import {
  CACHE_PREFIX,
  LEGACY_LAST_BRIEF_KEY,
  OPT_IN_KEY,
  SAVED_BRIEF_KEY,
  SAVED_TTL_MS,
  clearAll,
  clearSavedReport,
  isOptedIn,
  purgeLegacy,
  readSavedBrief,
  saveBrief,
  setOptedIn,
  storedState
} from "../assets/store.js";

// The smallest thing that behaves like localStorage, so these tests describe
// the records and their lifetimes rather than a browser.
class MemoryStorage {
  constructor(entries = {}) {
    this.map = new Map(Object.entries(entries));
  }

  get length() {
    return this.map.size;
  }

  key(index) {
    return Array.from(this.map.keys())[index] ?? null;
  }

  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }

  setItem(key, value) {
    this.map.set(key, String(value));
  }

  removeItem(key) {
    this.map.delete(key);
  }
}

const brief = { brief: { headline: "Water rising near the school" }, meta: { model: "test" } };

test("a saved brief is readable inside its 12 hours", () => {
  const storage = new MemoryStorage();
  const savedAt = 1_000_000;
  const expires = saveBrief(storage, brief, savedAt);
  assert.equal(expires, savedAt + SAVED_TTL_MS);
  assert.deepEqual(readSavedBrief(storage, savedAt + 60_000), brief);
});

test("a saved brief expires on read and is deleted, not left behind", () => {
  const storage = new MemoryStorage();
  const savedAt = 1_000_000;
  saveBrief(storage, brief, savedAt);
  assert.equal(readSavedBrief(storage, savedAt + SAVED_TTL_MS + 1), null);
  assert.equal(storage.getItem(SAVED_BRIEF_KEY), null);
  assert.deepEqual(storedState(storage, savedAt + SAVED_TTL_MS + 1), { saved: false, expires: null, cached: 0 });
});

test("an hour short of the limit the brief is still there", () => {
  const storage = new MemoryStorage();
  const savedAt = 1_000_000;
  saveBrief(storage, brief, savedAt);
  assert.deepEqual(readSavedBrief(storage, savedAt + SAVED_TTL_MS - 1), brief);
  assert.equal(storedState(storage, savedAt + SAVED_TTL_MS - 1).saved, true);
});

test("the old unexpiring last-brief record is deleted on load", () => {
  const storage = new MemoryStorage({ [LEGACY_LAST_BRIEF_KEY]: JSON.stringify({ payload: brief, at: 1 }) });
  assert.equal(purgeLegacy(storage), true);
  assert.equal(storage.getItem(LEGACY_LAST_BRIEF_KEY), null);
  // Nothing reads it, so a browser that never ran this build cannot restore it.
  assert.equal(readSavedBrief(storage), null);
  assert.equal(purgeLegacy(storage), false);
});

test("offline saving is off until the visitor asks for it", () => {
  const storage = new MemoryStorage();
  assert.equal(isOptedIn(storage), false);
  setOptedIn(storage, true);
  assert.equal(isOptedIn(storage), true);
  assert.equal(storage.getItem(OPT_IN_KEY), "1");
  setOptedIn(storage, false);
  assert.equal(isOptedIn(storage), false);
  assert.equal(storage.getItem(OPT_IN_KEY), null);
});

test("clearing the saved report removes it and the old record, and keeps the five-minute cache", () => {
  const storage = new MemoryStorage({
    [SAVED_BRIEF_KEY]: JSON.stringify({ payload: brief, expires: Date.now() + 1000 }),
    [LEGACY_LAST_BRIEF_KEY]: "{}",
    [`${CACHE_PREFIX}abc`]: JSON.stringify({ payload: brief, expires: Date.now() + 1000 })
  });
  assert.equal(clearSavedReport(storage), 2);
  assert.equal(storage.getItem(SAVED_BRIEF_KEY), null);
  assert.equal(storage.getItem(LEGACY_LAST_BRIEF_KEY), null);
  assert.notEqual(storage.getItem(`${CACHE_PREFIX}abc`), null);
  assert.equal(clearSavedReport(storage), 0);
});

test("clear-all wipes every record the demo wrote and nothing else", () => {
  const storage = new MemoryStorage({
    [SAVED_BRIEF_KEY]: JSON.stringify({ payload: brief, expires: Date.now() + 1000 }),
    [LEGACY_LAST_BRIEF_KEY]: "{}",
    [OPT_IN_KEY]: "1",
    [`${CACHE_PREFIX}one`]: "{}",
    [`${CACHE_PREFIX}two`]: "{}",
    "some-other-site:token": "keep me"
  });
  assert.equal(clearAll(storage), 5);
  assert.deepEqual(Array.from(storage.map.keys()), ["some-other-site:token"]);
  assert.equal(clearAll(storage), 0);
});

test("a corrupt saved record is dropped instead of thrown", () => {
  const storage = new MemoryStorage({ [SAVED_BRIEF_KEY]: "{not json" });
  assert.equal(readSavedBrief(storage), null);
  assert.equal(storage.getItem(SAVED_BRIEF_KEY), null);
});

test("a saved record without an expiry is treated as expired", () => {
  const storage = new MemoryStorage({ [SAVED_BRIEF_KEY]: JSON.stringify({ payload: brief, at: Date.now() }) });
  assert.equal(readSavedBrief(storage), null);
  assert.equal(storage.getItem(SAVED_BRIEF_KEY), null);
});

test("storedState counts cached analyses without exposing them", () => {
  const storage = new MemoryStorage({
    [`${CACHE_PREFIX}a`]: "{}",
    [`${CACHE_PREFIX}b`]: "{}",
    [SAVED_BRIEF_KEY]: JSON.stringify({ payload: brief, expires: Date.now() + 5000 })
  });
  const state = storedState(storage);
  assert.equal(state.saved, true);
  assert.equal(state.cached, 2);
  assert.ok(state.expires > Date.now());
});

test("everything degrades quietly when storage is unavailable", () => {
  assert.equal(purgeLegacy(null), false);
  assert.equal(saveBrief(null, brief), null);
  assert.equal(saveBrief(new MemoryStorage(), null), null);
  assert.equal(readSavedBrief(null), null);
  assert.equal(isOptedIn(null), false);
  assert.equal(setOptedIn(null, true), false);
  assert.equal(clearSavedReport(null), 0);
  assert.equal(clearAll(null), 0);
  assert.deepEqual(storedState(null), { saved: false, expires: null, cached: 0 });
});

test("a storage that throws is not allowed to break the page", () => {
  const hostile = {
    length: 1,
    key() {
      throw new Error("blocked");
    },
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
    removeItem() {
      throw new Error("blocked");
    }
  };
  assert.equal(purgeLegacy(hostile), false);
  assert.equal(saveBrief(hostile, brief), null);
  assert.equal(readSavedBrief(hostile), null);
  assert.equal(isOptedIn(hostile), false);
  assert.equal(setOptedIn(hostile, true), false);
  assert.equal(clearAll(hostile), 0);
  assert.deepEqual(storedState(hostile), { saved: false, expires: null, cached: 0 });
});
