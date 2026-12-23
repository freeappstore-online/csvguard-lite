import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from "react";
import Papa from "papaparse";
import { createPortal } from "react-dom";
import { initApp } from "@freeappstore/sdk";
import { type NavItem, Shell } from "@freeappstore/sdk/ui";

// Keep the FreeAppStore SDK and navigation used by the working app.
export const fas = initApp({ appId: "csvguard-lite" });

const NAV: NavItem[] = [
  { label: "Home", href: "/", title: "CSVGuard — Home", icon: <Icon name="home" size={22}/> },
  { label: "Records", href: "/records", title: "CSVGuard — Records", icon: <Icon name="rows" size={22}/> },
  { label: "Export", href: "/export", title: "CSVGuard — Export", icon: <Icon name="download" size={22}/> },
];

const MAX_FILE_SIZE = 20 * 1024 * 1024;
const MAX_DATASETS = 10;
const MAX_EXPORT_BYTES = 64 * 1024 * 1024;

type FileFormat = "csv" | "json" | "xml";
type TableView = "all" | "missing" | "duplicates";
type JsonValue = string | number | boolean | null;
type JsonRecord = Record<string, JsonValue>;

type ParsedData = {
  headers: string[];
  rows: string[][];
  jsonRecords?: JsonRecord[];
  xmlSource?: string;
  csvDelimiter?: "," | ";";
};

type Dataset = ParsedData & {
  id: number;
  format: FileFormat;
  fileName: string;
  fileSize: number;
  originalRows: string[][];
  exportedRows?: string[][]; // immutable snapshot when a corrected download was requested
};

const isMissing = (value: string) => value.trim() === "";

