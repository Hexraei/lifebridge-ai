# Testing

```bash
npm install
npm test          # 50 tests, no network, no model key needed
npm run lint      # eslint, flat config
npm run test:coverage  # same tests, with a coverage floor (85% lines)
node scripts/a11y.mjs
```

`npm test` runs Node's built-in test runner over the four files in `tests/`. Nothing in the suite calls Google: the model is stubbed, so the tests are fast, deterministic and free.

## What the tests cover

`tests/directory.test.mjs` (8 tests) guards the trust rules of the helpline directory:

- every entry has a stable id, an organisation, an `https` source and a note
- phone numbers are digits, spaces, `+` and `-` only
- the directory carries the date it was checked
- an id the model invents is dropped, not rendered
- a real pick keeps its number and its source URL
- CRITICAL and HIGH incidents always surface 112
- MODERATE and LOW incidents do not get 112 forced in

`tests/handler.test.mjs` (22 tests) drives the real request handler:

- a well-formed model answer becomes a brief with resolved resources
- a malformed model answer falls back to the labelled offline checklist instead of crashing
- a 500 from the model falls back the same way
- both model attempts timing out comes back as the checklist marked `timeout`, with one attempt per model
- a key the API refuses comes back as `unavailable`, not a timeout
- the attempt budget and the total budget fit two attempts and stay under the page's 45 s timeout
- an empty report returns 400 with a clear message
- an unsupported file type returns 415
- an 8 MB image returns 413 (the cap is 5 MB)
- a report over 8,000 characters keeps its ending and comes back marked `truncated`
- a missing model key returns 500 with a clear message
- Hindi input comes back in Hindi, headline intact
- the same report twice is answered from cache after one model call
- a burst of six requests from one visitor is rate limited at the sixth

`tests/store.test.mjs` (12 tests) covers what the browser keeps, and for how long:

- a saved brief is readable inside its 12 hours and still there an hour before the limit
- an expired brief is not read, and the record is deleted rather than left on the device
- the old unexpiring `lb:last-brief` record is deleted on load
- offline saving is off until the visitor asks for it
- clearing the saved report removes it and the old record but leaves the five-minute cache
- clear-all wipes every record the demo wrote, and nothing else
- a corrupt record, or one with no expiry, is dropped instead of thrown
- a storage that is missing or throws does not break the page

`tests/share.test.mjs` (8 tests) covers the share-link module:

- a link survives the round trip
- the payload carries no attachment names, byte counts or upstream error text
- a truncated link throws instead of half-loading
- base64url survives characters that would break a query string

## What is not covered

- The browser layer (`assets/app.js`) has no DOM tests. Its storage rules are pulled out into `assets/store.js` and tested there; the controls themselves were checked by hand in Chrome at 390 px and 1280 px, including an offline reload, an expired record, a seeded legacy record and clear-all. It is checked by hand in a real browser at 390 px and 1280 px, and by an axe-core pass against the live page.
- The Cloudflare Pages and Docker adapters share the same handler but are not exercised in CI.
- Latency is not asserted; it depends on the model.

## Accessibility

`node scripts/a11y.mjs` runs the checks that a code change can silently break: one `h1`, landmarks, a skip link, labels on every control, `aria-hidden` on decorative SVGs, `alt` on images, a visible 3 px focus ring, reduced-motion support, 44 px tap targets, nineteen contrast pairs computed from the same CSS variables the page uses (three text colours on each of the four urgency-band colours, so a new level cannot ship with unreadable text), self-hosted fonts with `font-display: swap`, and the `[hidden]` rule that keeps the empty state and the brief from showing at once.

The fuller audit is axe-core 4.10 (WCAG 2.0 and 2.1, A and AA) run in a real browser against the live page, on the empty state, an English brief, a Hindi brief and a shared link: 0 violations, 32 passing rules.

## CI

`.github/workflows/ci.yml` runs `node --test --experimental-test-coverage tests/*.test.mjs` and `node scripts/a11y.mjs` on every push to `main` and on pull requests. The coverage figure is printed in the job log; the badge at the top of the README shows the workflow status.
