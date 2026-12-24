import { initTour } from "./tour.js?v=20261224a";
import { HIDDEN_MARK, decodeShare, encodeShare, normalizePayload, redactPayload, sharePayload, slimPayload } from "./share.js?v=20261224a";
import {
  CACHE_PREFIX,
  clearAll as clearAllStored,
  clearSavedReport,
  isOptedIn,
  purgeLegacy,
  readSavedBrief,
  saveBrief,
  setOptedIn,
  storedState
} from "./store.js?v=20261224a";

const $ = (sel) => document.querySelector(sel);

const els = {
  form: $("#intake"),
  text: $("#text"),
  counter: $("#counter"),
  attachments: $("#attachments"),
  photoInput: $("#photo-input"),
  pickPhoto: $("#pick-photo"),
  record: $("#record"),
  recordLabel: $("#record-label"),
  language: $("#language"),
  run: $("#run"),
  runLabel: $("#run-label"),
  hint: $("#hint"),
  sample: $("#sample"),
  empty: $("#empty"),
  brief: $("#brief"),
  result: $("#result"),
  offlineOpt: $("#offline-opt"),
  deviceState: $("#device-state"),
  deviceNote: $("#device-note"),
  clearSaved: $("#clear-saved"),
  clearAll: $("#clear-all")
};

const state = {
  media: [],
  busy: false,
  forceFresh: false,
  lastBrief: null,
  lastPayload: null,
  corrections: [],
  // Off by default: a demo on a borrowed phone should not leave a report behind
  // unless the person using it asked for one.
  saveOffline: false,
  restoredFromSaved: false
};

function localStore() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const SAMPLE = "Children are stuck near the school, roads are blocked and water levels are rising. Around 20 kids and two teachers are on the first floor of the primary school near Perungalathur bridge. We cannot reach them, the water is waist deep on the road. A few people are on the roof of the shop opposite.";

/* ---------- attachments ---------- */

function humanSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function addMedia(item) {
  state.media.push(item);
  renderAttachments();
}

function renderAttachments() {
  els.attachments.hidden = state.media.length === 0;
  els.attachments.innerHTML = "";
  state.media.forEach((item, index) => {
    const chip = document.createElement("div");
    chip.className = "chip";
    if (item.kind === "image" && item.preview) {
      const img = document.createElement("img");
      img.src = item.preview;
      img.alt = `Photo attached: ${item.name}`;
      chip.appendChild(img);
    }
    const label = document.createElement("span");
    label.className = "chip-name";
    label.textContent = item.kind === "audio" && item.seconds
      ? `Voice note · ${Math.round(item.seconds)}s`
      : item.name;
    chip.appendChild(label);
    const size = document.createElement("span");
    size.className = "chip-size";
    size.textContent = humanSize(item.blob.size);
    chip.appendChild(size);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.setAttribute("aria-label", "Remove attachment");
    remove.textContent = "×";
    remove.addEventListener("click", () => {
      if (item.preview) URL.revokeObjectURL(item.preview);
      state.media.splice(index, 1);
      renderAttachments();
    });
    chip.appendChild(remove);
    els.attachments.appendChild(chip);
  });
}

async function compressImage(file) {
  const bitmap = await createImageBitmap(file);
  const max = 1024;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  // Already small and already within the size the model needs: send it as it is.
  if (file.size < 400 * 1024 && scale === 1) {
    if (bitmap.close) bitmap.close();
    return file;
  }
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.72));
  return blob || file;
}

async function handleFiles(fileList) {
  const incoming = Array.from(fileList);
  const room = 4 - state.media.length;
  if (incoming.length > room) {
    els.hint.textContent = room > 0
      ? `Only ${room} more attachment${room === 1 ? "" : "s"} fit; ${incoming.length - room} file(s) were not added.`
      : "Four attachments is the limit. Remove one to add another.";
  }
  for (const file of incoming.slice(0, Math.max(0, room))) {
    const type = file.type || "";
    if (type.startsWith("image/")) {
      try {
        const blob = await compressImage(file);
        addMedia({ kind: "image", blob, name: file.name || "photo.jpg", preview: URL.createObjectURL(blob) });
      } catch {
        addMedia({ kind: "image", blob: file, name: file.name || "photo.jpg", preview: null });
      }
    } else if (type.startsWith("audio/") || type === "application/pdf") {
      // Sent as they are: a recording or a PDF is already the smallest form.
      addMedia({ kind: type === "application/pdf" ? "document" : "audio", blob: file, name: file.name || "attachment", seconds: 0 });
    } else {
      els.hint.textContent = "That file type is not read. Use an image, an audio recording or a PDF.";
    }
  }
}

/* ---------- audio ---------- */

let recorder = null;
let recordTimer = null;
let recordSeconds = 0;

async function toggleRecording() {
  if (recorder && recorder.state === "recording") {
    recorder.stop();
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    els.hint.textContent = "This browser cannot record audio. Upload a voice note file instead, or type the message.";
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    els.hint.textContent = "Microphone permission was refused. You can still type the message or upload a recording.";
    return;
  }
  const chunks = [];
  const mime = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
  recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  recorder.addEventListener("dataavailable", (event) => {
    if (event.data && event.data.size) chunks.push(event.data);
  });
  recorder.addEventListener("stop", async () => {
    stream.getTracks().forEach((t) => t.stop());
    clearInterval(recordTimer);
    els.record.classList.remove("recording");
    els.record.setAttribute("aria-pressed", "false");
    els.recordLabel.textContent = "Voice note";
    const seconds = recordSeconds;
    recordSeconds = 0;
    if (!chunks.length) return;
    try {
      // Gemini takes audio/webm directly, so the recording is sent as it was
      // recorded: a 60s note is about 0.5 MB instead of 1.9 MB of WAV.
      const raw = new Blob(chunks, { type: chunks[0].type || "audio/webm" });
      addMedia({ kind: "audio", blob: raw, name: "voice-note.webm", seconds });
      els.hint.textContent = "Voice note attached. Add a line of text if you know the place.";
    } catch {
      els.hint.textContent = "That recording could not be attached. Try again, or upload the audio file directly.";
    }
  });
  recordSeconds = 0;
  recorder.start();
  els.record.classList.add("recording");
  els.record.setAttribute("aria-pressed", "true");
  recordTimer = setInterval(() => {
    recordSeconds += 1;
    els.recordLabel.textContent = `Stop ${recordSeconds}s`;
    if (recordSeconds >= 60) recorder.stop();
  }, 1000);
  els.recordLabel.textContent = "Stop 0s";
}

/* ---------- rendering ---------- */