function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(2)} MB`
    : `${(bytes / 1024).toFixed(1)} KB`;
}

function fileStem(name: string): string {
  return name.replace(/\.[^.]+$/, "");
}

// ------------------- CSV -------------------
// Inspect the first logical record, ignoring delimiters inside quoted fields.
// This avoids interpreting decimal commas in semicolon CSV data as separators.
function csvHeaderDelimiter(source: string): "," | ";" | "" {
  let quoted = false, commas = 0, semicolons = 0;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '"') {
      if (quoted && source[i + 1] === '"') { i++; continue; }
      quoted = !quoted;
    } else if (!quoted) {
      if (c === "\r" || c === "\n") break;
      if (c === ",") commas++;
      else if (c === ";") semicolons++;
    }
  }
  if (semicolons && !commas) return ";";
  if (commas && !semicolons) return ",";
  if (!commas && !semicolons) return ","; // single-column CSV
  return ""; // ambiguous header: let Papa inspect the data
}

function parseCSV(source: string): ParsedData {
  const text = source.replace(/^\uFEFF/, "").replace(/^(?:[ \t]*\r?\n)+/, "");
  const headerDelimiter = csvHeaderDelimiter(text);
  const records: string[][] = [];
  let cursor = 0;
  let parseError: string | undefined;
  let csvDelimiter: "," | ";" = headerDelimiter === ";" ? ";" : ",";
  Papa.parse<string[]>(text, {
    delimiter: headerDelimiter,
    delimitersToGuess: [",", ";"],
    // Greedy skipping silently discards records such as ",," and ";;".
    // Use Papa's logical record offsets to skip only physically blank lines.
    // A quoted empty field ("") or explicit delimiter is a real data record.
    skipEmptyLines: false,
    step(result, parser) {
      if (result.errors.length) {
        parseError = result.errors[0].message;
        parser.abort();
        return;
      }
      const end = result.meta.cursor;
      const row = result.data;
      const physicalBlank = row.length === 1 && isMissing(row[0]) &&
        text.slice(cursor, end).trim() === "";
      cursor = end;
      csvDelimiter = result.meta.delimiter === ";" ? ";" : ",";
      if (!physicalBlank) records.push(row);
    },
  });
  if (parseError) throw new Error(`CSV parsing failed: ${parseError}`);
  if (records.length < 2) {
    throw new Error("CSV must contain a header and at least one data row.");
  }
  const headers = records[0].map(
    (name, index) => name.trim() || `Column ${index + 1}`
  );
  if (new Set(headers).size !== headers.length) {
    throw new Error("CSV column headers must be unique.");
  }
  const rows = records.slice(1);
  if (rows.some((row) => row.length !== headers.length)) {
    throw new Error("Some CSV rows have a different number of columns.");
  }
  return { headers, rows, csvDelimiter };
}

// ------------------- JSON -------------------
function isFlatJsonRecord(value: unknown): value is JsonRecord {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.values(value).every(
      (field) =>
        field === null ||
        typeof field === "string" ||
        typeof field === "boolean" ||
        (typeof field === "number" && Number.isFinite(field))
    )
  );
}

function parseJSON(source: string): ParsedData {
  const value: unknown = JSON.parse(source.replace(/^\uFEFF/, ""));
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    !value.every(isFlatJsonRecord)
  ) {
    throw new Error("JSON must be a non-empty array of flat objects.");
  }

  const records = value as JsonRecord[];
  const headers = Array.from(
    new Set(records.flatMap((record) => Object.keys(record)))
  );
  if (headers.length === 0) {
    throw new Error("JSON records do not contain any fields.");
  }

  const rows = records.map((record) =>
    headers.map((header) => {
      const field = Object.prototype.hasOwnProperty.call(record, header) ? record[header] : undefined;
      return field === null || field === undefined ? "" : String(field);
    })
  );
  return { headers, rows, jsonRecords: records };
}

// ------------------- XML -------------------
function readXML(source: string): Document {
  // Tolerate old CSVGuard exports that accidentally had duplicate declarations.
  let text = source.replace(/^\uFEFF/, "").trimStart();
  text = text.replace(/^(?:<\?xml\s+[^?]*\?>\s*)+/i, "");

  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(text)) {
    throw new Error("XML DTDs and entities are not supported.");
  }

  const xml = new DOMParser().parseFromString(text, "application/xml");
  const parseError = Array.from(xml.getElementsByTagName("*")).find(
    (element) => element.localName === "parsererror"
  );
  if (parseError || !xml.documentElement) {
    const message = parseError?.textContent
      ?.replace(/\s+/g, " ")
      .trim()
      .slice(0, 180);
    throw new Error(message ? `Invalid XML: ${message}` : "Invalid XML file.");
  }
  return xml;
}

function parseXML(source: string): ParsedData {
  const xml = readXML(source);
  const root = xml.documentElement;
  const records = Array.from(root.children);

  if (records.length === 0) {
    throw new Error("XML must contain repeating record elements.");
  }
  if (root.namespaceURI || records.some((record) => record.namespaceURI)) {
    throw new Error("XML namespaces are not supported.");
  }
  if (records.some((record) => record.tagName !== records[0].tagName)) {
    throw new Error("Every XML record must use the same element name.");
  }

  const headers: string[] = [];
  for (const record of records) {
    const seen = new Set<string>();
    const mixedText = Array.from(record.childNodes).some(
      (node) => node.nodeType === 3 && Boolean(node.textContent?.trim())
    );
    if (mixedText) {
      throw new Error("XML records must contain fields, not mixed text.");
    }

    for (const field of Array.from(record.children)) {
      if (field.children.length > 0 || field.namespaceURI) {
        throw new Error("Only flat XML fields are supported.");
      }
      if (seen.has(field.tagName)) {
        throw new Error(`Repeated XML field: ${field.tagName}`);
      }
      seen.add(field.tagName);
      if (!headers.includes(field.tagName)) headers.push(field.tagName);
    }
  }
  if (headers.length === 0) {
    throw new Error("XML records do not contain any fields.");
  }

  const rows = records.map((record) =>
    headers.map(
      (header) =>
        Array.from(record.children).find((field) => field.tagName === header)
          ?.textContent ?? ""
    )
  );
  return { headers, rows, xmlSource: source };
}

function exportXML(dataset: Dataset): string {
  if (!dataset.xmlSource) throw new Error("Original XML is unavailable.");
  const xml = readXML(dataset.xmlSource);
  const records = Array.from(xml.documentElement.children);

  dataset.rows.forEach((row, rowIndex) => {
    dataset.headers.forEach((header, columnIndex) => {
      if (row[columnIndex] === dataset.originalRows[rowIndex][columnIndex]) {
        return;
      }
      const record = records[rowIndex];
      let field = Array.from(record.children).find(
        (child) => child.tagName === header
      );
      if (!field) {
        field = xml.createElement(header);
        record.appendChild(field);
      }
      field.textContent = row[columnIndex];
    });
  });

  // Serialize the root element, not the whole document: one declaration only.
  const body = new XMLSerializer().serializeToString(xml.documentElement);
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + body;
}

function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadText(content: string, name: string, mime: string): void {
  downloadBlob(new Blob([content], { type: mime }), name);
}

function correctedFile(dataset: Dataset): { name: string; content: string; mime: string } {
  let content: string, mime: string;
  if (dataset.format === "csv") {
    content = Papa.unparse([dataset.headers, ...dataset.rows], {
      delimiter: dataset.csvDelimiter ?? ",",
      escapeFormulae: true,
      // Preserve a missing single-column record on re-import rather than
      // serializing it as a physical blank line that should be skipped.
      quotes: dataset.headers.length === 1 ? (value: unknown) => value === "" : false,
    });
    mime = "text/csv;charset=utf-8";
  } else if (dataset.format === "json") {
    const records = (dataset.jsonRecords ?? []).map((original, ri) => {
      const record: JsonRecord = { ...original };
      dataset.headers.forEach((header, ci) => {
        if (dataset.rows[ri][ci] !== dataset.originalRows[ri][ci]) {
          // Define a normal own property even for a header named "__proto__".
          Object.defineProperty(record, header, { value: dataset.rows[ri][ci], enumerable: true, configurable: true, writable: true });
        }
      });
      return record;
    });
    content = JSON.stringify(records, null, 2);
    mime = "application/json;charset=utf-8";
  } else {
    content = exportXML(dataset);
    mime = "application/xml;charset=utf-8";
  }
  return { name: fileStem(dataset.fileName) + "_corrected." + dataset.format, content, mime };
}

// Standard ZIP "store" compression (no external package or server required).
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  return crc >>> 0;
});
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}
function makeZip(datasets: Dataset[]): Blob {
  const encoder = new TextEncoder();
  const parts: BlobPart[] = [];
  const central: BlobPart[] = [];
  const usedNames = new Set<string>();
  let offset = 0, directorySize = 0;
  for (const dataset of datasets) {
    const result = correctedFile(dataset);
    const stem = fileStem(result.name).replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/^\.+/, "_") || "dataset";
    const extension = "." + dataset.format;
    let name = stem + extension, suffix = 2;
    while (usedNames.has(name.toLocaleLowerCase())) name = stem + "_" + suffix++ + extension;
    usedNames.add(name.toLocaleLowerCase());
    const filename = encoder.encode(name);
    const data = encoder.encode(result.content);
    if (filename.length > 65535 || offset + data.length > MAX_EXPORT_BYTES) {
      throw new Error("ZIP is too large for a safe mobile download. Export the files individually instead.");
    }
    const crc = crc32(data);
    const local = new Uint8Array(30);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filenames
    lv.setUint16(12, 33, true); // DOS date 1980-01-01
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, filename.length, true);
    parts.push(local, filename, data);
    const directory = new Uint8Array(46);
    const dv = new DataView(directory.buffer);
    dv.setUint32(0, 0x02014b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, 20, true);
    dv.setUint16(8, 0x0800, true);
    dv.setUint16(14, 33, true);
    dv.setUint32(16, crc, true);
    dv.setUint32(20, data.length, true);
    dv.setUint32(24, data.length, true);
    dv.setUint16(28, filename.length, true);
    dv.setUint32(42, offset, true);
    central.push(directory, filename);
    directorySize += directory.length + filename.length;
    offset += local.length + filename.length + data.length;
  }
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, datasets.length, true);
  ev.setUint16(10, datasets.length, true);
  ev.setUint32(12, directorySize, true);
  ev.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: "application/zip" });
}

// ------------------- Native-style mobile workspace -------------------
type Screen = "home" | "records" | "export" | "about";
type RecordEditor = { rowIndex: number; draft: string[] };
const PAGE_SIZE = 12;
const DISPLAY = new Intl.NumberFormat("en-AU");
const number = (v: number) => DISPLAY.format(v);
const counted = (value: number, noun: string) => number(value) + " " + noun + (value === 1 ? "" : "s");

const ROUTES: Record<Screen, string> = { home: "/", records: "/records", export: "/export", about: "/about" };
const routeScreen = (path: string): Screen | null => {
  if (path === "/records") return "records";
  if (path === "/export") return "export";
  if (path === "/about") return "about";
  if (path === "/settings" || path === "/profile") return null;
  return "home";
};

export default function App() {
  const [screen, setScreen] = useState<Screen>(() => routeScreen(window.location.pathname) ?? "home");
  useEffect(() => {
    const syncPath = () => {
      const next = routeScreen(window.location.pathname);
      if (next) setScreen(next);
    };
    window.addEventListener("popstate", syncPath);
    return () => window.removeEventListener("popstate", syncPath);
  }, []);

  const navigateHref = useCallback((href: string) => {
    const destination = new URL(href, window.location.origin);
    if (window.location.href !== destination.href) window.history.pushState(null, "", destination.pathname + destination.search + destination.hash);
    const next = routeScreen(destination.pathname);
    if (next) setScreen(next);
    // Notify the SDK of internally initiated screen changes as well as browser back.
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, []);

  const goTo = useCallback((target: Screen) => navigateHref(ROUTES[target]), [navigateHref]);
  return <MobileWorkspace screen={screen} goTo={goTo} navigateHref={navigateHref}/>;
}

function MobileWorkspace({ screen, goTo, navigateHref }: { screen: Screen; goTo: (target: Screen) => void; navigateHref: (href: string) => void }) {
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const dataset = datasets.find(item => item.id === activeId) ?? null;
  const nextId = useRef(1);
  // Updates are scoped to one stable file identity, not to the filename.
  const setDataset = (update: (previous: Dataset) => Dataset) => {
    if (activeId === null) return;
    setDatasets(previous => previous.map(item => item.id === activeId ? update(item) : item));
  };
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<TableView>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [columnFilter, setColumnFilter] = useState<number | null>(null);
  const [page, setPage] = useState(0);
  const [editor, setEditor] = useState<RecordEditor | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const loadingRef = useRef(false);

  // Fit the workspace between the host header and native bottom tab bar.
  const resizeFrame = useCallback(() => {
    const el = frameRef.current;
    if (!el) return;
    const bottom = window.visualViewport
      ? window.visualViewport.height + window.visualViewport.offsetTop
      : window.innerHeight;
    const bottomNav = document.querySelector<HTMLElement>("[data-fas-bottom-nav]");
    const reserved = bottomNav?.getBoundingClientRect().height ?? 0;
    const height = Math.max(280, Math.floor(bottom - Math.max(0, el.getBoundingClientRect().top) - reserved - 3));
    el.style.setProperty("--cg-height", Math.min(900, height) + "px");
  }, []);
  const attachFrame = useCallback((el: HTMLDivElement | null) => {
    frameRef.current = el;
    if (el) window.requestAnimationFrame(resizeFrame);
  }, [resizeFrame]);
  useEffect(() => {
    resizeFrame();
    window.addEventListener("resize", resizeFrame);
    window.visualViewport?.addEventListener("resize", resizeFrame);
    return () => {
      window.removeEventListener("resize", resizeFrame);
      window.visualViewport?.removeEventListener("resize", resizeFrame);
    };
  }, [resizeFrame]);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
    window.requestAnimationFrame(resizeFrame);
  }, [screen, resizeFrame]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 2600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const stats = useMemo(() => {
    const duplicates = new Set<number>();
    const columnCounts = dataset?.headers.map(() => 0) ?? [];
    let missing = 0, missingRows = 0, edited = 0, clean = 0;
    if (!dataset) return { duplicates, columnCounts, missing, missingRows, edited, clean, quality: 0 };
    const firstOccurrence = new Map<string, number>();
    dataset.rows.forEach((row, ri) => {
      let rowMissing = false;
      row.forEach((value, ci) => {
        if (isMissing(value)) {
          missing++;
          columnCounts[ci]++;
          rowMissing = true;
        }
        if (value !== dataset.originalRows[ri][ci]) edited++;
      });
      if (rowMissing) missingRows++;
      const key = JSON.stringify(row);
      const first = firstOccurrence.get(key);
      if (first === undefined) firstOccurrence.set(key, ri);
      else { duplicates.add(first); duplicates.add(ri); }
    });
    dataset.rows.forEach((row, ri) => {
      if (!row.some(isMissing) && !duplicates.has(ri)) clean++;
    });
    return { duplicates, columnCounts, missing, missingRows, edited, clean,
      quality: Math.floor(clean / dataset.rows.length * 100) };
  }, [dataset]);

  const rankedColumns = useMemo(() => stats.columnCounts.map((count, col) => ({ count, col }))
    .filter(({ count }) => count > 0)
    .sort((a, b) => b.count - a.count), [stats.columnCounts]);

  const visibleRows = useMemo(() => {
    if (!dataset) return [];
    const query = searchQuery.trim().toLocaleLowerCase();
    const indices: number[] = [];
    dataset.rows.forEach((row, ri) => {
      if (view === "missing" && !row.some(isMissing)) return;
      if (view === "duplicates" && !stats.duplicates.has(ri)) return;
      if (columnFilter !== null && !isMissing(row[columnFilter])) return;
      if (query && !row.some(cell => cell.toLocaleLowerCase().includes(query))) return;
      indices.push(ri);
    });
    return indices;
  }, [dataset, view, stats.duplicates, columnFilter, searchQuery]);

  const pageCount = Math.max(1, Math.ceil(visibleRows.length / PAGE_SIZE));
  const activePage = Math.min(page, pageCount - 1);
  const pageRows = visibleRows.slice(activePage * PAGE_SIZE, (activePage + 1) * PAGE_SIZE);

  const clearRecordView = () => {
    setView("all"); setSearchQuery(""); setColumnFilter(null); setPage(0); setEditor(null);
  };
  const draftDirty = Boolean(editor && dataset && editor.draft.some((value, ci) => value !== dataset.rows[editor.rowIndex][ci]));
  const hasUnexportedEdits = useMemo(() => datasets.some(file => {
    const baseline = file.exportedRows ?? file.originalRows;
    return file.rows !== baseline && file.rows.some((row, ri) =>
      row !== baseline[ri] && row.some((value, ci) => value !== baseline[ri][ci]));
  }), [datasets]);

  // Only install the page-leave guard when work is at risk. This avoids
  // interfering with browser history caching for a clean workspace.
  useEffect(() => {
    if (!draftDirty && !hasUnexportedEdits && !loading) return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [draftDirty, hasUnexportedEdits, loading]);

  const canDiscardDraft = () => !draftDirty || window.confirm("Discard the unsaved changes to this record?");
  const switchFile = (id: number) => {
    if (id === activeId || !datasets.some(item => item.id === id)) return;
    if (!canDiscardDraft()) return;
    setActiveId(id);
    clearRecordView();
    setError("");
    setNotice("");
  };

  const removeFile = (id: number) => {
    if (loadingRef.current) return;
    const item = datasets.find(file => file.id === id);
    if (!item) return;
    if (!window.confirm("Remove " + item.fileName + " from this workspace? Any edits to this file will be lost unless exported. The original file is unchanged.")) return;
    const remaining = datasets.filter(file => file.id !== id);
    setDatasets(previous => previous.filter(file => file.id !== id));
    if (activeId === id) {
      setActiveId(remaining[0]?.id ?? null);
      clearRecordView();
    }
    setError("");
    setNotice("File removed");
  };

  const loadFiles = async (files: File[]) => {
    if (!files.length || loadingRef.current) return;
    loadingRef.current = true;
    setError(""); setNotice(""); setLoading(true);
    const imported: Dataset[] = [];
    const failures: string[] = [];
    let excess = 0;
    try {
      for (const file of files) {
        if (datasets.length + imported.length >= MAX_DATASETS) { excess++; continue; }
        const extension = file.name.split(".").pop()?.toLowerCase();
        try {
          if (extension !== "csv" && extension !== "json" && extension !== "xml") {
            throw new Error("Unsupported file type.");
          }
          if (!file.size) throw new Error("File is empty.");
          if (file.size > MAX_FILE_SIZE) throw new Error("File exceeds 20 MB.");
          const text = await file.text();
          const parsed = extension === "csv" ? parseCSV(text) : extension === "json" ? parseJSON(text) : parseXML(text);
          imported.push({ ...parsed, id: nextId.current++, format: extension, fileName: file.name, fileSize: file.size,
            originalRows: parsed.rows.map(row => [...row]) });
        } catch (cause: unknown) {
          failures.push(file.name + ": " + (cause instanceof Error ? cause.message : "Could not read file."));
        }
      }
      if (imported.length) {
        setDatasets(previous => [...previous, ...imported]);
        // Preserve the current file and all prior edits when adding more files.
        setActiveId(previous => previous ?? imported[0].id);
        if (activeId === null) clearRecordView();
        goTo("home");
        setNotice(counted(imported.length, "file") + " imported");
      }
      if (excess) failures.push(counted(excess, "file") + " skipped: maximum " + MAX_DATASETS + " files per workspace.");
      if (failures.length) setError(failures.slice(0, 5).join("\n") + (failures.length > 5 ? "\nAdditional files could not be imported." : ""));
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  };

  const chooseFile = () => {
    if (!loadingRef.current && datasets.length < MAX_DATASETS) fileInputRef.current?.click();
  };
  const handleInput = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    void loadFiles(files);
  };

  const readyForExport = () => {
    if (!draftDirty) return true;
    setError("Save or discard the open record before exporting.");
    goTo("records");
    return false;
  };

  const openRecords = (mode: TableView = "all", col: number | null = null) => {
    setView(mode); setColumnFilter(col); setSearchQuery(""); setPage(0); goTo("records");
  };
  const filter = (mode: TableView) => { setView(mode); setColumnFilter(null); setPage(0); };
  const openEditor = (ri: number) => {
    if (dataset && canDiscardDraft()) setEditor({ rowIndex: ri, draft: [...dataset.rows[ri]] });
  };
  const updateDraft = (ci: number, value: string) => {
    setEditor(previous => previous ? { ...previous, draft: previous.draft.map((v, i) => i === ci ? value : v) } : previous);
  };
  const saveRecord = () => {
    if (!editor) return;
    const { rowIndex, draft } = editor;
    setDataset(previous => ({
      ...previous, rows: previous.rows.map((row, ri) => ri === rowIndex ? [...draft] : row),
    }));
    setEditor(null);
    setNotice("Record saved");
  };
  const resetEdits = () => {
    if (!dataset || !stats.edited || !canDiscardDraft() || !window.confirm("Reset all saved edits in this file to the original values?")) return;
    setDataset(previous => ({ ...previous, rows: previous.originalRows.map(row => [...row]), exportedRows: undefined }));
    setEditor(null); setError(""); setPage(0); setNotice("Original values restored");
  };

  const downloadMissingValues = () => {
    if (!dataset || !stats.missing || !readyForExport()) return;
    try {
      const entries: string[][] = [];
      dataset.rows.forEach((row, ri) => row.forEach((cell, ci) => {
        if (isMissing(cell)) entries.push([String(ri + 1), dataset.headers[ci], ...row]);
      }));
      const csv = Papa.unparse([["Row Number", "Missing Column", ...dataset.headers], ...entries], { delimiter: dataset.csvDelimiter ?? ",", escapeFormulae: true });
      downloadText("\uFEFF" + csv, fileStem(dataset.fileName) + "_missing_values.csv", "text/csv;charset=utf-8");
      setError(""); setNotice("Report download requested");
    } catch (cause: unknown) {
      setError(cause instanceof Error ? cause.message : "Report download failed.");
    }
  };

  const downloadCorrected = () => {
    if (!dataset || !readyForExport()) return;
    try {
      const result = correctedFile(dataset);
      downloadText(result.content, result.name, result.mime);
      // Browsers do not expose a reliable download-completed event to this
      // page. Remember the exact rows for which download was requested.
      setDataset(previous => ({ ...previous, exportedRows: dataset.rows }));
      setError(""); setNotice("File download requested");
    } catch (cause: unknown) { setError(cause instanceof Error ? cause.message : "Download failed."); }
  };

  const downloadAll = () => {
    if (!datasets.length || !readyForExport()) return;
    try {
      downloadBlob(makeZip(datasets), "CSVGuard_corrected_files.zip");
      setDatasets(previous => previous.map(file => ({
        ...file, exportedRows: datasets.find(item => item.id === file.id)?.rows ?? file.exportedRows,
      })));
      setError(""); setNotice("ZIP download requested");
    } catch (cause: unknown) { setError(cause instanceof Error ? cause.message : "ZIP export failed."); }
  };

  const shownScreen = screen;
  return (
    <Shell app={fas} appName="CSVGuard" nav={NAV} navPlacement="bottom" onNavigate={navigateHref} statusBar={false}
      about={<div><p>CSVGuard checks for missing values and exact duplicate rows in up to 10 CSV, flat JSON or flat XML files (20 MB each). Files are processed on your device; edited JSON fields are exported as text.</p></div>}>
    <div className="cg-host">
      <style>{MOBILE_STYLES}</style>
      <div className="cg-app" ref={attachFrame}>
        <input ref={fileInputRef} type="file" multiple accept=".csv,.json,.xml,text/csv,application/json,text/xml,application/xml" onChange={handleInput} aria-label="Choose CSV JSON or XML files" className="cg-sr-only" tabIndex={-1} />
        <div ref={mainRef} className="cg-main" aria-busy={loading}>
          {error && <div className="cg-error" role="alert"><Icon name="alert" size={20}/><span>{error}</span><button type="button" aria-label="Dismiss error" onClick={() => setError("")}><Icon name="close" size={17}/></button></div>}
          {shownScreen === "home" && (
            <>
              {!dataset ? (
                <div className="cg-empty">
                  <div className="cg-import-art" aria-hidden="true">
                    <div className="cg-art-file cg-art-file-back"><Icon name="file" size={58}/></div>
                    <div className="cg-art-file cg-art-file-front"><Icon name="rows" size={52}/><span className="cg-art-check"><Icon name="check" size={20}/></span></div>
                  </div>
                  <h1>Import your files</h1>
                  <p>Check CSV, JSON and XML files for missing values and duplicate records.</p>
                  <button type="button" className="cg-primary" onClick={chooseFile} disabled={loading}><Icon name="folder" size={21}/>{loading ? "Reading files…" : "Choose files"}</button>
                  <div className="cg-format-row"><span>CSV</span><span>JSON</span><span>XML</span><span className="cg-format-limit">20 MB each · up to 10 files</span></div>
                  <div className="cg-privacy"><Icon name="shield" size={16}/> Files stay on your device</div>
                </div>
              ) : (
                <div className="cg-stack">
                  <div className="cg-heading"><h1>Overview</h1><button type="button" className="cg-text-button" disabled={loading || datasets.length >= MAX_DATASETS} onClick={chooseFile}><Icon name="plus" size={18}/> {loading ? "Importing…" : "Add files"}</button></div>
                  <section className="cg-section">
                    <div className="cg-files-heading"><h2>My files</h2><span>{datasets.length} / {MAX_DATASETS}</span></div>
                    <div className="cg-card cg-file-list" aria-label="Imported files">
                      {datasets.map(item => <div key={item.id} className={"cg-file-list-row" + (item.id === activeId ? " cg-file-active" : "")}>
                        <button type="button" className="cg-file-select" aria-pressed={item.id === activeId} onClick={() => switchFile(item.id)}>
                          <span className="cg-file-icon">{item.format.toUpperCase()}</span><span className="cg-file-text"><strong title={item.fileName}>{item.fileName}</strong><small>{counted(item.rows.length, "row")} · {formatSize(item.fileSize)}{item.id === activeId ? " · Active" : ""}</small></span>
                          {item.id === activeId && <Icon name="check" size={19}/>}
                        </button>
                        <button type="button" className="cg-remove-file" disabled={loading} aria-label={"Remove " + item.fileName} onClick={() => removeFile(item.id)}><Icon name="close" size={18}/></button>
                      </div>)}
                    </div>
                  </section>
                  <section className="cg-health">
                    <div className="cg-health-top">
                      <div><p className="cg-health-label">Data health</p><h2>{stats.quality}% <span>clear</span></h2><p>{number(stats.clean)} of {number(dataset.rows.length)} rows pass both checks.</p></div>
                      <div className="cg-ring" style={{ background: `conic-gradient(#9ceac6 ${stats.quality * 3.6}deg, rgba(255,255,255,.16) 0deg)` }} role="img" aria-label={stats.quality + "% clear rows"}><span><Icon name="shield" size={28}/></span></div>
                    </div>
                    <div className="cg-health-footer"><Icon name="check" size={17}/> Missing values &amp; exact duplicate checks</div>
                  </section>
                  <section className="cg-section">
                    <h2>Review issues</h2>
                    <div className="cg-metrics">
                      <Metric label="Missing values" value={stats.missing} detail={counted(stats.missingRows, "affected row")} tone="amber" icon="alert" onClick={() => openRecords("missing")} />
                      <Metric label="Duplicate rows" value={stats.duplicates.size} detail="Exact matches" tone="violet" icon="copy" onClick={() => openRecords("duplicates")} />
                    </div>
                    <button type="button" className="cg-list-action" onClick={() => openRecords("all")}><span className="cg-soft-icon"><Icon name="rows" size={20}/></span><span><strong>Browse all records</strong><small>{number(dataset.rows.length)} rows · {counted(stats.edited, "edited cell")}</small></span><Icon name="chevron" size={20}/></button>
                  </section>
                  <section className="cg-section">
                    <h2>Fields needing attention</h2>
                    {rankedColumns.length ? <div className="cg-card cg-field-list">{rankedColumns.slice(0, 5).map(({ count, col }) =>
                      <button type="button" className="cg-field-button" key={col} onClick={() => openRecords("missing", col)}>
                        <div><span>{dataset.headers[col]}</span><strong>{number(count)}</strong></div><div className="cg-progress"><span style={{ width: Math.min(100, count / dataset.rows.length * 100) + "%" }}/></div>
                      </button>
                    )}</div> : <div className="cg-card cg-clear"><Icon name="check" size={20}/> No missing values detected.</div>}
                  </section>
                </div>
              )}
            </>
          )}

          {(shownScreen === "records" || shownScreen === "export") && !dataset && (
            <div className="cg-stack"><div className="cg-heading"><h1>{shownScreen === "records" ? "Records" : "Export"}</h1></div>
              <div className="cg-card cg-no-results"><Icon name="file" size={34}/><h2>No file imported</h2><p>Import a dataset to use this screen.</p><button type="button" className="cg-primary" onClick={() => goTo("home")}><Icon name="folder" size={20}/> Go to import</button></div>
            </div>
          )}

          {shownScreen === "records" && dataset && (
            <div className="cg-stack">
              <div className="cg-heading"><h1>Records</h1><span className="cg-heading-note">{number(dataset.rows.length)} total</span></div>
              <DatasetPicker datasets={datasets} dataset={dataset} onSelect={switchFile}/>
              <label className="cg-search"><Icon name="search" size={21}/><input type="search" value={searchQuery} onChange={e => {setSearchQuery(e.target.value); setPage(0);}} placeholder="Search records" aria-label="Search any field" /></label>
              <div className="cg-segment" role="group" aria-label="Filter records">
                <button type="button" aria-pressed={view === "all"} onClick={() => filter("all")}>All <span>{number(dataset.rows.length)}</span></button>
                <button type="button" aria-pressed={view === "missing"} onClick={() => filter("missing")}>Missing <span>{number(stats.missingRows)}</span></button>
                <button type="button" aria-pressed={view === "duplicates"} onClick={() => filter("duplicates")}>Duplicates <span>{number(stats.duplicates.size)}</span></button>
              </div>
              {columnFilter !== null && <button type="button" className="cg-chip" onClick={() => { setColumnFilter(null); setPage(0); }}><span>{dataset.headers[columnFilter]}</span><Icon name="close" size={15}/></button>}
              <div className="cg-list-heading"><span>{number(visibleRows.length)} matching records</span><span>Tap a row to edit</span></div>
              {pageRows.length ? (
                <div className="cg-record-list">
                  {pageRows.map(ri => {
                    const row = dataset.rows[ri];
                    const missing = row.filter(isMissing).length;
                    const duplicate = stats.duplicates.has(ri);
                    const first = row.findIndex(value => !isMissing(value));
                    const second = row.findIndex((value, ci) => ci !== first && !isMissing(value));
                    return <button type="button" key={ri} className="cg-record" onClick={() => openEditor(ri)} aria-label={"Edit row " + (ri + 1) + (missing ? ", " + missing + " missing values" : "") + (duplicate ? ", duplicate" : "")}>
                      <span className={"cg-row-icon " + (missing ? "cg-amber" : duplicate ? "cg-violet" : "cg-green")}><Icon name={missing ? "alert" : duplicate ? "copy" : "check"} size={20}/></span>
                      <span className="cg-row-text"><small>Row {number(ri + 1)}</small><strong>{first < 0 ? "Empty record" : row[first]}</strong>{second >= 0 && <span>{dataset.headers[second]}: {row[second]}</span>}</span>
                      <span className="cg-row-end">{missing > 0 && <span className="cg-status cg-amber">{missing} missing</span>}{duplicate && <span className="cg-status cg-violet">Duplicate</span>}{!missing && !duplicate && <span className="cg-status cg-green">Clear</span>}<Icon name="chevron" size={18}/></span>
                    </button>;
                  })}
                </div>
              ) : (
                <div className="cg-card cg-no-results"><Icon name="search" size={28}/><h2>No matching records</h2><p>{searchQuery ? "Try a different search." : "There are no records in this filter."}</p><button type="button" className="cg-secondary" onClick={() => { filter("all"); setSearchQuery(""); }}>Show all records</button></div>
              )}
              {pageCount > 1 && <div className="cg-pagination"><button type="button" className="cg-icon-button" disabled={activePage === 0} onClick={() => {setPage(activePage - 1); mainRef.current?.scrollTo({top: 0});}} aria-label="Previous page"><Icon name="back" size={21}/></button><span>Page {number(activePage + 1)} of {number(pageCount)}</span><button type="button" className="cg-icon-button" disabled={activePage === pageCount - 1} onClick={() => {setPage(activePage + 1); mainRef.current?.scrollTo({top: 0});}} aria-label="Next page"><Icon name="chevron" size={21}/></button></div>}
            </div>
          )}

          {shownScreen === "export" && dataset && (
            <div className="cg-stack">
              <div className="cg-heading"><h1>Export</h1></div>
              <DatasetPicker datasets={datasets} dataset={dataset} onSelect={switchFile}/>
              <div className="cg-card cg-export-summary">
                <div className="cg-summary-icon"><Icon name="download" size={27}/></div>
                <h2>Your corrected dataset</h2>
                <p>{counted(stats.edited, "edited cell")} · {counted(dataset.rows.length, "record")}</p>
                {(stats.missing || stats.duplicates.size) ? <div className="cg-export-warning"><Icon name="alert" size={19}/><span>{counted(stats.missing, "missing value")} and {counted(stats.duplicates.size, "duplicate row")} remain. You can still export.</span></div> : <div className="cg-export-clear"><Icon name="check" size={19}/> No issues detected by either check.</div>}
                <button type="button" className="cg-primary" onClick={downloadCorrected}><Icon name="download" size={21}/> Download {dataset.format.toUpperCase()}</button>
                <p className="cg-filename">{fileStem(dataset.fileName)}_corrected.{dataset.format}</p>
              </div>
              {datasets.length > 1 && <div className="cg-card cg-batch-export">
                <div><h2>Export all files</h2><p>{counted(datasets.length, "file")} in their original formats, in one ZIP archive.</p></div>
                <button type="button" className="cg-primary" onClick={downloadAll}><Icon name="download" size={21}/> Download all as ZIP</button>
              </div>}
              <section className="cg-section">
                <h2>More actions</h2>
                <div className="cg-card cg-actions">
                  <button type="button" className="cg-list-action" onClick={downloadMissingValues} disabled={!stats.missing}><span className="cg-soft-icon"><Icon name="file" size={20}/></span><span><strong>Missing values report</strong><small>CSV · {number(stats.missing)} missing cells</small></span><Icon name="download" size={20}/></button>
                  <button type="button" className="cg-list-action" onClick={resetEdits} disabled={!stats.edited}><span className="cg-soft-icon"><Icon name="undo" size={20}/></span><span><strong>Reset edits</strong><small>Restore the original values</small></span><Icon name="chevron" size={20}/></button>
                </div>
              </section>
              <p className="cg-privacy"><Icon name="shield" size={16}/> The original file is not modified. Export edits before closing or refreshing; this workspace is session-only.</p>
            </div>
          )}

          {shownScreen === "about" && (
            <div className="cg-stack">
              <div className="cg-heading"><h1>About</h1></div>
              <div className="cg-card cg-about"><span className="cg-logo cg-large-logo"><Icon name="shield" size={30}/></span><h2>CSVGuard Lite</h2><p>Import, inspect, edit and export structured datasets directly on your device.</p></div>
              <section className="cg-card cg-about-detail"><h2>Supported files</h2><p>Comma- or semicolon-delimited CSV, flat JSON arrays and repeating flat XML records, up to 10 files, 20 MB each. Nested JSON and complex XML are not supported.</p><h2>Quality checks</h2><p>Missing values are blank or whitespace-only cells. Duplicate detection compares every field in a row. The clear-row percentage reflects these two checks, not a complete data-quality certification.</p><h2>Privacy &amp; exports</h2><p>File processing happens in your browser. The workspace is session-only: export changes before refreshing or closing. Unedited JSON values keep their original types; edited JSON fields are saved as text. CSV exports escape spreadsheet formulas for safety.</p></section>
            </div>
          )}
        </div>

        {notice && <div className="cg-toast" role="status"><Icon name="check" size={18}/><span>{notice}</span></div>}

        {editor && dataset && shownScreen === "records" && <EditorSheet key={dataset.id + ":" + editor.rowIndex} dataset={dataset} editor={editor} updateDraft={updateDraft} close={() => setEditor(null)} save={saveRecord} />}
      </div>
    </div>
    </Shell>
  );
}

