export function stripBom(text) {
  return String(text ?? "").replace(/^\uFEFF/, "");
}

export function decodeUtf8(bytes) {
  return new TextDecoder("utf-8").decode(bytes);
}

export function uniquifyHeaders(headers) {
  const counts = new Map();
  return headers.map((header, index) => {
    const base = header || `column_${index + 1}`;
    const count = counts.get(base) ?? 0;
    counts.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
}

export function detectDelimiter(text) {
  const clean = stripBom(text);
  const candidates = [",", "\t", ";"];
  const counts = new Map(candidates.map((delimiter) => [delimiter, 0]));
  let lineCount = 0;
  let lineHasContent = false;
  let inQuotes = false;

  for (let index = 0; index < clean.length; index += 1) {
    const char = clean[index];
    const next = clean[index + 1];

    if (char === '"') {
      if (inQuotes && next === '"') {
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      lineHasContent = true;
      continue;
    }

    if (!inQuotes && (char === "\n" || char === "\r")) {
      if (char === "\r" && next === "\n") {
        index += 1;
      }
      if (lineHasContent) {
        lineCount += 1;
        lineHasContent = false;
        if (lineCount >= 10) {
          break;
        }
      }
      continue;
    }

    lineHasContent = true;
    if (!inQuotes && counts.has(char)) {
      counts.set(char, counts.get(char) + 1);
    }
  }

  return candidates
    .map((delimiter) => ({ delimiter, count: counts.get(delimiter) ?? 0 }))
    .sort((a, b) => b.count - a.count)[0]?.delimiter ?? ",";
}

export function parseDelimitedRows(text, delimiter) {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];

    if (char === '"') {
      if (inQuotes && next === '"') {
        cell += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (!inQuotes && char === delimiter) {
      row.push(cell);
      cell = "";
      continue;
    }

    if (!inQuotes && (char === "\n" || char === "\r")) {
      if (char === "\r" && next === "\n") {
        index += 1;
      }
      row.push(cell);
      if (row.some((value) => value !== "")) {
        rows.push(row);
      }
      row = [];
      cell = "";
      continue;
    }

    cell += char;
  }

  row.push(cell);
  if (row.some((value) => value !== "")) {
    rows.push(row);
  }
  return rows;
}

export function parseDelimitedText(text) {
  const clean = stripBom(text);
  const rows = parseDelimitedRows(clean, detectDelimiter(clean));
  if (rows.length < 2) {
    throw new Error("최소 헤더 1행과 데이터 1행이 필요합니다.");
  }
  const headers = uniquifyHeaders(rows[0].map((value) => String(value ?? "").trim()));
  const body = rows.slice(1).map((row) => Object.fromEntries(headers.map((header, index) => [
    header,
    row[index] ?? ""
  ])));
  return { headers, rows: body };
}

export function findEndOfCentralDirectory(view) {
  if (view.byteLength < 22) {
    throw new Error("XLSX ZIP 구조를 찾지 못했습니다.");
  }
  const minOffset = Math.max(0, view.byteLength - 65557);
  for (let offset = view.byteLength - 22; offset >= minOffset; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      return offset;
    }
  }
  throw new Error("XLSX ZIP 구조를 찾지 못했습니다.");
}

export function readZipDirectory(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEndOfCentralDirectory(view);
  const recordCount = view.getUint16(eocdOffset + 10, true);
  const centralDirSize = view.getUint32(eocdOffset + 12, true);
  let offset = view.getUint32(eocdOffset + 16, true);

  if (recordCount === 0xffff || centralDirSize === 0xffffffff || offset === 0xffffffff) {
    throw new Error("ZIP64 형식의 대용량 XLSX는 지원하지 않습니다. CSV로 저장해서 올려주세요.");
  }

  const entries = new Map();

  for (let index = 0; index < recordCount; index += 1) {
    if (offset + 46 > bytes.byteLength || view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error("XLSX ZIP 중앙 디렉터리를 읽지 못했습니다.");
    }

    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const fileNameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);

    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
      throw new Error("ZIP64 형식의 대용량 XLSX는 지원하지 않습니다. CSV로 저장해서 올려주세요.");
    }

    const nextOffset = offset + 46 + fileNameLength + extraLength + commentLength;
    if (nextOffset > bytes.byteLength) {
      throw new Error("XLSX ZIP 중앙 디렉터리가 손상되었습니다.");
    }

    const fileName = decodeUtf8(bytes.subarray(offset + 46, offset + 46 + fileNameLength)).replaceAll("\\", "/");
    if (localHeaderOffset + 30 > bytes.byteLength || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      throw new Error("XLSX ZIP 파일 헤더가 손상되었습니다.");
    }

    const localNameLength = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLength = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength;
    if (dataStart + compressedSize > bytes.byteLength) {
      throw new Error("XLSX ZIP 데이터가 손상되었거나 잘렸습니다.");
    }

    entries.set(fileName, {
      name: fileName,
      method,
      compressed: bytes.slice(dataStart, dataStart + compressedSize),
      inflated: null
    });
    offset = nextOffset;
  }

  return entries;
}

