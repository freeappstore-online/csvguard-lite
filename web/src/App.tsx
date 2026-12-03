
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import Papa from "papaparse";
import { initApp } from "@freeappstore/sdk";
import {
  type NavItem,
  PageHeader,
  Shell,
} from "@freeappstore/sdk/ui";

// ===================================
// CSVGUARD - WEEK 2 DEVELOPMENT
// ===================================

export const fas = initApp({
  appId: "csvguard-lite",
});

const NAV: NavItem[] = [
  {
    label: "Home",
    href: "/",
    title: "CSVGuard — Home",
  },
  {
    label: "About",
    href: "/about",
    title: "About CSVGuard",
  },
];

const MAX_FILE_SIZE = 3 * 1024 * 1024;

type FileFormat = "csv" | "json" | "xml";

type JsonValue = string | number | boolean | null;

type JsonRecord = Record<string, JsonValue>;

type ParsedData = {
  headers: string[];
  rows: string[][];
  jsonRecords?: JsonRecord[];
  xmlSource?: string;
};

type Dataset = ParsedData & {
  fileName: string;
  fileSize: number;
  format: FileFormat;
  originalRows: string[][];
};

const isMissing = (value: string): boolean => {
  return value.trim() === "";
};

// ===================================
// CSV PARSING
// ===================================

function parseCSV(text: string): ParsedData {
  const results = Papa.parse<string[]>(
    text.replace(/^\uFEFF/, ""),
    {
      delimiter: ",",
      skipEmptyLines: "greedy",
    }
  );

  if (results.errors.length > 0) {
    throw new Error(
      "CSV parsing failed: " +
        results.errors[0].message
    );
  }

  const data = results.data;

  if (data.length < 2) {
    throw new Error(
      "CSV must contain a header and at least one data row."
    );
  }

  const headers = data[0].map(
    (header, index) =>
      header.trim() || `Column ${index + 1}`
  );

  if (new Set(headers).size !== headers.length) {
    throw new Error(
      "CSV column headers must be unique."
    );
  }

  const rows = data.slice(1);

  if (
    rows.some(
      (row) => row.length !== headers.length
    )
  ) {
    throw new Error(
      "Some CSV rows have a different number of columns."
    );
  }

  return {
    headers,
    rows,
  };
}

// ===================================
// JSON PARSING
// ===================================

function isJsonRecord(
  value: unknown
): value is JsonRecord {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return false;
  }

  return Object.values(value).every(
    (field) =>
      field === null ||
      typeof field === "string" ||
      typeof field === "boolean" ||
      (typeof field === "number" &&
        Number.isFinite(field))
  );
}

function parseJSON(text: string): ParsedData {
  const parsed: unknown = JSON.parse(
    text.replace(/^\uFEFF/, "")
  );

  if (
    !Array.isArray(parsed) ||
    parsed.length === 0 ||
    !parsed.every(isJsonRecord)
  ) {
    throw new Error(
      "JSON must contain a non-empty array of flat objects."
    );
  }

  const records = parsed as JsonRecord[];

  const headers = Array.from(
    new Set(
      records.flatMap((record) =>
        Object.keys(record)
      )
    )
  );

  if (headers.length === 0) {
    throw new Error(
      "JSON records contain no fields."
    );
  }

  const rows = records.map((record) =>
    headers.map((header) => {
      const value = record[header];

      if (
        value === null ||
        value === undefined
      ) {
        return "";
      }

      return String(value);
    })
  );

  return {
    headers,
    rows,
    jsonRecords: records,
  };
}

// ===================================
// XML PARSING
// DUPLICATE DECLARATION FIX
// ===================================

function readXML(source: string): Document {
  let cleaned = source
    .replace(/^\uFEFF/, "")
    .trimStart();

  // Remove one or more XML declarations
  // from the beginning of the document.
  // This fixes previously exported files
  // with duplicate declarations.

  cleaned = cleaned.replace(
    /^(?:<\?xml\s+[^?]*\?>\s*)+/i,
    ""
  );

  // Reject unsupported DTD / entities.

  if (
    /<!(?:DOCTYPE|ENTITY)\b/i.test(cleaned)
  ) {
    throw new Error(
      "XML documents containing DTDs or entities are not supported."
    );
  }

  const xml = new DOMParser().parseFromString(
    cleaned,
    "application/xml"
  );

  const parserError = Array.from(
    xml.getElementsByTagName("*")
  ).find(
    (element) =>
      element.localName === "parsererror"
  );

  if (
    parserError ||
    !xml.documentElement
  ) {
    const details = parserError?.textContent
      ?.replace(/\s+/g, " ")
      .trim()
      .slice(0, 200);

    throw new Error(
      details
        ? "Invalid XML: " + details
        : "Invalid XML document."
    );
  }

  return xml;
}

