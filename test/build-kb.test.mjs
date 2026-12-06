import assert from "node:assert/strict";
import { access, readdir } from "node:fs/promises";
import { join, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { MARKDOWN_KB_TOPICS } from "../knowledge/generated-kb.js";
import { validateKnowledgeTopics } from "../src/index.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const kbRoot = join(root, "psychometrics_kb");

test("generated-kb.js matches all non-README markdown files in psychometrics_kb", async () => {
  const markdownFiles = (await listMarkdownFiles(kbRoot))
    .filter((file) => !file.endsWith(`${sep}README.md`));

  assert.equal(MARKDOWN_KB_TOPICS.length, markdownFiles.length);
  assert.deepEqual(validateKnowledgeTopics(MARKDOWN_KB_TOPICS), []);

  for (const topic of MARKDOWN_KB_TOPICS) {
    assert.ok(topic.id);
    assert.ok(topic.title);
    assert.ok(topic.summary);
    assert.ok(topic.keywords.length > 0);
    assert.ok(topic.checks.length > 0);
    assert.match(topic.source.path, /^psychometrics_kb\/.*\.md$/);
    await access(join(root, topic.source.path));
  }
});

async function listMarkdownFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...await listMarkdownFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      files.push(fullPath);
    }
  }
  return files;
}
