import test from "node:test";
import assert from "node:assert/strict";
import { ATTEMPT_TIMEOUT_MS, TOTAL_BUDGET_MS, onRequestPost } from "../functions/api/analyze.js";

const ENV = { GEMINI_API_KEY: "test-key" };

let ipCounter = 0;

function post(fields) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (Array.isArray(value)) value.forEach((v) => body.append(key, v));
    else body.append(key, value);
  }
  ipCounter += 1;
  const request = new Request("http://local/api/analyze", { method: "POST", body });
  // Each test is a different visitor, so the rate limiter never leaks across tests.
  request.headers.set("x-nf-client-connection-ip", `198.51.100.${ipCounter}`);
  return request;
}

function geminiReply(text, status = 200) {
  return new Response(JSON.stringify({
    candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }]
  }), { status, headers: { "content-type": "application/json" } });
}

const GOOD = JSON.stringify({
  output_language: "English",
  headline: "Flood water rising around a school",
  hazard_type: "flood",
  urgency: { level: "CRITICAL", score: 92, rationale: "Children trapped with water rising." },
  situation: "Children are on the first floor with water rising.",
  key_facts: [{ label: "Location", value: "Perungalathur" }],
  people_at_risk: ["20 children"],
  risks: ["Drowning"],
  actions: [{ when: "Now", step: "Call 112", detail: "Give the school name." }],
  resource_picks: [{ id: "ndrf", why: "Flood rescue" }],
  missing_info: ["Exact street"],
  stated_vs_inferred: "Place and count are stated.",
  confidence: "high",
  confidence_note: "Clear report."
});

test("a well-formed model answer becomes a brief with resolved resources", async (t) => {
  t.mock.method(globalThis, "fetch", async () => geminiReply(GOOD));
  const res = await onRequestPost({ request: post({ text: "flood at the school", language: "English" }), env: ENV });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.brief.urgency.level, "CRITICAL");
  assert.ok(body.resources.some((r) => r.id === "ndrf"));
  assert.ok(body.resources.some((r) => r.id === "erss-112"), "critical incidents get 112");
  assert.equal(body.meta.offline, undefined);
});

test("a malformed model answer does not crash the handler", async (t) => {
  t.mock.method(globalThis, "fetch", async () => geminiReply("Sure! Here is a plan instead of JSON."));
  const res = await onRequestPost({ request: post({ text: "fire in the market", language: "auto" }), env: ENV });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.meta.offline, true, "falls back to the labelled checklist");
  assert.ok(body.brief.actions.length > 0);
});

test("a Gemini outage falls back instead of failing", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("upstream down", { status: 500 }));
  const res = await onRequestPost({ request: post({ text: "building collapsed, people inside" }), env: ENV });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.meta.offline, true);
  assert.equal(body.brief.hazard_type, "building_collapse");
  assert.ok(body.resources.some((r) => r.id === "erss-112"));
});

test("two model timeouts are labelled a timeout, not a key error", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls += 1;
    throw new Error("The operation was aborted due to timeout");
  });
  const res = await onRequestPost({ request: post({ text: "water is rising fast near the bridge and people are on the roof" }), env: ENV });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.meta.offline, true);
  assert.equal(body.meta.offline_code, "timeout");
  assert.equal(calls, 2, "each model gets one attempt before the checklist");
});

test("a key the API refuses is not reported as a timeout", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({ error: { code: 400 } }), { status: 400 }));
  const res = await onRequestPost({ request: post({ text: "smoke coming out of the shop on the main road" }), env: ENV });
  const body = await res.json();
  assert.equal(body.meta.offline, true);
  assert.equal(body.meta.offline_code, "unavailable");
});

test("the model budget fits two attempts and stays inside the page's 45 s", () => {
  assert.ok(ATTEMPT_TIMEOUT_MS >= 10000, "a slow but working model gets ten seconds");
  assert.ok(TOTAL_BUDGET_MS >= ATTEMPT_TIMEOUT_MS * 2, "both models get a full attempt");
  assert.ok(TOTAL_BUDGET_MS < 45000, "the page gives up at 45 s, so the budget has to be below it");
});

test("an empty report is rejected with a clear error shape", async () => {
  const res = await onRequestPost({ request: post({ text: "" }), env: ENV });
  const body = await res.json();
  assert.equal(res.status, 400);
  assert.equal(body.ok, false);
  assert.match(body.error, /description, a photo or a voice note/i);
});

test("an unsupported file type is rejected", async () => {
  const file = new File([new Uint8Array(10)], "notes.txt", { type: "text/plain" });
  const res = await onRequestPost({ request: post({ text: "see attachment", media: file }), env: ENV });
  const body = await res.json();
  assert.equal(res.status, 415);
  assert.equal(body.ok, false);
});

