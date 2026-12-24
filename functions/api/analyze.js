import { RESOURCES, TAG_LABELS, VERIFIED_ON, directoryForPrompt } from "./_directory.js";

// Ordered by measured latency on 13 Dec 2026, on the live deployment:
// gemini-3.1-flash-lite answered a cold text-only report in 3.6 s, while
// gemini-3-flash-preview took longer than the attempt budget and dropped the
// request to the offline checklist. Speed is the product here, so the fast model
// goes first and the stronger one is the fallback. gemini-3.5-flash is absent
// entirely: it often returned nothing at all.
const MODELS = ["gemini-3.1-flash-lite", "gemini-3-flash-preview"];
const MAX_TEXT = 8000;
const HEAD_KEEP = 6000;
const TAIL_KEEP = 2000;
const MAX_FILES = 4;
// Netlify rejects oversized bodies with its own empty 413 before this code runs,
// so the cap has to sit below the platform's limit to be the one that answers.
const MAX_BYTES = 5 * 1024 * 1024;
// One attempt per model, and a total budget that still leaves room to build the
// offline answer and send it. Netlify closes a synchronous function at 60s.
// 10 s per attempt: measured again on 24 Dec, the fast model answered in 2-5 s
// but its tail ran past 6 s, and two timeouts at that budget sent one request in
// five to the checklist. Both attempts still fit inside the total below.
export const ATTEMPT_TIMEOUT_MS = 10000;
// Two real attempts fit inside this, so a slow first model falls through to the
// second instead of landing on the offline checklist. The platform closes a
// synchronous function at 60 s and the page gives up at 45 s, so 25 s is safe.
export const TOTAL_BUDGET_MS = 25000;
const CACHE_TTL_MS = 30 * 60 * 1000;
const CACHE_MAX = 40;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = 5;

const HAZARDS = [
  "flood", "cyclone", "earthquake", "landslide", "fire", "road_accident",
  "medical", "missing_person", "food_shortage", "violence", "heatwave",
  "building_collapse", "mental_health", "other"
];

const SCHEMA = {
  type: "object",
  properties: {
    output_language: { type: "string", enum: ["English", "Hindi"] },
    headline: { type: "string" },
    hazard_type: { type: "string", enum: HAZARDS },
    urgency: {
      type: "object",
      properties: {
        level: { type: "string", enum: ["CRITICAL", "HIGH", "MODERATE", "LOW"] },
        score: { type: "integer" },
        rationale: { type: "string" }
      },
      required: ["level", "score", "rationale"]
    },
    situation: { type: "string" },
    key_facts: {
      type: "array",
      items: {
        type: "object",
        properties: { label: { type: "string" }, value: { type: "string" } },
        required: ["label", "value"]
      }
    },
    people_at_risk: { type: "array", items: { type: "string" } },
    risks: { type: "array", items: { type: "string" } },
    actions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          when: { type: "string", enum: ["Now", "Next 15 minutes", "Next hour", "Today"] },
          step: { type: "string" },
          detail: { type: "string" }
        },
        required: ["when", "step", "detail"]
      }
    },
    resource_picks: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "string" }, why: { type: "string" } },
        required: ["id", "why"]
      }
    },
    missing_info: { type: "array", items: { type: "string" } },
    stated_vs_inferred: { type: "string" },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
    confidence_note: { type: "string" }
  },
  required: [
    "output_language", "headline", "hazard_type", "urgency", "situation",
    "key_facts", "people_at_risk", "risks", "actions", "resource_picks",
    "missing_info", "confidence", "confidence_note"
  ]
};

