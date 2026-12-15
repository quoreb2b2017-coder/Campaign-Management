/**
 * Streaming file ingestion for DICE: format detection by content, encoding/delimiter detection, XLSX zip-bomb guard,
 * and row readers that never hold the whole file in memory. Formula cells are read as text and never evaluated.
 */
import ExcelJS from 'exceljs';
import { createReadStream, promises as fs } from 'node:fs';
import { Readable } from 'node:stream';
import { inflateRawSync } from 'node:zlib';
import Papa from 'papaparse';
import { config } from '../../config';
import { AppError } from '../../common/http';

export type DataFormat = 'csv' | 'xlsx' | 'json' | 'ndjson';

export interface Detection {
  format: DataFormat;
  encoding: string | null;
  delimiter: string | null;
  sheetNames: string[];
}

async function readHead(filePath: string, bytes: number): Promise<Buffer> {
  const fh = await fs.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await fh.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

/* ---------------- ZIP (XLSX) inspection ---------------- */

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

/** Reads the ZIP central directory only. Rejects ZIP64 and archives whose uncompressed size or ratio is excessive. */
async function zipEntries(filePath: string): Promise<ZipEntry[]> {
  const { size } = await fs.stat(filePath);
  const fh = await fs.open(filePath, 'r');
  try {
    const tailLen = Math.min(size, 65_557);
    const tail = Buffer.alloc(tailLen);
    await fh.read(tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new AppError('FILE_INVALID', 'The spreadsheet is not a valid XLSX archive');
    const count = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOffset = tail.readUInt32LE(eocd + 16);
    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new AppError('FILE_TOO_LARGE', 'ZIP64 spreadsheets are not supported; save the file as CSV');
    if (cdSize > 10 * 1024 * 1024 || count > 20_000) throw new AppError('FILE_INVALID', 'The spreadsheet archive has an unexpected structure');
    const cd = Buffer.alloc(cdSize);
    await fh.read(cd, 0, cdSize, cdOffset);
    const entries: ZipEntry[] = [];
    let p = 0;
    for (let i = 0; i < count; i++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) throw new AppError('FILE_INVALID', 'The spreadsheet archive is damaged');
      const method = cd.readUInt16LE(p + 10);
      const compressedSize = cd.readUInt32LE(p + 20);
      const uncompressedSize = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      const localHeaderOffset = cd.readUInt32LE(p + 42);
      const name = cd.subarray(p + 46, p + 46 + nameLen).toString('utf8');
      entries.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset });
      p += 46 + nameLen + extraLen + commentLen;
    }
    const total = entries.reduce((a, e) => a + e.uncompressedSize, 0);
    const compressed = entries.reduce((a, e) => a + e.compressedSize, 0) || 1;
    if (total > config.dice.maxXlsxUncompressedMb * 1024 * 1024) throw new AppError('FILE_TOO_LARGE', `The spreadsheet expands to more than ${config.dice.maxXlsxUncompressedMb} MB`);
    if (total / compressed > 250 && total > 50 * 1024 * 1024) throw new AppError('FILE_REJECTED', 'The spreadsheet has an abnormal compression ratio and was rejected');
    return entries;
  } finally {
    await fh.close();
  }
}

async function zipRead(filePath: string, e: ZipEntry, limit = 5 * 1024 * 1024): Promise<Buffer> {
  if (e.uncompressedSize > limit) throw new AppError('FILE_INVALID', `${e.name} is unexpectedly large`);
  const fh = await fs.open(filePath, 'r');
  try {
    const lh = Buffer.alloc(30);
    await fh.read(lh, 0, 30, e.localHeaderOffset);
    if (lh.readUInt32LE(0) !== 0x04034b50) throw new AppError('FILE_INVALID', 'The spreadsheet archive is damaged');
    const start = e.localHeaderOffset + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
    const data = Buffer.alloc(e.compressedSize);
    await fh.read(data, 0, e.compressedSize, start);
    if (e.method === 0) return data;
    if (e.method === 8) return inflateRawSync(data, { maxOutputLength: limit });
    throw new AppError('FILE_INVALID', 'Unsupported compression in spreadsheet');
  } finally {
    await fh.close();
  }
}

/* ---------------- Detection ---------------- */

function detectEncoding(head: Buffer): string {
  if (head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) return 'utf-8';
  if (head[0] === 0xff && head[1] === 0xfe) return 'utf-16le';
  if (head[0] === 0xfe && head[1] === 0xff) return 'utf-16be';
  try {
    // Valid UTF-8 (allowing a multi-byte sequence cut at the end of the sample).
    new TextDecoder('utf-8', { fatal: true }).decode(head.subarray(0, Math.max(0, head.length - 4)));
    return 'utf-8';
  } catch {
    return 'windows-1252';
  }
}

