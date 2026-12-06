import assert from "node:assert/strict";
import test from "node:test";
import { deflateRawSync } from "node:zlib";
import {
  detectDelimiter,
  normalizeXlsxPath,
  parseDelimitedText,
  parseXlsxBuffer
} from "../src/index.js";
import {
  parseSharedStringsDocument,
  parseWorksheetDocument,
  readZipDirectory,
  readZipText
} from "../src/upload-parser.js";

test("detectDelimiter ignores delimiters inside quoted fields", () => {
  const tsvWithQuotedCommas = [
    "id\tnotes\tq1\tq2",
    'R1\t"Seoul, Busan, Daegu, Incheon, Gwangju"\t4\t5',
    'R2\t"one, two, three, four"\t3\t4'
  ].join("\n");

  assert.equal(detectDelimiter(tsvWithQuotedCommas), "\t");
});

test("parseDelimitedText handles BOM, quoted commas/newlines, doubled quotes, and duplicate headers", () => {
  const csv = '\uFEFFid,note,,note\r\n"1","a, ""b""\nc",4,5\r\n\r\n2,ok,3,2\r\n';
  const parsed = parseDelimitedText(csv);

  assert.deepEqual(parsed.headers, ["id", "note", "column_3", "note_2"]);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].note, 'a, "b"\nc');
  assert.equal(parsed.rows[0].column_3, "4");
  assert.equal(parsed.rows[1].note_2, "2");
});

test("normalizeXlsxPath resolves leading slashes, relative segments, and backslashes", () => {
  assert.equal(normalizeXlsxPath("/xl/worksheets/sheet1.xml"), "xl/worksheets/sheet1.xml");
  assert.equal(normalizeXlsxPath("worksheets/sheet1.xml"), "xl/worksheets/sheet1.xml");
  assert.equal(normalizeXlsxPath("./worksheets/sheet1.xml"), "xl/worksheets/sheet1.xml");
  assert.equal(normalizeXlsxPath("../xl/worksheets/sheet1.xml"), "xl/worksheets/sheet1.xml");
  assert.equal(normalizeXlsxPath("worksheets\\sheet2.xml"), "xl/worksheets/sheet2.xml");
});

test("ZIP reader inflates lazily so unused entries with unknown compression do not fail", async () => {
  const zip = buildZip([
    { name: "xl/workbook.xml", data: "<workbook/>", method: 8 },
    { name: "xl/media/image1.png", data: "unused-binary", method: 99 }
  ]);

  const entries = readZipDirectory(zip);
  assert.equal(entries.size, 2);
  assert.equal(await readZipText(entries, "XL/WORKBOOK.XML"), "<workbook/>");
  await assert.rejects(() => readZipText(entries, "xl/media/image1.png"), /지원하지 않는 XLSX 압축 방식/);
});

test("ZIP reader rejects ZIP64 sentinel entries with a clear error", () => {
  const zip = buildZip([{ name: "test.txt", data: "hi", method: 0 }]);
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  // Set EOCD total entry count at offset (length - 22 + 10) to 0xffff
  view.setUint16(zip.byteLength - 22 + 10, 0xffff, true);

  assert.throws(() => readZipDirectory(zip), /ZIP64/);
});

test("parseSharedStringsDocument excludes rPh phonetic ruby text while keeping rich text", () => {
  const doc = parseTestXml(`
    <sst>
      <si><t>normal</t></si>
      <si><r><t>漢</t></r><r><t>字</t></r><rPh><t>かんじ</t></rPh></si>
      <si><t>plain</t><rPh sb="0" eb="1"><t>ruby</t></rPh></si>
    </sst>
  `);

  assert.deepEqual(parseSharedStringsDocument(doc), ["normal", "漢字", "plain"]);
});

test("parseWorksheetDocument produces dense rows for sparse leading blanks and omitted r attributes", () => {
  const doc = parseTestXml(`
    <worksheet>
      <sheetData>
        <row r="1">
          <c r="B1" t="inlineStr"><is><t>q1</t><rPh><t>ignore</t></rPh></is></c>
          <c r="C1" t="s"><v>0</v></c>
        </row>
        <row>
          <c><v>10</v></c>
          <c><v>4</v></c>
          <c t="b"><v>1</v></c>
        </row>
      </sheetData>
    </worksheet>
  `);

  const result = parseWorksheetDocument(doc, ["q2"]);
  assert.deepEqual(result.headers, ["column_1", "q1", "q2"]);
  assert.deepEqual(result.rows, [
    { column_1: "10", q1: "4", q2: "TRUE" }
  ]);
});