export async function inflateZipEntry(entry) {
  if (entry.inflated) {
    return entry.inflated;
  }
  if (entry.method === 0) {
    entry.inflated = entry.compressed;
    return entry.inflated;
  }
  if (entry.method !== 8) {
    throw new Error("지원하지 않는 XLSX 압축 방식입니다.");
  }
  if (typeof globalThis.DecompressionStream !== "function") {
    throw new Error("이 브라우저는 XLSX 압축 해제를 지원하지 않습니다. CSV로 저장해서 올려주세요.");
  }

  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(entry.compressed);
      controller.close();
    }
  }).pipeThrough(new globalThis.DecompressionStream("deflate-raw"));

  entry.inflated = new Uint8Array(await new Response(stream).arrayBuffer());
  return entry.inflated;
}

function findZipEntry(entries, path) {
  const normalized = String(path ?? "").replaceAll("\\", "/").replace(/^\/+/, "");
  if (entries.has(normalized)) {
    return entries.get(normalized);
  }
  const lower = normalized.toLowerCase();
  for (const [key, entry] of entries) {
    if (key.toLowerCase() === lower) {
      return entry;
    }
  }
  return null;
}

export async function readZipText(entries, path) {
  const entry = findZipEntry(entries, path);
  if (!entry) {
    throw new Error(`${path} 파일을 XLSX 안에서 찾지 못했습니다.`);
  }
  const bytes = await inflateZipEntry(entry);
  return decodeUtf8(bytes);
}

export function normalizeXlsxPath(target) {
  const clean = String(target ?? "").replaceAll("\\", "/").replace(/^\/+/, "");
  const segments = clean.startsWith("xl/") ? [] : ["xl"];

  for (const part of clean.split("/")) {
    if (!part || part === ".") {
      continue;
    }
    if (part === "..") {
      if (segments.length > 0) {
        segments.pop();
      }
    } else {
      segments.push(part);
    }
  }

  return segments.join("/");
}

export function parseCellReference(reference) {
  const match = String(reference ?? "").match(/^([A-Z]+)(\d+)$/i);
  if (!match) {
    return { rowIndex: -1, columnIndex: -1 };
  }
  const columnIndex = [...match[1].toUpperCase()].reduce((total, char) => (
    total * 26 + char.charCodeAt(0) - 64
  ), 0) - 1;
  return {
    rowIndex: Number(match[2]) - 1,
    columnIndex
  };
}

function hasPhoneticAncestor(node, boundary) {
  let current = node.parentNode ?? node.parentElement ?? null;
  while (current && current !== boundary) {
    const name = String(current.localName ?? current.tagName ?? "").toLowerCase();
    if (name === "rph") {
      return true;
    }
    current = current.parentNode ?? current.parentElement ?? null;
  }
  return false;
}

function collectTextExcludingPhonetic(container) {
  return [...container.querySelectorAll("t")]
    .filter((node) => !hasPhoneticAncestor(node, container))
    .map((node) => node.textContent ?? "")
    .join("");
}

export function parseSharedStringsDocument(document) {
  return [...document.querySelectorAll("si")].map((item) => collectTextExcludingPhonetic(item));
}

function readCellValue(cell, sharedStrings) {
  const type = cell.getAttribute("t");
  if (type === "inlineStr") {
    const inlineContainer = cell.querySelector("is") ?? cell;
    return collectTextExcludingPhonetic(inlineContainer);
  }
  const value = cell.querySelector("v")?.textContent ?? "";
  if (type === "s") {
    return sharedStrings[Number(value)] ?? "";
  }
  if (type === "b") {
    return value === "1" ? "TRUE" : "FALSE";
  }
  return value;
}