function prefersReducedMotion() {
  return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const URGENCY_LEVELS = ["CRITICAL", "HIGH", "MODERATE", "LOW"];

function urgencyClass(level) {
  const safe = URGENCY_LEVELS.includes(String(level).toUpperCase()) ? String(level).toUpperCase() : "MODERATE";
  return `u-${safe.toLowerCase()}`;
}

function telHref(phone) {
  return `tel:${String(phone).replace(/[^\d+]/g, "")}`;
}

const LABELS = {
  English: {
    facts: "What the report gives us",
    risk: "Who and what is at risk",
    actions: "What to do, in order",
    contacts: "Who to call",
    unknown: "Still unknown",
    gapHint: "Tap a gap to add the answer to your report and run it again.",
    vs: "Reported vs inferred",
    confidence: "Confidence:",
    openPortal: "Open portal",
    also: "also",
    sourceRead: "Number and details read from",
    on: "on",
    noMatch: "Nothing in the verified directory matched this report closely enough to recommend. Use 112 for anything urgent, and the district control room for the area.",
    disclaimerStrong: "AI output, checked by you.",
    disclaimerTail: "Helplines are read from the project's directory of official pages; numbers can change, so the source link sits beside each one.",
    copy: "Copy report",
    sos: "Copy message for family",
    download: "Download .md",
    share: "Copy share link",
    print: "Print",
    offlineStrong: "Offline checklist.",
    offlineBody: "Gemini could not be reached, so this is a keyword checklist built from the same verified directory, not an AI analysis. Read it as a prompt, not a finding.",
    sharedStrong: "Shared brief.",
    sharedBody: "This page was produced from a link someone sent you. It is AI-generated guidance, not a verified report.",
    openApp: "Open LifeBridge",
    level: { critical: "Critical", high: "High", moderate: "Moderate", low: "Low" },
    conf: { high: "high", medium: "medium", low: "low" },
    langName: { English: "English", Hindi: "Hindi" },
    askLabel: "What 112 will ask you",
    askWhere: "Where you are",
    askWhereFallback: "Where you are, and the nearest landmark",
    askPeople: "How many people, and who is hurt",
    askFlood: "What is under water, and how deep",
    askFire: "What is burning, and whether anyone is inside",
    askCollapse: "What has collapsed, and who is inside",
    askAccident: "How many vehicles, and who is trapped",
    askCyclone: "What is damaged, and where the wind is worst",
    askDefault: "What is burning or under water",
    cardKicker: "Emergency card",
    cardClose: "Back to the brief",
    cardOpen: "One-screen card",
    callSoft: "112 if anyone is hurt",
    shareNote: "A share link carries the whole summary inside the URL. It is encoded, not private: anyone with the link can read it. The link does not include your attachment file names.",
    printBrief: "Print this brief",
    edit: "Edit",
    save: "Save",
    correctedOne: "You corrected 1 fact. The plan below was written before that.",
    correctedMany: "You corrected {n} facts. The plan below was written before that.",
    rerunCorrected: "Re-run with the correction",
    rerunTiming: "Usually 4 to 8 seconds.",
    outdated: "Written before your correction",
    updateFailed: "The plan could not be updated. Your correction is kept; try again in a moment.",
    listen: "Listen",
    stop: "Stop",
    listenName: "Read this brief aloud",
    listenStopName: "Stop reading the brief",
    noHindiVoice: "No Hindi voice on this device, so this is read with the default voice and may sound wrong.",
    urgencyWord: "urgency",
    call: "Call",
    whenSub: { "Now": "Do these first", "Next 15 minutes": "While help is moving", "Next hour": "Keep going", "Today": "Once the danger passes" },
    when: { "Now": "Now", "Next 15 minutes": "Next 15 minutes", "Next hour": "Next hour", "Today": "Today" }
  },
  Hindi: {
    facts: "रिपोर्ट से मिली जानकारी",
    risk: "किसे और क्या खतरा है",
    actions: "क्या करें, क्रम में",
    contacts: "किससे संपर्क करें",
    unknown: "अभी भी अज्ञात",
    gapHint: "कमी पर टैप करें, जवाब जोड़ें और दोबारा जाँचें।",
    vs: "रिपोर्ट में कहा गया बनाम अनुमान",
    confidence: "भरोसा:",
    openPortal: "पोर्टल खोलें",
    also: "साथ में",
    sourceRead: "नंबर और विवरण यहाँ से पढ़े गए:",
    on: "दिनांक",
    noMatch: "सत्यापित सूची में इस रिपोर्ट से मेल खाता कोई संपर्क नहीं मिला। किसी भी आपात स्थिति में 112 पर कॉल करें, और जिला नियंत्रण कक्ष से संपर्क करें।",
    disclaimerStrong: "AI आउटपुट, आपकी जाँच के बाद।",
    disclaimerTail: "हेल्पलाइन नंबर परियोजना की सूची से हैं, हर एक के साथ उसका आधिकारिक पेज जुड़ा है; नंबर बदल सकते हैं।",
    copy: "रिपोर्ट कॉपी करें",
    sos: "परिवार के लिए संदेश",
    download: ".md डाउनलोड करें",
    share: "लिंक कॉपी करें",
    print: "प्रिंट करें",
    offlineStrong: "ऑफ़लाइन चेकलिस्ट।",
    offlineBody: "Gemini उपलब्ध नहीं था, इसलिए यह उसी सत्यापित सूची से बनी कीवर्ड चेकलिस्ट है, AI विश्लेषण नहीं। इसे संकेत की तरह पढ़ें।",
    sharedStrong: "साझा किया गया ब्रीफ।",
    sharedBody: "यह पेज किसी के भेजे लिंक से खुला है। यह AI मार्गदर्शन है, सत्यापित रिपोर्ट नहीं।",
    openApp: "LifeBridge खोलें",
    level: { critical: "गंभीर", high: "उच्च", moderate: "मध्यम", low: "कम" },
    conf: { high: "उच्च", medium: "मध्यम", low: "कम" },
    langName: { English: "अंग्रेज़ी", Hindi: "हिंदी" },
    askLabel: "112 क्या पूछेगा",
    askWhere: "आप कहाँ हैं",
    askWhereFallback: "आप कहाँ हैं, और पास की कोई पहचान",
    askPeople: "कितने लोग हैं, और किसे चोट लगी है",
    askFlood: "क्या पानी में डूबा है, और कितना गहरा",
    askFire: "क्या जल रहा है, और क्या कोई अंदर है",
    askCollapse: "क्या ढह गया है, और कौन अंदर है",
    askAccident: "कितनी गाड़ियाँ, और कौन फँसा है",
    askCyclone: "क्या टूटा है, और हवा कहाँ सबसे तेज़ है",
    askDefault: "क्या जल रहा है या पानी में डूबा है",
    cardKicker: "इमरजेंसी कार्ड",
    cardClose: "ब्रीफ़ पर वापस",
    cardOpen: "एक स्क्रीन का कार्ड",
    callSoft: "किसी को चोट लगी हो तो 112 पर कॉल करें",
    shareNote: "शेयर लिंक पूरा सारांश URL के अंदर ले जाता है। यह एन्कोड किया गया है, निजी नहीं: लिंक पाने वाला कोई भी इसे पढ़ सकता है। लिंक में आपकी अटैचमेंट फ़ाइलों के नाम नहीं होते।",
    printBrief: "यह ब्रीफ़ प्रिंट करें",
    edit: "बदलें",
    save: "सहेजें",
    correctedOne: "आपने 1 तथ्य सुधारा है। नीचे की योजना उससे पहले लिखी गई थी।",
    correctedMany: "आपने {n} तथ्य सुधारे हैं। नीचे की योजना उनसे पहले लिखी गई थी।",
    rerunCorrected: "सुधार के साथ दोबारा जाँचें",
    rerunTiming: "सामान्यतः 4 से 8 सेकंड।",
    outdated: "आपके सुधार से पहले लिखा गया",
    updateFailed: "योजना अद्यतन नहीं हो सकी। आपका सुधार सुरक्षित है; थोड़ी देर में फिर कोशिश करें।",
    listen: "सुनें",
    stop: "रोकें",
    listenName: "यह ब्रीफ़ सुनें",
    listenStopName: "पढ़ना रोकें",
    noHindiVoice: "इस डिवाइस पर हिंदी आवाज़ नहीं है, इसलिए यह डिफ़ॉल्ट आवाज़ में पढ़ा जाएगा और गलत लग सकता है।",
    urgencyWord: "आपात",
    call: "कॉल करें",
    whenSub: { "Now": "पहले यह करें", "Next 15 minutes": "जब मदद आ रही हो", "Next hour": "जारी रखें", "Today": "खतरा टलने के बाद" },
    when: { "Now": "अभी", "Next 15 minutes": "अगले 15 मिनट", "Next hour": "अगले घंटे", "Today": "आज" }
  }
};

const HAZARD_HI = {
  flood: "बाढ़", cyclone: "चक्रवात", earthquake: "भूकंप", landslide: "भूस्खलन",
  fire: "आग", road_accident: "सड़क दुर्घटना", medical: "चिकित्सीय आपात",
  missing_person: "लापता व्यक्ति", food_shortage: "भोजन की कमी", violence: "हिंसा",
  heatwave: "लू", building_collapse: "इमारत ढहना", mental_health: "मानसिक स्वास्थ्य",
  other: "अन्य"
};

function labelsFor(brief) {
  return brief && brief.output_language === "Hindi" ? LABELS.Hindi : LABELS.English;
}

// A failed re-run must not throw the correction away with the plan: put the old
// brief back, labelled, with the correction still on the strip and the reason on
// screen. Returns true when it handled the failure.
function keepCorrection(pending, message) {
  if (!pending.length || !state.lastPayload) return false;
  renderBrief(state.lastPayload, { outdated: pending.length });
  const strip = document.getElementById("correction-strip");
  if (strip) {
    const L = labelsFor(state.lastPayload.brief);
    const note = document.createElement("p");
    note.className = "strip-note";
    note.textContent = `${L.updateFailed} ${message}`;
    strip.appendChild(note);
    strip.focus();
  }
  return true;
}

/* ---------- correcting a fact ---------- */
// The person who was there knows better than the model. The correction is kept
// on the payload, the plan written before it is labelled as such, and the re-run
// carries the correction to the model as ground truth.

function editFact(index) {
  const payload = state.lastPayload;
  if (!payload || !payload.brief.key_facts[index]) return;
  const fact = payload.brief.key_facts[index];
  const cell = els.brief.querySelector(`[data-fact-value="${index}"]`);
  const button = els.brief.querySelector(`.fact-edit[data-fact="${index}"]`);
  if (!cell) return;
  const L = labelsFor(payload.brief);
  const input = document.createElement("input");
  input.type = "text";
  input.className = "fact-input";
  input.value = fact.value;
  input.maxLength = 200;
  input.setAttribute("aria-label", `${fact.label}: ${L.edit}`);
  const save = document.createElement("button");
  save.type = "button";
  save.className = "btn fact-save";
  save.textContent = L.save;
  cell.textContent = "";
  cell.appendChild(input);
  cell.appendChild(save);
  if (button) button.hidden = true;
  input.focus();
  input.select();
  const commit = () => {
    const value = input.value.trim();
    if (!value) {
      input.focus();
      return;
    }
    if (value !== fact.value) {
      fact.value = value;
      state.corrections = state.corrections.filter((item) => item.label !== fact.label);
      state.corrections.push({ label: fact.label, value });
    }
    renderBrief(payload, { outdated: state.corrections.length });
    const strip = document.getElementById("correction-strip");
    if (strip) strip.focus();
  };
  save.addEventListener("click", commit);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commit();
    } else if (event.key === "Escape") {
      renderBrief(payload, { outdated: state.corrections.length });
    }
  });
}