test("an oversized image is rejected", async () => {
  const big = new File([new Uint8Array(8 * 1024 * 1024)], "huge.jpg", { type: "image/jpeg" });
  const res = await onRequestPost({ request: post({ text: "photo", media: big }), env: ENV });
  const body = await res.json();
  assert.equal(res.status, 413);
  assert.equal(body.ok, false);
});

test("Hindi input is answered in Hindi and keeps its labels", async (t) => {
  const hindi = JSON.parse(GOOD);
  hindi.output_language = "Hindi";
  hindi.headline = "स्कूल के पास बाढ़";
  t.mock.method(globalThis, "fetch", async () => geminiReply(JSON.stringify(hindi)));
  const res = await onRequestPost({ request: post({ text: "स्कूल के पास पानी भर गया", language: "auto" }), env: ENV });
  const body = await res.json();
  assert.equal(body.brief.output_language, "Hindi");
  assert.equal(body.brief.headline, "स्कूल के पास बाढ़");
});

test("the same report twice is answered from cache with one model call", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls += 1; return geminiReply(GOOD); });
  const first = await onRequestPost({ request: post({ text: "cache me once, flood", language: "English" }), env: ENV });
  const second = await onRequestPost({ request: post({ text: "cache me once, flood", language: "English" }), env: ENV });
  const a = await first.json();
  const b = await second.json();
  assert.equal(calls, 1);
  assert.equal(b.meta.cached, true);
  assert.equal(a.brief.headline, b.brief.headline);
});

test("a burst from one visitor is rate limited", async (t) => {
  t.mock.method(globalThis, "fetch", async () => geminiReply(GOOD));
  const results = [];
  for (let i = 0; i < 6; i += 1) {
    const request = post({ text: `burst report number ${i}`, language: "English" });
    request.headers.set("x-nf-client-connection-ip", "203.0.113.99");
    const res = await onRequestPost({ request, env: ENV });
    results.push(res.status);
  }
  assert.equal(results[5], 429);
  assert.ok(results.slice(0, 5).every((status) => status === 200));
});

test("a long report keeps its ending and is marked truncated", async (t) => {
  let sent = "";
  t.mock.method(globalThis, "fetch", async (url, options) => {
    sent = options.body;
    return geminiReply(GOOD);
  });
  const head = "Background detail. ".repeat(500);
  const tail = "A small child is trapped under a collapsed wall and is not breathing.";
  const res = await onRequestPost({ request: post({ text: head + tail }), env: ENV });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.meta.truncated, true);
  assert.ok(sent.includes("not breathing"), "the end of the report must reach the model");
  assert.ok(sent.includes("middle of the report not read"));
});

test("a missing key is reported, not silently ignored", async () => {
  const res = await onRequestPost({ request: post({ text: "anything" }), env: {} });
  const body = await res.json();
  assert.equal(res.status, 500);
  assert.equal(body.ok, false);
  assert.match(body.error, /not configured with a model key/i);
});

test("a phone number the model wrote in a sentence does not reach the page", async (t) => {
  const leaky = JSON.parse(GOOD);
  leaky.situation = "Children are trapped. Call 108 for the ambulance and 044-2345 6789 for the control room.";
  leaky.actions = [{ when: "Now", step: "Call 108 and ask for a boat", detail: "Give the school name." }];
  t.mock.method(globalThis, "fetch", async () => geminiReply(JSON.stringify(leaky)));
  const res = await onRequestPost({ request: post({ text: "flood at the school, prose numbers", language: "English" }), env: ENV });
  const body = await res.json();
  const prose = [body.brief.situation, ...body.brief.actions.map((a) => `${a.step} ${a.detail}`)].join(" ");
  assert.equal(res.status, 200);
  assert.ok(!prose.includes("108"), "an invented helpline number must not survive");
  assert.ok(!prose.includes("2345"), "an invented landline must not survive");
  assert.match(body.brief.situation, /Children are trapped/, "the sentence itself is kept");
});

test("a directory number in a card survives the scrub", async (t) => {
  const withNumbers = JSON.parse(GOOD);
  withNumbers.situation = "Call 112 first, then the NDRF on 97110 77372.";
  t.mock.method(globalThis, "fetch", async () => geminiReply(JSON.stringify(withNumbers)));
  const res = await onRequestPost({ request: post({ text: "flood at the school, directory numbers", language: "English" }), env: ENV });
  const body = await res.json();
  assert.match(body.brief.situation, /112/, "a real directory number stays in the prose");
  assert.match(body.brief.situation, /97110 77372/, "the NDRF number is in the directory, so it stays");
  const erss = body.resources.find((r) => r.id === "erss-112");
  assert.equal(erss.phone, "112");
});

