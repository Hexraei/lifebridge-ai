# Security

LifeBridge takes untrusted text, images and audio, sends them to a model, and renders what comes back. The design decisions below follow from that.

## The model key never reaches the browser

`GEMINI_API_KEY` is read from the server environment (`env.GEMINI_API_KEY`) inside the request handler. There is no key in `index.html`, `assets/*`, the repository, or the git history. If the key is missing the handler returns a clear 500 instead of failing quietly.

## The contacts block cannot be invented

The prompt carries a directory of 13 Indian helplines and official portals. The model may only return ids from that list. `resolveResources` drops any id it does not recognise, so every card under Who to contact is a real entry with the official page it was read from, and for CRITICAL and HIGH incidents the server forces 112 in. The model's prose is held to the same rule: `scrubProse` removes from every text field any URL that is not a directory entry's source and any number that is not a directory number, so a sentence cannot smuggle in a helpline or a link the directory does not carry. The brief is still labelled unverified guidance, and every card still shows the page its number was read from, because the rating and the steps remain a draft.

## Output is escaped before it reaches the DOM

Every value from the model or from a share link passes through `escapeHtml` before it is interpolated into `innerHTML`, including the urgency level and score, which sit inside a class attribute and a text node. The urgency level is additionally whitelisted to `CRITICAL | HIGH | MODERATE | LOW` before it is used to build a class name.

## Share links are shared, not private

A share link carries the whole brief inside the URL fragment. It is compressed, not encrypted: anyone with the link can read it. The link deliberately excludes attachment file names, byte counts and upstream error text. The UI says this next to the copy button. A truncated or tampered link throws, and the page falls back to the empty intake form rather than rendering a half-built brief.

## Input limits

- text: 8,000 characters in the box; anything longer keeps the first 6,000 and the last 2,000 characters and the brief says the middle was skipped
- attachments: up to 4 files, 5 MB each, images / audio / video / PDF only; the page says when files were dropped over the limit
- the model sees the attachment type and count, never the file name
- images are downscaled to 1024 px and re-encoded in the browser before upload

## Abuse controls

- a per-instance token bucket allows 5 analyses per minute per visitor, answered with 429 and a readable message
- a per-instance cache answers a repeated identical report without calling the model
- model calls are serialised per instance, so a burst queues instead of tripling the request rate
- the endpoint only answers same-origin requests; a cross-origin POST gets 403

## Headers and surface

`netlify.toml` sets a strict `Content-Security-Policy` (`frame-ancestors 'none'`, no `object-src`, no external script or font origins), `Permissions-Policy` limited to the microphone on this origin, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` and a referrer policy. Because the repository is also the published site, source paths (`/functions/*`, `/tests/*`, `/server.js`, `/package.json`, `/Dockerfile`, `/README.md`, `/netlify.toml`) return 404 from the live domain.

## What stays on the device

The browser keeps a copy of the last brief for the same report in `localStorage` for five minutes, so re-running the same input does not spend another model call. The brief says it came from the cache and carries a "Run it again" button that forces a fresh analysis. On a shared phone that copy can be seen by the next person; it expires after five minutes. Nothing else is stored.

## What this does not protect against

- The app is a demo. Do not enter real personal data: inputs are sent to Google's Gemini API for analysis, and the page says so.
- The rate limit is per instance; a determined attacker spread across instances is limited by the model quota, not by us.
- There is no authentication, by design, so the site can be opened by a judge without a login.

## Reporting a problem

Email vnavin7714@gmail.com with the path or link and what you saw. Please do not open a public issue for anything that could be used against a live deployment.