function parseXML(text: string): ParsedData {
  const xml = readXML(text);

  const root = xml.documentElement;

  const records = Array.from(
    root.children
  );

  if (
    root.namespaceURI ||
    records.some(
      (record) => record.namespaceURI
    )
  ) {
    throw new Error(
      "XML namespaces are not supported."
    );
  }

  if (records.length === 0) {
    throw new Error(
      "XML must contain repeating records."
    );
  }

  const recordTag = records[0].tagName;

  if (
    records.some(
      (record) =>
        record.tagName !== recordTag
    )
  ) {
    throw new Error(
      "XML records must use the same element name."
    );
  }

  const headers: string[] = [];

  for (const record of records) {
    const seen = new Set<string>();

    for (const field of Array.from(
      record.children
    )) {
      if (
        field.children.length > 0 ||
        field.namespaceURI
      ) {
        throw new Error(
          "Only flat XML record fields are supported."
        );
      }

      if (seen.has(field.tagName)) {
        throw new Error(
          "Duplicate XML field: " +
            field.tagName
        );
      }

      seen.add(field.tagName);

      if (
        !headers.includes(
          field.tagName
        )
      ) {
        headers.push(field.tagName);
      }
    }
  }

  if (headers.length === 0) {
    throw new Error(
      "XML records contain no fields."
    );
  }

  const rows = records.map(
    (record) =>
      headers.map((header) => {
        const field = Array.from(
          record.children
        ).find(
          (child) =>
            child.tagName === header
        );

        return field?.textContent ?? "";
      })
  );

  return {
    headers,
    rows,
    xmlSource: text,
  };
}

// ===================================
// XML EXPORT
// FIX: ONLY ONE XML DECLARATION
// ===================================

function exportXML(
  dataset: Dataset
): string {
  if (!dataset.xmlSource) {
    throw new Error(
      "Original XML data is unavailable."
    );
  }

  const xml = readXML(
    dataset.xmlSource
  );

  const records = Array.from(
    xml.documentElement.children
  );

  dataset.rows.forEach(
    (row, rowIndex) => {
      dataset.headers.forEach(
        (header, colIndex) => {
          const originalValue =
            dataset.originalRows[rowIndex][
              colIndex
            ];

          const updatedValue =
            row[colIndex];

          if (
            updatedValue === originalValue
          ) {
            return;
          }

          const record =
            records[rowIndex];

          let field = Array.from(
            record.children
          ).find(
            (child) =>
              child.tagName === header
          );

          if (!field) {
            field =
              xml.createElement(header);

            record.appendChild(
              field
            );
          }

          field.textContent =
            updatedValue;
        }
      );
    }
  );

  // IMPORTANT:
  // Serialize documentElement only.
  // Never serialize the whole document
  // after adding another declaration.

  const xmlBody =
    new XMLSerializer().serializeToString(
      xml.documentElement
    );

  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    xmlBody
  );
}

// ===================================
// MAIN APP
// ===================================

export default function App() {
  const [path, setPath] = useState(
    () => window.location.pathname
  );

  useEffect(() => {
    const sync = () => {
      setPath(
        window.location.pathname
      );
    };

    window.addEventListener(
      "popstate",
      sync
    );

    return () => {
      window.removeEventListener(
        "popstate",
        sync
      );
    };
  }, []);

  const navigate = (
    href: string
  ) => {
    window.history.pushState(
      null,
      "",
      href
    );

    setPath(
      window.location.pathname
    );
  };

  return (
    <Shell
      app={fas}
      appName="CSVGuard"
      nav={NAV}
      onNavigate={navigate}
    >
      <div className="mx-auto w-full max-w-5xl p-4 sm:p-8">
        {path === "/about" ? (
          <About />
        ) : (
          <Home />
        )}
      </div>
    </Shell>
  );
}

// ===================================
// HOME PAGE
// ===================================