test("parseXlsxBuffer parses an end-to-end deflated XLSX archive lazily", async () => {
  const zip = buildZip([
    {
      name: "xl/workbook.xml",
      method: 8,
      data: '<workbook><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>'
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      method: 8,
      data: '<Relationships><Relationship Id="rId1" Target="/xl/worksheets/sheet1.xml"/></Relationships>'
    },
    {
      name: "xl/sharedStrings.xml",
      method: 8,
      data: "<sst><si><t>id</t></si><si><t>q1</t><rPh><t>phonetic</t></rPh></si></sst>"
    },
    {
      name: "xl/worksheets/sheet1.xml",
      method: 8,
      data: '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>R01</t></is></c><c r="B2"><v>5</v></c></row></sheetData></worksheet>'
    },
    {
      name: "xl/calcChain.xml",
      method: 99,
      data: "ignored"
    }
  ]);

  const parsed = await parseXlsxBuffer(zip, { parseXml: parseTestXml });
  assert.deepEqual(parsed.headers, ["id", "q1"]);
  assert.deepEqual(parsed.rows, [{ id: "R01", q1: "5" }]);
});

function buildZip(entries) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const rawBytes = typeof entry.data === "string" ? encoder.encode(entry.data) : entry.data;
    const payload = entry.method === 8 ? deflateRawSync(rawBytes) : rawBytes;

    const local = new Uint8Array(30 + nameBytes.length + payload.length);
    const lView = new DataView(local.buffer);
    lView.setUint32(0, 0x04034b50, true);
    lView.setUint16(4, 20, true);
    lView.setUint16(8, entry.method, true);
    lView.setUint32(18, payload.length, true);
    lView.setUint32(22, rawBytes.length, true);
    lView.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(payload, 30 + nameBytes.length);
    localParts.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    const cView = new DataView(central.buffer);
    cView.setUint32(0, 0x02014b50, true);
    cView.setUint16(4, 20, true);
    cView.setUint16(6, 20, true);
    cView.setUint16(10, entry.method, true);
    cView.setUint32(20, payload.length, true);
    cView.setUint32(24, rawBytes.length, true);
    cView.setUint16(28, nameBytes.length, true);
    cView.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += local.length;
  }

  const centralSize = centralParts.reduce((total, part) => total + part.length, 0);
  const eocd = new Uint8Array(22);
  const eView = new DataView(eocd.buffer);
  eView.setUint32(0, 0x06054b50, true);
  eView.setUint16(8, entries.length, true);
  eView.setUint16(10, entries.length, true);
  eView.setUint32(12, centralSize, true);
  eView.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralSize + eocd.length);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

function parseTestXml(xml) {
  const root = makeNode("#document", {}, null);
  const stack = [root];
  const tokenRegex = /<(\/?)([A-Za-z0-9:_-]+)([^>]*?)(\/?)>|([^<]+)/g;

  for (const match of xml.matchAll(tokenRegex)) {
    const [, closing, tagName, attrText, selfClosing, text] = match;
    if (text !== undefined) {
      if (stack[stack.length - 1] !== root) {
        stack[stack.length - 1].children.push({ type: "text", text });
      }
      continue;
    }
    if (closing) {
      if (stack.length > 1) {
        stack.pop();
      }
      continue;
    }
    const attrs = {};
    for (const attrMatch of attrText.matchAll(/([A-Za-z0-9:_-]+)\s*=\s*"([^"]*)"/g)) {
      attrs[attrMatch[1]] = attrMatch[2];
    }
    const node = makeNode(tagName, attrs, stack[stack.length - 1]);
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) {
      stack.push(node);
    }
  }

  return root;
}

function makeNode(tagName, attrs, parentNode) {
  const localName = tagName.includes(":") ? tagName.split(":").pop() : tagName;
  const node = {
    type: "element",
    tagName,
    localName,
    attrs,
    parentNode,
    parentElement: parentNode,
    children: [],
    get textContent() {
      return this.children
        .map((child) => (child.type === "text" ? child.text : child.textContent))
        .join("");
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
    },
    getAttributeNS(_ns, name) {
      for (const [key, value] of Object.entries(this.attrs)) {
        if (key === name || key.endsWith(`:${name}`)) {
          return value;
        }
      }
      return null;
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    },
    querySelectorAll(selector) {
      const parts = selector.trim().split(/\s+/);
      let scope = [this];
      for (const part of parts) {
        const next = [];
        for (const container of scope) {
          collectDescendants(container, part.toLowerCase(), next);
        }
        scope = next;
      }
      return scope;
    }
  };
  return node;
}

function collectDescendants(container, targetLower, out) {
  for (const child of container.children) {
    if (child.type !== "element") {
      continue;
    }
    if (child.tagName.toLowerCase() === targetLower || child.localName.toLowerCase() === targetLower) {
      out.push(child);
    }
    collectDescendants(child, targetLower, out);
  }
}