function systemPrompt() {
  return [
    "You are the analysis engine inside LifeBridge, a tool used by ordinary people in India while something is going wrong: a flood, a fire, a road accident, a missing child, a shortage of food, a public safety threat.",
    "",
    "Your job is to turn a messy report (typed text, a photo, a voice note, or a screenshot of a chat) into a brief that a worried person can act on in the next few minutes, and that a responder can read later.",
    "",
    "Rules that always apply:",
    "1. Never invent a phone number, an address, an official's name, or an organisation. The only contacts you may recommend are ids from the resource directory below. If nothing in the directory fits, return an empty resource_picks list and say so in missing_info.",
    "2. Separate what the report actually says from what you inferred. Put the difference in stated_vs_inferred. If the input is thin or ambiguous, lower the confidence and list what is missing.",
    "3. Actions come in order of what saves a life first. Never send the reporter into a hazard (into water, into a burning building, onto a live wire) to gather information. Say plainly when the right move is to move away and call.",
    "4. Do not claim that anything is confirmed, verified or official. You are producing a draft for a human to check.",
    "5. Read images and audio carefully: a photo may show the water line, the vehicle damage, the crowd size, a road sign, or text on a form. A voice note may be in Hindi, English, or a mix. Quote the few words that carry the meaning.",
    "6. Be concrete and calm. No exclamation marks, no reassurance you cannot back up, no moralising.",
    "7. Keep it short. Every string under 220 characters. At most 6 actions, 6 risks, 4 key facts, 4 resource picks, 4 missing points. A brief that does not fit is useless to someone in a hurry.",
    "",
    "Urgency scale: CRITICAL means life is in immediate danger or someone is trapped, missing or injured right now. HIGH means real danger within hours. MODERATE means the situation is deteriorating but nobody is in immediate danger. LOW means information or support is needed, not rescue. Score 0-100.",
    "",
    "Output language: follow the output language requested in the user message. If it says auto, write in the language the report itself is mostly in (Hindi report -> Hindi output, English report -> English output). Field names stay in English.",
    "",
    "Resource directory (choose ids only from this list):",
    directoryForPrompt()
  ].join("\n");
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

function toBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function asString(value, fallback = "") {
  return typeof value === "string" ? value.trim() : fallback;
}

function asStringArray(value, limit = 8) {
  if (!Array.isArray(value)) return [];
  return value.filter((v) => typeof v === "string" && v.trim()).map((v) => v.trim()).slice(0, limit);
}

export function resolveResources(picks, hazard, level) {
  const seen = new Set();
  const out = [];
  for (const pick of Array.isArray(picks) ? picks : []) {
    const id = asString(pick && pick.id);
    if (!id || seen.has(id)) continue;
    const entry = RESOURCES.find((r) => r.id === id);
    if (!entry) continue;
    seen.add(id);
    out.push({
      id: entry.id,
      name: entry.name,
      org: entry.org,
      kind: entry.kind,
      phone: entry.phone || "",
      alt_phone: entry.alt_phone || "",
      url: entry.url,
      source: entry.source,
      note: entry.note,
      why: asString(pick.why).slice(0, 300)
    });
  }
  // A critical incident always surfaces the pan-India emergency number,
  // even if the model did not pick it.
  if ((level === "CRITICAL" || level === "HIGH") && !seen.has("erss-112")) {
    const erss = RESOURCES.find((r) => r.id === "erss-112");
    out.unshift({
      id: erss.id, name: erss.name, org: erss.org, kind: erss.kind,
      phone: erss.phone, alt_phone: "", url: erss.url, source: erss.source,
      note: erss.note, why: "Added by LifeBridge: every high-urgency incident needs the pan-India emergency number."
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The directory protects the contact cards; it cannot protect a sentence. A
// model that writes "call 108" or links a page it found in training invents
// authority this brief does not have, so the prose is scrubbed before it is
// returned: a URL that is not a directory entry's source goes, and so does any
// number that is not a directory number. Steps stay readable; only the
// unverifiable digits and links disappear.
// ---------------------------------------------------------------------------

const URL_RE = /https?:\/\/[^\s<>"')]+/gi;
const NUMBER_RE = /(?<![\d])\+?\d[\d\s().,-]*\d(?![\d])/g;

const ACCEPTED_NUMBERS = new Set();
for (const entry of RESOURCES) {
  for (const raw of [entry.phone, entry.alt_phone]) {
    if (!raw) continue;
    const digits = String(raw).replace(/\D/g, "");
    if (digits.length < 3) continue;
    ACCEPTED_NUMBERS.add(digits);
    ACCEPTED_NUMBERS.add(digits.replace(/^0+/, ""));
    ACCEPTED_NUMBERS.add(digits.replace(/^91(?=\d{10}$)/, ""));
  }
}

function isDirectoryNumber(digits) {
  if (!digits) return false;
  return ACCEPTED_NUMBERS.has(digits)
    || ACCEPTED_NUMBERS.has(digits.replace(/^0+/, ""))
    || ACCEPTED_NUMBERS.has(digits.replace(/^91(?=\d{10}$)/, ""));
}

function isDirectorySource(url) {
  return RESOURCES.some((entry) => entry.source === url || entry.source.startsWith(url) || url.startsWith(entry.source));
}

function tidyProse(text) {
  return text
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/\(\s*\)/g, "")
    .replace(/[ \t]+$/gm, "")
    .trim();
}

export function scrubProse(value) {
  if (typeof value !== "string" || !value) return value;
  let out = value.replace(URL_RE, (match) => {
    const trimmed = match.replace(/[.,;:!?]+$/, "");
    return isDirectorySource(trimmed) ? match : "";
  });
  out = out.replace(NUMBER_RE, (match, offset, whole) => {
    const digits = match.replace(/\D/g, "");
    if (digits.length < 3) return match;
    // "B-402", "K-14", "flat 7B": a number welded to letters or a hyphen is an
    // identifier, not a phone number, and it must survive untouched.
    const before = whole[offset - 1] || "";
    const after = whole[offset + match.length] || "";
    const letterOrMark = (char) => Boolean(char) && (/[A-Za-z]/.test(char) || char.charCodeAt(0) > 127);
    if (letterOrMark(before) || before === "-" || letterOrMark(after)) return match;
    if (isDirectoryNumber(digits)) return match;
    // A bare year is not a phone number, and a short run with a separator is a
    // range or a quantity ("20-25 people"), not a number to dial.
    if (!/[\s().,-]/.test(match) && /^(19|20)\d\d$/.test(digits)) return match;
    if (digits.length < 7 && /[\s().,-]/.test(match)) return match;
    return "";
  });
  return tidyProse(out);
}

function scrubBrief(brief) {
  brief.headline = scrubProse(brief.headline);
  brief.situation = scrubProse(brief.situation);
  brief.stated_vs_inferred = scrubProse(brief.stated_vs_inferred);
  brief.confidence_note = scrubProse(brief.confidence_note);
  brief.urgency.rationale = scrubProse(brief.urgency.rationale);
  brief.key_facts.forEach((fact) => {
    fact.label = scrubProse(fact.label);
    fact.value = scrubProse(fact.value);
  });
  brief.actions.forEach((action) => {
    action.step = scrubProse(action.step);
    action.detail = scrubProse(action.detail);
  });
  brief.people_at_risk = brief.people_at_risk.map((item) => scrubProse(item));
  brief.risks = brief.risks.map((item) => scrubProse(item));
  brief.missing_info = brief.missing_info.map((item) => scrubProse(item));
  return brief;
}

// ---------------------------------------------------------------------------
// Offline fallback. If Gemini is unreachable, out of quota, or returns nothing
// usable, the app still answers, but it says exactly what it is: a keyword
// checklist built from the same verified directory, not an AI analysis.
// ---------------------------------------------------------------------------

const HAZARD_WORDS = [
  ["flood", ["flood", "flooded", "water level", "water is rising", "water rising", "submerged", "rain water", "बाढ़", "पानी बढ़", "पानी भर", "डूब"]],
  ["fire", ["fire", "burning", "smoke", "cylinder", "blast", "explosion", "आग", "धुआं", "सिलेंडर", "विस्फोट"]],
  ["road_accident", ["accident", "collision", "hit by", "truck hit", "bike hit", "road accident", "दुर्घटना", "टक्कर", "एक्सीडेंट"]],
  ["medical", ["unconscious", "bleeding", "heart attack", "stroke", "not breathing", "seizure", "snake bite", "बेहोश", "खून", "सांस", "दिल का दौरा", "सांप"]],
  ["missing_person", ["missing", "cannot find", "not returned", "lost child", "gone missing", "गुम", "लापता", "नहीं मिल"]],
  ["food_shortage", ["no food", "hungry", "starvation", "ration", "food shortage", "भूख", "खाना नहीं", "राशन"]],
  ["violence", ["attack", "assault", "beaten", "threat", "riot", "mob", "हमला", "मारपीट", "धमकी", "दंगा"]],
  ["earthquake", ["earthquake", "tremor", "shaking", "भूकंप", "कंपन"]],
  ["cyclone", ["cyclone", "storm", "high wind", "तूफान", "चक्रवात", "आंधी"]],
  ["landslide", ["landslide", "mudslide", "slope collapsed", "भूस्खलन"]],
  ["heatwave", ["heatwave", "heat stroke", "too hot", "लू", "गर्मी"]],
  ["building_collapse", ["collapsed", "building fell", "wall fell", "debris", "मलबा", "इमारत गिर", "दीवार गिर"]]
];

const RED_FLAGS = [
  "trapped", "stuck", "unconscious", "not breathing", "bleeding", "drowning", "child", "children",
  "elderly", "pregnant", "fire", "live wire", "electric", "collapsed", "buried", "missing",
  "फंसे", "फंसा", "बेहोश", "खून", "डूब", "बच्चे", "बच्चा", "बुजुर्ग", "गर्भवती", "आग", "करंट", "मलबा", "गुम"
];

// The band must never contradict the number printed inside it, and a report that
// says someone is in danger right now must never render below HIGH: a LOW band
// over "children trapped" is the worst thing this page could show.
const BAND_ORDER = ["LOW", "MODERATE", "HIGH", "CRITICAL"];
const BAND_FLOOR = { LOW: 0, MODERATE: 40, HIGH: 65, CRITICAL: 85 };

// Only words that mean danger right now raise the floor. RED_FLAGS above also
// carries "children", "electric" and "missing", which show up in ordinary
// reports; using those here would print a HIGH band over a brief whose own text
// says nobody is in immediate danger.
const LIFE_THREAT = [
  "trapped", "drowning", "unconscious", "not breathing", "bleeding", "buried", "collapsed", "live wire",
  "फंसे", "फंसा", "बेहोश", "डूब", "करंट", "मलबा", "खून"
];

function levelFromScore(score) {
  if (score >= BAND_FLOOR.CRITICAL) return "CRITICAL";
  if (score >= BAND_FLOOR.HIGH) return "HIGH";
  if (score >= BAND_FLOOR.MODERATE) return "MODERATE";
  return "LOW";
}

function dangerFloor(text) {
  const haystack = (text || "").toLowerCase();
  if (!LIFE_THREAT.some((word) => haystack.includes(word))) return null;
  const hits = RED_FLAGS.filter((word) => haystack.includes(word)).length;
  return hits >= 3 ? "CRITICAL" : "HIGH";
}

// Take the most severe of the stated band, the band its own score falls in and
// the danger floor, then lift the score to that band's floor so the two always
// agree. Never lowers what the model said.
export function consistentUrgency(statedLevel, rawScore, text) {
  let score = Math.max(0, Math.min(100, Number(rawScore) || 50));
  let level = BAND_ORDER.includes(statedLevel) ? statedLevel : levelFromScore(score);
  for (const candidate of [levelFromScore(score), dangerFloor(text)].filter(Boolean)) {
    if (BAND_ORDER.indexOf(candidate) > BAND_ORDER.indexOf(level)) level = candidate;
  }
  score = Math.max(score, BAND_FLOOR[level]);
  return { level: levelFromScore(score), score };
}

const HAZARD_PLAYS = {
  flood: [
    ["Now", "Move to the highest floor you can reach", "Take the stairs, never the lift. Take drinking water and a torch if they are within reach."],
    ["Now", "Keep everyone away from water that touches a wire or a pole", "Electrocution, not the water, kills most people in urban floods."],
    ["Next 15 minutes", "Call 112 and say the exact building and how many people are inside", "Ask for the flood rescue team; give a landmark a boat crew can find."],
    ["Next hour", "Signal from a window or roof", "A bright cloth, a torch or a whistle is easier to spot than shouting."]
  ],
  fire: [
    ["Now", "Get out and stay out", "Close doors behind you. Do not go back for belongings."],
    ["Now", "Call 112 and say what is burning", "Gas cylinder, wiring, shop stock: it changes what the fire crew brings."],
    ["Next 15 minutes", "Keep the road clear for the fire tender", "Move vehicles and onlookers back."],
    ["Today", "Do not re-enter until the fire service says it is safe", "Hidden hot spots flare up hours later."]
  ],
  road_accident: [
    ["Now", "Call 112 and give the road, direction and number of vehicles", "Use a kilometre stone or a shop name if you have one."],
    ["Now", "Do not move an injured person unless there is fire or traffic danger", "Moving a spinal injury makes it worse."],
    ["Next 15 minutes", "Stop bleeding with firm pressure through a cloth", "Keep pressure on; do not keep checking the wound."],
    ["Next 15 minutes", "Warn traffic before the crash site", "A torch, a hazard light or a branch, well before the debris."]
  ],
  medical: [
    ["Now", "Call 112 and ask for an ambulance", "Say whether the person is breathing and conscious."],
    ["Now", "Keep the person still and warm", "Loosen tight clothing. Do not give food or water to someone drowsy."],
    ["Next 15 minutes", "Note the time symptoms started", "It decides treatment for stroke and heart cases."],
    ["Next hour", "Send someone to the road to guide the ambulance", "Landmarks save the crew minutes."]
  ],
  missing_person: [
    ["Now", "Call 112 and file a missing person report", "There is no waiting period for a child or a vulnerable adult."],
    ["Next 15 minutes", "Note what they were wearing and the last place they were seen", "Write it down before memories blur."],
    ["Next hour", "Call 1098 if the missing person is a child", "Child Helpline works with the district child protection unit."],
    ["Today", "Ask for the report number and keep it", "Every follow-up needs it."]
  ],
  food_shortage: [
    ["Now", "Check whether the local ration shop or relief camp is open", "Ask the ward member or panchayat office first."],
    ["Next 15 minutes", "Call 1078 if this is a disaster-affected area", "The district control room routes relief."],
    ["Next hour", "Group the households that need food and how much", "A single list gets a faster response than many calls."],
    ["Today", "Ask the district administration for a relief camp", "Collector's office is the authority for relief."]
  ],
  violence: [
    ["Now", "Get to a safe, public place and call 112", "Do not confront anyone alone."],
    ["Now", "Keep the phone on and share your location with someone you trust", "Tell them where you are going."],
    ["Next 15 minutes", "Preserve evidence: photographs, names, times", "Do not delete messages."],
    ["Today", "File a written complaint at the nearest police station", "Ask for a receipt copy."]
  ],
  earthquake: [
    ["Now", "Drop, cover and hold until the shaking stops", "Stay away from windows and heavy cupboards."],
    ["Next 15 minutes", "Get out to open ground by the stairs", "Never use the lift. Watch for falling glass."],
    ["Next hour", "Check for gas leaks and do not light a flame", "If you smell gas, open windows and leave."],
    ["Today", "Expect aftershocks and stay out of damaged buildings", "The National Center for Seismology lists aftershocks."]
  ],
  cyclone: [
    ["Now", "Move to a concrete shelter or the designated cyclone shelter", "Take documents, water and a torch."],
    ["Next 15 minutes", "Stay away from windows and the sea", "Do not go out during the calm eye of the storm."],
    ["Next hour", "Keep listening to IMD warnings for your district", "The colour code tells you how bad it will get."],
    ["Today", "Do not touch fallen wires or walk through flood water", "Both stay dangerous after the wind drops."]
  ],
  landslide: [
    ["Now", "Move away from the slope, not down the valley", "Debris follows the drainage line."],
    ["Now", "Call 112 and say how many are buried and where", "Rescue needs the exact spot."],
    ["Next 15 minutes", "Listen for cracking trees or rumbling", "It usually means a second slide."],
    ["Today", "Do not return to the slope until it is declared safe", "Check with the district administration."]
  ],
  heatwave: [
    ["Now", "Move the person to shade and loosen clothing", "Cool the neck, armpits and groin with wet cloth."],
    ["Now", "Give small sips of water if they are conscious", "No alcohol, no heavy food."],
    ["Next 15 minutes", "Call 112 if they are confused, fitting or unconscious", "That is heat stroke, not exhaustion."],
    ["Today", "Keep drinking water and avoid 12 to 3 in the afternoon", "Check on elderly neighbours."]
  ],
  building_collapse: [
    ["Now", "Call 112 and say how many are inside and on which floor", "Ask for the collapse rescue team."],
    ["Now", "Do not enter the structure to pull people out", "Secondary collapses kill rescuers."],
    ["Next 15 minutes", "Turn off gas and power at the mains if you can reach them safely", "A spark starts a second emergency."],
    ["Next hour", "Keep a list of names of everyone who lived there", "Families and crews compare it at the site."]
  ],
  other: [
    ["Now", "Call 112 and describe what you can see", "Give the place, the people and what is stopping help."],
    ["Next 15 minutes", "Move yourself and others out of immediate danger", "Distance first, information second."],
    ["Next hour", "Write down what you saw and when", "A timeline is what a responder asks for first."]
  ]
};

function offlineBrief(text, _language) {
  const haystack = (text || "").toLowerCase();
  let hazard = "other";
  let best = 0;
  for (const [name, words] of HAZARD_WORDS) {
    const hits = words.reduce((count, word) => (haystack.includes(word) ? count + 1 : count), 0);
    if (hits > best) { best = hits; hazard = name; }
  }
  const redHits = RED_FLAGS.filter((word) => haystack.includes(word)).length;
  const level = redHits >= 2 ? "CRITICAL" : redHits === 1 ? "HIGH" : "MODERATE";
  const hindi = /[\u0900-\u097F]/.test(text || "");
  const actions = (HAZARD_PLAYS[hazard] || HAZARD_PLAYS.other).map(([when, step, detail]) => ({ when, step, detail }));
  const picks = RESOURCES
    .filter((r) => r.tags.includes(hazard) || r.tags.includes("all"))
    .slice(0, 4)
    .map((r) => ({ id: r.id, why: "Listed for this kind of incident." }));
  return {
    output_language: hindi ? "Hindi" : "English",
    headline: `Offline checklist for a possible ${TAG_LABELS[hazard] || hazard} report`,
    hazard_type: hazard,
    urgency: {
      level,
      score: level === "CRITICAL" ? 85 : level === "HIGH" ? 65 : 40,
      rationale: `Rule-based read of the words in the report (${redHits} danger word${redHits === 1 ? "" : "s"} found). Gemini was not reachable, so nothing here was interpreted by the model.`
    },
    situation: (text || "").slice(0, 600) || "No text was available for the offline checklist.",
    key_facts: [],
    people_at_risk: [],
    risks: [],
    actions,
    resource_picks: picks,
    missing_info: ["Exact location and landmark", "How many people are affected", "Whether anyone is injured or trapped"],
    stated_vs_inferred: "Everything here comes from keyword matching on the text you sent. Nothing was inferred from an image or a voice note in this mode.",
    confidence: "low",
    confidence_note: "Offline checklist, not an AI analysis. Check the details yourself before acting or forwarding.",
    offline: true
  };
}


const CACHE = new Map();
const HITS = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryAfterMs(res, body) {
  const header = res.headers.get("retry-after");
  if (header && /^\d+(\.\d+)?$/.test(header.trim())) return Math.ceil(Number(header.trim()) * 1000);
  const match = /retry in ([\d.]+)s/i.exec(body || "");
  if (match) return Math.ceil(Number(match[1]) * 1000);
  return null;
}

async function inputKey(text, language, fileHashes) {
  const data = new TextEncoder().encode(`${language}\u0000${text}\u0000${fileHashes.join(",")}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function cacheGet(key) {
  const hit = CACHE.get(key);
  if (!hit) return null;
  if (hit.expires < Date.now()) {
    CACHE.delete(key);
    return null;
  }
  return hit.payload;
}

function cacheSet(key, payload) {
  if (CACHE.size >= CACHE_MAX) CACHE.delete(CACHE.keys().next().value);
  CACHE.set(key, { payload, expires: Date.now() + CACHE_TTL_MS });
}

// A small per-instance token bucket. Netlify may run several instances, so this
// is a burst brake, not a global quota; it is the cheapest way to stop one
// visitor emptying the model quota for everyone.
function rateLimited(id) {
  const now = Date.now();
  const hits = (HITS.get(id) || []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (hits.length >= RATE_LIMIT_MAX) {
    HITS.set(id, hits);
    return true;
  }
  hits.push(now);
  HITS.set(id, hits);
  if (HITS.size > 500) HITS.delete(HITS.keys().next().value);
  return false;
}

// One model call at a time per instance: a burst queues instead of firing three
// parallel attempts at a per-minute quota.
let chain = Promise.resolve();
function serialise(task) {
  const run = chain.then(task, task);
  chain = run.then(() => undefined, () => undefined);
  return run;
}

function sameOrigin(request, url) {
  const origin = request.headers.get("origin");
  const referer = request.headers.get("referer");
  const host = request.headers.get("host") || url.host;
  if (!origin && !referer) return true; // server-side callers send neither
  try {
    return new URL(origin || referer).host === host;
  } catch {
    return false;
  }
}

async function callGemini(env, parts, budgetEnd) {
  let lastError = "unknown";
  for (const model of MODELS) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${env.GEMINI_API_KEY}`;
    const body = {
      systemInstruction: { parts: [{ text: systemPrompt() }] },
      contents: [{ role: "user", parts }],
      generationConfig: {
        temperature: 0.25,
        topP: 0.9,
        maxOutputTokens: 2048,
        responseMimeType: "application/json",
        responseSchema: SCHEMA
      },
      safetySettings: [
        { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_ONLY_HIGH" }
      ]
    };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const remaining = budgetEnd - Date.now();
      if (remaining < 1500) return { error: "deadline" };
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(Math.min(remaining, ATTEMPT_TIMEOUT_MS))
        });
        if (!res.ok) {
          const text = await res.text();
          lastError = `${model}:${res.status}`;
          if (res.status === 429) {
            const wait = retryAfterMs(res, text);
            if (attempt === 0 && wait !== null && Date.now() + wait < budgetEnd - 2000) {
              await sleep(wait);
              continue;
            }
            break;
          }
          if (res.status === 503 || res.status === 500) break;
          return { error: "upstream" };
        }
        const data = await res.json();
        const candidate = data.candidates && data.candidates[0];
        const raw = candidate && candidate.content && candidate.content.parts
          ? candidate.content.parts.map((p) => p.text || "").join("")
          : "";
        if (!raw) {
          lastError = `${model}:empty`;
          break;
        }
        return { model, raw };
      } catch (err) {
        const message = String(err && err.message ? err.message : err);
        if (/timeout|abort/i.test(message)) {
          // A slow model is not the end of the request: the next model in the
          // chain gets whatever budget is left.
          lastError = `${model}:timeout`;
          break;
        }
        lastError = `${model}:fetch`;
        break;
      }
    }
  }
  // Keep the reason legible to whoever reads the response: two attempts that ran
  // out of time are a timeout, not the same thing as a key the API refused.
  return { error: /:timeout$/.test(lastError) ? "timeout" : "unavailable", detail: lastError };
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const started = Date.now();
  const budgetEnd = started + TOTAL_BUDGET_MS;

  if (!env.GEMINI_API_KEY) {
    return jsonResponse({ ok: false, error: "The server is not configured with a model key." }, 500);
  }
  if (!sameOrigin(request, new URL(request.url))) {
    return jsonResponse({ ok: false, error: "This endpoint only answers its own site." }, 403);
  }
  const clientId = request.headers.get("x-nf-client-connection-ip") || request.headers.get("cf-connecting-ip") || "unknown";
  if (rateLimited(clientId)) {
    return jsonResponse({ ok: false, error: "Too many analyses in a minute. Wait a moment and try again." }, 429);
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return jsonResponse({ ok: false, error: "Could not read the form data." }, 400);
  }

  const rawText = asString(form.get("text"));
  // A blind head slice loses the last thing a person wrote, which is often the
  // most urgent line. Keep the opening and the ending, and say so in the brief.
  let text = rawText;
  let truncated = false;
  if (rawText.length > MAX_TEXT) {
    text = `${rawText.slice(0, HEAD_KEEP)}\n\n[... middle of the report not read ...]\n\n${rawText.slice(-TAIL_KEEP)}`;
    truncated = true;
  }
  const language = asString(form.get("language"), "auto");
  // A correction the person typed after reading the brief. It is ground truth:
  // the report they pasted was wrong, and re-running on the same wrong text
  // would produce the same wrong plan.
  const corrections = (() => {
    try {
      const raw = form.get("corrections");
      const parsedCorrections = raw ? JSON.parse(String(raw)) : [];
      return (Array.isArray(parsedCorrections) ? parsedCorrections : [])
        .filter((item) => item && asString(item.label) && asString(item.value))
        .map((item) => ({ label: asString(item.label).slice(0, 60), value: asString(item.value).slice(0, 200) }))
        .slice(0, 6);
    } catch {
      // A malformed corrections field is ignored, not fatal.
      return [];
    }
  })();
  const files = form.getAll("media").filter((f) => typeof f === "object" && f && f.size > 0);

  if (!text && files.length === 0) {
    return jsonResponse({ ok: false, error: "Add a description, a photo or a voice note first." }, 400);
  }
  if (files.length > MAX_FILES) {
    return jsonResponse({ ok: false, error: `Up to ${MAX_FILES} attachments per report.` }, 400);
  }

  const parts = [];
  const attached = [];
  const hashes = [];
  for (const file of files) {
    if (file.size > MAX_BYTES) {
      return jsonResponse({ ok: false, error: "One of the attachments is larger than 5 MB." }, 413);
    }
    const type = file.type || "application/octet-stream";
    if (!/^image\/|^audio\/|^video\/|^application\/pdf/.test(type)) {
      return jsonResponse({ ok: false, error: "Only images, audio, video and PDF are accepted." }, 415);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    hashes.push(Array.from(new Uint8Array(digest)).slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join(""));
    parts.push({ inline_data: { mime_type: type, data: toBase64(bytes) } });
    // The model sees the type, never the file name.
    attached.push({ type, bytes: file.size });
  }

  const correctionKey = corrections.map((item) => `${item.label}=${item.value}`).join("|");
  const key = await inputKey(`${text}\u0000${correctionKey}`, language, hashes);
  const cached = cacheGet(key);
  if (cached) {
    return jsonResponse({ ...cached, meta: { ...cached.meta, cached: true, elapsed_ms: Date.now() - started } });
  }

  const languageLine = language === "auto"
    ? "Output language: auto (use the language the report is mostly written or spoken in)."
    : `Output language: ${language}.`;

  const correctionLine = corrections.length
    ? `\nThe person who sent this report has since corrected these facts. Treat every one as true and correct the plan where it disagrees; do not repeat the original wording if it contradicts them:\n${corrections.map((item) => `- ${item.label}: ${item.value}`).join("\n")}`
    : "";

  const userText = [
    languageLine,
    `Report received: ${new Date().toISOString()}.`,
    text ? `\nThe person wrote:\n"""\n${text}\n"""` : "\nThe person sent no text; work from the attachments.",
    correctionLine,
    attached.length ? `\nAttachments: ${attached.length} file(s), types ${attached.map((a) => a.type).join(", ")}.` : "",
    "\nLanguage: write every human-readable string in the brief in the language the person wrote or spoke in: the headline, the situation, the urgency reasoning, every step and its detail, the sentence explaining why each helpline is relevant, and any time of day. Do not mix languages in a Hindi brief. Organisation names, phone numbers and URLs stay exactly as they are.",
    "\nCopy identifiers exactly: flat, plot, door and room numbers, and any alphanumeric code such as B-402 or K-14, character for character. Never shorten them and never leave a trailing hyphen.",
    "\nReturn the JSON brief."
  ].filter(Boolean).join("\n");

  parts.unshift({ text: userText });

  let result;
  let parsed;
  const terseNote = {
    text: "Return only the JSON object, nothing else. Keep every string under 160 characters. At most 6 actions, 5 risks, 4 key facts, 3 resource picks, 3 missing points."
  };
  try {
    result = await serialise(() => callGemini(env, parts, budgetEnd));
    if (result.error) throw new Error(result.error);
    try {
      parsed = JSON.parse(result.raw);
    } catch (parseErr) {
      result = await serialise(() => callGemini(env, [...parts, terseNote], budgetEnd));
      if (result.error) throw new Error(result.error, { cause: parseErr });
      parsed = JSON.parse(result.raw);
    }
  } catch (err) {
    const reason = String(err && err.message ? err.message : err);
    const code = /429/.test(reason) ? "rate_limited" : /timeout|deadline/.test(reason) ? "timeout" : "unavailable";
    const fallbackBrief = offlineBrief(text, language);
    return jsonResponse({
      ok: true,
      brief: {
        ...fallbackBrief,
        hazard_label: TAG_LABELS[fallbackBrief.hazard_type] || fallbackBrief.hazard_type
      },
      resources: resolveResources(fallbackBrief.resource_picks, fallbackBrief.hazard_type, fallbackBrief.urgency.level),
      meta: {
        truncated,
        model: "offline-checklist",
        offline: true,
        offline_code: code,
        directory_verified_on: VERIFIED_ON,
        elapsed_ms: Date.now() - started,
        attachments: attached,
        input_chars: text.length
      }
    });
  }

  const { level, score } = consistentUrgency(parsed?.urgency?.level, parsed?.urgency?.score, text);
  const hazard = HAZARDS.includes(parsed?.hazard_type) ? parsed.hazard_type : "other";

  const brief = {
    headline: asString(parsed?.headline, "Untitled report").slice(0, 160),
    hazard_type: hazard,
    hazard_label: TAG_LABELS[hazard] || hazard,
    urgency: {
      level,
      score,
      rationale: asString(parsed?.urgency?.rationale).slice(0, 600)
    },
    situation: asString(parsed?.situation).slice(0, 1400),
    key_facts: Array.isArray(parsed?.key_facts)
      ? parsed.key_facts.filter((f) => f && asString(f.label) && asString(f.value))
          .map((f) => ({ label: asString(f.label).slice(0, 60), value: asString(f.value).slice(0, 200) })).slice(0, 6)
      : [],
    people_at_risk: asStringArray(parsed?.people_at_risk, 6),
    risks: asStringArray(parsed?.risks, 6),
    actions: Array.isArray(parsed?.actions)
      ? parsed.actions.filter((a) => a && asString(a.step))
          .map((a) => ({
            when: ["Now", "Next 15 minutes", "Next hour", "Today"].includes(a.when) ? a.when : "Today",
            step: asString(a.step).slice(0, 140),
            detail: asString(a.detail).slice(0, 500)
          })).slice(0, 8)
      : [],
    missing_info: asStringArray(parsed?.missing_info, 6),
    stated_vs_inferred: asString(parsed?.stated_vs_inferred).slice(0, 800),
    confidence: ["high", "medium", "low"].includes(parsed?.confidence) ? parsed.confidence : "medium",
    confidence_note: asString(parsed?.confidence_note).slice(0, 400),
    output_language: asString(parsed?.output_language, "English")
  };

  const payload = {
    ok: true,
    brief: scrubBrief(brief),
    resources: resolveResources(parsed?.resource_picks, hazard, level)
      .map((entry) => ({ ...entry, why: scrubProse(entry.why) })),
    meta: {
      truncated,
      model: result.model,
      directory_verified_on: VERIFIED_ON,
      elapsed_ms: Date.now() - started,
      attachments: attached,
      input_chars: text.length
    }
  };
  cacheSet(key, payload);
  return jsonResponse(payload);
}

export async function onRequestGet() {
  return jsonResponse({
    ok: true,
    service: "lifebridge",
    directory_entries: RESOURCES.length,
    directory_verified_on: VERIFIED_ON
  });
}
