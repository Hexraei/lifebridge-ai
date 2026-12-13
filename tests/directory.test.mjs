import test from "node:test";
import assert from "node:assert/strict";
import { RESOURCES, VERIFIED_ON } from "../functions/api/_directory.js";
import { resolveResources } from "../functions/api/analyze.js";

test("every resource has a stable id, an official source and a way to reach it", () => {
  const ids = new Set();
  for (const entry of RESOURCES) {
    assert.match(entry.id, /^[a-z0-9-]+$/, `bad id: ${entry.id}`);
    assert.ok(!ids.has(entry.id), `duplicate id: ${entry.id}`);
    ids.add(entry.id);
    assert.ok(entry.name && entry.org, `${entry.id} needs a name and an organisation`);
    assert.ok(entry.phone || entry.url, `${entry.id} needs a phone or a portal`);
    assert.match(entry.source, /^https:\/\//, `${entry.id} source must be https`);
    assert.ok(entry.note && entry.note.length > 20, `${entry.id} needs a note for the reader`);
  }
});

test("phone numbers are digits, spaces, plus and hyphens only", () => {
  for (const entry of RESOURCES.filter((r) => r.phone)) {
    assert.match(entry.phone, /^\+?[\d\s-]{3,20}$/, `${entry.id} phone looks malformed: ${entry.phone}`);
  }
});

test("the directory carries the date it was checked", () => {
  assert.match(VERIFIED_ON, /^\d{4}-\d{2}-\d{2}$/);
});

test("a resource id the model invented is dropped", () => {
  const picked = resolveResources([{ id: "invented-helpline", why: "made up" }], "flood", "MODERATE");
  assert.equal(picked.length, 0);
});

test("a real pick keeps its number and its source", () => {
  const picked = resolveResources([{ id: "ndrf", why: "flood rescue" }], "flood", "HIGH");
  const ndrf = picked.find((r) => r.id === "ndrf");
  assert.ok(ndrf, "ndrf should survive resolution");
  assert.equal(ndrf.phone, "+91-9711077372");
  assert.equal(ndrf.source, "https://ndrf.gov.in/");
});

test("high and critical incidents always surface 112", () => {
  for (const level of ["CRITICAL", "HIGH"]) {
    const picked = resolveResources([], "fire", level);
    assert.ok(picked.some((r) => r.id === "erss-112"), `${level} should add 112`);
  }
});

test("moderate urgency does not get 112 forced in either", () => {
  const picked = resolveResources([], "flood", "MODERATE");
  assert.equal(picked.some((r) => r.id === "erss-112"), false);
});

test("a low-urgency report does not get 112 forced in", () => {
  const picked = resolveResources([], "food_shortage", "LOW");
  assert.equal(picked.some((r) => r.id === "erss-112"), false);
});
