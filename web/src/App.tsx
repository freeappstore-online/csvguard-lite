
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type ReactNode,
} from "react";

import Papa from "papaparse";

import { initApp } from "@freeappstore/sdk";

import {
  type NavItem,
  Shell,
} from "@freeappstore/sdk/ui";

// ========================================================
// CSVGUARD — APP WORKSPACE
// Single app brand, multiple files, validation,
// pagination, editing and quality reports.
// ========================================================

export const fas = initApp({
  appId: "csvguard-lite",
});

const NAV: NavItem[] = [
  {
    label: "Home",
    href: "/",
    title: "CSVGuard — Workspace",
  },
  {
    label: "About",
    href: "/about",
    title: "About CSVGuard",
  },
];

const MAX_FILE_SIZE = 20 * 1024 * 1024;
const MAX_OPEN_FILES = 5;

const PUBLIC_URL =
  "https://csvguard-lite.freeappstore.online/";

type FileFormat = "csv" | "json" | "xml";

type JsonValue =
  | string
  | number
  | boolean
  | null;

type JsonRecord =
  Record<string, JsonValue>;

type FieldType =
  | "text"
  | "integer"
  | "decimal"
  | "date"
  | "email"
  | "boolean";

type TypeChoice = "auto" | FieldType;

type IssueType =
  | "Missing"
  | "Invalid"
  | "Duplicate";

type Screen =
  | "overview"
  | "files"
  | "editor"
  | "issues"
  | "reports";

type RowFilter =
  | "all"
  | "missing"
  | "invalid"
  | "duplicates";

type IconName =
  | "overview"
  | "files"
  | "editor"
  | "issues"
  | "reports"
  | "plus"
  | "upload"
  | "download"
  | "trash"
  | "share"
  | "check"
  | "search"
  | "arrow";

type ParsedFile = {
  headers: string[];
  rows: string[][];
  csvDelimiter?: string;
  jsonRecords?: JsonRecord[];
  xmlSource?: string;
};

type DataFile = ParsedFile & {
  id: string;
  name: string;
  format: FileFormat;
  size: number;
  originalRows: string[][];
  overrides: Record<string, TypeChoice>;
  editedCount: number;
};

type Issue = {
  rowNumber: number;
  column: string;
  value: string;
  type: IssueType;
  explanation: string;
};

type Analysis = {
  issues: Issue[];
  invalidCells: Map<string, string>;
  missingRows: Set<number>;
  invalidRows: Set<number>;
  duplicateRows: Set<number>;

  missingCount: number;
  invalidCount: number;
  extraCopies: number;

  completeness: number;
  validity: number;
  uniqueness: number;
  score: number;
};

type IndexedRow = {
  row: string[];
  rowIndex: number;
};

const FIELD_TYPES: FieldType[] = [
  "text",
  "integer",
  "decimal",
  "date",
  "email",
  "boolean",
];

const SIDEBAR_ITEMS: {
  id: Screen;
  label: string;
  icon: IconName;
  description: string;
}[] = [
  {
    id: "overview",
    label: "Overview",
    icon: "overview",
    description: "Dataset health and statistics",
  },
  {
    id: "files",
    label: "My Files",
    icon: "files",
    description: "Manage uploaded datasets",
  },
  {
    id: "editor",
    label: "Data Editor",
    icon: "editor",
    description: "Inspect, validate and edit",
  },
  {
    id: "issues",
    label: "Data Issues",
    icon: "issues",
    description: "Review detected problems",
  },
  {
    id: "reports",
    label: "Reports",
    icon: "reports",
    description: "Download quality reports",
  },
];

// ========================================================
// DESIGN SYSTEM
// ========================================================

const CSS = {
  panel:
    "rounded-2xl border border-[#29374B] bg-[#182335] shadow-sm shadow-black/10",

  inner:
    "rounded-xl border border-[#29374B] bg-[#101827]",

  input:
    "rounded-lg border border-[#35445B] bg-[#101827] px-3 py-2.5 text-sm text-slate-100 outline-none placeholder:text-slate-500 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20",

  primary:
    "inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-40",

  secondary:
    "inline-flex items-center justify-center gap-2 rounded-lg border border-[#35445B] bg-[#202D40] px-4 py-2.5 text-sm font-semibold text-slate-200 transition-colors hover:bg-[#2B3A50] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-40",
};

const isMissing = (value: string) =>
  value.trim() === "";

const cellKey = (row: number, column: number) =>
  `${row}:${column}`;

const fileStem = (name: string) =>
  name.replace(/\.[^.]+$/, "");