/* ---------- reading the brief aloud ---------- */
// The browser's own voices: no audio files, no dependency. The script is the
// brief's own text in the order a person would read it out.

let speaking = false;

function speechSupported() {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof window.SpeechSynthesisUtterance === "function";
}

function briefScript(brief, L, resources) {
  const level = levelKey(brief.urgency.level);
  const lines = [`${L.level[level]} ${L.urgencyWord}. ${brief.urgency.score} / 100.`];
  if (brief.urgency.rationale) lines.push(brief.urgency.rationale);
  if (brief.headline) lines.push(brief.headline);
  const groups = groupActions(brief.actions || []);
  groups.filter((group) => group.when === "Now").concat(groups.filter((group) => group.when !== "Now"))
    .forEach((group) => {
      lines.push(L.when[group.when] || group.when);
      group.items.forEach((action) => lines.push(`${action.step}. ${action.detail}`));
    });
  if (resources && resources.length) {
    lines.push(L.contacts);
    resources.forEach((res) => lines.push(res.phone ? `${res.name}. ${res.phone}.` : res.name));
  }
  return lines.join(" ");
}

function pickVoice(hindi) {
  const voices = window.speechSynthesis.getVoices();
  if (hindi) return voices.find((v) => /^hi/i.test(v.lang)) || null;
  return voices.find((v) => /^en[-_]IN/i.test(v.lang)) || voices.find((v) => /^en/i.test(v.lang)) || null;
}

function setListenState(active) {
  speaking = active;
  const button = document.getElementById("listen");
  if (!button) return;
  const L = labelsFor(state.lastBrief);
  button.setAttribute("aria-pressed", active ? "true" : "false");
  const label = button.querySelector("#listen-label");
  if (label) label.textContent = active ? L.stop : L.listen;
  button.setAttribute("aria-label", active ? L.listenStopName : L.listenName);
}

function stopSpeaking() {
  if (!speechSupported()) return;
  window.speechSynthesis.cancel();
  setListenState(false);
}

function speakBrief(brief, resources) {
  const L = labelsFor(brief);
  const hindi = brief.output_language === "Hindi";
  const start = () => {
    const voice = pickVoice(hindi);
    const note = document.getElementById("listen-note");
    if (note) {
      const show = Boolean(hindi && !voice);
      note.textContent = show ? L.noHindiVoice : "";
      note.hidden = !show;
    }
    const utterance = new SpeechSynthesisUtterance(briefScript(brief, L, resources));
    utterance.lang = hindi ? "hi-IN" : "en-IN";
    if (voice) utterance.voice = voice;
    utterance.rate = 0.98;
    utterance.onend = () => setListenState(false);
    utterance.onerror = () => setListenState(false);
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
    setListenState(true);
  };
  // Chrome loads voices asynchronously, so the first getVoices() can be empty.
  if (window.speechSynthesis.getVoices().length === 0) {
    let started = false;
    const once = () => {
      if (started) return;
      started = true;
      start();
    };
    window.speechSynthesis.addEventListener("voiceschanged", once, { once: true });
    setTimeout(once, 700);
    return;
  }
  start();
}

const WHEN_ORDER = ["Now", "Next 15 minutes", "Next hour", "Today"];

function groupActions(actions) {
  const order = WHEN_ORDER.slice();
  actions.forEach((action) => {
    if (!order.includes(action.when)) order.push(action.when);
  });
  return order
    .map((when) => ({ when, items: actions.filter((action) => action.when === when) }))
    .filter((group) => group.items.length > 0);
}

function levelKey(level) {
  const lower = String(level || "moderate").toLowerCase();
  return ["critical", "high", "moderate", "low"].includes(lower) ? lower : "moderate";
}