export function parseWorksheetDocument(document, sharedStrings = []) {
  const grid = [];
  let maxColumnCount = 0;
  const rowElements = [...document.querySelectorAll("sheetData row")];

  if (rowElements.length > 0) {
    let currentRowIndex = -1;
    for (const rowElement of rowElements) {
      const rowAttr = rowElement.getAttribute("r");
      const parsedRow = rowAttr ? Number(rowAttr) : NaN;
      currentRowIndex = Number.isInteger(parsedRow) && parsedRow > 0 ? parsedRow - 1 : currentRowIndex + 1;

      let currentColumnIndex = -1;
      for (const cell of rowElement.querySelectorAll("c")) {
        const reference = cell.getAttribute("r") ?? "";
        const parsedRef = reference ? parseCellReference(reference) : { rowIndex: -1, columnIndex: -1 };
        const rowIndex = parsedRef.rowIndex >= 0 ? parsedRef.rowIndex : currentRowIndex;
        const columnIndex = parsedRef.columnIndex >= 0 ? parsedRef.columnIndex : currentColumnIndex + 1;
        currentColumnIndex = columnIndex;

        grid[rowIndex] ??= [];
        grid[rowIndex][columnIndex] = readCellValue(cell, sharedStrings);
        if (columnIndex + 1 > maxColumnCount) {
          maxColumnCount = columnIndex + 1;
        }
      }
    }
  } else {
    for (const cell of document.querySelectorAll("sheetData c")) {
      const reference = cell.getAttribute("r") ?? "";
      const { rowIndex, columnIndex } = parseCellReference(reference);
      if (rowIndex < 0 || columnIndex < 0) {
        continue;
      }
      grid[rowIndex] ??= [];
      grid[rowIndex][columnIndex] = readCellValue(cell, sharedStrings);
      if (columnIndex + 1 > maxColumnCount) {
        maxColumnCount = columnIndex + 1;
      }
    }
  }

  const rows = grid
    .filter(Boolean)
    .map((row) => Array.from({ length: maxColumnCount }, (_, columnIndex) => row[columnIndex] ?? ""))
    .filter((row) => row.some((value) => String(value).trim() !== ""));

  if (rows.length < 2) {
    throw new Error("XLSX 첫 시트에 헤더와 데이터 행이 필요합니다.");
  }

  const headers = uniquifyHeaders(rows[0].map((value) => String(value ?? "").trim()));
  const body = rows.slice(1).map((row) => Object.fromEntries(headers.map((header, index) => [
    header,
    row[index] ?? ""
  ])));
  return { headers, rows: body };
}

function defaultParseXml(text) {
  if (typeof globalThis.DOMParser !== "function") {
    throw new Error("XML 파서를 사용할 수 없습니다.");
  }
  const document = new globalThis.DOMParser().parseFromString(text, "application/xml");
  if (document.querySelector("parsererror")) {
    throw new Error("XLSX XML을 읽지 못했습니다.");
  }
  return document;
}

export async function parseXlsxBuffer(buffer, options = {}) {
  const parseXml = options.parseXml ?? defaultParseXml;
  const entries = await readZipDirectory(buffer);
  const workbook = parseXml(await readZipText(entries, "xl/workbook.xml"));
  const rels = parseXml(await readZipText(entries, "xl/_rels/workbook.xml.rels"));
  const sheet = workbook.querySelector("sheet");
  const relationId = sheet?.getAttribute("r:id") ||
    sheet?.getAttributeNS?.("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") ||
    sheet?.getAttribute("id");
  if (!relationId) {
    throw new Error("XLSX 첫 시트를 찾지 못했습니다.");
  }

  const relationship = [...rels.querySelectorAll("Relationship")]
    .find((rel) => rel.getAttribute("Id") === relationId || rel.getAttribute("id") === relationId);
  const target = relationship?.getAttribute("Target");
  if (!target) {
    throw new Error("XLSX 시트 관계 정보를 읽지 못했습니다.");
  }

  const worksheetPath = normalizeXlsxPath(target);
  const hasSharedStrings = Boolean(findZipEntry(entries, "xl/sharedStrings.xml"));
  const sharedStrings = hasSharedStrings
    ? parseSharedStringsDocument(parseXml(await readZipText(entries, "xl/sharedStrings.xml")))
    : [];
  const worksheet = parseXml(await readZipText(entries, worksheetPath));
  return parseWorksheetDocument(worksheet, sharedStrings);
}

export async function parseUploadedFile(file, options = {}) {
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension === "xlsx") {
    return parseXlsxBuffer(await file.arrayBuffer(), options);
  }
  const text = await file.text();
  return parseDelimitedText(text);
}