function DatasetPicker({ datasets, dataset, onSelect }: { datasets: Dataset[]; dataset: Dataset; onSelect: (id: number) => void }) {
  if (datasets.length === 1) return <FileCard dataset={dataset}/>;
  return <label className="cg-file-picker">
    <span className="cg-file-picker-label">Active file</span>
    <select aria-label="Active file" value={dataset.id} onChange={event => onSelect(Number(event.target.value))}>
      {datasets.map((item, index) => <option key={item.id} value={item.id}>{index + 1}. {item.fileName}</option>)}
    </select>
  </label>;
}

function FileCard({ dataset }: { dataset: Dataset }) {
  return <div className="cg-file-card"><span className="cg-file-icon">{dataset.format.toUpperCase()}</span><div><strong title={dataset.fileName}>{dataset.fileName}</strong><small>{formatSize(dataset.fileSize)} · {number(dataset.rows.length)} rows · {number(dataset.headers.length)} fields</small></div><span className="cg-file-check" title="Imported"><Icon name="check" size={20}/></span></div>;
}

function Metric({ label, value, detail, tone, icon, onClick }: { label: string; value: number; detail: string; tone: "amber" | "violet"; icon: IconName; onClick: () => void }) {
  return <button type="button" className="cg-metric" onClick={onClick}><span className={"cg-metric-icon cg-" + tone}><Icon name={icon} size={20}/></span><span className="cg-metric-value">{number(value)}</span><strong>{label}</strong><small>{detail}</small><span className="cg-metric-arrow"><Icon name="chevron" size={17}/></span></button>;
}