// A Hindi brief must not carry an English time suffix, whatever the browser's
// ICU build does with "hi-IN".
function stampFor(date, hindi) {
  if (!hindi) return date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
  const day = date.toLocaleDateString("hi-IN", { dateStyle: "medium" });
  const hours = date.getHours();
  const suffix = hours < 12 ? "पूर्वाह्न" : "अपराह्न";
  const h12 = hours % 12 === 0 ? 12 : hours % 12;
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${day}, ${h12}:${minutes} ${suffix}`;
}

// Three lines of what the emergency operator will actually ask. Where the brief
// already knows the answer (the place, the headcount, the hazard) it uses it, so
// these are not a generic list printed on every page.
function askLines(brief, L) {
  const place = (brief.key_facts || []).find((fact) => /location|place|address|area|village|town|city|flat/i.test(fact.label || ""));
  const people = (brief.key_facts || []).find((fact) => /people|stranded|affected|count|headcount/i.test(fact.label || ""));
  const hazard = brief.hazard_type || "other";
  const hazardLine = hazard === "flood" ? L.askFlood
    : hazard === "fire" ? L.askFire
    : hazard === "building_collapse" ? L.askCollapse
    : hazard === "road_accident" ? L.askAccident
    : hazard === "cyclone" ? L.askCyclone
    : L.askDefault;
  return [
    place && place.value ? `${L.askWhere}: ${place.value}` : L.askWhereFallback,
    people && people.value ? `${L.askPeople}: ${people.value}` : L.askPeople,
    hazardLine
  ];
}

function renderBrief(payload, options = {}) {
  if (payload) state.lastPayload = payload;
  if (payload && !options.offlineRestore && !options.shared) writeLastBrief(payload);
  if (!options.offlineRestore) state.restoredFromSaved = false;
  const { brief, resources, meta } = payload;
  stopSpeaking();
  state.lastBrief = brief;
  const L = labelsFor(brief);
  const hindi = brief.output_language === "Hindi";
  const generated = new Date(meta && meta.generated_at ? meta.generated_at : Date.now());
  const level = levelKey(brief.urgency.level);
  // A shared link has the headline as its h1, so the section headings are h2
  // there and h3 in the app, where the headline is an h2.
  const H = options.shared ? "h2" : "h3";
  const parts = [];

  parts.push(`<div class="brief">`);

  if (options.shared) {
    parts.push(`<div class="disclaimer" style="margin:0 16px"><strong>${escapeHtml(L.sharedStrong)}</strong> ${escapeHtml(L.sharedBody)}</div>`);
  }
  if (options.fromCache) {
    parts.push(`<div class="disclaimer" style="margin:0 16px"><strong>Shown from this browser.</strong> This brief was saved on this device in the last five minutes, so no new analysis was run. <button type="button" class="linkish" id="rerun">Run it again</button></div>`);
  }
  if (meta && meta.cached && !options.fromCache) {
    parts.push(`<div class="disclaimer" style="margin:0 16px">The server had already analysed this exact report in the last 30 minutes, so it reused that result instead of calling the model again. Change a word and run it again for a fresh call.</div>`);
  }
  if (meta && meta.truncated) {
    parts.push(`<div class="disclaimer" style="margin:0 16px"><strong>Part of the report was not read.</strong> It was longer than 8,000 characters, so the opening and the ending were used and the middle was skipped.</div>`);
  }
  if (meta && meta.offline) {
    parts.push(`<div class="disclaimer offline" style="margin:0 16px"><strong>${escapeHtml(L.offlineStrong)}</strong> ${escapeHtml(L.offlineBody)}</div>`);
  }

  // The one number to call sits in the urgency band: it is the thing a person
  // needs before they read anything else.
  const primary = resources.find((res) => res.phone && /112|erss/i.test(res.name)) || resources.find((res) => res.phone) || null;
  const callNumber = primary && primary.phone ? primary.phone : "112";
  const callName = primary ? primary.name : (hindi ? "आपातकालीन सहायता सेवा (ERSS)" : "Emergency Response Support System (ERSS)");

  const askHtml = `<div class="ask">
      <p class="ask-label">${escapeHtml(L.askLabel)}</p>
      <ul class="ask-list">${askLines(brief, L).map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>
    </div>`;
  parts.push(`
    <div class="band ${escapeHtml(urgencyClass(brief.urgency.level))}">
      <div class="band-top">
        <p class="band-label">${escapeHtml(`${L.level[level]} ${L.urgencyWord}`)}</p>
        <button type="button" class="listen" id="listen" aria-pressed="false" aria-label="${escapeHtml(L.listenName)}">
          <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M4 7.5h3L11 4v12L7 12.5H4z" fill="currentColor"/><path d="M13.6 7a4.2 4.2 0 0 1 0 6M15.8 4.6a7.4 7.4 0 0 1 0 10.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
          <span id="listen-label">${escapeHtml(L.listen)}</span>
        </button>
      </div>
      <p class="listen-note" id="listen-note" hidden></p>
      <div class="band-score"><span class="num">${escapeHtml(brief.urgency.score)}</span><span class="den">/100</span></div>
      ${brief.urgency.rationale ? `<p class="band-why">${escapeHtml(brief.urgency.rationale)}</p>` : ""}
      ${level === "low"
        ? `<a class="call quiet" href="${telHref(callNumber)}">${escapeHtml(L.callSoft)}</a>`
        : `<a class="call" href="${telHref(callNumber)}">
        <span><span class="small">${escapeHtml(callName)}</span>${escapeHtml(L.call)} <b>${escapeHtml(callNumber)}</b></span>
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M6.6 3.5h3l1.5 3.8-2 1.3a11 11 0 0 0 5.3 5.3l1.3-2 3.8 1.5v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z" fill="currentColor"/></svg>
      </a>`}
      <button type="button" class="card-open" id="card-open">${escapeHtml(L.cardOpen)}</button>
    </div>
    <div class="brief-head">
      ${options.shared ? `<h1 id="brief-heading" tabindex="-1">${escapeHtml(brief.headline)}</h1>` : `<h2 id="brief-heading" tabindex="-1">${escapeHtml(brief.headline)}</h2>`}
      <div class="meta-row">
        <span>${escapeHtml(hindi ? (HAZARD_HI[brief.hazard_type] || brief.hazard_label) : brief.hazard_label)}</span>
        <span>${escapeHtml(L.confidence)} ${escapeHtml(L.conf[brief.confidence] || brief.confidence)}</span>
        <span>${escapeHtml(L.langName[brief.output_language] || brief.output_language)}</span>
        <span class="stamp">${escapeHtml(stampFor(generated, hindi))}</span>
      </div>
    </div>
    <p class="situation">${escapeHtml(brief.situation)}</p>
    ${brief.stated_vs_inferred ? `<p class="rationale">${escapeHtml(brief.stated_vs_inferred)}</p>` : ""}
  `);

  if (options.outdated) {
    const n = options.outdated;
    parts.push(`
      <p class="outdated-label">${escapeHtml(L.outdated)}</p>
      <div class="correction-strip" id="correction-strip" role="status" tabindex="-1">
        <p>${escapeHtml(n === 1 ? L.correctedOne : L.correctedMany.replace("{n}", String(n)))}</p>
        <button type="button" class="btn" id="rerun-corrected">${escapeHtml(L.rerunCorrected)}</button>
        <p class="strip-note">${escapeHtml(L.rerunTiming)}</p>
      </div>`);
  }

  const groups = groupActions(brief.actions || []);
  // On a LOW brief 112 is not the instruction: the first thing to do is. That
  // step carries the filled button, and 112 sits under it as plain text.
  const leadNow = level === "low";
  let leadUsed = false;
  let step = 0;
  groups.forEach((group, index) => {
    const start = step + 1;
    parts.push(`
      <div class="section">
        <div class="grouphead"><span>${escapeHtml(L.when[group.when] || group.when)}</span><em>${escapeHtml(L.whenSub[group.when] || "")}</em></div>
        <ol class="actions${index > 0 ? " cont" : ""}" data-start="${start}">`);
    group.items.forEach((action) => {
      step += 1;
      const lead = leadNow && group.when === "Now" && !leadUsed;
      if (lead) leadUsed = true;
      parts.push(`
          <li class="action${group.when === "Now" ? " now" : ""}${lead ? " lead" : ""}">
            <div><strong>${escapeHtml(action.step)}</strong><p>${escapeHtml(action.detail)}</p></div>
          </li>`);
    });
    parts.push(`</ol></div>`);
  });

  // The model's reading of the report has to be confirmed before the steps are
  // read as instructions, so the 112 questions sit right under them.
  parts.push(askHtml);

  // 112 already sits in the band as the one number to press. Printing it again
  // as the first card made the brief look like it had three different numbers.
  const contacts = resources.filter((res) => {
    const digits = String(res.phone || "").replace(/\D/g, "");
    return !(callNumber === "112" && digits === "112");
  });

  if (contacts.length) {
    parts.push(`<div class="section"><${H}>${escapeHtml(L.contacts)}</${H}><div class="resources">`);
    contacts.forEach((res) => {
      const phone = res.phone
        ? `<a class="res-phone" href="${telHref(res.phone)}">${escapeHtml(res.phone)}</a>`
        : `<a class="res-phone" href="${escapeHtml(res.url)}" target="_blank" rel="noopener">${escapeHtml(L.openPortal)}</a>`;
      parts.push(`
        <div class="res">
          <div class="res-top">
            <span class="res-name">${escapeHtml(res.name)}</span>
            ${phone}
          </div>
          <div class="res-org">${escapeHtml(res.org)}${res.alt_phone ? ` · ${escapeHtml(L.also)} ${escapeHtml(res.alt_phone)}` : ""}</div>
          ${res.why ? `<p class="res-note">${escapeHtml(res.why)}</p>` : ""}
          ${res.note && !hindi ? `<p class="res-note">${escapeHtml(res.note)}</p>` : ""}
          <p class="res-src">${escapeHtml(L.sourceRead)} <a href="${escapeHtml(res.source)}" target="_blank" rel="noopener">${escapeHtml(new URL(res.source).hostname)}</a> ${escapeHtml(L.on)} ${escapeHtml(meta ? meta.directory_verified_on : "")}</p>
        </div>`);
    });
    parts.push(`</div></div>`);
  } else {
    parts.push(`<div class="section"><${H}>${escapeHtml(L.contacts)}</${H}><p class="res-note">${escapeHtml(L.noMatch)}</p></div>`);
  }

  if (brief.key_facts.length || brief.people_at_risk.length || brief.risks.length) {
    parts.push(`<div class="duo">`);
    if (brief.key_facts.length) {
      parts.push(`<div class="section"><${H}>${escapeHtml(L.facts)}</${H}><dl class="facts">`);
      brief.key_facts.forEach((fact, index) => {
        const edit = options.shared ? "" : `<button type="button" class="fact-edit" data-fact="${index}">${escapeHtml(L.edit)}</button>`;
        parts.push(`<div class="fact"><dt>${escapeHtml(fact.label)}</dt><dd data-fact-value="${index}">${escapeHtml(fact.value)}</dd>${edit}</div>`);
      });
      parts.push(`</dl></div>`);
    }
    if (brief.people_at_risk.length || brief.risks.length) {
      parts.push(`<div class="section"><${H}>${escapeHtml(L.risk)}</${H}><ul class="plain">`);
      brief.people_at_risk.forEach((person) => parts.push(`<li>${escapeHtml(person)}</li>`));
      brief.risks.forEach((risk) => parts.push(`<li>${escapeHtml(risk)}</li>`));
      parts.push(`</ul></div>`);
    }
    parts.push(`</div>`);
  }

  if (brief.missing_info.length) {
    parts.push(`<div class="section"><${H}>${escapeHtml(L.unknown)}</${H}><p class="lede">${escapeHtml(L.gapHint)}</p><div class="chips">`);
    if (options.shared) {
      brief.missing_info.forEach((item) => parts.push(`<span class="chip">${escapeHtml(item)}</span>`));
    } else {
      brief.missing_info.forEach((item, index) => parts.push(`<button type="button" class="chip gap" data-gap="${index}">${escapeHtml(item)}</button>`));
    }
    parts.push(`</div></div>`);
  }

  parts.push(`
    <p class="disclaimer"><strong>${escapeHtml(L.disclaimerStrong)}</strong> ${escapeHtml(brief.confidence_note || "")} ${escapeHtml(L.disclaimerTail)}</p>
  `);

  if (!options.shared) {
    parts.push(`
      <div class="report-bar">
        <button type="button" class="btn" id="copy-report">${escapeHtml(L.copy)}</button>
        <button type="button" class="btn" id="copy-sos">${escapeHtml(L.sos)}</button>
        <button type="button" class="btn" id="download-report">${escapeHtml(L.download)}</button>
        <button type="button" class="btn" id="share-report">${escapeHtml(L.share)}</button>
      </div>
      <p class="share-note"><span class="copied" id="copied" role="status" aria-live="polite"></span> ${escapeHtml(L.shareNote)}<br><button type="button" class="linkish" id="print-report">${escapeHtml(L.printBrief)}</button></p>
    `);
  } else {
    parts.push(`<div class="report-bar"><a class="btn" href="/">${escapeHtml(L.openApp)}</a></div>`);
  }
  parts.push(`</div>`);

  els.brief.innerHTML = parts.join("");
  els.brief.hidden = false;
  els.empty.hidden = true;
  const examples = document.getElementById("examples");
  if (examples) examples.hidden = true;
  els.result.setAttribute("lang", brief.output_language === "Hindi" ? "hi" : "en");
  els.result.setAttribute("aria-busy", "false");

  const heading = document.getElementById("brief-heading");
  if (heading && !options.shared) {
    heading.focus({ preventScroll: true });
  }
  const status = document.getElementById("status-announcer");
  if (status) {
    status.textContent = `${brief.headline}. ${L.level[level]} ${L.urgencyWord}, ${brief.urgency.score} / 100.`;
  }

  const listen = document.getElementById("listen");
  if (listen) {
    if (!speechSupported()) {
      // No speech engine: no control at all, rather than one that does nothing.
      listen.remove();
      const note = document.getElementById("listen-note");
      if (note) note.remove();
    } else {
      listen.addEventListener("click", () => {
        if (speaking) stopSpeaking();
        else speakBrief(brief, contacts);
      });
    }
  }

  const cardOpen = document.getElementById("card-open");
  const card = document.getElementById("emergency-card");
  if (cardOpen && card && typeof card.showModal === "function") {
    cardOpen.addEventListener("click", () => {
      const ordered = groupActions(brief.actions || []).flatMap((group) => group.items).slice(0, 2);
      const steps = document.getElementById("card-steps");
      steps.innerHTML = ordered.map((action) => `<li>${escapeHtml(action.step)}</li>`).join("");
      document.querySelector("#card-title").textContent = L.cardKicker;
      document.getElementById("card-close").textContent = L.cardClose;
      card.showModal();
      document.getElementById("card-close").focus();
    });
  } else if (cardOpen) {
    cardOpen.remove();
  }

  els.brief.querySelectorAll(".fact-edit").forEach((button) => {
    button.addEventListener("click", () => editFact(Number(button.dataset.fact)));
  });

  const rerunCorrected = document.getElementById("rerun-corrected");
  if (rerunCorrected) {
    rerunCorrected.addEventListener("click", () => {
      state.forceFresh = true;
      els.form.requestSubmit();
    });
  }

  const rerun = document.getElementById("rerun");
  if (rerun) {
    rerun.addEventListener("click", () => {
      state.forceFresh = true;
      els.form.requestSubmit();
    });
  }

  els.brief.querySelectorAll(".gap").forEach((button) => {
    button.addEventListener("click", () => {
      const question = button.textContent || "";
      els.text.value = `${els.text.value.trim()}\n\n${question} -> `.trim();
      updateCounter();
      els.text.focus();
      els.text.setSelectionRange(els.text.value.length, els.text.value.length);
      els.text.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "center" });
    });
  });

  if (!options.shared) {
    $("#copy-report").addEventListener("click", () => copyText(buildReportText(payload), "Report copied"));
    $("#copy-sos").addEventListener("click", () => copyText(buildSosText(payload), "Short message copied"));
    $("#download-report").addEventListener("click", () => downloadReport(payload));
    $("#share-report").addEventListener("click", () => openShareSheet(payload));
    const print = $("#print-report");
    if (print) print.addEventListener("click", () => window.print());
  }
}

function flash(message) {
  const el = $("#copied");
  if (!el) return;
  el.textContent = message;
  setTimeout(() => { el.textContent = ""; }, 2600);
}

async function copyText(text, message) {
  try {
    await navigator.clipboard.writeText(text);
    flash(message);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
    flash(message);
  }
}

function buildReportText(payload) {
  const { brief, resources, meta } = payload;
  const lines = [];
  lines.push(`# ${brief.headline}`);
  lines.push("");
  lines.push(`Urgency: ${brief.urgency.level} (${brief.urgency.score}/100) · ${brief.hazard_label} · confidence ${brief.confidence}`);
  lines.push(`Generated by LifeBridge on ${new Date(meta && meta.generated_at ? meta.generated_at : Date.now()).toLocaleString("en-IN")}`);
  lines.push("");
  lines.push("## Situation");
  lines.push(brief.situation);
  if (brief.urgency.rationale) lines.push(`Why this rating: ${brief.urgency.rationale}`);
  if (brief.key_facts.length) {
    lines.push("");
    lines.push("## Facts in the report");
    brief.key_facts.forEach((f) => lines.push(`- ${f.label}: ${f.value}`));
  }
  if (brief.people_at_risk.length) {
    lines.push("");
    lines.push("## People at risk");
    brief.people_at_risk.forEach((p) => lines.push(`- ${p}`));
  }
  if (brief.risks.length) {
    lines.push("");
    lines.push("## Risks");
    brief.risks.forEach((r) => lines.push(`- ${r}`));
  }
  if (brief.actions.length) {
    lines.push("");
    lines.push("## Actions");
    brief.actions.forEach((a) => lines.push(`- [${a.when}] ${a.step}: ${a.detail}`));
  }
  if (resources.length) {
    lines.push("");
    lines.push("## Contacts (from the verified directory)");
    resources.forEach((r) => {
      lines.push(`- ${r.name} — ${r.phone || "portal"} — ${r.org}`);
      if (r.why) lines.push(`  why: ${r.why}`);
      lines.push(`  source: ${r.source}`);
    });
  }
  if (brief.missing_info.length) {
    lines.push("");
    lines.push("## Still unknown");
    brief.missing_info.forEach((m) => lines.push(`- ${m}`));
  }
  lines.push("");
  lines.push("---");
  lines.push("AI-generated guidance, not a verified report. Check before acting or forwarding.");
  return lines.join("\n");
}

function buildSosText(payload) {
  const { brief, resources } = payload;
  const place = (brief.key_facts.find((f) => /locat|place|where|स्थान|जगह/i.test(f.label)) || {}).value || "";
  const people = brief.people_at_risk.slice(0, 2).join("; ");
  const needs = brief.actions.filter((a) => a.when === "Now" || a.when === "Next 15 minutes").slice(0, 2)
    .map((a) => a.step.replace(/\.$/, ""));
  const helpline = resources.find((r) => r.phone);
  const lines = [];
  lines.push(`SOS: ${brief.headline}`);
  if (place) lines.push(`Where: ${place}`);
  if (people) lines.push(`Who: ${people}`);
  if (needs.length) lines.push(`What is needed: ${needs.join("; ")}`);
  lines.push(`Status: ${brief.urgency.level} urgency. This is an AI-written summary from a report I sent, not a confirmed alert.`);
  if (helpline) lines.push(`If you cannot reach me, call ${helpline.phone} (${helpline.name}).`);
  return lines.join("\n");
}

function downloadReport(payload) {
  const text = buildReportText(payload);
  const words = payload.brief.headline.toLowerCase().replace(/[^a-z0-9\s]+/g, " ").split(/\s+/).filter(Boolean);
  let slug = "";
  for (const word of words) {
    const next = slug ? `${slug}-${word}` : word;
    if (next.length > 50) break;
    slug = next;
  }
  slug = slug || "lifebridge-brief";
  const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${slug}.md`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* ---------- share links ---------- */

// Sharing goes through a review step: the sheet shows the literal text the link
// carries, and can strike the reporter's own words out of it before the link is
// made. A link is shared, not private, and the sender should see that first.
const shareState = { payload: null, sourceText: "", redacted: null, hidden: [] };

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sharePreviewHtml(text, hidden, showEverything) {
  let html = escapeHtml(text);
  if (!hidden.length) return html;
  if (showEverything) {
    hidden.forEach((target) => {
      const escaped = escapeRegExp(escapeHtml(target.text));
      html = html.replace(new RegExp(escaped, "gi"), (match) => `<s class="was-hidden">${match}</s>`);
    });
    return html;
  }
  return html.split(HIDDEN_MARK).join(`<span class="redacted" role="img" aria-label="hidden">${HIDDEN_MARK}</span>`);
}

function renderShareSheet() {
  const dialog = document.getElementById("share-sheet");
  if (!dialog || !shareState.payload) return;
  const hide = document.getElementById("share-hide").checked;
  const reveal = document.getElementById("share-reveal");
  const showEverything = reveal.getAttribute("aria-pressed") === "true";
  // Redaction reads the whole brief (the exact place lives in a fact), then the
  // link carries only the trimmed shape, so the preview is what the link holds.
  const result = redactPayload(shareState.payload, shareState.sourceText, { hidePlace: hide, hideNames: hide });
  const full = showEverything ? shareState.payload : result.payload;
  const trimmed = sharePayload(full);
  shareState.redacted = trimmed;
  shareState.hidden = result.hidden;
  const text = JSON.stringify(trimmed, null, 1);
  document.getElementById("share-preview").innerHTML = sharePreviewHtml(text, result.hidden, showEverything);
  const count = document.getElementById("share-count");
  const n = result.hidden.length;
  count.textContent = n ? `${n} thing${n === 1 ? "" : "s"} hidden.` : "Nothing hidden.";
  // The number that matters is the length of the URL someone will paste, not the
  // length of the JSON behind it.
  encodeShare(trimmed).then((token) => {
    const total = `${location.origin}/#r=${token}`.length;
    count.textContent = `${n ? `${n} thing${n === 1 ? "" : "s"} hidden. ` : "Nothing hidden. "}The link will be ${total.toLocaleString("en-IN")} characters.`;
  }).catch(() => {});
}