function Home() {
  const [
    dataset,
    setDataset,
  ] = useState<Dataset | null>(
    null
  );

  const [
    error,
    setError,
  ] = useState("");

  const [
    loading,
    setLoading,
  ] = useState(false);

  const fileLoadId = useRef(0);

  // ===================================
  // COUNT MISSING VALUES
  // ===================================

  const missingCount = useMemo(
    () =>
      dataset?.rows.reduce(
        (total, row) => {
          const count =
            row.filter(
              isMissing
            ).length;

          return total + count;
        },
        0
      ) ?? 0,
    [dataset]
  );

  // ===================================
  // COUNT EDITED CELLS
  // ===================================

  const editedCount = useMemo(
    () => {
      if (!dataset) {
        return 0;
      }

      return dataset.rows.reduce(
        (
          total,
          row,
          rowIndex
        ) => {
          const changed =
            row.filter(
              (
                cell,
                colIndex
              ) =>
                cell !==
                dataset.originalRows[
                  rowIndex
                ][colIndex]
            ).length;

          return total + changed;
        },
        0
      );
    },
    [dataset]
  );

  // ===================================
  // FILE UPLOAD
  // ===================================

  const handleFileChange = async (
    event: ChangeEvent<HTMLInputElement>
  ) => {
    const file =
      event.target.files?.[0];

    event.target.value = "";

    const requestId =
      ++fileLoadId.current;

    setDataset(null);
    setError("");
    setLoading(false);

    if (!file) {
      return;
    }

    const extension = file.name
      .split(".")
      .pop()
      ?.toLowerCase();

    if (
      extension !== "csv" &&
      extension !== "json" &&
      extension !== "xml"
    ) {
      setError(
        "Please select a valid CSV, JSON or XML file."
      );

      return;
    }

    if (
      file.size >
      MAX_FILE_SIZE
    ) {
      setError(
        "File must be 3 MB or smaller."
      );

      return;
    }

    if (file.size === 0) {
      setError(
        "The selected file is empty."
      );

      return;
    }

    setLoading(true);

    try {
      const text =
        await file.text();

      const format =
        extension as FileFormat;

      let parsed: ParsedData;

      if (format === "csv") {
        parsed = parseCSV(
          text
        );
      } else if (
        format === "json"
      ) {
        parsed = parseJSON(
          text
        );
      } else {
        parsed = parseXML(
          text
        );
      }

      if (
        requestId !==
        fileLoadId.current
      ) {
        return;
      }

      setDataset({
        ...parsed,
        fileName: file.name,
        fileSize: file.size,
        format,
        originalRows:
          parsed.rows.map(
            (row) => [...row]
          ),
      });
    } catch (
      cause: unknown
    ) {
      if (
        requestId !==
        fileLoadId.current
      ) {
        return;
      }

      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to read file."
      );
    } finally {
      if (
        requestId ===
        fileLoadId.current
      ) {
        setLoading(false);
      }
    }
  };

  // ===================================
  // EDIT TABLE CELLS
  // ===================================

  const updateCell = useCallback(
    (
      rowIndex: number,
      colIndex: number,
      value: string
    ) => {
      setDataset(
        (previous) => {
          if (!previous) {
            return previous;
          }

          const updatedRows =
            previous.rows.map(
              (row, index) => {
                if (
                  index !==
                  rowIndex
                ) {
                  return row;
                }

                return row.map(
                  (
                    cell,
                    column
                  ) =>
                    column ===
                    colIndex
                      ? value
                      : cell
                );
              }
            );

          return {
            ...previous,
            rows: updatedRows,
          };
        }
      );
    },
    []
  );

  // ===================================
  // RESET EDITS
  // ===================================

  const resetEdits = () => {
    setDataset(
      (previous) => {
        if (!previous) {
          return previous;
        }

        return {
          ...previous,
          rows:
            previous.originalRows.map(
              (row) => [
                ...row,
              ]
            ),
        };
      }
    );

    setError("");
  };

  // ===================================
  // DOWNLOAD CORRECTED DATA
  // ===================================

  const downloadFile = () => {
    if (!dataset) {
      return;
    }

    try {
      let content = "";
      let mime = "";

      // CSV EXPORT

      if (
        dataset.format === "csv"
      ) {
        content =
          Papa.unparse([
            dataset.headers,
            ...dataset.rows,
          ]);

        mime =
          "text/csv;charset=utf-8";
      }

      // JSON EXPORT

      else if (
        dataset.format === "json"
      ) {
        const records = (
          dataset.jsonRecords ??
          []
        ).map(
          (
            original,
            rowIndex
          ) => {
            const record: JsonRecord =
              {
                ...original,
              };

            dataset.headers.forEach(
              (
                header,
                colIndex
              ) => {
                const updatedValue =
                  dataset.rows[
                    rowIndex
                  ][colIndex];

                const originalValue =
                  dataset.originalRows[
                    rowIndex
                  ][colIndex];

                if (
                  updatedValue !==
                  originalValue
                ) {
                  record[header] =
                    updatedValue;
                }
              }
            );

            return record;
          }
        );

        content =
          JSON.stringify(
            records,
            null,
            2
          );

        mime =
          "application/json;charset=utf-8";
      }

      // XML EXPORT

      else {
        content =
          exportXML(dataset);

        mime =
          "application/xml;charset=utf-8";
      }

      // CREATE DOWNLOAD

      const blob = new Blob(
        [content],
        {
          type: mime,
        }
      );

      const url =
        URL.createObjectURL(
          blob
        );

      const link =
        document.createElement(
          "a"
        );

      link.href = url;

      link.download =
        dataset.fileName.replace(
          /\.[^.]+$/,
          ""
        ) +
        "_corrected." +
        dataset.format;

      document.body.appendChild(
        link
      );

      link.click();

      link.remove();

      window.setTimeout(
        () => {
          URL.revokeObjectURL(
            url
          );
        },
        1000
      );

      setError("");
    } catch (
      cause: unknown
    ) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to download corrected data."
      );
    }
  };

  // ===================================
  // USER INTERFACE
  // ===================================

  return (
    <div>
      <PageHeader
        title="CSVGuard — Data Quality Analyzer"
        description="Upload CSV, JSON or XML files, edit missing values and download corrected data."
      />

      {/* FILE UPLOAD */}

      <div className="mt-6 rounded-xl border p-6">
        <h2 className="mb-2 text-xl font-bold">
          Upload Data File
        </h2>

        <p className="mb-4">
          Choose CSV, JSON or XML.
          Maximum file size: 3 MB.
          Data is processed in your browser.
        </p>

        <input
          type="file"
          accept=".csv,.json,.xml,text/csv,application/json,application/xml,text/xml"
          aria-label="Choose CSV, JSON or XML file"
          onChange={
            handleFileChange
          }
          className="w-full rounded-lg border p-3"
        />

        {loading && (
          <p
            className="mt-4"
            role="status"
          >
            Reading data file...
          </p>
        )}

        {error && (
          <p
            role="alert"
            className="mt-4 rounded-lg border border-red-300 p-3 text-red-600"
          >
            {error}
          </p>
        )}

        {/* FILE INFORMATION */}

        {dataset && (
          <div className="mt-5 rounded-lg border p-4">
            <h3 className="mb-2 text-lg font-semibold">
              File Loaded Successfully!
            </h3>

            <p>
              <strong>
                File Name:
              </strong>{" "}
              {
                dataset.fileName
              }
            </p>

            <p>
              <strong>
                File Type:
              </strong>{" "}
              {
                dataset.format.toUpperCase()
              }
            </p>

            <p>
              <strong>
                File Size:
              </strong>{" "}
              {(
                dataset.fileSize /
                1024
              ).toFixed(2)}{" "}
              KB
            </p>
          </div>
        )}
      </div>

      {/* DATASET STATISTICS */}

      {dataset && (
        <>
          <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <StatCard
              label="Total Rows"
              value={
                dataset.rows.length
              }
            />

            <StatCard
              label="Total Columns"
              value={
                dataset.headers.length
              }
            />

            <StatCard
              label="Missing Values"
              value={
                missingCount
              }
              warning={
                missingCount > 0
              }
            />

            <StatCard
              label="Edited Cells"
              value={
                editedCount
              }
            />
          </div>

          {/* TABLE PREVIEW */}

          <div className="mt-6 rounded-xl border p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-bold">
                  Data Preview &amp; Edit
                </h2>

                <p className="mt-1 text-sm">
                  Click a cell to edit its value.
                  Missing cells appear in yellow.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={
                    resetEdits
                  }
                  className="rounded-lg border px-4 py-2"
                >
                  Reset Edits
                </button>

                <button
                  type="button"
                  onClick={
                    downloadFile
                  }
                  className="rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white"
                >
                  Download Corrected{" "}
                  {
                    dataset.format.toUpperCase()
                  }
                </button>
              </div>
            </div>

            <p className="my-4 text-sm">
              Showing all{" "}
              {
                dataset.rows.length.toLocaleString()
              }{" "}
              records. Scroll vertically and
              horizontally to view the data.
            </p>

            {/* EXCEL STYLE SCROLLING */}

            <div
              className="max-h-[560px] overflow-auto rounded-lg border"
              role="region"
              aria-label="Scrollable data table"
              tabIndex={0}
            >
              <table className="w-max min-w-full border-separate border-spacing-0 text-left text-sm">
                <thead>
                  <tr>
                    <th
                      scope="col"
                      className="sticky left-0 top-0 z-30 min-w-14 border-b border-r bg-[var(--panel)] p-3 text-center"
                    >
                      #
                    </th>

                    {dataset.headers.map(
                      (
                        header,
                        index
                      ) => (
                        <th
                          key={
                            index
                          }
                          scope="col"
                          className="sticky top-0 z-20 min-w-40 border-b border-r bg-[var(--panel)] p-3 font-semibold"
                        >
                          {
                            header
                          }
                        </th>
                      )
                    )}
                  </tr>
                </thead>

                <tbody>
                  {dataset.rows.map(
                    (
                      row,
                      rowIndex
                    ) => (
                      <EditableRow
                        key={
                          rowIndex
                        }
                        rowIndex={
                          rowIndex
                        }
                        row={
                          row
                        }
                        headers={
                          dataset.headers
                        }
                        onCellChange={
                          updateCell
                        }
                      />
                    )
                  )}
                </tbody>
              </table>
            </div>

            <p className="mt-3 text-sm">
              Changes are kept in memory.
              Download the corrected file
              to save your edits.
            </p>
          </div>
        </>
      )}
    </div>
  );
}

