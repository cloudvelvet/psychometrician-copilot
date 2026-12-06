import { spawnSync } from "node:child_process";
import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const targetDirs = ["src", "web", "knowledge", "bin", "examples"];

const files = [];
for (const dir of targetDirs) {
  files.push(...await collectJsFiles(join(root, dir)));
}
files.sort((a, b) => a.localeCompare(b));

for (const file of files) {
  const result = spawnSync(process.execPath, ["--check", file], {
    cwd: root,
    encoding: "utf8"
  });
  if (result.status !== 0) {
    console.error(`Syntax check failed: ${relative(root, file)}`);
    if (result.stderr) {
      console.error(result.stderr);
    }
    process.exit(result.status ?? 1);
  }
}

console.log(`Syntax OK (${files.length} files)`);

async function collectJsFiles(directory) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }

  const collected = [];
  for (const entry of entries) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      collected.push(...await collectJsFiles(fullPath));
    } else if (entry.isFile() && (entry.name.endsWith(".js") || entry.name.endsWith(".mjs"))) {
      collected.push(fullPath);
    }
  }
  return collected;
}