function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(2)} MB`
    : `${(bytes / 1024).toFixed(1)} KB`;
}

// ========================================================
// CONSISTENT SVG ICONS
// ========================================================

function Icon({
  name,
  size = 18,
}: {
  name: IconName;
  size?: number;
}) {
  const paths: Record<IconName, ReactNode> = {
    overview: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
      </>
    ),

    files: (
      <>
        <path d="M6 3h9l5 5v13H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" />
        <path d="M15 3v5h5" />
        <path d="M8 13h8M8 17h8" />
      </>
    ),

    editor: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M3 10h18M9 10v10M15 10v10" />
      </>
    ),

    issues: (
      <>
        <path d="M10.3 3.6 2.6 17a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 3.6a2 2 0 0 0-3.4 0Z" />
        <path d="M12 9v4" />
        <path d="M12 17h.01" />
      </>
    ),

    reports: (
      <>
        <path d="M5 3h10l4 4v14H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" />
        <path d="M15 3v5h4" />
        <path d="M8 16v-3M12 16V10M16 16v-5" />
      </>
    ),

    plus: <path d="M12 5v14M5 12h14" />,

    upload: (
      <>
        <path d="M12 16V4M7 9l5-5 5 5" />
        <path d="M4 16v4h16v-4" />
      </>
    ),

    download: (
      <>
        <path d="M12 4v12M7 11l5 5 5-5" />
        <path d="M4 18v3h16v-3" />
      </>
    ),

    trash: (
      <>
        <path d="M4 7h16M9 7V4h6v3" />
        <path d="M6 7l1 14h10l1-14" />
        <path d="M10 11v6M14 11v6" />
      </>
    ),

    share: (
      <>
        <path d="M12 15V3M7 8l5-5 5 5" />
        <path d="M5 13v7h14v-7" />
      </>
    ),

    check: (
      <path d="M5 12l4 4L19 6" />
    ),

    search: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="m16 16 5 5" />
      </>
    ),

    arrow: (
      <>
        <path d="M5 12h14" />
        <path d="m13 6 6 6-6 6" />
      </>
    ),
  };

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

// ========================================================
// CSV PARSER
// ========================================================

function parseCSV(text: string): ParsedFile {
  const source = text.replace(/^\uFEFF/, "");
  // Inspect the header so punctuation in data fields cannot select the delimiter.
  const headerWidth = (delimiter: string) =>
    Papa.parse<string[]>(source, { delimiter, preview: 1, skipEmptyLines: "greedy" }).data[0]?.length ?? 0;
  const delimiter = headerWidth(";") > headerWidth(",") ? ";" : ",";
  const result = Papa.parse<string[]>(source, { delimiter, skipEmptyLines: true });

  if (result.errors.length) {
    throw new Error(
      `CSV parsing error: ${result.errors[0].message}`
    );
  }

  const records = result.data.filter(row => row.length > 1 || !isMissing(row[0]));
  if (records.length < 2) {
    throw new Error(
      "CSV requires column headers and at least one row."
    );
  }

  const headers = records[0].map(
    (value, index) =>
      value.trim() || `Column ${index + 1}`
  );

  if (new Set(headers).size !== headers.length) {
    throw new Error(
      "CSV column headers must be unique."
    );
  }

  const rows = records.slice(1);

  if (
    rows.some(
      row => row.length !== headers.length
    )
  ) {
    throw new Error(
      "Some CSV records contain an incorrect number of columns."
    );
  }

  return { headers, rows, csvDelimiter: delimiter };
}

// ========================================================
// JSON PARSER
// ========================================================

function isFlatRecord(
  value: unknown
): value is JsonRecord {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.values(value).every(
      field =>
        field === null ||
        typeof field === "string" ||
        typeof field === "boolean" ||
        (
          typeof field === "number" &&
          Number.isFinite(field)
        )
    )
  );
}

function parseJSON(text: string): ParsedFile {
  const parsed: unknown = JSON.parse(
    text.replace(/^\uFEFF/, "")
  );

  if (
    !Array.isArray(parsed) ||
    !parsed.length ||
    !parsed.every(isFlatRecord)
  ) {
    throw new Error(
      "JSON must contain a non-empty array of flat objects."
    );
  }

  const records = parsed as JsonRecord[];

  const headers = [
    ...new Set(
      records.flatMap(
        record => Object.keys(record)
      )
    ),
  ];

  if (!headers.length) {
    throw new Error(
      "JSON records do not contain any fields."
    );
  }

  const rows = records.map(
    record =>
      headers.map(header => {
        const value = record[header];

        return value == null
          ? ""
          : String(value);
      })
  );

  return {
    headers,
    rows,
    jsonRecords: records,
  };
}

// ========================================================
// XML PARSER
// ========================================================

function readXML(text: string): Document {
  const cleaned = text
    .replace(/^\uFEFF/, "")
    .trimStart()
    .replace(
      /^(?:<\?xml\s+[^?]*\?>\s*)+/i,
      ""
    );

  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(cleaned)) {
    throw new Error(
      "XML DTDs and entities are not supported."
    );
  }

  const document = new DOMParser().parseFromString(
    cleaned,
    "application/xml"
  );

  if (
    Array.from(
      document.getElementsByTagName("*")
    ).some(
      element => element.localName === "parsererror"
    )
  ) {
    throw new Error("Invalid XML document.");
  }

  return document;
}

function parseXML(text: string): ParsedFile {
  const xml = readXML(text);
  const root = xml.documentElement;
  const records = Array.from(root.children);

  if (!records.length) {
    throw new Error(
      "XML requires repeating record elements."
    );
  }

  if (
    root.namespaceURI ||
    records.some(record => record.namespaceURI)
  ) {
    throw new Error(
      "XML namespaces are not supported."
    );
  }

  if (
    records.some(
      record =>
        record.tagName !== records[0].tagName
    )
  ) {
    throw new Error(
      "Every XML record must use the same tag."
    );
  }

  const headers: string[] = [];

  for (const record of records) {
    const seen = new Set<string>();

    if (
      Array.from(record.childNodes).some(
        node =>
          node.nodeType === 3 &&
          Boolean(node.textContent?.trim())
      )
    ) {
      throw new Error(
        "Mixed-content XML records are not supported."
      );
    }

    for (
      const field of Array.from(record.children)
    ) {
      if (
        field.children.length ||
        field.namespaceURI
      ) {
        throw new Error(
          "Only flat XML records are supported."
        );
      }

      if (seen.has(field.tagName)) {
        throw new Error(
          `Repeated XML field: ${field.tagName}`
        );
      }

      seen.add(field.tagName);

      if (!headers.includes(field.tagName)) {
        headers.push(field.tagName);
      }
    }
  }

  if (!headers.length) {
    throw new Error(
      "XML records have no fields."
    );
  }

  const rows = records.map(
    record =>
      headers.map(
        header =>
          Array.from(record.children).find(
            field => field.tagName === header
          )?.textContent ?? ""
      )
  );

  return {
    headers,
    rows,
    xmlSource: text,
  };
}

// ========================================================
// XML EXPORT
// ========================================================

function exportXML(file: DataFile): string {
  if (!file.xmlSource) {
    throw new Error(
      "Original XML content is unavailable."
    );
  }

  const xml = readXML(file.xmlSource);

  const records = Array.from(
    xml.documentElement.children
  );

  file.rows.forEach((row, rowIndex) => {
    file.headers.forEach(
      (header, columnIndex) => {
        if (
          row[columnIndex] ===
          file.originalRows[rowIndex][columnIndex]
        ) {
          return;
        }

        const record = records[rowIndex];

        let field = Array.from(
          record.children
        ).find(
          element => element.tagName === header
        );

        if (!field) {
          field = xml.createElement(header);
          record.appendChild(field);
        }

        field.textContent = row[columnIndex];
      }
    );
  });

  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    new XMLSerializer().serializeToString(
      xml.documentElement
    )
  );
}

// ========================================================
// DOWNLOAD HELPERS
// ========================================================

function downloadText(
  content: string,
  filename: string,
  mime: string
): void {
  const blob = new Blob(
    [content],
    { type: mime }
  );

  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");

  link.href = url;
  link.download = filename;

  document.body.appendChild(link);
  link.click();
  link.remove();

  window.setTimeout(
    () => URL.revokeObjectURL(url),
    1000
  );
}

// ========================================================
// VALIDATION RULES
// ========================================================

const INTEGER_RE = /^[+-]?\d+$/;

const DECIMAL_RE =
  /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

const EMAIL_RE =
  /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function validDate(value: string): boolean {
  const text = value.trim();

  const iso =
    /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);

  const au =
    /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);

  if (!iso && !au) {
    return false;
  }

  const year = Number(
    iso ? iso[1] : au![3]
  );

  const month = Number(
    iso ? iso[2] : au![2]
  );

  const day = Number(
    iso ? iso[3] : au![1]
  );

  if (
    year < 100 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return false;
  }

  const date = new Date(
    Date.UTC(year, month - 1, day)
  );

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function invalidReason(
  value: string,
  type: FieldType
): string | null {
  const text = value.trim();

  if (!text || type === "text") {
    return null;
  }

  switch (type) {
    case "integer":
      return INTEGER_RE.test(text)
        ? null
        : "Expected a whole number.";

    case "decimal":
      return DECIMAL_RE.test(text)
        ? null
        : "Expected a numeric value.";

    case "email":
      return EMAIL_RE.test(text)
        ? null
        : "Expected a valid email address.";

    case "date":
      return validDate(text)
        ? null
        : "Expected YYYY-MM-DD or DD/MM/YYYY.";

    case "boolean":
      return /^(true|false|yes|no|1|0)$/i.test(
        text
      )
        ? null
        : "Expected true/false, yes/no or 1/0.";
  }
}

// ========================================================
// AUTOMATIC TYPE DETECTION
// ========================================================

function inferType(
  header: string,
  rows: string[][],
  column: number
): FieldType {
  const name = header.toLowerCase().trim();

  if (
    /(^|[_\s-])(id|code|phone|mobile|postcode|zip)([_\s-]|$)/.test(
      name
    )
  ) {
    return "text";
  }

  if (/email|e-mail/.test(name)) {
    return "email";
  }

  if (
    /date|birthday|\bdob\b|timestamp/.test(
      name
    )
  ) {
    return "date";
  }

  if (
    /^(is_|has_|can_)/.test(name) ||
    /(^|[_\s-])(active|enabled|verified)([_\s-]|$)/.test(
      name
    )
  ) {
    return "boolean";
  }

  if (
    /(^|[_\s-])(age|count|quantity|qty|units|year)([_\s-]|$)/.test(
      name
    )
  ) {
    return "integer";
  }

  if (
    /(^|[_\s-])(price|amount|salary|cost|total|rate|balance|weight)([_\s-]|$)/.test(
      name
    )
  ) {
    return "decimal";
  }

  const samples: string[] = [];

  for (const row of rows) {
    if (!isMissing(row[column])) {
      samples.push(row[column]);
    }

    if (samples.length >= 200) {
      break;
    }
  }

  if (samples.length < 2) {
    return "text";
  }

  const ratio = (type: FieldType) =>
    samples.filter(
      value =>
        invalidReason(value, type) === null
    ).length / samples.length;

  if (ratio("email") >= 0.75) {
    return "email";
  }

  if (ratio("date") >= 0.75) {
    return "date";
  }

  const hasBooleanWords = samples.some(
    value =>
      /^(true|false|yes|no)$/i.test(value)
  );

  if (
    hasBooleanWords &&
    ratio("boolean") >= 0.75
  ) {
    return "boolean";
  }

  if (ratio("integer") >= 0.75) {
    return "integer";
  }

  if (ratio("decimal") >= 0.75) {
    return "decimal";
  }

  return "text";
}

// ========================================================
// QUALITY ANALYSIS
// ========================================================

function analyse(
  file: DataFile | null,
  types: FieldType[]
): Analysis {
  const issues: Issue[] = [];

  const invalidCells =
    new Map<string, string>();

  const missingRows = new Set<number>();
  const invalidRows = new Set<number>();
  const duplicateRows = new Set<number>();

  if (!file) {
    return {
      issues,
      invalidCells,
      missingRows,
      invalidRows,
      duplicateRows,

      missingCount: 0,
      invalidCount: 0,
      extraCopies: 0,

      completeness: 0,
      validity: 0,
      uniqueness: 0,
      score: 0,
    };
  }

  let missingCount = 0;
  let invalidCount = 0;
  let extraCopies = 0;

  const groups =
    new Map<string, number[]>();

  file.rows.forEach((row, rowIndex) => {
    const signature = JSON.stringify(row);

    const matching =
      groups.get(signature) ?? [];

    matching.push(rowIndex);

    groups.set(signature, matching);

    row.forEach((value, columnIndex) => {
      const column =
        file.headers[columnIndex];

      if (isMissing(value)) {
        missingCount++;
        missingRows.add(rowIndex);

        issues.push({
          rowNumber: rowIndex + 1,
          column,
          value,
          type: "Missing",
          explanation:
            "This cell is empty or contains only spaces.",
        });

        return;
      }

      const reason = invalidReason(
        value,
        types[columnIndex]
      );

      if (reason) {
        invalidCount++;
        invalidRows.add(rowIndex);

        invalidCells.set(
          cellKey(rowIndex, columnIndex),
          reason
        );

        issues.push({
          rowNumber: rowIndex + 1,
          column,
          value,
          type: "Invalid",
          explanation: reason,
        });
      }
    });
  });

  for (const matching of groups.values()) {
    if (matching.length < 2) {
      continue;
    }

    extraCopies += matching.length - 1;

    matching.forEach(rowIndex => {
      duplicateRows.add(rowIndex);

      const other =
        matching[0] === rowIndex
          ? matching[1]
          : matching[0];

      issues.push({
        rowNumber: rowIndex + 1,
        column: "Entire row",
        value: JSON.stringify(
          file.rows[rowIndex]
        ),
        type: "Duplicate",
        explanation:
          `All fields match row ${other + 1}.`,
      });
    });
  }

  issues.sort(
    (a, b) =>
      a.rowNumber - b.rowNumber ||
      a.type.localeCompare(b.type)
  );

  const totalCells =
    file.rows.length *
    file.headers.length;

  const filled =
    totalCells - missingCount;

  const completeness = totalCells
    ? (filled / totalCells) * 100
    : 0;

  const validity = filled
    ? ((filled - invalidCount) / filled) * 100
    : 0;

  const uniqueness = file.rows.length
    ? (
        (file.rows.length - extraCopies) /
        file.rows.length
      ) * 100
    : 0;

  const score = Math.round(
    completeness * 0.4 +
    validity * 0.4 +
    uniqueness * 0.2
  );

  return {
    issues,
    invalidCells,
    missingRows,
    invalidRows,
    duplicateRows,

    missingCount,
    invalidCount,
    extraCopies,

    completeness,
    validity,
    uniqueness,
    score,
  };
}

// ========================================================
// EXPORT CORRECTED DATASET
// ========================================================

function editedJsonValue(original: JsonValue | undefined, value: string): JsonValue {
  const text = value.trim();
  if (typeof original === "number" && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) {
    const number = Number(text);
    if (Number.isFinite(number)) return number;
  }
  if (typeof original === "boolean") {
    if (/^(true|yes|1)$/i.test(text)) return true;
    if (/^(false|no|0)$/i.test(text)) return false;
  }
  return value;
}

function exportCorrected(file: DataFile): void {
  if (file.format === "csv") {
    const csv = Papa.unparse(
      [
        file.headers,
        ...file.rows,
      ],
      {
        delimiter: file.csvDelimiter ?? ",",
        escapeFormulae: true,
      }
    );

    downloadText(
      "\uFEFF" + csv,
      `${fileStem(file.name)}_corrected.csv`,
      "text/csv;charset=utf-8"
    );

    return;
  }

  if (file.format === "json") {
    const records = (
      file.jsonRecords ?? []
    ).map((original, rowIndex) => {
      const copy: JsonRecord = {
        ...original,
      };

      file.headers.forEach(
        (header, columnIndex) => {
          if (
            file.rows[rowIndex][columnIndex] !==
            file.originalRows[rowIndex][columnIndex]
          ) {
            copy[header] = editedJsonValue(original[header], file.rows[rowIndex][columnIndex]);
          }
        }
      );

      return copy;
    });

    downloadText(
      JSON.stringify(records, null, 2),
      `${fileStem(file.name)}_corrected.json`,
      "application/json;charset=utf-8"
    );

    return;
  }

  downloadText(
    exportXML(file),
    `${fileStem(file.name)}_corrected.xml`,
    "application/xml;charset=utf-8"
  );
}

// ========================================================
// QUALITY REPORT EXPORTS
// ========================================================

function createReport(
  file: DataFile,
  result: Analysis,
  types: FieldType[],
  inferred: FieldType[]
) {
  return {
    application: "CSVGuard",
    generatedAt: new Date().toISOString(),

    fileName: file.name,
    format: file.format,

    scoringWeights: {
      completeness: 0.4,
      validity: 0.4,
      uniqueness: 0.2,
    },

    summary: {
      records: file.rows.length,
      columns: file.headers.length,

      missingCells: result.missingCount,
      invalidCells: result.invalidCount,
      duplicateRows: result.duplicateRows.size,
      extraDuplicateCopies: result.extraCopies,

      editedCells: file.editedCount,

      qualityScore: result.score,
      completeness: result.completeness,
      validity: result.validity,
      uniqueness: result.uniqueness,
    },

    validationRules: file.headers.map(
      (column, index) => ({
        column,
        inferredType: inferred[index],
        selectedType:
          file.overrides[column] ?? "auto",
        effectiveType: types[index],
      })
    ),

    issues: result.issues,
  };
}

function exportIssuesCSV(
  file: DataFile,
  result: Analysis
) {
  const csv = Papa.unparse(
    [
      [
        "Row Number",
        "Column",
        "Current Value",
        "Issue Type",
        "Explanation",
      ],
      ...result.issues.map(issue => [
        String(issue.rowNumber),
        issue.column,
        issue.value,
        issue.type,
        issue.explanation,
      ]),
    ],
    {
      escapeFormulae: true,
    }
  );

  downloadText(
    "\uFEFF" + csv,
    `${fileStem(file.name)}_quality_issues.csv`,
    "text/csv;charset=utf-8"
  );
}

function exportMissingCSV(
  file: DataFile,
  result: Analysis
) {
  const rows = result.issues
    .filter(issue => issue.type === "Missing")
    .map(issue => [
      String(issue.rowNumber),
      issue.column,
      ...file.rows[issue.rowNumber - 1],
    ]);

  const csv = Papa.unparse(
    [
      [
        "Row Number",
        "Missing Column",
        ...file.headers,
      ],
      ...rows,
    ],
    {
      escapeFormulae: true,
    }
  );

  downloadText(
    "\uFEFF" + csv,
    `${fileStem(file.name)}_missing_values.csv`,
    "text/csv;charset=utf-8"
  );
}

// ========================================================
// PRINTABLE PDF SUMMARY
// ========================================================

function printReport(
  file: DataFile,
  result: Analysis,
  types: FieldType[]
): void {
  const popup = window.open(
    "",
    "_blank"
  );

  if (!popup) {
    throw new Error(
      "Please allow pop-ups to print the PDF report."
    );
  }

  const doc = popup.document;

  doc.open();

  doc.write(
    '<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>'
  );

  doc.close();

  doc.title =
    `CSVGuard Quality Report - ${file.name}`;

  const style = doc.createElement("style");

  style.textContent = `
    @page {
      size: A4;
      margin: 16mm;
    }

    body {
      font-family: Arial, sans-serif;
      color: #0f172a;
      font-size: 12px;
    }

    h1 {
      font-size: 25px;
      margin-bottom: 5px;
    }

    h2 {
      font-size: 16px;
      margin-top: 25px;
    }

    p {
      line-height: 1.6;
    }

    .muted {
      color: #64748b;
    }

    .score {
      color: #047857;
      font-weight: bold;
      font-size: 34px;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 10px;
    }

    th, td {
      border: 1px solid #cbd5e1;
      padding: 7px;
      text-align: left;
      word-break: break-word;
    }

    th {
      background: #e2e8f0;
    }
  `;

  doc.head.appendChild(style);

  const add = (
    parent: HTMLElement,
    tag: string,
    value: string,
    className?: string
  ) => {
    const element = doc.createElement(tag);

    element.textContent = value;

    if (className) {
      element.className = className;
    }

    parent.appendChild(element);

    return element;
  };

  add(
    doc.body,
    "h1",
    "CSVGuard — Quality Report"
  );

  add(
    doc.body,
    "p",
    `${file.name} · ${file.format.toUpperCase()} · ${new Date().toLocaleString()}`,
    "muted"
  );

  add(
    doc.body,
    "p",
    `${result.score}/100`,
    "score"
  );

  add(
    doc.body,
    "h2",
    "Dataset summary"
  );

  const summary = doc.createElement("table");

  doc.body.appendChild(summary);

  const metrics = [
    ["Records", String(file.rows.length)],
    ["Columns", String(file.headers.length)],
    ["Missing cells", String(result.missingCount)],
    ["Invalid cells", String(result.invalidCount)],
    ["Duplicate rows", String(result.duplicateRows.size)],
    ["Edited cells", String(file.editedCount)],
    ["Completeness", `${result.completeness.toFixed(1)}%`],
    ["Validity", `${result.validity.toFixed(1)}%`],
    ["Uniqueness", `${result.uniqueness.toFixed(1)}%`],
  ];

  metrics.forEach(([label, value]) => {
    const row = doc.createElement("tr");

    summary.appendChild(row);

    add(row, "td", label);
    add(row, "td", value);
  });

  add(
    doc.body,
    "h2",
    "Validation rules"
  );

  add(
    doc.body,
    "p",
    file.headers.map(
      (header, index) =>
        `${header}: ${types[index]}`
    ).join(" · ")
  );

  add(
    doc.body,
    "h2",
    "Detected issues — sample"
  );

  const table = doc.createElement("table");

  doc.body.appendChild(table);

  const head = doc.createElement("tr");

  table.appendChild(head);

  [
    "Row",
    "Column",
    "Issue",
    "Explanation",
  ].forEach(
    heading => add(head, "th", heading)
  );

  result.issues.slice(0, 75).forEach(issue => {
    const row = doc.createElement("tr");

    table.appendChild(row);

    [
      String(issue.rowNumber),
      issue.column,
      issue.type,
      issue.explanation,
    ].forEach(
      value => add(row, "td", value)
    );
  });

  add(
    doc.body,
    "p",
    "The PDF contains a summary and up to 75 sample issues. Download the CSV or JSON quality report for the complete issue list. Score weights: 40% completeness, 40% validity and 20% uniqueness.",
    "muted"
  );

  popup.setTimeout(() => {
    popup.focus();
    popup.print();
  }, 400);
}

// ========================================================
// FREEAPPSTORE SHELL
// ========================================================

export default function App() {
  const [path, setPath] = useState(
    () => window.location.pathname
  );

  useEffect(() => {
    const onBack = () =>
      setPath(window.location.pathname);

    window.addEventListener(
      "popstate",
      onBack
    );

    return () =>
      window.removeEventListener(
        "popstate",
        onBack
      );
  }, []);

  const navigate = (href: string) => {
    window.history.pushState(
      null,
      "",
      href
    );

    setPath(window.location.pathname);
  };

  return (
    <Shell
      app={fas}
      appName="CSVGuard"
      nav={NAV}
      onNavigate={navigate}
    >
      <div className="min-h-screen bg-[#0F1726] text-slate-100">
        {path === "/about" ? (
          <About />
        ) : (
          <Workspace />
        )}
      </div>
    </Shell>
  );
}

// ========================================================
// MAIN WORKSPACE
// ========================================================

function Workspace() {
  const [files, setFiles] =
    useState<DataFile[]>([]);

  const [activeId, setActiveId] =
    useState<string | null>(null);

  const [screen, setScreen] =
    useState<Screen>("overview");

  const [error, setError] =
    useState("");

  const [notice, setNotice] =
    useState("");

  const [loading, setLoading] =
    useState(false);

  const [dragging, setDragging] =
    useState(false);

  const [filter, setFilter] =
    useState<RowFilter>("all");

  const [search, setSearch] =
    useState("");

  const [page, setPage] =
    useState(1);

  const [pageSize, setPageSize] =
    useState(50);

  const [issueFilter, setIssueFilter] =
    useState<IssueType | "All">("All");

  const [issuePage, setIssuePage] =
    useState(1);

  const [focusedRow, setFocusedRow] =
    useState<number | null>(null);

  const uploadInput =
    useRef<HTMLInputElement>(null);

  const uploadLock =
    useRef(false);

  const nextId =
    useRef(0);

  const active = files.find(
    file => file.id === activeId
  ) ?? null;

  // ====================================================
  // AUTOMATIC AND MANUAL COLUMN TYPES
  // ====================================================

  const inferred = useMemo(
    () =>
      active
        ? active.headers.map(
            (header, index) =>
              inferType(
                header,
                active.originalRows,
                index
              )
          )
        : [],

    [
      active?.headers,
      active?.originalRows,
    ]
  );

  const types = useMemo(
    () =>
      active
        ? active.headers.map(
            (header, index) => {
              const selected =
                active.overrides[header] ??
                "auto";

              return selected === "auto"
                ? inferred[index]
                : selected;
            }
          )
        : [],

    [
      active?.headers,
      active?.overrides,
      inferred,
    ]
  );

  // ====================================================
  // FULL DATASET ANALYSIS
  // ====================================================

  const result = useMemo(
    () => analyse(active, types),
    [active, types]
  );

  // ====================================================
  // FILE SWITCHING
  // ====================================================

  const selectFile = (id: string | null) => {
    setActiveId(id);

    setFilter("all");
    setSearch("");
    setPage(1);
    setFocusedRow(null);

    setIssueFilter("All");
    setIssuePage(1);

    setError("");
  };

  const openScreen = (next: Screen) => {
    setScreen(next);
    setNotice("");
  };

  // ====================================================
  // MULTIPLE-FILE UPLOAD
  // ====================================================

  const uploadFiles = async (
    incoming: File[]
  ) => {
    if (
      uploadLock.current ||
      !incoming.length
    ) {
      return;
    }

    uploadLock.current = true;

    setLoading(true);
    setError("");
    setNotice("");

    const available =
      MAX_OPEN_FILES - files.length;

    const failures: string[] = [];
    const accepted: DataFile[] = [];

    for (const candidate of incoming) {
      if (accepted.length >= available) {
        failures.push(`You can keep up to ${MAX_OPEN_FILES} files open. Remove some files to add more.`);
        break;
      }

      const extension = candidate.name
        .split(".")
        .pop()
        ?.toLowerCase();

      if (
        extension !== "csv" &&
        extension !== "json" &&
        extension !== "xml"
      ) {
        failures.push(
          `${candidate.name}: unsupported format.`
        );

        continue;
      }

      if (candidate.size === 0) {
        failures.push(`${candidate.name}: file is empty.`);
        continue;
      }

      if (candidate.size > MAX_FILE_SIZE) {
        failures.push(
          `${candidate.name}: file must be 20 MB or smaller.`
        );

        continue;
      }

      try {
        // Allow the loading state to render.
        await new Promise<void>(
          resolve =>
            window.setTimeout(
              resolve,
              0
            )
        );

        const text = await candidate.text();

        const parsed =
          extension === "csv"
            ? parseCSV(text)
            : extension === "json"
              ? parseJSON(text)
              : parseXML(text);

        accepted.push({
          ...parsed,

          id:
            `dataset-${Date.now()}-${++nextId.current}`,

          name: candidate.name,
          format: extension,
          size: candidate.size,

          originalRows: parsed.rows,
          overrides: {},
          editedCount: 0,
        });
      } catch (cause: unknown) {
        const message =
          cause instanceof Error
            ? cause.message
            : "Unable to read file.";

        failures.push(
          `${candidate.name}: ${message}`
        );
      }
    }

    if (accepted.length) {
      setFiles(
        previous => [
          ...previous,
          ...accepted,
        ]
      );

      selectFile(accepted[0].id);
      setScreen("editor");

      setNotice(
        `${accepted.length} file(s) added successfully.`
      );
    }

    setError(
      failures.join("\n")
    );

    setLoading(false);
    uploadLock.current = false;
  };

  const onChooseFiles = (
    event: ChangeEvent<HTMLInputElement>
  ) => {
    const selected = Array.from(
      event.currentTarget.files ?? []
    );

    event.currentTarget.value = "";

    void uploadFiles(selected);
  };

  const onDrop = (
    event: DragEvent<HTMLDivElement>
  ) => {
    event.preventDefault();
    setDragging(false);

    void uploadFiles(
      Array.from(event.dataTransfer.files)
    );
  };

  // ====================================================
  // REMOVE FILE
  // ====================================================

  const removeFile = (id: string) => {
    const remaining = files.filter(
      file => file.id !== id
    );

    setFiles(remaining);

    if (activeId === id) {
      selectFile(
        remaining[0]?.id ?? null
      );
    }

    if (!remaining.length) {
      setScreen("files");
    }
  };

  // ====================================================
  // EDIT CELL
  // ====================================================

  const updateCell = useCallback(
    (
      rowIndex: number,
      columnIndex: number,
      value: string
    ) => {
      setFiles(previous =>
        previous.map(file => {
          if (file.id !== activeId) {
            return file;
          }

          const oldValue =
            file.rows[rowIndex][columnIndex];

          if (oldValue === value) {
            return file;
          }

          const original =
            file.originalRows[rowIndex][columnIndex];

          const rows = [...file.rows];

          rows[rowIndex] = [
            ...rows[rowIndex],
          ];

          rows[rowIndex][columnIndex] =
            value;

          const editedCount =
            file.editedCount +
            Number(value !== original) -
            Number(oldValue !== original);

          return {
            ...file,
            rows,
            editedCount,
          };
        })
      );
    },
    [activeId]
  );

  const resetEdits = () => {
    setFiles(previous =>
      previous.map(file =>
        file.id === activeId
          ? {
              ...file,
              rows: file.originalRows,
              editedCount: 0,
            }
          : file
      )
    );

    setFocusedRow(null);
  };

  const updateRule = (
    header: string,
    value: TypeChoice
  ) => {
    setFiles(previous =>
      previous.map(file =>
        file.id === activeId
          ? {
              ...file,
              overrides: {
                ...file.overrides,
                [header]: value,
              },
            }
          : file
      )
    );

    setPage(1);
    setIssuePage(1);
  };

  // ====================================================
  // DATASET SEARCH AND FILTER
  // ====================================================

  const visibleRows = useMemo<IndexedRow[]>(() => {
    if (!active) {
      return [];
    }

    const query = search
      .trim()
      .toLowerCase();

    const matches: IndexedRow[] = [];

    active.rows.forEach(
      (row, rowIndex) => {
        const matchesFilter =
          filter === "all" ||
          (
            filter === "missing" &&
            result.missingRows.has(rowIndex)
          ) ||
          (
            filter === "invalid" &&
            result.invalidRows.has(rowIndex)
          ) ||
          (
            filter === "duplicates" &&
            result.duplicateRows.has(rowIndex)
          );

        const matchesSearch =
          !query ||
          row.some(
            cell =>
              cell
                .toLowerCase()
                .includes(query)
          );

        if (
          (matchesFilter && matchesSearch) ||
          focusedRow === rowIndex
        ) {
          matches.push({
            row,
            rowIndex,
          });
        }
      }
    );

    return matches;
  }, [
    active,
    search,
    filter,
    result,
    focusedRow,
  ]);

  // ====================================================
  // EDITOR PAGINATION
  // ====================================================

  const totalPages = Math.max(
    1,
    Math.ceil(
      visibleRows.length / pageSize
    )
  );

  const currentPage = Math.min(
    Math.max(page, 1),
    totalPages
  );

  const start =
    (currentPage - 1) * pageSize;

  const paginatedRows = useMemo(() => {
    const current = visibleRows.slice(
      start,
      start + pageSize
    );

    // Preserve the focused row during editing.
    if (
      focusedRow !== null &&
      !current.some(
        item => item.rowIndex === focusedRow
      )
    ) {
      const editing = visibleRows.find(
        item => item.rowIndex === focusedRow
      );

      if (editing) {
        current.push(editing);
      }
    }

    return current;
  }, [
    visibleRows,
    start,
    pageSize,
    focusedRow,
  ]);

  // ====================================================
  // ISSUE FILTER AND PAGINATION
  // ====================================================

  const filteredIssues = useMemo(
    () =>
      result.issues.filter(
        issue =>
          issueFilter === "All" ||
          issue.type === issueFilter
      ),
    [
      result.issues,
      issueFilter,
    ]
  );

  const totalIssuePages = Math.max(
    1,
    Math.ceil(
      filteredIssues.length / 50
    )
  );

  const currentIssuePage = Math.min(
    issuePage,
    totalIssuePages
  );

  const paginatedIssues =
    filteredIssues.slice(
      (currentIssuePage - 1) * 50,
      currentIssuePage * 50
    );

  // ====================================================
  // COLUMN QUALITY STATISTICS
  // ====================================================

  const columnIssues = useMemo(() => {
    if (!active) {
      return [];
    }

    const stats = active.headers.map(
      header => ({
        header,
        missing: 0,
        invalid: 0,
      })
    );

    const indexByHeader = new Map(
      active.headers.map(
        (header, index) => [
          header,
          index,
        ] as const
      )
    );

    for (const issue of result.issues) {
      const index =
        indexByHeader.get(issue.column);

      if (index === undefined) {
        continue;
      }

      if (issue.type === "Missing") {
        stats[index].missing++;
      }

      if (issue.type === "Invalid") {
        stats[index].invalid++;
      }
    }

    return stats.sort(
      (a, b) =>
        (
          b.missing +
          b.invalid
        ) -
        (
          a.missing +
          a.invalid
        )
    );
  }, [
    active,
    result,
  ]);

  // ====================================================
  // SHARE LINK
  // ====================================================

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(
        PUBLIC_URL
      );

      setNotice(
        "Public application link copied."
      );
    } catch {
      setError(
        `Unable to copy automatically. Public URL: ${PUBLIC_URL}`
      );
    }
  };

  // ====================================================
  // DOWNLOAD WRAPPER
  // ====================================================

  const runDownload = (
    action: () => void
  ) => {
    try {
      action();
      setError("");
    } catch (cause: unknown) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Export failed."
      );
    }
  };

  const currentSection =
    SIDEBAR_ITEMS.find(
      item => item.id === screen
    )!;

  // ====================================================
  // APPLICATION INTERFACE
  // ====================================================

  return (
    <div className="mx-auto flex min-h-[calc(100vh-64px)] w-full max-w-[1700px] flex-col lg:flex-row">

      <input
        ref={uploadInput}
        type="file"
        accept=".csv,.json,.xml"
        multiple
        onChange={onChooseFiles}
        aria-label="Upload datasets"
        className="sr-only"
      />

      {/* SIDEBAR — NO DUPLICATE APP NAME */}

      <aside className="hidden w-[224px] shrink-0 border-r border-[#263347] bg-[#101827] lg:flex lg:flex-col">

        <div className="px-5 pb-4 pt-7">
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-slate-500">
            Workspace
          </p>

          <p className="mt-2 text-xs leading-5 text-slate-400">
            Data quality and cleaning tools
          </p>
        </div>

        <nav
          aria-label="Workspace navigation"
          className="space-y-1 px-3"
        >
          {SIDEBAR_ITEMS.map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() =>
                openScreen(item.id)
              }
              aria-current={
                screen === item.id
                  ? "page"
                  : undefined
              }
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left text-sm font-medium transition-colors ${
                screen === item.id
                  ? "bg-emerald-500/15 text-emerald-300"
                  : "text-slate-400 hover:bg-slate-800 hover:text-white"
              }`}
            >
              <Icon name={item.icon} />

              <span>{item.label}</span>

              {item.id === "files" && (
                <span className="ml-auto rounded-md bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
                  {files.length}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="mt-auto p-4">
          <div className="rounded-xl border border-[#29374B] bg-[#182335] p-4">

            <p className="text-sm font-semibold text-white">
              Session files
            </p>

            <p className="mt-1 text-xs text-slate-400">
              {files.length} of {MAX_OPEN_FILES} open
            </p>

            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-700">

              <div
                className="h-full rounded-full bg-emerald-500"
                style={{
                  width:
                    `${
                      files.length /
                      MAX_OPEN_FILES *
                      100
                    }%`,
                }}
              />
            </div>

            <p className="mt-3 text-[11px] leading-5 text-slate-500">
              Data is processed locally in this browser session.
            </p>
          </div>
        </div>
      </aside>

      {/* MAIN APP AREA */}

      <div className="min-w-0 flex-1">

        {/* APPLICATION TOOLBAR */}

        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#263347] bg-[#141E2D] px-4 py-4 sm:px-6">

          <div className="min-w-0">

            <p className="text-lg font-bold text-white">
              {currentSection.label}
            </p>

            <p className="mt-0.5 truncate text-xs text-slate-400">
              {active
                ? active.name
                : currentSection.description}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">

            <button
              type="button"
              onClick={() =>
                void copyLink()
              }
              className={CSS.secondary}
              title="Copy public application link"
            >
              <Icon name="share" size={16} />

              <span className="hidden sm:inline">
                Share
              </span>
            </button>

            <button
              type="button"
              disabled={
                loading ||
                files.length >= MAX_OPEN_FILES
              }
              onClick={() =>
                uploadInput.current?.click()
              }
              className={CSS.primary}
            >
              <Icon name="plus" size={16} />

              {loading
                ? "Processing..."
                : "Add files"}
            </button>
          </div>
        </header>

        {/* MOBILE NAVIGATION */}

        <nav
          aria-label="Mobile workspace navigation"
          className="flex flex-wrap gap-2 border-b border-[#263347] bg-[#101827] px-3 py-2 lg:hidden"
        >
          {SIDEBAR_ITEMS.map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() =>
                openScreen(item.id)
              }
              className={`inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold ${
                screen === item.id
                  ? "bg-emerald-600 text-white"
                  : "bg-slate-800 text-slate-300"
              }`}
            >
              <Icon name={item.icon} size={15} />

              {item.label}
            </button>
          ))}
        </nav>

        {/* WORKSPACE BODY */}

        <main className="space-y-5 p-4 sm:p-6">

          {/* FEEDBACK */}

          {error && (
            <div
              role="alert"
              className="whitespace-pre-wrap rounded-xl border border-rose-800 bg-rose-950/40 p-4 text-sm text-rose-200"
            >
              {error}
            </div>
          )}

          {notice && !error && (
            <div
              role="status"
              className="rounded-xl border border-emerald-900 bg-emerald-950/30 px-4 py-3 text-sm text-emerald-300"
            >
              {notice}
            </div>
          )}

          {/* OPEN FILE TABS */}

          {active && screen !== "files" && (
            <div className="flex items-center gap-2 overflow-x-auto rounded-xl border border-[#29374B] bg-[#182335] p-2">

              <span className="shrink-0 px-2 text-xs font-semibold text-slate-400">
                Files
              </span>

              {files.map(file => (
                <button
                  key={file.id}
                  type="button"
                  onClick={() =>
                    selectFile(file.id)
                  }
                  title={file.name}
                  className={`max-w-56 shrink-0 truncate rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                    file.id === activeId
                      ? "bg-emerald-600 text-white"
                      : "bg-[#202D40] text-slate-300 hover:bg-[#2B3A50]"
                  }`}
                >
                  {file.name}
                </button>
              ))}
            </div>
          )}

          {/* ==========================================
              OVERVIEW
          ========================================== */}

          {screen === "overview" && (
            <section className="space-y-5">

              <SectionHeading
                eyebrow="Workspace overview"
                title={
                  active
                    ? "Dataset health"
                    : "Start your data cleaning workspace"
                }
                description={
                  active
                    ? "Monitor quality and take action on the selected dataset."
                    : "Open one or more files to begin analysis."
                }
              />

              {active ? (
                <>
                  <Metrics
                    file={active}
                    result={result}
                  />

                  <div className="grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(280px,1fr)]">

                    <div className={`${CSS.panel} p-5`}>

                      <div className="flex items-start justify-between gap-3">

                        <div>
                          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                            Quality score
                          </p>

                          <p className="mt-2 text-4xl font-extrabold text-white">
                            {result.score}
                            <span className="ml-1 text-lg font-medium text-slate-500">
                              /100
                            </span>
                          </p>
                        </div>

                        <span className="rounded-lg border border-emerald-800 bg-emerald-950/40 px-3 py-1.5 text-xs font-semibold text-emerald-300">
                          Live analysis
                        </span>
                      </div>

                      <div className="mt-6 space-y-5">

                        <ProgressBar
                          label="Completeness"
                          value={result.completeness}
                          weight="40%"
                        />

                        <ProgressBar
                          label="Validity"
                          value={result.validity}
                          weight="40%"
                        />

                        <ProgressBar
                          label="Uniqueness"
                          value={result.uniqueness}
                          weight="20%"
                        />
                      </div>
                    </div>

                    <div className={`${CSS.panel} p-5`}>

                      <p className="text-base font-semibold text-white">
                        Quick actions
                      </p>

                      <p className="mt-1 text-sm text-slate-400">
                        Continue working on your data.
                      </p>

                      <div className="mt-5 grid gap-2">

                        <button
                          type="button"
                          className={CSS.primary}
                          onClick={() =>
                            setScreen("editor")
                          }
                        >
                          Open data editor
                          <Icon name="arrow" size={16} />
                        </button>

                        <button
                          type="button"
                          className={CSS.secondary}
                          onClick={() =>
                            setScreen("issues")
                          }
                        >
                          Review issues
                        </button>

                        <button
                          type="button"
                          className={CSS.secondary}
                          onClick={() =>
                            setScreen("reports")
                          }
                        >
                          Generate reports
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className={`${CSS.panel} p-5`}>

                    <SectionHeading
                      eyebrow="Field insights"
                      title="Columns needing attention"
                      description="Fields with the highest number of missing or invalid cells."
                    />

                    <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">

                      {columnIssues
                        .filter(
                          item =>
                            item.missing +
                            item.invalid > 0
                        )
                        .slice(0, 6)
                        .map(item => (
                          <div
                            key={item.header}
                            className={`${CSS.inner} p-4`}
                          >
                            <p
                              className="truncate text-sm font-semibold text-white"
                              title={item.header}
                            >
                              {item.header}
                            </p>

                            <p className="mt-2 text-xs text-slate-400">
                              <span className="text-amber-300">
                                {item.missing} missing
                              </span>

                              {" · "}

                              <span className="text-rose-300">
                                {item.invalid} invalid
                              </span>
                            </p>
                          </div>
                        ))}

                      {!columnIssues.some(
                        item =>
                          item.missing +
                          item.invalid > 0
                      ) && (
                        <p className="text-sm text-emerald-300">
                          No missing or invalid cells detected.
                        </p>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <EmptyWorkspace
                  onUpload={() =>
                    uploadInput.current?.click()
                  }
                />
              )}
            </section>
          )}

          {/* ==========================================
              MY FILES
          ========================================== */}

          {screen === "files" && (
            <section className="space-y-5">

              <SectionHeading
                eyebrow="File management"
                title="My datasets"
                description="Open multiple files and switch between them without losing edits."
              />

              <div
                onDragOver={event => {
                  event.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={event => {
                  event.preventDefault();

                  if (
                    !event.currentTarget.contains(
                      event.relatedTarget as Node | null
                    )
                  ) {
                    setDragging(false);
                  }
                }}
                onDrop={onDrop}
                className={`rounded-2xl border-2 border-dashed p-8 text-center transition-colors ${
                  dragging
                    ? "border-emerald-400 bg-emerald-950/30"
                    : "border-[#35445B] bg-[#182335]"
                }`}
              >
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-950 text-emerald-300">
                  <Icon name="upload" size={28} />
                </div>

                <p className="mt-4 text-lg font-semibold text-white">
                  Drag and drop your files
                </p>

                <p className="mt-2 text-sm text-slate-400">
                  CSV, JSON and XML · Up to 20 MB per file
                </p>

                <p className="mt-1 text-xs text-slate-500">
                  Maximum {MAX_OPEN_FILES} files open at once
                </p>

                <button
                  type="button"
                  disabled={
                    loading ||
                    files.length >= MAX_OPEN_FILES
                  }
                  onClick={() =>
                    uploadInput.current?.click()
                  }
                  className={`${CSS.primary} mt-5`}
                >
                  <Icon name="plus" size={16} />
                  Select files
                </button>
              </div>

              <div className="flex items-center justify-between gap-3">

                <p className="text-sm font-semibold text-white">
                  Open datasets
                </p>

                <p className="text-xs text-slate-400">
                  {files.length}/{MAX_OPEN_FILES} files
                </p>
              </div>

              {files.length ? (
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">

                  {files.map(file => (
                    <div
                      key={file.id}
                      className={`${CSS.panel} p-5`}
                    >
                      <div className="flex items-start justify-between gap-3">

                        <span className="rounded-md border border-emerald-800 bg-emerald-950/40 px-2.5 py-1 text-xs font-bold text-emerald-300">
                          {file.format.toUpperCase()}
                        </span>

                        <button
                          type="button"
                          disabled={loading}
                          onClick={() =>
                            removeFile(file.id)
                          }
                          title={`Remove ${file.name}`}
                          aria-label={`Remove ${file.name}`}
                          className="rounded-lg p-2 text-slate-400 hover:bg-rose-950 hover:text-rose-300 disabled:opacity-40"
                        >
                          <Icon name="trash" size={16} />
                        </button>
                      </div>

                      <p className="mt-4 break-all text-sm font-bold text-white">
                        {file.name}
                      </p>

                      <p className="mt-2 text-xs leading-5 text-slate-400">
                        {file.rows.length.toLocaleString()} rows
                        {" · "}
                        {file.headers.length} columns
                      </p>

                      <p className="text-xs text-slate-500">
                        {formatSize(file.size)}
                        {" · "}
                        {file.editedCount} edited cells
                      </p>

                      <button
                        type="button"
                        onClick={() => {
                          selectFile(file.id);
                          setScreen("editor");
                        }}
                        className={`${CSS.secondary} mt-5 w-full`}
                      >
                        Open in editor
                        <Icon name="arrow" size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="py-4 text-center text-sm text-slate-400">
                  No files are open.
                </p>
              )}
            </section>
          )}

          {/* ==========================================
              DATA EDITOR
          ========================================== */}

          {screen === "editor" && (
            <section className="space-y-5">

              {!active ? (
                <EmptyWorkspace
                  onUpload={() =>
                    uploadInput.current?.click()
                  }
                />
              ) : (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-3">

                    <SectionHeading
                      eyebrow="Data editor"
                      title="Clean and validate records"
                      description="Edit cells, filter issues and navigate large datasets."
                    />

                    <div className="flex flex-wrap gap-2">

                      <button
                        type="button"
                        disabled={!active.editedCount}
                        onClick={resetEdits}
                        className={CSS.secondary}
                      >
                        Reset edits
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          runDownload(
                            () => exportCorrected(active)
                          )
                        }
                        className={CSS.primary}
                      >
                        <Icon name="download" size={16} />
                        Export data
                      </button>
                    </div>
                  </div>

                  <Metrics
                    file={active}
                    result={result}
                    compact
                  />

                  {/* COLLAPSIBLE RULES */}

                  <details className={`${CSS.panel} p-5`}>

                    <summary className="cursor-pointer text-sm font-semibold text-white">
                      Column validation rules
                      <span className="ml-2 text-xs font-normal text-slate-400">
                        — click to expand
                      </span>
                    </summary>

                    <p className="mt-3 text-xs leading-5 text-slate-400">
                      Automatically detected types can be changed manually.
                    </p>

                    <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">

                      {active.headers.map(
                        (header, index) => (
                          <label
                            key={header}
                            className={`${CSS.inner} p-3`}
                          >
                            <span
                              className="block truncate text-xs font-semibold text-white"
                              title={header}
                            >
                              {header}
                            </span>

                            <select
                              aria-label={`Data type for ${header}`}
                              value={
                                active.overrides[header] ??
                                "auto"
                              }
                              onChange={event =>
                                updateRule(
                                  header,
                                  event.target.value as TypeChoice
                                )
                              }
                              className={`${CSS.input} mt-2 w-full`}
                            >
                              <option value="auto">
                                Auto ({inferred[index]})
                              </option>

                              {FIELD_TYPES.map(
                                type => (
                                  <option
                                    key={type}
                                    value={type}
                                  >
                                    {type}
                                  </option>
                                )
                              )}
                            </select>
                          </label>
                        )
                      )}
                    </div>
                  </details>

                  {/* RECORD TABLE */}

                  <div className={`${CSS.panel} overflow-hidden`}>

                    <div className="space-y-4 p-5">

                      <div className="flex flex-wrap items-center justify-between gap-3">

                        <div>
                          <p className="text-base font-semibold text-white">
                            Records
                          </p>

                          <p className="mt-1 text-xs text-slate-400">
                            {visibleRows.length.toLocaleString()} matching records
                          </p>
                        </div>

                        <div className="flex w-full max-w-sm items-center gap-2 rounded-lg border border-[#35445B] bg-[#101827] px-3">

                          <span className="text-slate-500">
                            <Icon name="search" size={17} />
                          </span>

                          <input
                            type="search"
                            value={search}
                            onChange={event => {
                              setSearch(event.target.value);
                              setPage(1);
                            }}
                            placeholder="Search all columns"
                            aria-label="Search dataset"
                            className="w-full bg-transparent py-3 text-sm text-white outline-none placeholder:text-slate-500"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">

                        {(
                          [
                            "all",
                            "missing",
                            "invalid",
                            "duplicates",
                          ] as RowFilter[]
                        ).map(value => (
                          <button
                            key={value}
                            type="button"
                            onClick={() => {
                              setFilter(value);
                              setPage(1);
                              setFocusedRow(null);
                            }}
                            aria-pressed={filter === value}
                            className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                              filter === value
                                ? "border-emerald-600 bg-emerald-600 text-white"
                                : "border-[#35445B] bg-[#202D40] text-slate-300 hover:bg-[#2B3A50]"
                            }`}
                          >
                            {{ all: "All rows", missing: "Rows with missing cells", invalid: "Rows with invalid cells", duplicates: "Duplicate rows" }[value]}

                            {" ("}

                            {value === "all"
                              ? active.rows.length
                              : value === "missing"
                                ? result.missingRows.size
                                : value === "invalid"
                                  ? result.invalidRows.size
                                  : result.duplicateRows.size}

                            {")"}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div
                      className="max-h-[570px] overflow-auto border-t border-[#29374B]"
                      role="region"
                      aria-label="Editable data table"
                      tabIndex={0}
                    >
                      <table className="w-max min-w-full border-separate border-spacing-0 text-left text-sm">

                        <thead>
                          <tr>
                            <th className="sticky left-0 top-0 z-30 border-b border-r border-[#29374B] bg-[#202D40] px-3 py-3 text-slate-300">
                              #
                            </th>

                            <th className="sticky top-0 z-20 border-b border-r border-[#29374B] bg-[#202D40] px-3 py-3 text-slate-300">
                              Status
                            </th>

                            {active.headers.map(header => (
                              <th
                                key={header}
                                className="sticky top-0 z-20 min-w-44 border-b border-r border-[#29374B] bg-[#202D40] px-3 py-3 font-semibold text-slate-200"
                              >
                                {header}
                              </th>
                            ))}
                          </tr>
                        </thead>

                        <tbody>
                          {paginatedRows.map(
                            ({ row, rowIndex }) => (
                              <EditableRow
                                key={`${active.id}-${rowIndex}`}
                                row={row}
                                rowIndex={rowIndex}
                                headers={active.headers}
                                invalidCells={result.invalidCells}
                                duplicate={
                                  result.duplicateRows.has(
                                    rowIndex
                                  )
                                }
                                onEdit={updateCell}
                                onFocus={setFocusedRow}
                                onBlur={() =>
                                  setFocusedRow(null)
                                }
                              />
                            )
                          )}
                        </tbody>
                      </table>
                    </div>

                    {!visibleRows.length && (
                      <div className="p-8 text-center text-sm text-slate-400">
                        No matching records.
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#29374B] px-4 py-4">

                      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">

                        <label htmlFor="csvguard-page-size">
                          Rows per page
                        </label>

                        <select
                          id="csvguard-page-size"
                          value={pageSize}
                          onChange={event => {
                            setPageSize(
                              Number(event.target.value)
                            );
                            setPage(1);
                            setFocusedRow(null);
                          }}
                          className={CSS.input}
                        >
                          <option value={25}>25</option>
                          <option value={50}>50</option>
                          <option value={100}>100</option>
                        </select>

                        <span>
                          {visibleRows.length
                            ? start + 1
                            : 0}

                          {"–"}

                          {Math.min(
                            start + pageSize,
                            visibleRows.length
                          )}

                          {" of "}

                          {visibleRows.length.toLocaleString()}
                        </span>
                      </div>

                      <Pager
                        page={currentPage}
                        pages={totalPages}
                        onChange={value => {
                          setPage(value);
                          setFocusedRow(null);
                        }}
                      />
                    </div>
                  </div>
                </>
              )}
            </section>
          )}

          {/* ==========================================
              DATA ISSUES
          ========================================== */}

          {screen === "issues" && (
            <section className="space-y-5">

              {!active ? (
                <EmptyWorkspace
                  onUpload={() =>
                    uploadInput.current?.click()
                  }
                />
              ) : (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-3">

                    <SectionHeading
                      eyebrow="Data quality audit"
                      title="Detected data issues"
                      description="Review missing, invalid and duplicate records."
                    />

                    <button
                      type="button"
                      onClick={() =>
                        runDownload(
                          () =>
                            exportIssuesCSV(active, result)
                        )
                      }
                      className={CSS.secondary}
                    >
                      <Icon name="download" size={16} />
                      Export issues
                    </button>
                  </div>

                  <Metrics
                    file={active}
                    result={result}
                    compact
                  />

                  <div className={`${CSS.panel} overflow-hidden`}>

                    <div className="flex flex-wrap items-center justify-between gap-3 p-5">

                      <p className="text-sm font-semibold text-white">
                        {filteredIssues.length.toLocaleString()} issues
                      </p>

                      <select
                        aria-label="Filter issues"
                        value={issueFilter}
                        onChange={event => {
                          setIssueFilter(
                            event.target.value as
                              | IssueType
                              | "All"
                          );
                          setIssuePage(1);
                        }}
                        className={CSS.input}
                      >
                        <option value="All">
                          All issues
                        </option>

                        <option value="Missing">
                          Missing
                        </option>

                        <option value="Invalid">
                          Invalid
                        </option>

                        <option value="Duplicate">
                          Duplicate
                        </option>
                      </select>
                    </div>

                    <div
                      className="max-h-[550px] overflow-auto border-t border-[#29374B]"
                      role="region"
                      aria-label="Data quality issues"
                      tabIndex={0}
                    >
                      <table className="w-full min-w-[700px] text-left text-xs">

                        <thead className="sticky top-0 bg-[#202D40]">
                          <tr>
                            {[
                              "Row",
                              "Column",
                              "Current value",
                              "Issue",
                              "Explanation",
                            ].map(label => (
                              <th
                                key={label}
                                className="border-b border-[#29374B] px-4 py-3 text-slate-300"
                              >
                                {label}
                              </th>
                            ))}
                          </tr>
                        </thead>

                        <tbody>
                          {paginatedIssues.map(
                            (issue, index) => (
                              <tr
                                key={`${issue.rowNumber}-${issue.column}-${issue.type}-${index}`}
                                className="border-b border-[#29374B]/70"
                              >
                                <td className="px-4 py-3">
                                  {issue.rowNumber}
                                </td>

                                <td className="px-4 py-3">
                                  {issue.column}
                                </td>

                                <td
                                  title={issue.value}
                                  className="max-w-48 truncate px-4 py-3 text-slate-400"
                                >
                                  {issue.value || "(empty)"}
                                </td>

                                <td className="px-4 py-3">
                                  <IssuePill type={issue.type} />
                                </td>

                                <td className="px-4 py-3 text-slate-400">
                                  {issue.explanation}
                                </td>
                              </tr>
                            )
                          )}
                        </tbody>
                      </table>
                    </div>

                    {!filteredIssues.length && (
                      <p className="p-8 text-center text-sm text-emerald-300">
                        No issues found in this category.
                      </p>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#29374B] p-4">

                      <span className="text-xs text-slate-400">
                        50 issues per page
                      </span>

                      <Pager
                        page={currentIssuePage}
                        pages={totalIssuePages}
                        onChange={setIssuePage}
                      />
                    </div>
                  </div>
                </>
              )}
            </section>
          )}

          {/* ==========================================
              REPORTS
          ========================================== */}

          {screen === "reports" && (
            <section className="space-y-5">

              {!active ? (
                <EmptyWorkspace
                  onUpload={() =>
                    uploadInput.current?.click()
                  }
                />
              ) : (
                <>
                  <SectionHeading
                    eyebrow="Export centre"
                    title="Reports and downloads"
                    description="Generate complete quality reports or export corrected data."
                  />

                  <div className={`${CSS.panel} p-5`}>

                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Overall quality score
                    </p>

                    <p className="mt-2 text-4xl font-extrabold text-white">
                      {result.score}
                      <span className="ml-1 text-lg text-slate-500">
                        /100
                      </span>
                    </p>

                    <div className="mt-5 grid gap-4 md:grid-cols-3">

                      <ProgressBar
                        label="Completeness"
                        value={result.completeness}
                        weight="40%"
                      />

                      <ProgressBar
                        label="Validity"
                        value={result.validity}
                        weight="40%"
                      />

                      <ProgressBar
                        label="Uniqueness"
                        value={result.uniqueness}
                        weight="20%"
                      />
                    </div>
                  </div>

                  <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">

                    <ReportCard
                      title="PDF Quality Report"
                      description="Professional printable summary with statistics and sample issues."
                      action="Print / Save as PDF"
                      onClick={() =>
                        runDownload(
                          () =>
                            printReport(active, result, types)
                        )
                      }
                    />

                    <ReportCard
                      title="CSV Quality Report"
                      description="Every detected issue in an Excel-compatible CSV file."
                      action="Download CSV"
                      onClick={() =>
                        runDownload(
                          () =>
                            exportIssuesCSV(active, result)
                        )
                      }
                    />

                    <ReportCard
                      title="JSON Quality Report"
                      description="Full metrics, validation rules and issue details."
                      action="Download JSON"
                      onClick={() =>
                        runDownload(() =>
                          downloadText(
                            JSON.stringify(
                              createReport(
                                active,
                                result,
                                types,
                                inferred
                              ),
                              null,
                              2
                            ),
                            `${fileStem(active.name)}_quality_report.json`,
                            "application/json;charset=utf-8"
                          )
                        )
                      }
                    />

                    <ReportCard
                      title="Missing Values"
                      description="CSV report listing every missing cell and its source record."
                      action="Download missing CSV"
                      disabled={!result.missingCount}
                      onClick={() =>
                        runDownload(
                          () =>
                            exportMissingCSV(active, result)
                        )
                      }
                    />

                    <ReportCard
                      title="Corrected Dataset"
                      description={`Export all ${active.rows.length.toLocaleString()} records in the original ${active.format.toUpperCase()} format.`}
                      action={`Download ${active.format.toUpperCase()}`}
                      onClick={() =>
                        runDownload(
                          () =>
                            exportCorrected(active)
                        )
                      }
                    />
                  </div>

                  <p className="text-xs leading-6 text-slate-400">
                    PDF reports use your browser's Print dialog.
                    Select Save as PDF. CSV and JSON reports
                    include the complete issue list, whereas
                    the printable PDF contains up to 75 sample issues.
                  </p>
                </>
              )}
            </section>
          )}
        </main>
      </div>
    </div>
  );
}

// ========================================================
// REUSABLE UI
// ========================================================

function SectionHeading({
  eyebrow,
  title,
  description,
}: {
  eyebrow: string;
  title: string;
  description: string;
}) {
  return (
    <div>
      <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-emerald-400">
        {eyebrow}
      </p>

      <h2 className="mt-1 text-xl font-bold tracking-tight text-white sm:text-2xl">
        {title}
      </h2>

      <p className="mt-1 text-sm leading-6 text-slate-400">
        {description}
      </p>
    </div>
  );
}

function EmptyWorkspace({
  onUpload,
}: {
  onUpload: () => void;
}) {
  return (
    <div className={`${CSS.panel} mx-auto max-w-2xl px-6 py-14 text-center`}>

      <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-950 text-emerald-300">
        <Icon name="files" size={30} />
      </div>

      <h2 className="mt-5 text-xl font-bold text-white">
        Your workspace is ready
      </h2>

      <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-400">
        Upload CSV, JSON or XML files to begin
        analysing data. You can work with
        multiple datasets independently.
      </p>

      <button
        type="button"
        onClick={onUpload}
        className={`${CSS.primary} mt-6`}
      >
        <Icon name="plus" size={16} />
        Add your first file
      </button>
    </div>
  );
}

function Metrics({
  file,
  result,
  compact = false,
}: {
  file: DataFile;
  result: Analysis;
  compact?: boolean;
}) {
  const metrics = [
    {
      label: "Records",
      value: file.rows.length,
      color: "text-white",
    },
    {
      label: "Columns",
      value: file.headers.length,
      color: "text-slate-200",
    },
    {
      label: "Missing cells",
      value: result.missingCount,
      color: "text-amber-300",
    },
    {
      label: "Invalid cells",
      value: result.invalidCount,
      color: "text-rose-300",
    },
    {
      label: "Duplicate rows",
      value: result.duplicateRows.size,
      color: "text-violet-300",
    },
    {
      label: "Edited cells",
      value: file.editedCount,
      color: "text-emerald-300",
    },
  ];

  return (
    <div className={`grid grid-cols-2 gap-3 sm:grid-cols-3 ${
      compact
        ? "xl:grid-cols-6"
        : "xl:grid-cols-3"
    }`}>
      {metrics.map(metric => (
        <div
          key={metric.label}
          className={`${CSS.panel} p-4`}
        >
          <p className="text-xs font-medium text-slate-400">
            {metric.label}
          </p>

          <p className={`mt-2 text-2xl font-bold ${metric.color}`}>
            {metric.value.toLocaleString()}
          </p>
        </div>
      ))}
    </div>
  );
}

function ProgressBar({
  label,
  value,
  weight,
}: {
  label: string;
  value: number;
  weight: string;
}) {
  return (
    <div>
      <div className="flex justify-between gap-3 text-xs">

        <span className="font-semibold text-slate-300">
          {label}
          <span className="ml-1 font-normal text-slate-500">
            ({weight})
          </span>
        </span>

        <span className="font-bold text-white">
          {value.toFixed(1)}%
        </span>
      </div>

      <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-700">

        <div
          className="h-full rounded-full bg-emerald-500"
          style={{
            width:
              `${Math.min(
                100,
                Math.max(0, value)
              )}%`,
          }}
        />
      </div>
    </div>
  );
}

function IssuePill({
  type,
}: {
  type: IssueType;
}) {
  const style =
    type === "Missing"
      ? "bg-amber-950/60 text-amber-300"
      : type === "Invalid"
        ? "bg-rose-950/60 text-rose-300"
        : "bg-violet-950/60 text-violet-300";

  return (
    <span className={`inline-flex rounded-md px-2 py-1 text-[11px] font-semibold ${style}`}>
      {type}
    </span>
  );
}

function ReportCard({
  title,
  description,
  action,
  onClick,
  disabled = false,
}: {
  title: string;
  description: string;
  action: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <div className={`${CSS.panel} flex flex-col p-5`}>

      <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-950 text-emerald-300">
        <Icon name="reports" size={21} />
      </div>

      <p className="font-semibold text-white">
        {title}
      </p>

      <p className="mt-2 flex-1 text-sm leading-6 text-slate-400">
        {description}
      </p>

      <button
        type="button"
        disabled={disabled}
        onClick={onClick}
        className={`${CSS.secondary} mt-5`}
      >
        <Icon name="download" size={16} />
        {action}
      </button>
    </div>
  );
}

function Pager({
  page,
  pages,
  onChange,
}: {
  page: number;
  pages: number;
  onChange: (page: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1">

      <button
        type="button"
        disabled={page === 1}
        onClick={() => onChange(1)}
        className={CSS.secondary}
        aria-label="First page"
      >
        «
      </button>

      <button
        type="button"
        disabled={page === 1}
        onClick={() =>
          onChange(page - 1)
        }
        className={CSS.secondary}
        aria-label="Previous page"
      >
        ‹
      </button>

      <span className="whitespace-nowrap px-3 text-xs font-bold text-emerald-300">
        {page} / {pages}
      </span>

      <button
        type="button"
        disabled={page >= pages}
        onClick={() =>
          onChange(page + 1)
        }
        className={CSS.secondary}
        aria-label="Next page"
      >
        ›
      </button>

      <button
        type="button"
        disabled={page >= pages}
        onClick={() => onChange(pages)}
        className={CSS.secondary}
        aria-label="Last page"
      >
        »
      </button>
    </div>
  );
}

// ========================================================
// EDITABLE CELL — LOCAL DRAFT FOR PERFORMANCE
// ========================================================

function EditableCell({
  value,
  reason,
  empty,
  label,
  onCommit,
}: {
  value: string;
  reason?: string;
  empty: boolean;
  label: string;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] =
    useState(isMissing(value) ? "" : value);

  useEffect(
    () => setDraft(isMissing(value) ? "" : value),
    [value]
  );

  return (
    <div>
      <input
        type="text"
        value={draft}
        aria-label={label}
        aria-invalid={Boolean(reason)}
        title={reason ?? ""}
        placeholder={
          empty
            ? "Missing value"
            : ""
        }
        onChange={event =>
          setDraft(event.target.value)
        }
        onBlur={() => {
          const committed = isMissing(draft) ? "" : draft;
          setDraft(committed);
          if (committed !== (isMissing(value) ? "" : value)) {
            onCommit(committed);
          }
        }}
        onKeyDown={event => {
          if (event.key === "Enter") {
            event.currentTarget.blur();
          }
        }}
        className={`w-full min-w-40 rounded-lg bg-transparent px-3 py-2 text-sm outline-none focus:bg-[#101827] focus:ring-2 focus:ring-emerald-500 ${
          reason
            ? "text-rose-300"
            : "text-slate-100 placeholder:text-amber-400"
        }`}
      />

      {reason && (
        <p className="max-w-56 px-3 pb-2 text-xs leading-5 text-rose-300">
          {reason}
        </p>
      )}
    </div>
  );
}

// ========================================================
// EDITABLE ROW
// ========================================================

type EditableRowProps = {
  row: string[];
  rowIndex: number;
  headers: string[];
  invalidCells: Map<string, string>;
  duplicate: boolean;

  onEdit: (
    row: number,
    column: number,
    value: string
  ) => void;

  onFocus: (row: number) => void;
  onBlur: () => void;
};

const EditableRow = memo(
  function EditableRow({
    row,
    rowIndex,
    headers,
    invalidCells,
    duplicate,
    onEdit,
    onFocus,
    onBlur,
  }: EditableRowProps) {
    const hasMissing =
      row.some(isMissing);

    const hasInvalid =
      row.some(
        (_, column) =>
          invalidCells.has(
            cellKey(rowIndex, column)
          )
      );

    return (
      <tr
        onFocusCapture={() =>
          onFocus(rowIndex)
        }
        onBlurCapture={event => {
          if (
            !event.currentTarget.contains(
              event.relatedTarget as Node | null
            )
          ) {
            onBlur();
          }
        }}
      >
        <th
          scope="row"
          className="sticky left-0 z-10 border-b border-r border-[#29374B] bg-[#182335] px-3 py-2 text-xs text-slate-400"
        >
          {rowIndex + 1}
        </th>

        <td className="border-b border-r border-[#29374B] p-2">

          <div className="flex flex-wrap gap-1">

            {hasMissing && (
              <IssuePill type="Missing" />
            )}

            {hasInvalid && (
              <IssuePill type="Invalid" />
            )}

            {duplicate && (
              <IssuePill type="Duplicate" />
            )}

            {!hasMissing &&
              !hasInvalid &&
              !duplicate && (
                <span className="rounded-md bg-emerald-950/60 px-2 py-1 text-[11px] font-semibold text-emerald-300">
                  Clear
                </span>
              )}
          </div>
        </td>

        {row.map((value, column) => {
          const reason = invalidCells.get(
            cellKey(rowIndex, column)
          );

          return (
            <td
              key={column}
              className={`min-w-44 border-b border-r border-[#29374B] p-1 ${
                reason
                  ? "bg-rose-950/30"
                  : isMissing(value)
                    ? "bg-amber-950/25"
                    : duplicate
                      ? "bg-violet-950/20"
                      : "bg-[#182335]"
              }`}
            >
              <EditableCell
                value={value}
                reason={reason}
                empty={isMissing(value)}
                label={`Row ${rowIndex + 1}, ${headers[column]}`}
                onCommit={newValue =>
                  onEdit(
                    rowIndex,
                    column,
                    newValue
                  )
                }
              />
            </td>
          );
        })}
      </tr>
    );
  }
);

// ========================================================
// ABOUT PAGE
// ========================================================

function About() {
  return (
    <main className="mx-auto max-w-4xl space-y-5 px-5 py-10">

      <SectionHeading
        eyebrow="About this application"
        title="CSVGuard"
        description="A browser-based workspace for structured data cleaning and validation."
      />

      <div className={`${CSS.panel} space-y-4 p-6 text-sm leading-7 text-slate-300`}>

        <p>
          CSVGuard supports multiple CSV,
          flat JSON and flat XML files. Up to five
          datasets can be open, with a configured
          maximum of 20 MB per file.
        </p>

        <p>
          The application detects missing values,
          invalid cells and exact duplicate rows.
          It provides type inference, manual
          validation rules, an editable paginated
          table and detailed quality reports.
        </p>

        <p>
          Reports are available as CSV and JSON.
          A printable quality summary can be
          saved as PDF using the browser's
          Print dialog.
        </p>

        <p>
          Files are processed locally in the
          browser and are not uploaded to a
          backend by this application. Session
          data is lost when the page reloads.
          Large datasets can still require
          significant memory and processing time.
        </p>
      </div>
    </main>
  );
}