function openShareSheet(payload) {
  const dialog = document.getElementById("share-sheet");
  if (!dialog || typeof dialog.showModal !== "function") {
    // Older browsers get the plain copy, without the review step.
    makeShareLink(payload);
    return;
  }
  shareState.payload = slimPayload(payload);
  shareState.sourceText = els.text.value;
  document.getElementById("share-hide").checked = false;
  const reveal = document.getElementById("share-reveal");
  reveal.setAttribute("aria-pressed", "false");
  reveal.textContent = "Show everything";
  renderShareSheet();
  dialog.showModal();
  document.getElementById("share-back").focus();
}

async function copyShareLink() {
  const dialog = document.getElementById("share-sheet");
  const payload = shareState.redacted || sharePayload(shareState.payload);
  const token = await encodeShare(payload);
  const url = `${location.origin}/#r=${token}`;
  if (url.length > 9000) {
    document.getElementById("share-count").textContent = "This brief is too large for a link. Use Copy report instead.";
    return;
  }
  if (dialog && dialog.open) dialog.close();
  await copyText(url, "Link copied. Anyone with this link can read the summary.");
}

async function makeShareLink(payload) {
  const slim = slimPayload(payload);
  const token = await encodeShare(slim);
  const url = `${location.origin}/#r=${token}`;
  if (url.length > 9000) {
    flash("Report is too large for a link; use Copy report instead.");
    return;
  }
  await copyText(url, "Link copied. Anyone with this link can read the summary.");
}