function detectDelimiter(sample: string): string {
  const lines = sample.split(/\r?\n/).filter((l) => l.trim()).slice(0, 20);
  let best = ',';
  let bestScore = -1;
  for (const d of [',', ';', '\t', '|']) {
    const counts = lines.map((l) => {
      let n = 0;
      let inQ = false;
      for (const ch of l) {
        if (ch === '"') inQ = !inQ;
        else if (ch === d && !inQ) n++;
      }
      return n;
    });
    if (!counts.length || counts[0] === 0) continue;
    const consistent = counts.filter((c) => c === counts[0]).length / counts.length;
    const score = consistent * 10 + Math.min(counts[0], 50) / 50;
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

/** Detects the real format from content. Extensions are only a hint; executables and legacy XLS are refused. */
export async function detectFile(filePath: string, originalName: string): Promise<Detection> {
  const head = await readHead(filePath, 65_536);
  if (!head.length) throw new AppError('FILE_EMPTY', 'The file is empty');
  if (head.subarray(0, 2).toString('latin1') === 'MZ' || head.subarray(1, 4).toString('latin1') === 'ELF') throw new AppError('FILE_REJECTED', 'Executable content is not accepted');
  if (head.readUInt32BE(0) === 0xd0cf11e0) throw new AppError('FILE_TYPE', 'Legacy .xls files are not supported safely; save the sheet as .xlsx or .csv');
  if (head.readUInt32LE(0) === 0x04034b50) {
    const entries = await zipEntries(filePath);
    const names = new Set(entries.map((e) => e.name));
    if (!names.has('[Content_Types].xml') || !names.has('xl/workbook.xml')) throw new AppError('FILE_TYPE', 'This archive is not an Excel workbook');
    if ([...names].some((n) => /vbaProject\.bin$/i.test(n))) throw new AppError('FILE_REJECTED', 'Workbooks with macros are not accepted');
    const wb = (await zipRead(filePath, entries.find((e) => e.name === 'xl/workbook.xml')!)).toString('utf8');
    const sheetNames = [...wb.matchAll(/<sheet\b[^>]*\bname="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'"));
    return { format: 'xlsx', encoding: null, delimiter: null, sheetNames };
  }
  // Text formats: refuse binary content.
  const sample = head.subarray(0, 8192);
  const nul = sample.filter((b) => b === 0).length;
  const encoding = detectEncoding(head);
  if (nul > 0 && !encoding.startsWith('utf-16')) throw new AppError('FILE_TYPE', 'The file is not a text, CSV, JSON or XLSX file');
  const text = new TextDecoder(encoding).decode(head).replace(/^﻿/, '');
  const trimmed = text.trimStart();
  if (trimmed.startsWith('[')) return { format: 'json', encoding, delimiter: null, sheetNames: [] };
  if (trimmed.startsWith('{')) return { format: 'ndjson', encoding, delimiter: null, sheetNames: [] };
  if (/\.(json|ndjson|jsonl)$/i.test(originalName)) throw new AppError('FILE_INVALID', 'The JSON file does not start with an array or object');
  return { format: 'csv', encoding, delimiter: detectDelimiter(text), sheetNames: [] };
}

/* ---------------- Row readers ---------------- */

export interface ParsedRow {
  rowNo: number;
  cells: Record<string, string>;
  /** Shape problems in this row (column count mismatch, quotes). */
  problem?: string;
}

export interface TableReader {
  headers: string[];
  hasHeaderRow: boolean;
  rows: AsyncGenerator<ParsedRow>;
}

/** Makes headers unique and non-empty ("Email", "Email (2)", "column_5"). */
export function uniqueHeaders(raw: unknown[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((h, i) => {
    let name = String(h ?? '').replace(/^﻿/, '').replace(/\s+/g, ' ').trim().slice(0, 120) || `column_${i + 1}`;
    const n = (seen.get(name.toLowerCase()) ?? 0) + 1;
    seen.set(name.toLowerCase(), n);
    if (n > 1) name = `${name} (${n})`;
    return name;
  });
}

/** Header-row heuristic: unique, mostly non-numeric labels with no email addresses. */
export function looksLikeHeader(cells: unknown[]): boolean {
  const vals = cells.map((c) => String(c ?? '').trim()).filter(Boolean);
  if (vals.length < Math.max(1, cells.length * 0.6)) return false;
  if (vals.some((v) => /@/.test(v) || /^https?:\/\//i.test(v))) return false;
  const numeric = vals.filter((v) => /^[+\d\s().-]+$/.test(v)).length;
  if (numeric / vals.length > 0.3) return false;
  return new Set(vals.map((v) => v.toLowerCase())).size === vals.length;
}

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    const o = v as unknown as Record<string, unknown>;
    if ('result' in o || 'formula' in o || 'sharedFormula' in o) {
      // Formula: keep the cached result as text; never evaluate. Unknown result → empty.
      const r = o.result;
      return r === null || r === undefined || typeof r === 'object' ? '' : String(r);
    }
    if ('richText' in o) return (o.richText as Array<{ text: string }>).map((t) => t.text).join('');
    if ('text' in o) return String(o.text ?? '');
    if ('hyperlink' in o) return String(o.hyperlink ?? '');
    if ('error' in o) return '';
    return '';
  }
  return String(v);
}

async function* csvRows(stream: Readable, encoding: string, delimiter: string): AsyncGenerator<string[]> {
  const decoder = new TextDecoder(encoding);
  const queue: string[][] = [];
  let done = false;
  let error: Error | null = null;
  let wake: (() => void) | null = null;
  const notify = () => {
    const w = wake;
    wake = null;
    w?.();
  };
  const text = new Readable({ read() {} });
  stream.on('data', (chunk: Buffer) => text.push(decoder.decode(chunk, { stream: true })));
  stream.on('end', () => {
    text.push(decoder.decode());
    text.push(null);
  });
  stream.on('error', (e) => {
    error = e;
    notify();
  });
  let parser: Papa.Parser | null = null;
  Papa.parse<string[]>(text as unknown as NodeJS.ReadableStream & File, {
    delimiter,
    skipEmptyLines: 'greedy',
    step: (r, p) => {
      parser = p;
      queue.push(r.data);
      if (queue.length >= 2000) p.pause();
      notify();
    },
    complete: () => {
      done = true;
      notify();
    },
    error: (e: Error) => {
      error = e;
      notify();
    },
  });
  while (true) {
    if (queue.length) {
      const row = queue.shift()!;
      if (queue.length < 500) (parser as Papa.Parser | null)?.resume();
      yield row;
      continue;
    }
    if (error) throw error;
    if (done) return;
    await new Promise<void>((r) => (wake = r));
  }
}

/** Workbooks up to this size are loaded whole; larger ones are streamed so memory stays bounded. */
const XLSX_FULL_LOAD_BYTES = 25 * 1024 * 1024;

/**
 * Rows of one sheet as text. ExcelJS's streaming reader depends on the order of the parts inside the zip: when
 * worksheets come before xl/workbook.xml it cannot name them, and under load it can drop all but the first sheet.
 * Loading the workbook whole has neither problem, so every file up to XLSX_FULL_LOAD_BYTES is read that way.
 */
async function* xlsxRows(stream: Readable, sheetName: string | null, sheetNames: string[]): AsyncGenerator<string[]> {
  const it = stream[Symbol.asyncIterator]();
  const head: Buffer[] = [];
  let size = 0;
  let ended = false;
  while (size <= XLSX_FULL_LOAD_BYTES) {
    const next = await it.next();
    if (next.done) {
      ended = true;
      break;
    }
    const chunk = Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value);
    head.push(chunk);
    size += chunk.length;
  }
  if (ended) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.concat(head) as unknown as ArrayBuffer);
    const ws = sheetName ? wb.worksheets.find((w) => w.name === sheetName) : wb.worksheets[0];
    if (!ws) return;
    const rows: string[][] = [];
    ws.eachRow((row) => rows.push((row.values as ExcelJS.CellValue[]).slice(1).map(cellText)));
    yield* rows;
    return;
  }
  const rest = Readable.from(
    (async function* () {
      yield* head;
      for (let n = await it.next(); !n.done; n = await it.next()) yield n.value;
    })(),
  );
  yield* xlsxStreamRows(rest, sheetName, sheetNames);
}

