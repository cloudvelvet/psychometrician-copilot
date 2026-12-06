import assert from "node:assert/strict";
import test from "node:test";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveStaticFile } from "../bin/serve-web.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

test("resolveStaticFile allows static web app routes", () => {
  assert.deepEqual(resolveStaticFile(root, "/"), {
    ok: true,
    filePath: resolve(root, "index.html")
  });
  assert.deepEqual(resolveStaticFile(root, "/web/app.js"), {
    ok: true,
    filePath: resolve(root, "web", "app.js")
  });
  assert.deepEqual(resolveStaticFile(root, "/src/copilot.js"), {
    ok: true,
    filePath: resolve(root, "src", "copilot.js")
  });
  assert.deepEqual(resolveStaticFile(root, "/scales/big-five-demo.json"), {
    ok: true,
    filePath: resolve(root, "scales", "big-five-demo.json")
  });
  assert.deepEqual(resolveStaticFile(root, "/knowledge/topics.js"), {
    ok: true,
    filePath: resolve(root, "knowledge", "topics.js")
  });
});

test("resolveStaticFile blocks path traversal, dotfiles, non-public files, and malformed encodings", () => {
  assert.equal(resolveStaticFile(root, "/../secret.txt").status, 403);
  assert.equal(resolveStaticFile(root, "/web/../../secret.txt").status, 403);
  assert.equal(resolveStaticFile(root, "/.git/config").status, 403);
  assert.equal(resolveStaticFile(root, "/.github/workflows/pages.yml").status, 403);
  assert.equal(resolveStaticFile(root, "/package.json").status, 403);
  assert.equal(resolveStaticFile(root, "/bin/assess.mjs").status, 403);
  assert.equal(resolveStaticFile(root, "/%E0%A4%A").status, 400);
});