function EditorSheet({ dataset, editor, updateDraft, close, save }: {
  dataset: Dataset; editor: RecordEditor; updateDraft: (ci: number, value: string) => void; close: () => void; save: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const scrollFrame = useRef<number | null>(null);
  const changed = editor.draft.some((value, ci) => value !== dataset.rows[editor.rowIndex][ci]);
  const missing = editor.draft.filter(isMissing).length;
  const dismiss = () => { if (!changed || window.confirm("Discard changes to this record?")) close(); };

  // Keep the focused field in the independently scrolling editor body. Do not
  // scroll the page or the footer into the area hidden by the soft keyboard.
  const keepFieldVisible = useCallback(() => {
    if (scrollFrame.current !== null) window.cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = window.requestAnimationFrame(() => {
      scrollFrame.current = null;
      const body = bodyRef.current;
      const field = document.activeElement;
      if (!body || !(field instanceof HTMLElement) || !body.contains(field)) return;
      const area = body.getBoundingClientRect(), rect = field.getBoundingClientRect();
      const inset = 8;
      if (rect.height > area.height - inset * 2 || rect.top < area.top + inset) {
        body.scrollTop += rect.top - area.top - inset;
      } else if (rect.bottom > area.bottom - inset) {
        body.scrollTop += rect.bottom - area.bottom + inset;
      }
    });
  }, []);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const viewport = window.visualViewport;
    const fitVisibleViewport = () => {
      const root = viewportRef.current;
      if (!root) return;
      const height = viewport?.height ?? window.innerHeight;
      const width = viewport?.width ?? window.innerWidth;
      // visualViewport is smaller than the layout viewport when a native
      // keyboard opens; offsets also change when iOS pans a focused field.
      root.style.top = (viewport?.offsetTop ?? 0) + "px";
      root.style.left = (viewport?.offsetLeft ?? 0) + "px";
      root.style.width = Math.max(1, width) + "px";
      root.style.height = Math.max(1, height) + "px";
      root.classList.toggle("cg-editor-compact", height < 560);
      keepFieldVisible();
    };
    fitVisibleViewport();
    dialogRef.current?.focus({ preventScroll: true });
    viewport?.addEventListener("resize", fitVisibleViewport);
    viewport?.addEventListener("scroll", fitVisibleViewport);
    window.addEventListener("resize", fitVisibleViewport);
    return () => {
      viewport?.removeEventListener("resize", fitVisibleViewport);
      viewport?.removeEventListener("scroll", fitVisibleViewport);
      window.removeEventListener("resize", fitVisibleViewport);
      if (scrollFrame.current !== null) window.cancelAnimationFrame(scrollFrame.current);
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
    };
  }, [keepFieldVisible]);

  return createPortal(
    <div className="cg-app cg-editor-viewport" ref={viewportRef}>
      <div className="cg-sheet-layer" onClick={e => { if (e.target === e.currentTarget) dismiss(); }}>
        <div className="cg-sheet" role="dialog" aria-modal="true" aria-labelledby="cg-editor-title" tabIndex={-1} ref={dialogRef} onKeyDown={e => {
          if (e.key === "Escape") dismiss();
          if (e.key === "Tab") {
            const items = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), textarea:not(:disabled)") ?? []);
            if (!items.length) return;
            const first = items[0], last = items[items.length - 1];
            if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
          }
        }}>
          <div className="cg-sheet-grip" aria-hidden="true"/>
          <header className="cg-sheet-head"><div><h2 id="cg-editor-title">Edit row {number(editor.rowIndex + 1)}</h2><p>{missing ? counted(missing, "missing value") : "No missing values"}</p></div><button className="cg-icon-button" aria-label="Close editor" type="button" onClick={dismiss}><Icon name="close" size={22}/></button></header>
          <div className="cg-sheet-body" ref={bodyRef} onFocusCapture={keepFieldVisible}>
            {dataset.headers.map((header, ci) => {
              const original = dataset.rows[editor.rowIndex][ci];
              // Long existing values have a stable multiline editor instead
              // of a horizontally scrolling single-line field.
              const longField = original.length >= 80 || /[\r\n]/.test(original);
              return <label className={"cg-edit-field " + (isMissing(editor.draft[ci]) ? "cg-edit-missing" : "")} key={ci}>
                <span>{header}{isMissing(editor.draft[ci]) && <small>Missing</small>}</span>
                {longField
                  ? <textarea rows={3} value={editor.draft[ci]} placeholder="Enter a value" autoComplete="off" spellCheck={false} onChange={e => updateDraft(ci, e.target.value)}/>
                  : <input type="text" value={editor.draft[ci]} placeholder="Enter a value" autoComplete="off" spellCheck={false} onChange={e => updateDraft(ci, e.target.value)}/>}
              </label>;
            })}
          </div>
          <footer className="cg-sheet-footer"><button className="cg-primary" type="button" disabled={!changed} onClick={save}><Icon name="check" size={20}/> Save changes</button></footer>
        </div>
      </div>
    </div>,
    document.body
  );
}
// Small, consistent icons: no extra icon package needed.
type IconName = "sparkle" | "shield" | "upload" | "folder" | "database" | "file" | "check" | "alert" | "copy" | "edit" | "rows" | "columns" | "search" | "undo" | "download" | "home" | "chevron" | "back" | "close" | "info" | "plus";