async function* xlsxStreamRows(stream: Readable, sheetName: string | null, sheetNames: string[]): AsyncGenerator<string[]> {
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(stream, { sharedStrings: 'cache', hyperlinks: 'ignore', styles: 'ignore', worksheets: 'emit', entries: 'emit' });
  // ExcelJS 4.4 crashes ("reading 'sheets'") when a worksheet comes before xl/workbook.xml in the zip, as in files
  // written by ExcelJS and some other tools. An empty model until the workbook part is parsed avoids that.
  const r = reader as unknown as { model?: { sheets?: unknown[] } };
  if (!r.model) r.model = { sheets: [] };
  // Position of the wanted sheet in workbook order (1-based), as listed by detectFile.
  const wantedNo = sheetName ? sheetNames.indexOf(sheetName) + 1 : 1;
  let index = 0;
  for await (const ws of reader) {
    index++;
    const { name, id } = ws as unknown as { name?: string; id?: number | string };
    // Once xl/workbook.xml is read, sheets carry their real names. Before that they are only known by their file
    // number (xl/worksheets/sheetN.xml), which follows workbook order in the files that are written that way.
    const named = (r.model?.sheets?.length ?? 0) > 0;
    const wanted = named ? (sheetName ? name === sheetName : index === 1) : Number(id) === wantedNo;
    for await (const row of ws as unknown as AsyncIterable<ExcelJS.Row>) {
      if (!wanted) continue;
      const vals = (row.values as ExcelJS.CellValue[]).slice(1).map(cellText);
      yield vals;
    }
    if (wanted) return;
  }
}

