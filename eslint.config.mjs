// Flat config. The rule set is deliberately small: the things that have
// actually gone wrong in this repo (a dead function, a loose comparison, an
// accidental eval-shaped shortcut) plus a size warning where the two big files
// are getting long. Formatting is not linted; there is no build step to fix it.
import js from "@eslint/js";

const browser = {
  window: "readonly", document: "readonly", navigator: "readonly",
  localStorage: "readonly", sessionStorage: "readonly", location: "readonly",
  history: "readonly", performance: "readonly", console: "readonly",
  fetch: "readonly", FormData: "readonly", Blob: "readonly", File: "readonly",
  FileReader: "readonly", URL: "readonly", URLSearchParams: "readonly",
  Request: "readonly", Response: "readonly", Headers: "readonly",
  AbortController: "readonly", MediaRecorder: "readonly", Image: "readonly",
  Audio: "readonly", TextEncoder: "readonly", TextDecoder: "readonly",
  crypto: "readonly", structuredClone: "readonly", DOMParser: "readonly",
  CustomEvent: "readonly", HTMLElement: "readonly", Event: "readonly",
  btoa: "readonly", atob: "readonly", requestAnimationFrame: "readonly",
  setTimeout: "readonly", clearTimeout: "readonly",
  setInterval: "readonly", clearInterval: "readonly",
  createImageBitmap: "readonly", CompressionStream: "readonly",
  DecompressionStream: "readonly", AbortSignal: "readonly",
  speechSynthesis: "readonly", SpeechSynthesisUtterance: "readonly"
};

const node = {
  process: "readonly", console: "readonly", Buffer: "readonly",
  URL: "readonly", URLSearchParams: "readonly", TextEncoder: "readonly",
  TextDecoder: "readonly", fetch: "readonly", FormData: "readonly",
  Blob: "readonly", Request: "readonly", Response: "readonly",
  Headers: "readonly", AbortController: "readonly", crypto: "readonly",
  structuredClone: "readonly", btoa: "readonly", atob: "readonly",
  setTimeout: "readonly", clearTimeout: "readonly",
  setInterval: "readonly", clearInterval: "readonly",
  AbortSignal: "readonly", File: "readonly"
};

const shared = {
  "no-unused-vars": ["error", { args: "after-used", argsIgnorePattern: "^_", ignoreRestSiblings: true }],
  "no-undef": "error",
  eqeqeq: ["error", "smart"],
  "no-eval": "error",
  "no-implied-eval": "error",
  "no-new-func": "error",
  "no-var": "error",
  "prefer-const": "warn",
  "no-throw-literal": "error",
  "max-lines": ["warn", { max: 400, skipBlankLines: true, skipComments: true }]
};

export default [
  { ignores: ["node_modules/**"] },
  js.configs.recommended,
  {
    files: ["assets/**/*.js"],
    languageOptions: { ecmaVersion: 2023, sourceType: "module", globals: browser },
    rules: shared
  },
  {
    files: ["functions/**/*.js", "server.js"],
    languageOptions: { ecmaVersion: 2023, sourceType: "module", globals: node },
    rules: {
      ...shared,
      // A server that keeps a crisis report on disk is a liability the user did
      // not agree to. The browser cache in assets/app.js is a different thing:
      // it is opt-in, five minutes, and stays on the device.
      "no-restricted-globals": ["error",
        { name: "localStorage", message: "The analysis endpoint must not persist reports." },
        { name: "sessionStorage", message: "The analysis endpoint must not persist reports." }
      ]
    }
  },
  {
    // The service worker runs in its own scope: no window, no document.
    files: ["sw.js"],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: "script",
      globals: { self: "readonly", caches: "readonly", fetch: "readonly", Response: "readonly", URL: "readonly", console: "readonly" }
    },
    rules: shared
  },
  {
    files: ["scripts/**/*.mjs", "tests/**/*.mjs", "netlify/**/*.mjs"],
    languageOptions: { ecmaVersion: 2023, sourceType: "module", globals: node },
    rules: shared
  }
];
