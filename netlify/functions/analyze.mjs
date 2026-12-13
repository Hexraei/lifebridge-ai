// Netlify adapter. Netlify Functions v2 hand you a Request and expect a Response,
// which is exactly what the shared handler in functions/api/analyze.js speaks,
// so the Gemini call and the resource directory stay in one place.

import { onRequestPost, onRequestGet } from "../../functions/api/analyze.js";

export default async function handler(request) {
  if (request.method === "POST") {
    return onRequestPost({ request, env: process.env });
  }
  if (request.method === "GET") {
    return onRequestGet({ env: process.env });
  }
  return new Response(JSON.stringify({ ok: false, error: "Method not allowed" }), {
    status: 405,
    headers: { "content-type": "application/json" }
  });
}

export const config = { path: "/api/analyze" };