async function* ndjsonRows(stream: Readable, encoding: string): AsyncGenerator<Record<string, unknown>> {
  const decoder = new TextDecoder(encoding);
  let buf = '';
  for await (const chunk of stream) {
    buf += decoder.decode(chunk as Buffer, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) yield JSON.parse(line);
    }
    if (buf.length > 5 * 1024 * 1024) throw new AppError('FILE_INVALID', 'A JSON line is longer than 5 MB');
  }
  buf += decoder.decode();
  if (buf.trim()) yield JSON.parse(buf.trim());
}

const flat = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** Opens a stored file as headers + async rows. `open` returns a fresh stream (called once). */
export async function openTable(open: () => Promise<Readable>, det: Detection, sheetName: string | null, maxJsonBytes = 100 * 1024 * 1024): Promise<TableReader> {
  if (det.format === 'json' || det.format === 'ndjson') {
    let it: AsyncGenerator<Record<string, unknown>>;
    if (det.format === 'ndjson') it = ndjsonRows(await open(), det.encoding ?? 'utf-8');
    else {
      // JSON arrays are parsed whole, so they are capped; large data should use NDJSON, CSV or XLSX.
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const c of await open()) {
        total += (c as Buffer).length;
        if (total > maxJsonBytes) throw new AppError('FILE_TOO_LARGE', 'JSON arrays above 100 MB are not supported; use NDJSON (one object per line) or CSV');
        chunks.push(c as Buffer);
      }
      const arr = JSON.parse(new TextDecoder(det.encoding ?? 'utf-8').decode(Buffer.concat(chunks)).replace(/^﻿/, ''));
      if (!Array.isArray(arr)) throw new AppError('FILE_INVALID', 'The JSON file must contain an array of objects');
      it = (async function* () {
        for (const o of arr) if (o && typeof o === 'object' && !Array.isArray(o)) yield o as Record<string, unknown>;
      })();
    }
    const first = await it.next();
    if (first.done) return { headers: [], hasHeaderRow: true, rows: (async function* () {})() };
    const headers = uniqueHeaders(Object.keys(first.value));
    const keys = Object.keys(first.value);
    const rows = (async function* () {
      let n = 1;
      const emit = (o: Record<string, unknown>): ParsedRow => {
        const cells: Record<string, string> = {};
        keys.forEach((k, i) => (cells[headers[i]] = flat(o[k])));
        const extra = Object.keys(o).filter((k) => !keys.includes(k));
        return { rowNo: ++n, cells, problem: extra.length ? `unexpected keys: ${extra.slice(0, 5).join(', ')}` : undefined };
      };
      yield emit(first.value);
      for await (const o of it) yield emit(o);
    })();
    return { headers, hasHeaderRow: true, rows };
  }
  const gen = det.format === 'xlsx' ? xlsxRows(await open(), sheetName, det.sheetNames) : csvRows(await open(), det.encoding ?? 'utf-8', det.delimiter ?? ',');
  const first = await gen.next();
  if (first.done) return { headers: [], hasHeaderRow: true, rows: (async function* () {})() };
  const hasHeaderRow = looksLikeHeader(first.value);
  const width = first.value.length;
  const headers = hasHeaderRow ? uniqueHeaders(first.value) : uniqueHeaders(first.value.map((_, i) => `column_${i + 1}`));
  const rows = (async function* () {
    let n = hasHeaderRow ? 1 : 0;
    const emit = (vals: string[]): ParsedRow => {
      const cells: Record<string, string> = {};
      // Cells are kept exactly as supplied (spaces, case, punctuation); standardisation happens later on a copy.
      headers.forEach((h, i) => (cells[h] = String(vals[i] ?? '')));
      const extra = vals.slice(headers.length).filter((v) => String(v ?? '').trim());
      return { rowNo: ++n, cells, problem: extra.length ? `${vals.length} values for ${width} columns` : undefined };
    };
    if (!hasHeaderRow) yield emit(first.value);
    for await (const vals of gen) {
      if (!vals.some((v) => String(v ?? '').trim())) {
        n++;
        continue;
      }
      yield emit(vals);
    }
  })();
  return { headers, hasHeaderRow, rows };
}

export const contentTypeFor = (f: DataFormat) => (f === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : f === 'csv' ? 'text/csv' : 'application/json');
export const localStream = (p: string) => Promise.resolve(createReadStream(p));
