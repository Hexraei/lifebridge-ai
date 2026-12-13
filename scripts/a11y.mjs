#!/usr/bin/env node
// Static accessibility and contrast checks that run anywhere, including CI with
// no browser. The axe-core pass (WCAG 2.0/2.1 A+AA, 0 violations) is run in a
// real browser against the live page; this script guards the rules a code change
// can silently break.

import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const css = await readFile(new URL("../assets/app.css", import.meta.url), "utf8");
const js = await readFile(new URL("../assets/app.js", import.meta.url), "utf8");

const failures = [];
const notes = [];

function check(name, ok, detail = "") {
  if (!ok) failures.push(`${name}${detail ? `: ${detail}` : ""}`);
}

const h1s = html.match(/<h1[\s>]/g) || [];
check("exactly one h1", h1s.length === 1, `found ${h1s.length}`);
check("html lang is set", /<html[^>]+lang="[a-z-]+"/i.test(html));
check("skip link to main", /class="skip"[^>]*href="#main"/.test(html));
check("main landmark", /<main[^>]*id="main"/.test(html));
check("header landmark", /<header[\s>]/.test(html));
check("nav landmark labelled", /<nav[^>]*aria-label=/.test(html));
check("live region for the brief", /aria-live="polite"/.test(html));
check("no positive tabindex", !/tabindex="[1-9]/.test(html));

const controls = html.match(/<(textarea|select|input)[^>]*>/g) || [];
for (const control of controls) {
  if (/type="hidden"/.test(control) || /\shidden[\s>]/.test(control)) continue;
  const id = (control.match(/id="([^"]+)"/) || [])[1];
  const named = /aria-label=/.test(control) || (id && new RegExp(`for="${id}"`).test(html));
  check(`control named: ${control.slice(0, 60)}`, Boolean(named));
}

const svgs = html.match(/<svg[^>]*>/g) || [];
for (const svg of svgs) check("svg hidden from AT", /aria-hidden="true"/.test(svg), svg.slice(0, 60));
check("no img without alt", !/<img(?![^>]*alt=)[^>]*>/.test(html));

check("visible focus ring defined", /:focus-visible\s*\{[^}]*outline:\s*3px/.test(css));
check("reduced motion respected", /prefers-reduced-motion/.test(css));
check("tap targets at least 44px", /min-height:\s*44px/.test(css));

function vars(block) {
  const out = {};
  for (const match of block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})/gi)) out[match[1]] = match[2];
  return out;
}
const theme = vars(css);
function luminance(hex) {
  const channels = hex.replace("#", "").match(/../g).map((h) => {
    const v = parseInt(h, 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
function ratio(a, b) {
  const l1 = luminance(a);
  const l2 = luminance(b);
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}
// Body text on both grounds, the oxide red used for danger, and the four pairs
// inside the urgency band, which are the ones a palette change breaks first.
const pairs = [
  ["ink", "ground", 4.5],
  ["ink-soft", "surface", 4.5],
  ["muted", "ground", 4.5],
  ["muted", "surface", 4.5],
  ["signal", "surface", 4.5],
  ["teal", "ground", 4.5],
  ["#FFFFFF", "signal", 4.5],
  ["#F6DAD5", "signal", 4.5],
  ["#FBE7E3", "signal", 4.5],
  ["#D7D2C8", "ink", 4.5],
  // The band changes colour with the urgency level, so every level's text has
  // to clear the bar, not only the red one.
  ["#FFFFFF", "high", 4.5],
  ["#F6DAD5", "high", 4.5],
  ["#FBE7E3", "high", 4.5],
  ["#FFFFFF", "mod", 4.5],
  ["#F6DAD5", "mod", 4.5],
  ["#FBE7E3", "mod", 4.5],
  ["#FFFFFF", "low", 4.5],
  ["#F6DAD5", "low", 4.5],
  ["#FBE7E3", "low", 4.5]
];
for (const [fgName, bgName, min] of pairs) {
  const fg = theme[fgName] || fgName;
  const bg = theme[bgName] || bgName;
  if (!fg.startsWith("#") || !bg.startsWith("#")) {
    notes.push(`contrast pair skipped (missing variable): ${fgName} on ${bgName}`);
    continue;
  }
  const value = ratio(fg, bg);
  check(`contrast ${fgName} on ${bgName} >= ${min}`, value >= min, `${value.toFixed(2)}:1`);
}

check("the listen control has a name and a pressed state", /id="listen" aria-pressed="false" aria-label=/.test(js) && /setAttribute\("aria-pressed"/.test(js));
check("speech is feature-detected before use", /"speechSynthesis" in window/.test(js) && /listen\.remove\(\)/.test(js));
check("the band carries the urgency level", /class="band \$\{escapeHtml\(urgencyClass\(/.test(js));
check("[hidden] beats the panel display rule", /\[hidden\]\s*\{\s*display:\s*none\s*!important/.test(css));
check("fonts are self-hosted", !/url\(["']?https?:/i.test(css) && /url\("\/assets\/fonts\//.test(css));
check("every font face swaps", (css.match(/@font-face/g) || []).length === (css.match(/font-display:\s*swap/g) || []).length);

for (const note of notes) console.log(`note: ${note}`);
if (failures.length) {
  console.error(`a11y: ${failures.length} problem(s)`);
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}
console.log(`a11y: all static checks passed (${pairs.length} contrast pairs, ${controls.length} controls)`);
