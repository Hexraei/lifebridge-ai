import test from "node:test";
import assert from "node:assert/strict";
import { HIDDEN_MARK, encodeShare, decodeShare, redactPayload, slimPayload, b64urlEncode, b64urlDecode } from "../assets/share.js";

const payload = {
  brief: { headline: "Flood near the school", urgency: { level: "CRITICAL", score: 92 } },
  resources: [{ id: "erss-112", phone: "112", source: "https://112.gov.in/" }],
  meta: { model: "gemini-3-flash-preview", generated_at: "2026-12-13T05:00:00.000Z", directory_verified_on: "2026-12-13" }
};

test("a share link survives the round trip", async () => {
  const token = await encodeShare(slimPayload(payload));
  const back = await decodeShare(token);
  assert.equal(back.brief.headline, payload.brief.headline);
  assert.equal(back.brief.urgency.level, "CRITICAL");
  assert.equal(back.resources[0].phone, "112");
  assert.equal(back.meta.model, "gemini-3-flash-preview");
});

test("the shared payload carries no attachment names, sizes or upstream text", () => {
  const slim = slimPayload({
    ...payload,
    meta: { ...payload.meta, attachments: [{ name: "private-photo.jpg", type: "image/jpeg", bytes: 900000 }], offline_reason: "429 upstream" }
  });
  assert.deepEqual(Object.keys(slim.meta).sort(), ["directory_verified_on", "generated_at", "model", "offline"]);
  const serialised = JSON.stringify(slim);
  assert.equal(serialised.includes("private-photo"), false);
  assert.equal(serialised.includes("429"), false);
});

test("a truncated link throws rather than half-loading", async () => {
  const token = await encodeShare(slimPayload(payload));
  await assert.rejects(() => decodeShare(token.slice(0, 20)));
});

test("base64url survives characters that would break a query string", () => {
  const bytes = new TextEncoder().encode("?&=%+#/ and हिंदी");
  const round = new TextDecoder().decode(b64urlDecode(b64urlEncode(bytes)));
  assert.equal(round, "?&=%+#/ and हिंदी");
  assert.match(b64urlEncode(bytes), /^[A-Za-z0-9_-]+$/);
});

const SOURCE = "Ravi and Sunita are stuck on the roof near Perungalathur bridge, water is rising";

function sample() {
  return {
    brief: {
      headline: "Ravi and Sunita are trapped near Perungalathur bridge",
      situation: "Ravi is on the roof with Sunita at the school near Perungalathur bridge.",
      stated_vs_inferred: "",
      confidence_note: "Clear report.",
      urgency: { level: "CRITICAL", score: 90, rationale: "People are trapped at Perungalathur." },
      key_facts: [{ label: "Location", value: "Perungalathur bridge" }],
      people_at_risk: ["Ravi", "Sunita"],
      risks: ["Drowning"],
      actions: [{ when: "Now", step: "Call 112", detail: "Give the school name and the bridge." }],
      missing_info: []
    },
    resources: [{ name: "Emergency Response Support System (ERSS)", org: "Ministry of Home Affairs" }],
    meta: { model: "test" }
  };
}

test("hiding the place and the names leaves neither in the payload", () => {
  const { payload, hidden } = redactPayload(sample(), SOURCE, { hidePlace: true, hideNames: true });
  const text = JSON.stringify(payload.brief);
  assert.ok(!text.includes("Perungalathur"), "the exact place must be gone");
  assert.ok(!text.includes("Ravi"), "a name from the report must be gone");
  assert.ok(!text.includes("Sunita"), "a name from the report must be gone");
  assert.ok(text.includes(HIDDEN_MARK), "hidden text is replaced, not deleted");
  assert.equal(hidden.filter((h) => h.kind === "place").length >= 1, true, "the place is reported as hidden");
  assert.equal(hidden.filter((h) => h.kind === "name").length, 2, "both names are reported as hidden");
});

test("nothing is hidden unless the sender asks for it", () => {
  const original = sample();
  const { payload, hidden } = redactPayload(original, SOURCE, {});
  assert.equal(payload, original, "the payload is returned untouched");
  assert.equal(hidden.length, 0);
});

test("a redacted link still decodes to the same shape", async () => {
  const { payload } = redactPayload(sample(), SOURCE, { hidePlace: true, hideNames: true });
  const token = await encodeShare(slimPayload(payload));
  const back = await decodeShare(token);
  assert.deepEqual(Object.keys(back).sort(), ["brief", "meta", "resources"]);
  assert.equal(back.brief.urgency.level, "CRITICAL");
  assert.equal(back.brief.key_facts.length, 1);
});

test("the place is hidden even when the report text never spelled it out", () => {
  const { payload } = redactPayload(sample(), "someone is stuck on a roof", { hidePlace: true });
  assert.ok(!JSON.stringify(payload.brief).includes("Perungalathur"));
});