test("a URL that is not a directory source is removed from the prose", async (t) => {
  const linked = JSON.parse(GOOD);
  linked.actions = [{
    when: "Now",
    step: "Read the relief list at https://fake-relief-india.example/list",
    detail: "Official numbers are on 112.gov.in and also at http://scam.example/help."
  }];
  t.mock.method(globalThis, "fetch", async () => geminiReply(JSON.stringify(linked)));
  const res = await onRequestPost({ request: post({ text: "flood at the school, invented links", language: "English" }), env: ENV });
  const body = await res.json();
  const detail = body.brief.actions[0];
  assert.ok(!JSON.stringify(detail).includes("fake-relief-india"), "an invented link must not survive");
  assert.ok(!JSON.stringify(detail).includes("scam.example"), "an invented link must not survive");
  assert.match(detail.detail, /112\.gov\.in/, "a directory source link is allowed");
});

test("a correction reaches the model as ground truth", async (t) => {
  let sent = "";
  t.mock.method(globalThis, "fetch", async (url, options) => {
    sent = String(options.body || "");
    return geminiReply(GOOD);
  });
  const corrections = JSON.stringify([{ label: "People affected", value: "4 people, not 20" }]);
  const res = await onRequestPost({ request: post({ text: "flood correction probe", corrections }), env: ENV });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.ok(sent.includes("4 people, not 20"), "the correction must reach the prompt");
  assert.match(sent, /corrected these facts/i);
  assert.equal(body.brief.urgency.level, "CRITICAL");
});

test("a corrected re-run is not served the uncorrected cached answer", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls += 1;
    return geminiReply(GOOD);
  });
  const first = await onRequestPost({ request: post({ text: "cache probe for corrections" }), env: ENV });
  const second = await onRequestPost({
    request: post({ text: "cache probe for corrections", corrections: JSON.stringify([{ label: "Location", value: "Kothagudem" }]) }),
    env: ENV
  });
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(calls, 2, "the corrected run must call the model again");
});

test("an identifier like a flat number survives the prose scrub", async (t) => {
  const withFlat = JSON.parse(GOOD);
  withFlat.key_facts = [{ label: "Location", value: "flat B-402, second floor" }];
  withFlat.situation = "The family in flat B-402 is trapped; block K-14 is next door.";
  t.mock.method(globalThis, "fetch", async () => geminiReply(JSON.stringify(withFlat)));
  const res = await onRequestPost({ request: post({ text: "flat B-402 identifier probe" }), env: ENV });
  const body = await res.json();
  assert.equal(body.brief.key_facts[0].value, "flat B-402, second floor");
  assert.match(body.brief.situation, /B-402/);
  assert.match(body.brief.situation, /K-14/);
});

const bandOf = (score) => (score >= 85 ? "CRITICAL" : score >= 65 ? "HIGH" : score >= 40 ? "MODERATE" : "LOW");

test("a LOW model answer over a severe report cannot produce a LOW band", async (t) => {
  const softLow = JSON.stringify({
    ...JSON.parse(GOOD),
    urgency: { level: "LOW", score: 22, rationale: "Information only." }
  });
  t.mock.method(globalThis, "fetch", async () => geminiReply(softLow));
  const res = await onRequestPost({
    request: post({ text: "Children are trapped on the first floor of the school near Perungalathur bridge and the water is rising.", language: "English" }),
    env: ENV
  });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.notEqual(body.brief.urgency.level, "LOW", "a report about trapped children cannot render as LOW");
  assert.equal(body.brief.urgency.level, bandOf(body.brief.urgency.score), "the band matches its own score");
  assert.ok(body.brief.urgency.score >= 65);
  assert.ok(body.resources.some((r) => r.id === "erss-112"), "112 is reachable on a severe brief");
});

test("the band and the score agree on all four bands", async (t) => {
  const cases = [
    { level: "CRITICAL", score: 95, text: "The drinking water supply in our lane has been cut since Monday morning." },
    { level: "HIGH", score: 70, text: "Garbage has not been collected in our street for nine days and it is piling up." },
    { level: "MODERATE", score: 50, text: "The street light outside our gate has not worked for three weeks." },
    { level: "LOW", score: 20, text: "I would like the phone number of the local ward office for a records request." }
  ];
  const replies = cases.map((c) => geminiReply(JSON.stringify({
    ...JSON.parse(GOOD),
    urgency: { level: c.level, score: c.score, rationale: "Test case." }
  })));
  t.mock.method(globalThis, "fetch", async () => replies.shift());
  for (const c of cases) {
    const res = await onRequestPost({ request: post({ text: c.text, language: "English" }), env: ENV });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.brief.urgency.level, bandOf(body.brief.urgency.score), `${c.level} case: the band matches its score`);
    assert.equal(body.brief.urgency.level, c.level);
  }
});