/* ---------- a small browser-side cache ---------- */
// Re-running the same demo input should not spend another model call.

const LOCAL_TTL_MS = 5 * 60 * 1000;

async function localKey(text, language, media) {
  if (!crypto.subtle) return null;
  const shape = `${language}|${text}|${media.map((m) => `${m.kind}:${m.blob.size}`).join(",")}`;
  const data = new TextEncoder().encode(shape);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest)).slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function readLocal(key) {
  if (!key) return null;
  try {
    const raw = localStore().getItem(`${CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const entry = JSON.parse(raw);
    if (!entry || entry.expires < Date.now()) return null;
    return entry.payload;
  } catch {
    return null;
  }
}

function writeLocal(key, payload) {
  if (!key) return;
  try {
    localStore().setItem(`${CACHE_PREFIX}${key}`, JSON.stringify({ payload, expires: Date.now() + LOCAL_TTL_MS }));
  } catch {
    /* storage full or blocked: the app works without it */
  }
}

/* ---------- offline ---------- */

// A brief stays on the device only when the person using it asked for that, and
// only until it expires. The old unexpiring record is removed on load.
function writeLastBrief(payload) {
  if (!payload || !state.saveOffline) return;
  saveBrief(localStore(), payload);
  refreshDeviceState();
}

function deviceUntil(expires) {
  const when = new Date(expires);
  const today = new Date();
  const sameDay = when.toDateString() === today.toDateString();
  const time = when.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return sameDay ? `today at ${time}` : `tomorrow at ${time}`;
}

// The line beside the controls: what this device is holding, in plain words.
function refreshDeviceState() {
  if (!els.deviceState) return;
  const info = storedState(localStore());
  if (info.saved && info.expires) {
    els.deviceState.textContent = `A brief is saved here until ${deviceUntil(info.expires)}.`;
  } else if (info.cached) {
    els.deviceState.textContent = "No saved report. A recent analysis is still cached here for a few minutes.";
  } else {
    els.deviceState.textContent = "Nothing saved here.";
  }
  if (els.clearSaved) els.clearSaved.disabled = !info.saved;
  if (els.clearAll) els.clearAll.disabled = !info.saved && !info.cached && !isOptedIn(localStore());
}

// Feedback for the controls below the intake. The state line above them says
// what is held; this says what just happened.
function deviceFlash(message) {
  if (!els.deviceNote) return;
  els.deviceNote.textContent = message;
  setTimeout(() => {
    if (els.deviceNote) els.deviceNote.textContent = "";
  }, 5000);
}

function resetResult() {
  state.lastPayload = null;
  state.lastBrief = null;
  state.restoredFromSaved = false;
  stopSpeaking();
  if (els.brief) {
    els.brief.hidden = true;
    els.brief.innerHTML = "";
  }
  if (els.empty) els.empty.hidden = false;
}

const OFFLINE_COPY = {
  en: {
    head: "You are offline.",
    saved: "This page still works. The brief you chose to save on this device is below, and it disappears when its 12 hours are up.",
    none: "Nothing new can be analysed until you are back online. If someone is in danger, call 112 now."
  },
  hi: {
    head: "आप ऑफ़लाइन हैं।",
    saved: "यह पेज अब भी काम करता है। इस डिवाइस पर सहेजा गया ब्रीफ़ नीचे है, और 12 घंटे पूरे होने पर वह अपने आप मिट जाएगा।",
    none: "ऑनलाइन होने तक नया विश्लेषण नहीं हो सकता। अगर किसी की जान खतरे में है, तो अभी 112 पर कॉल करें।"
  }
};

function showOfflineBar(hasBrief) {
  const bar = document.getElementById("offline-bar");
  if (!bar) return;
  const copy = OFFLINE_COPY[els.language.value === "Hindi" ? "hi" : "en"];
  const strong = document.getElementById("offline-strong");
  const body = document.getElementById("offline-body");
  // Two things can ask for this bar (the service worker and the probe below),
  // so it reads the brief that is actually on screen rather than what one
  // caller happened to restore.
  const shown = typeof hasBrief === "boolean" ? hasBrief : Boolean(state.lastPayload);
  if (strong) strong.textContent = copy.head;
  if (body) body.textContent = shown ? copy.saved : copy.none;
  bar.hidden = false;
}

function hideOfflineBar() {
  const bar = document.getElementById("offline-bar");
  if (bar) bar.hidden = true;
}

function restoreLastBrief() {
  if (state.lastPayload) return false;
  if (!state.saveOffline) return false;
  const saved = readSavedBrief(localStore());
  if (!saved) {
    refreshDeviceState();
    return false;
  }
  state.restoredFromSaved = true;
  renderBrief(saved, { offlineRestore: true });
  return true;
}

// A HEAD to the API is not touched by the service worker, so a failed request
// means the network is really gone (not that a cached copy answered).
async function networkIsUp() {
  try {
    await fetch("/api/analyze", { method: "HEAD", cache: "no-store" });
    return true;
  } catch {
    return false;
  }
}

function bootOffline() {
  const offline = () => {
    restoreLastBrief();
    showOfflineBar();
  };
  if (!navigator.onLine) offline();
  window.addEventListener("online", hideOfflineBar);
  window.addEventListener("offline", offline);
  if ("serviceWorker" in navigator) {
    // The worker says when it had to answer from the cache, which is the moment
    // a person needs to know the page is running on what was saved earlier.
    navigator.serviceWorker.addEventListener("message", (event) => {
      if (event.data && event.data.type === "offline") offline();
    });
  }
  networkIsUp().then((up) => {
    if (!up) offline();
  });
  const secure = location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1";
  if ("serviceWorker" in navigator && secure) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
}

/* ---------- submit ---------- */

function setBusy(busy) {
  state.busy = busy;
  // aria-disabled, not disabled: a disabled button drops focus to the body and
  // a keyboard user loses their place for the length of the wait.
  els.run.setAttribute("aria-disabled", busy ? "true" : "false");
  els.runLabel.textContent = busy ? "Reading the report..." : "Analyse";
}

function showLoading() {
  stopSpeaking();
  els.empty.hidden = true;
  els.result.setAttribute("aria-busy", "true");
  els.brief.hidden = false;
  els.brief.innerHTML = `
    <div class="wait">
      <div class="wait-band">
        <div class="wait-top"><span class="pulse" aria-hidden="true"></span><span class="wait-label">Analysing</span></div>
        <p class="wait-title" id="loading-text">Reading the report</p>
        <p class="wait-sub">Usually 4 to 8 seconds. The urgency and the first step appear first, the rest follows.</p>
        <div class="ticks" aria-hidden="true"><span class="tick on"></span><span class="tick"></span><span class="tick"></span><span class="tick"></span></div>
      </div>
      <div class="wait-body">
        <div class="skel h w3"></div>
        <div class="skel w1"></div>
        <div class="skel w2"></div>
        <div class="skel w3"></div>
        <div class="slot">
          <p class="slot-label">Next</p>
          <p>Urgency and the first step land first. Then the ordered steps, the helplines and the report you can forward.</p>
        </div>
      </div>
    </div>`;
  const messages = [
    "Reading the report",
    "Looking at the photo or voice note",
    "Weighing how urgent this is",
    "Writing the steps in order",
    "Checking the helpline directory"
  ];
  const announcer = document.getElementById("status-announcer");
  if (announcer) announcer.textContent = "Analysing the report. Usually 4 to 8 seconds.";
  let i = 0;
  return setInterval(() => {
    i = (i + 1) % messages.length;
    const el = document.getElementById("loading-text");
    if (el) el.textContent = messages[i];
    els.brief.querySelectorAll(".tick").forEach((tick, index) => {
      tick.classList.toggle("on", index <= i);
    });
  }, 1500);
}

function showError(message, detail) {
  const announcer = document.getElementById("status-announcer");
  if (announcer) announcer.textContent = "";
  els.empty.hidden = true;
  els.brief.hidden = false;
  els.result.setAttribute("aria-busy", "false");
  els.brief.innerHTML = `
    <div class="error">
      <h3>${escapeHtml(message)}</h3>
      <p>${escapeHtml(detail || "Nothing was lost. Your text and attachments are still in the form, so you can try again.")}</p>
      <p style="margin-top:10px">If someone is in danger, call 112 now; do not wait for this page.</p>
      <p style="margin-top:10px"><button type="button" class="btn" id="retry">Try again</button></p>
    </div>`;
  const retry = document.getElementById("retry");
  if (retry) retry.addEventListener("click", () => els.form.requestSubmit());
  const heading = document.querySelector(".error h3");
  if (heading) {
    heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
  }
}

async function submit(event) {
  event.preventDefault();
  if (state.busy) return;
  if (!navigator.onLine) {
    const restored = restoreLastBrief();
    showOfflineBar(restored);
    if (restored) {
      flash("You are offline. This is the brief you saved on this device.");
    } else {
      showError("You are offline.", "Connect to the internet and try again, or call 112 if someone is in danger.");
    }
    return;
  }
  const text = els.text.value.trim();
  if (!text && state.media.length === 0) {
    els.hint.textContent = "Add a description, a photo or a voice note first.";
    return;
  }
  setBusy(true);
  const ticker = showLoading();

  const form = new FormData();
  const pendingCorrections = state.corrections.slice();
  form.append("text", text);
  form.append("language", els.language.value);
  if (pendingCorrections.length) form.append("corrections", JSON.stringify(pendingCorrections));
  state.media.forEach((item) => {
    const name = item.kind === "audio" && item.seconds ? "voice-note.webm" : item.name;
    form.append("media", item.blob, name);
  });

  // A correction makes this a different question, so it must not hit either cache.
  const correctionKey = pendingCorrections.map((item) => `${item.label}=${item.value}`).join("|");
  const cacheKey = await localKey(`${text}\u0000${correctionKey}`, els.language.value, state.media);
  // "Run it again" sets forceFresh so a judge can always see a live model call.
  const cached = state.forceFresh ? null : readLocal(cacheKey);
  state.forceFresh = false;
  if (cached) {
    clearInterval(ticker);
    setBusy(false);
    renderBrief(cached, { fromCache: true });
    flash("Same report as last time: shown from this browser, no new analysis.");
    return;
  }

  try {
    const controller = new AbortController();
    const abortTimer = setTimeout(() => controller.abort(), 45000);
    const res = await fetch("/api/analyze", { method: "POST", body: form, signal: controller.signal });
    clearTimeout(abortTimer);
    const payload = await res.json().catch(() => null);
    if (!res.ok || !payload || !payload.ok) {
      const message = res.status === 502 || res.status === 504
        ? "The analysis service did not answer in time. Nothing was lost; try again in a moment."
        : (payload && payload.error) || "The analysis did not complete. Try again in a moment.";
      if (!keepCorrection(pendingCorrections, message)) showError("The analysis did not complete.", message);
      return;
    }
    payload.meta = { ...payload.meta, generated_at: new Date().toISOString() };
    state.lastPayload = payload;
    state.corrections = [];
    writeLocal(cacheKey, payload);
    renderBrief(payload);
    els.result.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
  } catch (err) {
    const aborted = err && err.name === "AbortError";
    const message = aborted
      ? "The analysis took too long and was stopped."
      : "Could not reach the analysis service.";
    if (!keepCorrection(pendingCorrections, message)) {
      showError(
        message,
        aborted ? "Nothing was lost. Try again, or call 112 if someone is in danger." : "Check the connection and try again."
      );
    }
  } finally {
    clearInterval(ticker);
    setBusy(false);
  }
}

/* ---------- shared view ---------- */

async function bootSharedView() {
  const hash = location.hash || "";
  if (!hash.startsWith("#r=")) return false;
  try {
    const payload = await decodeShare(hash.slice(3));
    document.body.classList.add("shared");
    // The shared page's h1 is the brief headline, so the app's own headline
    // drops out of the outline instead of competing with it.
    const intro = document.querySelector(".intro");
    if (intro) {
      const introHeading = intro.querySelector("h1");
      if (introHeading) {
        const replacement = document.createElement("p");
        replacement.className = introHeading.className;
        replacement.textContent = introHeading.textContent;
        introHeading.replaceWith(replacement);
      }
    }
    renderBrief(normalizePayload(payload), { shared: true });
    document.title = `${payload.brief.headline} · LifeBridge brief`;
    return true;
  } catch {
    // A truncated or tampered link must not leave half a page behind.
    document.body.classList.remove("shared");
    els.result.removeAttribute("lang");
    showError("This link is incomplete.", "The summary was cut off before it reached the page. Ask the sender for the full link, or paste the report here.");
    return false;
  }
}

/* ---------- wiring ---------- */

// Three examples, one per way a report actually arrives. They load as text so a
// visitor can edit them, and the box they land in takes the photo or the voice
// note itself just as well.
const EXAMPLE_TEXT = {
  voice: "बाढ़ के कारण स्कूल की छत पर बीस बच्चे और दो शिक्षक फंसे हैं। पानी बढ़ रहा है और सड़क बंद है। फ्लैट बी-402 में एक बुजुर्ग महिला अकेली है।",
  hinglish: "Bachche school ki chhat par phase hain, paani badh raha hai, gaon ka rasta band hai, Perungalathur bridge ke paas. Koi rescue team nahi pahunchi.",
  screenshot: "Forwarded many times: Heavy water logging near Perungalathur bridge. School children stuck on first floor, around 20 kids and 2 teachers. Road closed, please send help. - sent 10:43 am"
};

document.querySelectorAll(".example-chip").forEach((button) => {
  button.addEventListener("click", () => {
    els.text.value = EXAMPLE_TEXT[button.dataset.example] || EXAMPLE_TEXT.hinglish;
    els.language.value = button.dataset.example === "voice" ? "Hindi" : "auto";
    updateCounter();
    els.text.focus();
  });
});

const cardDialog = document.getElementById("emergency-card");
if (cardDialog) {
  document.getElementById("card-close").addEventListener("click", () => cardDialog.close());
}

const shareSheet = document.getElementById("share-sheet");
if (shareSheet) {
  document.getElementById("share-hide").addEventListener("change", renderShareSheet);
  document.getElementById("share-reveal").addEventListener("click", (event) => {
    const button = event.currentTarget;
    const on = button.getAttribute("aria-pressed") === "true";
    button.setAttribute("aria-pressed", on ? "false" : "true");
    button.textContent = on ? "Show everything" : "Hide them again";
    renderShareSheet();
  });
  document.getElementById("share-back").addEventListener("click", () => shareSheet.close());
  document.getElementById("share-copy").addEventListener("click", copyShareLink);
}

els.form.addEventListener("submit", submit);els.pickPhoto.addEventListener("click", () => els.photoInput.click());
els.photoInput.addEventListener("change", (event) => {
  handleFiles(event.target.files);
  event.target.value = "";
});
els.record.addEventListener("click", toggleRecording);
function updateCounter() {
  const used = els.text.value.length;
  // An empty box does not need a limit. The counter appears when it matters.
  els.counter.hidden = used <= 6000;
  els.counter.textContent = `${used.toLocaleString("en-IN")} / 8,000`;
  els.counter.style.color = used > 7600 ? "#a3271b" : "";
}
els.text.addEventListener("input", updateCounter);
els.text.addEventListener("paste", (event) => {
  const items = event.clipboardData && event.clipboardData.files;
  if (items && items.length) handleFiles(items);
});
els.sample.addEventListener("click", () => {
  els.text.value = SAMPLE;
  updateCounter();
  els.text.focus();
});
["dragover", "drop"].forEach((type) => {
  els.form.addEventListener(type, (event) => {
    event.preventDefault();
    if (type === "drop" && event.dataTransfer && event.dataTransfer.files.length) {
      handleFiles(event.dataTransfer.files);
    }
  });
});

/* ---------- what this device keeps ---------- */

const store = localStore();

// An older build left a full brief here with no expiry. It goes before anything
// is drawn, whether or not the visitor opts in now.
purgeLegacy(store);
state.saveOffline = isOptedIn(store);
if (els.offlineOpt) els.offlineOpt.checked = state.saveOffline;

if (els.offlineOpt) {
  els.offlineOpt.addEventListener("change", () => {
    state.saveOffline = els.offlineOpt.checked;
    setOptedIn(store, state.saveOffline);
    if (state.saveOffline) {
      if (state.lastPayload) saveBrief(store, state.lastPayload);
      deviceFlash("Kept on this device. It is deleted after 12 hours.");
    } else {
      clearSavedReport(store);
      if (state.restoredFromSaved) resetResult();
      deviceFlash("Offline saving is off, and the saved report was cleared from this device.");
    }
    refreshDeviceState();
  });
}

if (els.clearSaved) {
  els.clearSaved.addEventListener("click", () => {
    const removed = clearSavedReport(store);
    // Clearing the report also stops the next one being kept: a person who
    // wants this device clean should not have to find a second control.
    setOptedIn(store, false);
    state.saveOffline = false;
    if (els.offlineOpt) els.offlineOpt.checked = false;
    if (state.restoredFromSaved) resetResult();
    refreshDeviceState();
    deviceFlash(removed ? "Saved report cleared. Offline saving is off." : "Nothing was saved here. Offline saving is off.");
  });
}

if (els.clearAll) {
  els.clearAll.addEventListener("click", () => {
    const removed = clearAllStored(store);
    state.saveOffline = false;
    if (els.offlineOpt) els.offlineOpt.checked = false;
    resetResult();
    refreshDeviceState();
    deviceFlash(
      removed
        ? `Cleared everything this demo stored (${removed} ${removed === 1 ? "record" : "records"}).`
        : "Nothing was stored here."
    );
  });
}

refreshDeviceState();

bootOffline();
initTour();
bootSharedView();
window.addEventListener("hashchange", () => {
  if (location.hash.startsWith("#r=")) bootSharedView();
});

