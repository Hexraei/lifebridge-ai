// Share links carry the whole brief in the URL fragment, compressed, with no
// server storage. Kept in its own module so the round trip can be tested
// without a browser.

export function b64urlEncode(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecode(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// A link is shared, not private: file names, byte counts and upstream error
// text are deliberately left out of it.
export function slimPayload(payload) {
  return {
    brief: payload.brief,
    resources: payload.resources,
    meta: {
      model: payload.meta && payload.meta.model,
      offline: payload.meta && payload.meta.offline,
      directory_verified_on: payload.meta && payload.meta.directory_verified_on,
      generated_at: payload.meta && payload.meta.generated_at
    }
  };
}

// ---------------------------------------------------------------------------
// Redaction before sharing. A link carries the brief, and the brief carries the
// reporter's own words: the exact place, and any name they typed. This is a
// deterministic pass, not a guess at what is sensitive: it knows the place from
// the location fact, and it only treats a capitalised word as a name when that
// word also appears in the text the person typed. Everything it hides is
// reported back, so the sheet can say how many things are hidden and show them.
// ---------------------------------------------------------------------------

export const HIDDEN_MARK = "\u25AE\u25AE\u25AE";

const NOT_A_NAME = new Set(("the a an and but if in on at to of for do not call keep move give stay " +
  "tell use ask check wait turn get go water flood fire road school children people emergency india " +
  "hindi english lifebridge ndrf ndma erss imd now next today hour hours minute minutes district " +
  "control room police rescue team teams bridge village town city house roof floor building boat " +
  "boats ambulance hospital relief camp shelter food medical danger dangerous critical high moderate " +
  "low report step steps plan brief location stranded risk risks family message copy download share " +
  "listen stop save edit back yes no take keep avoid signal reach contact alert inform follow move " +
  "first second third four five six seven eight nine ten twenty hundred thousand").split(" "));

const PROSE_FIELDS = ["headline", "situation", "stated_vs_inferred", "confidence_note"];

const PLACE_GENERIC = new Set(["primary", "secondary", "higher", "government", "public", "private",
  "bridge", "road", "street", "village", "town", "city", "district",
  "school", "house", "colony", "nagar", "area", "near", "opposite", "ground", "floor", "river",
  "block", "ward", "camp", "sector", "lane", "cross", "main", "north", "south", "east", "west"]);

function escapeForRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function briefTexts(brief) {
  const out = [brief.headline, brief.situation, brief.stated_vs_inferred, brief.confidence_note];
  out.push(brief.urgency && brief.urgency.rationale);
  (brief.key_facts || []).forEach((fact) => out.push(fact.label, fact.value));
  (brief.actions || []).forEach((action) => out.push(action.step, action.detail));
  out.push(...(brief.people_at_risk || []), ...(brief.risks || []), ...(brief.missing_info || []));
  return out.filter((item) => typeof item === "string" && item);
}

function placeValue(brief) {
  const fact = (brief.key_facts || []).find((item) => /location|place|address|area|village|town|city/i.test(item.label || ""));
  return fact && fact.value ? fact.value.trim() : "";
}

export function redactionTargets(brief, sourceText, resources) {
  const place = placeValue(brief);
  const texts = briefTexts(brief);
  const source = String(sourceText || "").toLowerCase();
  const known = new Set();
  (resources || []).forEach((res) => {
    String(`${res.name || ""} ${res.org || ""}`).split(/[^A-Za-z]+/).forEach((word) => known.add(word.toLowerCase()));
  });
  const names = new Set();
  if (source) {
    texts.forEach((text) => {
      (text.match(/[A-Z][a-z]{2,}/g) || []).forEach((word) => {
        const lower = word.toLowerCase();
        if (NOT_A_NAME.has(lower) || known.has(lower)) return;
        if (place && place.toLowerCase().includes(lower)) return;
        if (source.includes(lower)) names.add(word);
      });
    });
  }
  const targets = [];
  if (place) {
    targets.push({ kind: "place", text: place });
    // "Perungalathur bridge" also turns up as just "Perungalathur" in a
    // sentence, so the distinctive words of the place are hidden on their own.
    place.split(/[^\p{L}]+/u).forEach((word) => {
      if (word.length < 4 || PLACE_GENERIC.has(word.toLowerCase())) return;
      targets.push({ kind: "place", text: word });
    });
  }
  names.forEach((name) => targets.push({ kind: "name", text: name }));
  return targets;
}

function hideIn(value, targets) {
  if (typeof value !== "string" || !value) return value;
  let out = value;
  targets.forEach((target) => {
    out = out.replace(new RegExp(escapeForRegExp(target.text), "gi"), HIDDEN_MARK);
  });
  return out;
}

export function redactPayload(payload, sourceText, options = {}) {
  const targets = redactionTargets(payload.brief, sourceText, payload.resources);
  if (!targets.length || !(options.hidePlace || options.hideNames)) {
    return { payload, hidden: [] };
  }
  const keep = targets.filter((target) => (target.kind === "place" ? options.hidePlace : options.hideNames));
  if (!keep.length) return { payload, hidden: [] };
  const copy = JSON.parse(JSON.stringify(payload));
  const brief = copy.brief;
  PROSE_FIELDS.forEach((field) => { brief[field] = hideIn(brief[field], keep); });
  if (brief.urgency) brief.urgency.rationale = hideIn(brief.urgency.rationale, keep);
  (brief.key_facts || []).forEach((fact) => {
    fact.label = hideIn(fact.label, keep);
    fact.value = hideIn(fact.value, keep);
  });
  (brief.actions || []).forEach((action) => {
    action.step = hideIn(action.step, keep);
    action.detail = hideIn(action.detail, keep);
  });
  ["people_at_risk", "risks", "missing_info"].forEach((field) => {
    brief[field] = (brief[field] || []).map((item) => hideIn(item, keep));
  });
  return { payload: copy, hidden: keep };
}

// A link has to survive a mail client and a QR code, so it carries the plan and
// the numbers, not the essays: headline, rating, situation, the ordered steps and
// the contacts. Everything else stays on the page it was generated from.
export function sharePayload(payload) {
  const brief = payload.brief || {};
  const urgency = brief.urgency || {};
  return {
    v: 2,
    brief: {
      headline: brief.headline,
      hazard_type: brief.hazard_type,
      hazard_label: brief.hazard_label,
      output_language: brief.output_language,
      confidence: brief.confidence,
      urgency: { level: urgency.level, score: urgency.score, rationale: urgency.rationale },
      situation: (() => {
        const text = String(brief.situation || "");
        if (text.length <= 280) return text;
        const cut = text.slice(0, 280);
        const space = cut.lastIndexOf(" ");
        return `${space > 200 ? cut.slice(0, space) : cut}…`;
      })(),
      actions: (brief.actions || []).map((action) => ({ when: action.when, step: action.step, detail: action.detail }))
    },
    resources: (payload.resources || []).map((res) => ({ id: res.id, name: res.name, phone: res.phone, source: res.source })),
    meta: payload.meta
  };
}

// A link made before this change carries more fields, and a link made now carries
// fewer. Both have to render, so the shape is filled in rather than assumed.
export function normalizePayload(payload) {
  const brief = payload.brief || {};
  return {
    ...payload,
    brief: {
      ...brief,
      key_facts: brief.key_facts || [],
      people_at_risk: brief.people_at_risk || [],
      risks: brief.risks || [],
      actions: brief.actions || [],
      missing_info: brief.missing_info || [],
      urgency: brief.urgency || { level: "MODERATE", score: 50, rationale: "" }
    },
    resources: payload.resources || []
  };
}

export async function encodeShare(payload) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  if (typeof CompressionStream !== "undefined") {
    try {
      const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
      const buffer = new Uint8Array(await new Response(stream).arrayBuffer());
      return `z${b64urlEncode(buffer)}`;
    } catch {
      /* fall through to plain */
    }
  }
  return `p${b64urlEncode(bytes)}`;
}

export async function decodeShare(token) {
  const kind = token.slice(0, 1);
  const bytes = b64urlDecode(token.slice(1));
  if (kind === "z" && typeof DecompressionStream !== "undefined") {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    const buffer = await new Response(stream).arrayBuffer();
    return JSON.parse(new TextDecoder().decode(buffer));
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}
