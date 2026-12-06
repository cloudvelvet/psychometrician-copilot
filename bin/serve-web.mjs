import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const port = Number(process.env.PORT ?? 4173);

const ALLOWED_STATIC_ROOTS = new Set(["web", "src", "scales", "knowledge"]);

const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml"
};

export function resolveStaticFile(rootDir, requestUrl) {
  let pathname;
  try {
    const url = new URL(String(requestUrl ?? "/"), "http://localhost");
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return { ok: false, status: 400, message: "Bad request" };
  }

  if (pathname.includes("\0")) {
    return { ok: false, status: 400, message: "Bad request" };
  }

  const normalizedPathname = pathname === "/" ? "/index.html" : pathname;
  const segments = normalizedPathname.replaceAll("\\", "/").split("/").filter(Boolean);

  if (segments.length === 0) {
    segments.push("index.html");
  }

  if (segments.some((segment) => segment === "." || segment === ".." || segment.startsWith("."))) {
    return { ok: false, status: 403, message: "Forbidden" };
  }

  if (segments.length === 1) {
    if (segments[0] !== "index.html") {
      return { ok: false, status: 403, message: "Forbidden" };
    }
  } else if (!ALLOWED_STATIC_ROOTS.has(segments[0])) {
    return { ok: false, status: 403, message: "Forbidden" };
  }

  const resolvedRoot = resolve(rootDir);
  const target = resolve(resolvedRoot, ...segments);
  const rel = relative(resolvedRoot, target);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
    return { ok: false, status: 403, message: "Forbidden" };
  }

  return { ok: true, filePath: target };
}

export function createStaticServer(rootDir = root) {
  return createServer(async (request, response) => {
    const resolved = resolveStaticFile(rootDir, request.url);
    if (!resolved.ok) {
      response.writeHead(resolved.status, { "content-type": "text/plain; charset=utf-8" });
      response.end(resolved.message);
      return;
    }

    try {
      const file = await stat(resolved.filePath);
      if (!file.isFile()) {
        throw new Error("Not a file");
      }

      response.writeHead(200, {
        "content-type": contentTypes[extname(resolved.filePath)] ?? "application/octet-stream"
      });
      createReadStream(resolved.filePath).pipe(response);
    } catch {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      response.end("Not found");
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const server = createStaticServer(root);
  server.listen(port, () => {
    console.log(`Psychometric Engine web preview: http://localhost:${port}`);
  });
}