// ===================================
// EDITABLE ROW COMPONENT
// ===================================

const EditableRow = memo(
  function EditableRow({
    rowIndex,
    row,
    headers,
    onCellChange,
  }: {
    rowIndex: number;
    row: string[];
    headers: string[];
    onCellChange: (
      rowIndex: number,
      colIndex: number,
      value: string
    ) => void;
  }) {
    return (
      <tr>
        {/* STICKY ROW NUMBER */}

        <th
          scope="row"
          className="sticky left-0 z-10 min-w-14 border-b border-r bg-[var(--panel)] px-2 text-center text-xs font-semibold"
        >
          {
            rowIndex + 1
          }
        </th>

        {/* EDITABLE CELLS */}

        {row.map(
          (
            value,
            colIndex
          ) => (
            <td
              key={
                colIndex
              }
              className={`min-w-40 border-b border-r p-1 ${
                isMissing(
                  value
                )
                  ? "bg-amber-100"
                  : ""
              }`}
            >
              <input
                type="text"
                value={
                  value
                }
                placeholder={
                  isMissing(
                    value
                  )
                    ? "⚠ Missing"
                    : ""
                }
                aria-label={`Row ${
                  rowIndex + 1
                }, ${
                  headers[
                    colIndex
                  ]
                }`}
                onChange={(
                  event
                ) =>
                  onCellChange(
                    rowIndex,
                    colIndex,
                    event.target.value
                  )
                }
                className={`w-full min-w-36 rounded bg-transparent px-2 py-2 outline-offset-2 ${
                  isMissing(
                    value
                  )
                    ? "font-semibold text-amber-900 placeholder:text-amber-900"
                    : ""
                }`}
              />
            </td>
          )
        )}
      </tr>
    );
  }
);

