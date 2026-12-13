// Plain Node server for hosts that run a container rather than edge functions
// (the hosted demo runs on this). The same request handler serves Cloudflare
// Pages Functions through functions/api/analyze.js, so there is one code path
// for the Gemini call and the resource directory.

import http from "node:http";
import { Readable } from "node:stream";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { onRequestPost, onRequestGet } from "./functions/api/analyze.js";

const PORT = Number(process.env.PORT || 7860);
const ROOT = process.cwd();

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8"
};

function send(res, status, headers, body) {
  res.writeHead(status, headers);
  res.end(body);
}

async function serveStatic(pathname, res) {
  const safe = normalize(pathname).replace(/^(\.\.[/\\])+/, "");
  let filePath = join(ROOT, safe);
  if (pathname === "/" || pathname === "") filePath = join(ROOT, "index.html");
  if (!filePath.startsWith(ROOT)) {
    return send(res, 403, { "content-type": "text/plain" }, "Forbidden");
  }
  try {
    const body = await readFile(filePath);
    const type = MIME[extname(filePath)] || "application/octet-stream";
    const cache = filePath.endsWith(".html") ? "no-cache" : "public, max-age=300";
    return send(res, 200, { "content-type": type, "cache-control": cache }, body);
  } catch {
    return send(res, 404, { "content-type": "text/plain; charset=utf-8" }, "Not found");
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (url.pathname === "/api/analyze") {
    try {
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (typeof value === "string") headers.set(key, value);
        else if (Array.isArray(value)) headers.set(key, value.join(", "));
      }
      const init = { method: req.method, headers };
      if (req.method === "POST") {
        init.body = Readable.toWeb(req);
        init.duplex = "half";
      }
      const request = new Request(url.toString(), init);
      const response = req.method === "POST"
        ? await onRequestPost({ request, env: process.env })
        : await onRequestGet({ env: process.env });
      const buffer = Buffer.from(await response.arrayBuffer());
      const outHeaders = {};
      response.headers.forEach((value, key) => { outHeaders[key] = value; });
      return send(res, response.status, outHeaders, buffer);
    } catch (err) {
      return send(res, 500, { "content-type": "application/json" },
        JSON.stringify({ ok: false, error: "Server error", detail: String(err && err.message) }));
    }
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    return send(res, 405, { "content-type": "text/plain" }, "Method not allowed");
  }
  return serveStatic(url.pathname, res);
});

server.listen(PORT, () => {
  console.log(`LifeBridge listening on ${PORT}`);
});
