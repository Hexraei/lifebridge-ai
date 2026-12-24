// Everything this demo keeps in the browser, in one place: what is stored, how
// long it lives, and how a person gets rid of it.
//
// Three records exist.
//   lb:brief:<key>     A five-minute cache of one analysis, so running the same
//                      demo input twice does not spend another model call. It
//                      carries its own expiry and is read only while it holds.
//   lb:saved-brief     The opt-in copy of the last brief, kept so the page opens
//                      without a signal. It carries its own expiry and is gone
//                      after SAVED_TTL_MS even if nobody clears it.
//   lb:offline-opt-in  Whether the visitor asked for that copy at all.
//
// lb:last-brief is the record earlier builds wrote: a full brief with no
// expiry. It is deleted on every load, because an emergency report must not sit
// on a shared phone for the next person to find.

export const KEY_PREFIX = "lb:";
export const CACHE_PREFIX = "lb:brief:";
export const SAVED_BRIEF_KEY = "lb:saved-brief";
export const LEGACY_LAST_BRIEF_KEY = "lb:last-brief";
export const OPT_IN_KEY = "lb:offline-opt-in";
export const SAVED_TTL_MS = 12 * 60 * 60 * 1000;

function keys(storage) {
  if (!storage) return [];
  const out = [];
  try {
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key) out.push(key);
    }
  } catch {
    return out;
  }
  return out;
}

function drop(storage, key) {
  if (!storage) return false;
  try {
    if (storage.getItem(key) === null) return false;
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

// The old record has no expiry and no opt-in, so it goes on sight.
export function purgeLegacy(storage) {
  return drop(storage, LEGACY_LAST_BRIEF_KEY);
}

export function isOptedIn(storage) {
  if (!storage) return false;
  try {
    return storage.getItem(OPT_IN_KEY) === "1";
  } catch {
    return false;
  }
}

export function setOptedIn(storage, on) {
  if (!storage) return false;
  try {
    if (on) storage.setItem(OPT_IN_KEY, "1");
    else drop(storage, OPT_IN_KEY);
    return true;
  } catch {
    return false;
  }
}

export function saveBrief(storage, payload, now = Date.now()) {
  if (!storage || !payload) return null;
  const expires = now + SAVED_TTL_MS;
  try {
    storage.setItem(SAVED_BRIEF_KEY, JSON.stringify({ payload, saved_at: now, expires }));
    return expires;
  } catch {
    /* storage full or blocked: the app works without it */
    return null;
  }
}

// Read-time expiry, and an expired or malformed record is removed rather than
// left behind: a brief that cannot be shown must not stay on the device.
export function readSavedBrief(storage, now = Date.now()) {
  if (!storage) return null;
  let entry = null;
  try {
    const raw = storage.getItem(SAVED_BRIEF_KEY);
    if (!raw) return null;
    entry = JSON.parse(raw);
  } catch {
    /* unreadable record: treated as missing below */
  }
  if (!entry || !entry.payload || typeof entry.expires !== "number" || entry.expires <= now) {
    drop(storage, SAVED_BRIEF_KEY);
    return null;
  }
  return entry.payload;
}

export function savedBriefExpiry(storage) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(SAVED_BRIEF_KEY);
    if (!raw) return null;
    const entry = JSON.parse(raw);
    return entry && typeof entry.expires === "number" ? entry.expires : null;
  } catch {
    return null;
  }
}

// The obvious control: this device stops holding a report. The five-minute
// cache is not a person's report in the same way, but clearAll below covers it.
export function clearSavedReport(storage) {
  let removed = 0;
  if (drop(storage, SAVED_BRIEF_KEY)) removed += 1;
  if (drop(storage, LEGACY_LAST_BRIEF_KEY)) removed += 1;
  return removed;
}

// Everything the demo ever wrote, in one action, including the opt-in itself.
export function clearAll(storage) {
  if (!storage) return 0;
  let removed = 0;
  for (const key of keys(storage)) {
    if (key.startsWith(KEY_PREFIX) && drop(storage, key)) removed += 1;
  }
  return removed;
}

// What the page shows beside the controls: whether a report is held, until
// when, and how many cached analyses are still around.
export function storedState(storage, now = Date.now()) {
  const cached = keys(storage).filter((key) => key.startsWith(CACHE_PREFIX)).length;
  const expires = savedBriefExpiry(storage);
  const saved = expires !== null && expires > now;
  if (expires !== null && !saved) drop(storage, SAVED_BRIEF_KEY);
  return { saved, expires: saved ? expires : null, cached };
}