// ===================================
// STATISTICS CARD
// ===================================

function StatCard({
  label,
  value,
  warning = false,
}: {
  label: string;
  value: number;
  warning?: boolean;
}) {
  return (
    <div className="rounded-xl border p-5">
      <p className="text-sm">
        {label}
      </p>

      <p
        className={`text-3xl font-bold ${
          warning
            ? "text-red-600"
            : ""
        }`}
      >
        {
          value.toLocaleString()
        }
      </p>
    </div>
  );
}

// ===================================
// ABOUT PAGE
// ===================================

function About() {
  return (
    <div>
      <PageHeader
        title="About CSVGuard"
        description="A browser-based data quality analyzer."
      />

      <div className="mt-6 rounded-xl border p-6">
        <h2 className="mb-3 text-xl font-bold">
          What is CSVGuard?
        </h2>

        <p>
          CSVGuard is a data quality tool
          that supports CSV, JSON and XML
          datasets.
        </p>

        <p className="mt-4">
          Users can upload files, identify
          missing values, edit data directly
          in the table, and download
          corrected files.
        </p>

        <p className="mt-4">
          The application supports
          Excel-style scrolling and
          automatic missing-value counting.
        </p>

        <p className="mt-4">
          All processing happens locally
          in the user's browser.
        </p>

        <p className="mt-4 text-sm">
          This version supports flat JSON
          objects and simple XML records.
          Nested data formats are not yet
          supported. Edited JSON values
          are saved as text.
        </p>
      </div>
    </div>
  );
}