function Icon({name, size = 18, className = ""}: {name: IconName; size?: number; className?: string}) {
  const shapes: Record<IconName, ReactNode> = {
    home: <><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/></>,
    chevron: <path d="m9 18 6-6-6-6"/>,
    back: <path d="m15 18-6-6 6-6"/>,
    close: <path d="m6 6 12 12M18 6 6 18"/>,
    info: <><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7h.01"/></>,
    plus: <path d="M12 5v14M5 12h14"/>,
    sparkle: <><path d="m12 3 1.9 5.9L20 11l-6.1 2.1L12 19l-1.9-5.9L4 11l6.1-2.1z"/><path d="m19 19 .6 1.4L21 21l-1.4.6L19 23l-.6-1.4L17 21l1.4-.6z"/></>,
    shield: <><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></>,
    upload: <><path d="M12 16V4m-5 5 5-5 5 5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></>,
    folder: <path d="M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>,
    database: <><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.7 4 3 9 3s9-1.3 9-3V5M3 12c0 1.7 4 3 9 3s9-1.3 9-3"/></>,
    file: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h8"/></>,
    check: <path d="m5 12 4 4L19 6"/>,
    alert: <><path d="m12 3 10 18H2L12 3z"/><path d="M12 9v5M12 18h.01"/></>,
    copy: <><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></>,
    edit: <><path d="m16 4 4 4-12 12H4v-4zM14 6l4 4"/></>,
    rows: <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18"/></>,
    columns: <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/></>,
    search: <><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></>,
    undo: <><path d="M3 7v5h5"/><path d="M3 12a9 9 0 1 1 2.5 6.5"/></>,
    download: <><path d="M12 3v12m-5-5 5 5 5-5"/><path d="M4 17v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">{shapes[name]}</svg>;
}


// Scoped to the app, so these styles do not affect the FreeAppStore shell.
const MOBILE_STYLES = `
.cg-host{width:100%;min-width:0;padding:0 0 8px;box-sizing:border-box}
.cg-app{
  --cg-bg:#f4f6f5;--cg-card:#fff;--cg-ink:#152b27;--cg-sub:#657671;--cg-line:#e4eae7;
  --cg-accent:#166b51;--cg-accent-ink:#fff;--cg-soft:#e7f3ed;--cg-missing:#916018;--cg-amber:#fff3d7;
  --cg-violet:#eee9ff;--cg-violet-ink:#5d46a4;--cg-good:#e3f3e9;--cg-good-ink:#24704e;
  display:flex;flex-direction:column;position:relative;isolation:isolate;max-width:520px;width:100%;
  height:var(--cg-height,calc(100dvh - 76px));min-height:300px;overflow:hidden;box-sizing:border-box;
  margin:0 auto;background:var(--cg-bg);color:var(--cg-ink);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;
  font-size:15px;line-height:1.4;border:1px solid var(--cg-line);border-radius:26px;box-shadow:0 20px 65px #142c2514;
  font-variant-numeric:tabular-nums
}
.dark .cg-app{
  --cg-bg:#101e1a;--cg-card:#192c26;--cg-ink:#eff9f3;--cg-sub:#a8beb4;--cg-line:#2d433b;
  --cg-accent:#88dfb4;--cg-accent-ink:#12362a;--cg-soft:#254b3b;--cg-missing:#ffda90;--cg-amber:#483b22;
  --cg-violet:#382e56;--cg-violet-ink:#cfc3ff;--cg-good:#204435;--cg-good-ink:#a7ecc7
}
.cg-app *, .cg-app *::before,.cg-app *::after{box-sizing:border-box}
.cg-app button,.cg-app input,.cg-app select,.cg-app textarea{font:inherit}
.cg-app button{cursor:pointer;border:0;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
.cg-app button:disabled{cursor:default;opacity:.43}
.cg-app button:focus-visible,.cg-app input:focus-visible,.cg-app select:focus-visible,.cg-app textarea:focus-visible{outline:3px solid #61b696;outline-offset:2px}
.cg-app h1,.cg-app h2,.cg-app h3,.cg-app p{margin:0}
.cg-app svg{flex-shrink:0}
.cg-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.cg-logo{display:inline-grid;place-items:center;width:37px;height:37px;background:#155c46;color:#b4efd0;border-radius:12px;box-shadow:inset 0 1px 0 #ffffff26}
.cg-icon-button{display:grid;place-items:center;width:44px;height:44px;border-radius:15px;background:var(--cg-bg);color:var(--cg-ink);flex-shrink:0}
.cg-icon-button:active{background:var(--cg-soft)}
.cg-main{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;scrollbar-width:thin;padding:20px 18px 24px}
.cg-stack{display:flex;flex-direction:column;gap:17px;min-width:0}
.cg-heading{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0}
.cg-heading h1,.cg-empty h1{font-size:30px;line-height:1.15;letter-spacing:-1.25px;font-weight:800;color:var(--cg-ink)}
.cg-heading-note{color:var(--cg-sub);font-size:13px;font-weight:650}
.cg-text-button{display:flex;align-items:center;gap:5px;background:var(--cg-soft);color:var(--cg-accent);padding:11px 13px;border-radius:14px;font-weight:750;min-height:44px;white-space:nowrap}
.cg-primary,.cg-secondary{width:100%;display:flex;align-items:center;justify-content:center;gap:10px;min-height:54px;padding:12px 16px;font-weight:750!important;line-height:1.2;border-radius:16px}
.cg-primary{background:var(--cg-accent);color:var(--cg-accent-ink);box-shadow:0 5px 13px #146b5124}
.cg-primary:active{filter:brightness(.9);transform:scale(.99)}
.cg-secondary{background:var(--cg-card);color:var(--cg-ink);box-shadow:inset 0 0 0 1px var(--cg-line)}
.cg-secondary:active,.cg-list-action:active,.cg-record:active{background:var(--cg-soft)}
.cg-empty{display:flex;flex-direction:column;align-items:stretch;text-align:center;gap:12px;max-width:350px;margin:clamp(12px,6vh,54px) auto 0}
.cg-empty h1{margin-top:7px}
.cg-empty>p{color:var(--cg-sub);font-size:15px;line-height:1.6;margin:0 auto 12px;max-width:300px}
.cg-import-art{height:148px;width:172px;position:relative;margin:0 auto 5px}
.cg-art-file{position:absolute;display:grid;place-items:center;width:92px;height:116px;border-radius:19px}
.cg-art-file-back{top:14px;left:16px;transform:rotate(-13deg);background:#d5e7dd;color:#538a72;box-shadow:0 9px 16px #1e674921}
.cg-art-file-front{top:11px;right:14px;transform:rotate(10deg);background:#176b51;color:#dcf9e8;border:1px solid #308b6b;box-shadow:0 15px 28px #194d3750}
.cg-art-check{position:absolute;right:-8px;bottom:9px;display:grid;place-items:center;width:35px;height:35px;border-radius:50%;background:#c1f1d3;color:#155c46;box-shadow:0 4px 13px #1b3c3b22;border:3px solid #f5f8f6}
.cg-format-row{display:flex;justify-content:center;align-items:center;gap:6px;flex-wrap:wrap;padding:4px 0 0;color:var(--cg-sub);font-size:12px}
.cg-format-row>span:not(.cg-format-limit){background:var(--cg-card);border:1px solid var(--cg-line);padding:4px 8px;border-radius:6px;font-weight:700;letter-spacing:.15px}
.cg-format-limit{margin-left:3px}
.cg-privacy{display:flex;gap:7px;align-items:center;justify-content:center;color:var(--cg-sub);font-size:12px;line-height:1.5;text-align:center}
.cg-empty .cg-privacy{margin-top:14px}
.cg-card,.cg-file-card,.cg-metric,.cg-record-list,.cg-list-action{background:var(--cg-card);border:1px solid var(--cg-line);border-radius:18px;color:var(--cg-ink)}
.cg-file-card{display:flex;align-items:center;gap:12px;min-width:0;padding:13px 14px}
.cg-file-icon{width:46px;height:49px;border-radius:12px;background:var(--cg-soft);color:var(--cg-accent);font-size:12px;font-weight:800;display:grid;place-items:center;flex:none}
.cg-file-card>div{flex:1;min-width:0}
.cg-file-card strong,.cg-file-card small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cg-file-card strong{font-size:14px;font-weight:750;letter-spacing:-.2px}
.cg-file-card small{color:var(--cg-sub);font-size:12px;margin-top:4px}
.cg-file-check{color:var(--cg-good-ink);flex:none}
.cg-health{background:#174e3c;color:#fff;overflow:hidden;border-radius:22px;box-shadow:0 8px 17px #174e3c20}
.cg-health-top{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:21px}
.cg-health-label{font-size:13px;font-weight:650;color:#cde8d9}
.cg-health h2{font-size:44px;font-weight:750;letter-spacing:-2px;margin:4px 0 3px;white-space:nowrap;line-height:1.15}
.cg-health h2 span{font-size:23px;font-weight:550;letter-spacing:-.6px;color:#d2eee0}
.cg-health-top p:last-child{font-size:12px;color:#cfebdc;line-height:1.45}
.cg-health-footer{display:flex;align-items:center;gap:7px;padding:11px 18px;background:#ffffff0b;color:#ddf6e8;font-size:11px;border-top:1px solid #ffffff18}
.cg-ring{display:grid;place-items:center;width:84px;height:84px;border-radius:50%;flex:none}
.cg-ring span{display:grid;place-items:center;width:68px;height:68px;background:#174e3c;color:#b3f1ce;border-radius:50%}
.cg-section{display:flex;flex-direction:column;gap:10px}
.cg-section h2{font-size:17px;line-height:1.4;font-weight:750;letter-spacing:-.35px}
.cg-metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.cg-metric{position:relative;display:flex;flex-direction:column;align-items:flex-start;text-align:left;padding:14px;min-width:0;min-height:142px}
.cg-metric:active{box-shadow:inset 0 0 0 2px var(--cg-accent)}
.cg-metric-icon,.cg-soft-icon,.cg-row-icon{display:grid;place-items:center;flex:none;width:35px;height:35px;border-radius:12px}
.cg-amber{background:var(--cg-amber);color:var(--cg-missing)}
.cg-violet{background:var(--cg-violet);color:var(--cg-violet-ink)}
.cg-green{background:var(--cg-good);color:var(--cg-good-ink)}
.cg-soft-icon{background:var(--cg-soft);color:var(--cg-accent)}
.cg-metric-value{font-size:30px;font-weight:800;line-height:1.16;margin:8px 0 3px;letter-spacing:-1px;max-width:100%;overflow-wrap:anywhere}
.cg-metric strong{font-size:13px;font-weight:750;line-height:1.3}
.cg-metric small{font-size:11px;color:var(--cg-sub);margin-top:3px;line-height:1.3}
.cg-metric-arrow{position:absolute;top:21px;right:13px;color:var(--cg-sub);display:grid}
.cg-list-action{display:flex;width:100%;align-items:center;text-align:left;padding:13px;gap:12px;min-height:66px}
.cg-list-action>span:nth-child(2){flex:1;min-width:0}
.cg-list-action strong,.cg-list-action small{display:block}
.cg-list-action strong{font-size:14px;font-weight:750}
.cg-list-action small{color:var(--cg-sub);font-size:12px;margin-top:3px}
.cg-list-action>svg:last-child{color:var(--cg-sub)}
.cg-field-list{padding:0 13px}
.cg-field-button{display:block;width:100%;text-align:left;padding:13px 2px;background:transparent;color:var(--cg-ink)}
.cg-field-button+.cg-field-button{border-top:1px solid var(--cg-line)}
.cg-field-button>div:first-child{display:flex;align-items:center;justify-content:space-between;gap:15px;font-size:13px;font-weight:600;margin-bottom:8px}
.cg-field-button>div:first-child span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cg-field-button strong{color:var(--cg-missing);font-size:13px}
.cg-progress{height:5px;border-radius:8px;background:var(--cg-line);overflow:hidden}
.cg-progress span{display:block;height:100%;background:#dfa84e;border-radius:9px}
.cg-clear{padding:15px;display:flex;align-items:center;gap:10px;color:var(--cg-good-ink);font-size:13px}
.cg-search{display:flex;align-items:center;gap:10px;padding:0 13px;border:1px solid var(--cg-line);border-radius:14px;background:var(--cg-card);min-height:48px;color:var(--cg-sub)}
.cg-search input{flex:1;min-width:0;width:100%;background:transparent;border:0;outline:0!important;color:var(--cg-ink);padding:12px 0;font-size:16px}
.cg-search:focus-within{box-shadow:0 0 0 2px #61b696}
.cg-search input::placeholder{color:var(--cg-sub)}
.cg-segment{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3px;border-radius:14px;background:var(--cg-line);padding:4px}
.cg-segment button{min-width:0;padding:9px 3px;min-height:44px;border-radius:11px;background:transparent;color:var(--cg-sub);font-size:12px;font-weight:700;line-height:1.25}
.cg-segment button span{display:block;font-size:11px;margin-top:3px}
.cg-segment button[aria-pressed=true]{background:var(--cg-card);color:var(--cg-accent);box-shadow:0 1px 4px #17282412}
.cg-chip{display:flex;align-items:center;align-self:flex-start;min-height:40px;max-width:100%;padding:8px 12px;gap:8px;background:var(--cg-amber);color:var(--cg-missing);border-radius:12px;font-weight:650;font-size:13px!important}
.cg-chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cg-list-heading{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:5px;color:var(--cg-sub);font-size:12px;font-weight:600}
.cg-record-list{overflow:hidden}
.cg-record{display:flex;align-items:center;width:100%;text-align:left;background:var(--cg-card);padding:13px 12px;gap:10px;min-height:80px;color:var(--cg-ink)}
.cg-record+.cg-record{border-top:1px solid var(--cg-line)}
.cg-row-icon{width:38px;height:38px}
.cg-row-text{flex:1;min-width:0}
.cg-row-text>*{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cg-row-text small{font-size:11px;font-weight:600;color:var(--cg-sub)}
.cg-row-text strong{font-size:15px;font-weight:750;line-height:1.3;margin:3px 0}
.cg-row-text>span{font-size:11px;color:var(--cg-sub)}
.cg-row-end{display:flex;flex-direction:column;align-items:flex-end;gap:4px;color:var(--cg-sub);flex:none}
.cg-status{padding:4px 6px;border-radius:7px;font-size:10px;line-height:1.25;font-weight:750;white-space:nowrap}
.cg-row-end>svg{margin-top:0}
.cg-pagination{display:flex;align-items:center;justify-content:space-between;padding:3px 4px;color:var(--cg-sub);font-size:13px;font-weight:650}
.cg-pagination .cg-icon-button{background:var(--cg-card);border:1px solid var(--cg-line)}
.cg-no-results{padding:24px 16px;display:flex;flex-direction:column;align-items:center;text-align:center;gap:10px;color:var(--cg-sub)}
.cg-no-results h2{font-size:18px;color:var(--cg-ink)}
.cg-no-results p{font-size:13px}
.cg-no-results .cg-secondary{margin-top:6px}
.cg-export-summary{padding:22px 16px 16px;display:flex;flex-direction:column;align-items:center;text-align:center;gap:10px}
.cg-summary-icon{display:grid;place-items:center;width:59px;height:59px;border-radius:20px;background:var(--cg-soft);color:var(--cg-accent);margin-bottom:2px}
.cg-export-summary h2,.cg-about h2{font-size:20px;font-weight:800;letter-spacing:-.5px}
.cg-export-summary p,.cg-about p{font-size:13px;color:var(--cg-sub);line-height:1.5}
.cg-export-warning,.cg-export-clear{width:100%;display:flex;align-items:flex-start;gap:9px;border-radius:12px;text-align:left;padding:12px;font-size:12px;line-height:1.45;margin:6px 0}
.cg-export-warning{background:var(--cg-amber);color:var(--cg-missing)}
.cg-export-clear{background:var(--cg-good);color:var(--cg-good-ink)}
.cg-filename{overflow-wrap:anywhere;word-break:break-word;max-width:100%;font-size:11px!important}
.cg-actions{overflow:hidden}
.cg-actions .cg-list-action{border:0;border-radius:0}
.cg-actions .cg-list-action+.cg-list-action{border-top:1px solid var(--cg-line)}
.cg-about{display:flex;flex-direction:column;align-items:center;text-align:center;padding:23px;gap:12px}
.cg-large-logo{width:55px;height:55px;border-radius:18px}
.cg-about-detail{padding:18px}
.cg-about-detail h2{font-size:16px;font-weight:750;margin:0 0 7px}
.cg-about-detail p{font-size:14px;line-height:1.6;color:var(--cg-sub);margin:0 0 18px}
.cg-about-detail p:last-child{margin-bottom:0}
.cg-error{display:flex;align-items:flex-start;gap:8px;border-radius:14px;background:#fff0e9;color:#913b26;padding:13px;font-size:13px;margin-bottom:14px;line-height:1.45}
.cg-error>span{flex:1;overflow-wrap:anywhere;white-space:pre-line}
.cg-error button{display:grid;place-items:center;background:transparent;color:inherit;padding:0;min-width:28px;min-height:28px}
.dark .cg-error{background:#432b24;color:#ffc5ae}
.cg-toast{position:absolute;z-index:5;bottom:17px;left:50%;transform:translateX(-50%);display:flex;gap:8px;align-items:center;justify-content:center;background:#183e31;color:#fff;padding:12px 15px;max-width:calc(100% - 28px);width:max-content;font-weight:650;font-size:13px;border-radius:14px;box-shadow:0 6px 14px #14291d25}
.cg-editor-viewport{position:fixed;inset:0 auto auto 0;z-index:1000;max-width:none;width:100%;height:100dvh;min-height:0;margin:0;border:0;border-radius:0;background:transparent;box-shadow:none;overflow:hidden}
.cg-sheet-layer{position:absolute;inset:0;z-index:9;background:#12231fc2;display:flex;align-items:flex-end;justify-content:center}
.cg-sheet{display:flex;flex-direction:column;background:var(--cg-card);color:var(--cg-ink);width:100%;max-width:520px;max-height:94%;min-height:0;border-radius:25px 25px 0 0;outline:none;overflow:hidden;box-shadow:0 -18px 60px #0b1c1a33}
.cg-sheet-grip{height:4px;width:39px;border-radius:4px;background:var(--cg-line);margin:10px auto 3px;flex:none}
.cg-sheet-head{padding:10px 17px 13px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex:none;border-bottom:1px solid var(--cg-line)}
.cg-sheet-head h2{font-size:22px;font-weight:800;letter-spacing:-.6px}
.cg-sheet-head p{color:var(--cg-sub);font-size:13px;margin-top:3px}
.cg-sheet-body{padding:16px 17px;flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:16px}
.cg-edit-field{display:block;flex:none}
.cg-edit-field>span{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;line-height:1.3;color:var(--cg-ink);font-size:13px;font-weight:700;margin-bottom:7px;overflow-wrap:anywhere}
.cg-edit-field small{font-size:11px;font-weight:750;color:var(--cg-missing)}
.cg-edit-field input,.cg-edit-field textarea{display:block;width:100%;min-width:0;font-size:16px;line-height:1.4;padding:13px 12px;min-height:47px;background:var(--cg-bg);border-radius:12px;border:1px solid var(--cg-line);color:var(--cg-ink)}
.cg-edit-missing input,.cg-edit-missing textarea{background:var(--cg-amber);border-color:#d9ad64;color:var(--cg-ink)}
.cg-edit-field input::placeholder,.cg-edit-field textarea::placeholder{color:var(--cg-sub)}
.cg-sheet-footer{padding:13px 17px max(16px,env(safe-area-inset-bottom,0px));background:var(--cg-card);border-top:1px solid var(--cg-line);flex:none}
.cg-edit-field textarea{resize:vertical;min-height:92px;max-height:180px;white-space:pre-wrap}
.cg-editor-compact .cg-sheet{height:100%;max-height:100%;border-radius:16px 16px 0 0}
.cg-editor-compact .cg-sheet-grip{display:none}
.cg-editor-compact .cg-sheet-head{padding:6px 14px}
.cg-editor-compact .cg-sheet-head h2{font-size:18px;line-height:1.22}
.cg-editor-compact .cg-sheet-head p{font-size:12px;margin-top:2px}
.cg-editor-compact .cg-sheet-body{padding:10px 14px;gap:12px}
.cg-editor-compact .cg-sheet-footer{padding:8px 14px}
.cg-editor-compact .cg-sheet-footer .cg-primary{min-height:44px;padding:9px 12px}
.cg-editor-compact .cg-edit-field textarea{max-height:112px}
 
.cg-files-heading{display:flex;align-items:center;justify-content:space-between;gap:10px}
.cg-files-heading>span{font-size:12px;font-weight:650;color:var(--cg-sub)}
.cg-file-list{max-height:246px;overflow:auto;overscroll-behavior:contain}
.cg-file-list-row{display:flex;align-items:center;gap:3px;min-width:0;padding:3px 6px 3px 5px}
.cg-file-list-row+.cg-file-list-row{border-top:1px solid var(--cg-line)}
.cg-file-list-row.cg-file-active{background:var(--cg-soft)}
.cg-file-select{display:flex;align-items:center;gap:10px;min-width:0;flex:1;text-align:left;color:var(--cg-ink);background:transparent;padding:9px 7px;min-height:66px}
.cg-file-select .cg-file-icon{width:42px;height:43px}
.cg-file-select>svg{color:var(--cg-accent)}
.cg-file-text{flex:1;min-width:0}
.cg-file-text strong,.cg-file-text small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cg-file-text strong{font-size:13px;font-weight:750}.cg-file-text small{color:var(--cg-sub);font-size:11px;margin-top:4px}
.cg-remove-file{display:grid;place-items:center;background:transparent;color:var(--cg-sub);width:44px;height:44px;flex:none;border-radius:12px}
.cg-remove-file:active,.cg-file-select:active{background:var(--cg-line)}
.cg-file-picker{display:flex;flex-direction:column;gap:5px;border:1px solid var(--cg-line);background:var(--cg-card);border-radius:16px;padding:9px 12px;min-width:0}
.cg-file-picker-label{color:var(--cg-sub);font-size:11px;font-weight:700}
.cg-file-picker select{display:block;width:100%;min-width:0;max-width:100%;min-height:40px;background:var(--cg-bg);color:var(--cg-ink);border:1px solid var(--cg-line);border-radius:9px;padding:6px 9px;font-size:16px;text-overflow:ellipsis}
.cg-batch-export{display:flex;flex-direction:column;gap:12px;padding:16px}
.cg-batch-export h2{font-weight:750;font-size:17px;letter-spacing:-.3px}.cg-batch-export p{color:var(--cg-sub);font-size:13px;margin-top:3px}

@media(max-width:560px){.cg-app{border:0;border-radius:0;box-shadow:none;max-width:none}.cg-host{padding:0}.cg-main{padding:18px 15px 23px}}
@media(max-width:345px){.cg-main{padding-left:11px;padding-right:11px}.cg-metric{padding:12px}.cg-health-top{padding:17px}.cg-ring{width:70px;height:70px}.cg-ring span{width:55px;height:55px}.cg-health h2{font-size:39px}.cg-record{gap:7px;padding:12px 9px}}
@media(prefers-reduced-motion:reduce){.cg-primary:active{transform:none}}
`;
