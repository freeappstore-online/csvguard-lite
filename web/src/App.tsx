
import { useEffect, useState, type ChangeEvent } from "react";
import Papa from "papaparse";
import { initApp } from "@freeappstore/sdk";
import { type NavItem, PageHeader, Shell } from "@freeappstore/sdk/ui";

export const fas = initApp({ appId: "csvguard-lite" });

const NAV: NavItem[] = [
  { label: "Home", href: "/", title: "CSVGuard — Home" },
  { label: "About", href: "/about", title: "About — CSVGuard" },
];

export default function App() {
  const [path, setPath] = useState(() => window.location.pathname);

  useEffect(() => {
    const sync = () => setPath(window.location.pathname);
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  const navigate = (href: string) => {
    window.history.pushState(null, "", href);
    setPath(window.location.pathname);
  };

  return (
    <Shell
      app={fas}
      appName="CSVGuard"
      nav={NAV}
      onNavigate={navigate}
    >
      <div className="mx-auto w-full max-w-4xl p-4 sm:p-8">
        {path === "/about" ? <About /> : <Home />}
      </div>
    </Shell>
  );
}

function Home() {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<string[][]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  // Count missing values in the uploaded CSV file
  const missingValueCount = rows.reduce((total, row) => {
    const missingCells = row.filter(
      (value) => value.trim() === ""
    ).length;

    return total + missingCells;
  }, 0);


  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];

    // Clear previous results
    setSelectedFile(null);
    setHeaders([]);
    setRows([]);
    setError("");

    if (!file) return;

    if (!file.name.toLowerCase().endsWith(".csv")) {
      setError("Please select a valid CSV file.");
      return;
    }

    if (file.size > 3 * 1024 * 1024) {
      setError("File must be smaller than 3 MB.");
      return;
    }

    setLoading(true);

    // Read the CSV file using Papa Parse
    Papa.parse<string[]>(file, {
      skipEmptyLines: "greedy",

      complete: (results) => {
        setLoading(false);

        if (results.errors.length > 0) {
          setError(
            "CSV parsing failed: " + results.errors[0].message
          );
          return;
        }

        const data = results.data;

        if (data.length < 2) {
          setError(
            "CSV must contain a header and at least one data row."
          );
          return;
        }

        const columnHeaders = data[0].map(
          (header, index) =>
            header.trim() || `Column ${index + 1}`
        );

        const dataRows = data.slice(1);

        // Reject rows with inconsistent column counts
        if (
          dataRows.some(
            (row) => row.length !== columnHeaders.length
          )
        ) {
          setError(
            "Some CSV rows have a different number of columns."
          );
          return;
        }

        setSelectedFile(file);
        setHeaders(columnHeaders);
        setRows(dataRows);
      },

      error: (parseError) => {
        setLoading(false);
        setError("Unable to read file: " + parseError.message);
      },
    });
  };

  return (
    <div>
      <PageHeader
        title="CSVGuard — Data Quality Analyzer"
        description="Upload, preview and validate your CSV data."
      />

      {/* File Upload */}
      <div className="mt-6 rounded-xl border p-6">
        <h2 className="mb-2 text-xl font-bold">
          Upload Your CSV File
        </h2>

        <p className="mb-4">
          Select a CSV file from your computer.
        </p>

        <input
          type="file"
          accept=".csv,text/csv"
          aria-label="Choose CSV file"
          onChange={handleFileChange}
          className="w-full rounded-lg border p-3"
        />

        {loading && (
          <p className="mt-4" role="status">
            Reading CSV file...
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

        {/* File Information */}
        {selectedFile && (
          <div className="mt-6 rounded-lg border p-4">
            <h3 className="mb-3 text-lg font-semibold">
              File Loaded Successfully!
            </h3>

            <p>
              <strong>File Name:</strong> {selectedFile.name}
            </p>

            <p>
              <strong>File Size:</strong>{" "}
              {(selectedFile.size / 1024).toFixed(2)} KB
            </p>
          </div>
        )}
      </div>
      {/* Dataset Statistics */}
      {selectedFile && (
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">

          <div className="rounded-xl border p-5">
            <p className="text-sm">Total Rows</p>
            <p className="text-3xl font-bold">
              {rows.length}
            </p>
          </div>

          <div className="rounded-xl border p-5">
            <p className="text-sm">Total Columns</p>
            <p className="text-3xl font-bold">
              {headers.length}
            </p>
          </div>

          <div className="rounded-xl border p-5">
            <p className="text-sm">Missing Values</p>
            <p className="text-3xl font-bold text-red-600">
              {missingValueCount}
            </p>
          </div>

        </div>
      )}


      {/* CSV Table Preview */}
      {selectedFile && (
        <div className="mt-6 rounded-xl border p-5">
          <h2 className="mb-2 text-xl font-bold">
            CSV Data Preview
          </h2>

          <p className="mb-4 text-sm">
            Showing the first {Math.min(rows.length, 10)} data rows.
          </p>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr>
                  {headers.map((header, index) => (
                    <th
                      key={index}
                      className="border p-3 font-semibold"
                    >
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody>
                {rows.slice(0, 10).map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {headers.map((_, colIndex) => (
                      <td
                        key={colIndex}
  className={`border p-3 ${
    row[colIndex].trim() === ""
      ? "bg-amber-100 text-amber-900 font-semibold"
      : ""
  }`}
>
  {row[colIndex].trim() === ""
    ? "⚠ Missing"
    : row[colIndex]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function About() {
  return (
    <div>
      <PageHeader
        title="About CSVGuard"
        description="A free browser-based data quality analyzer."
      />

      <div className="mt-6 rounded-xl border p-6">
        <h2 className="mb-3 text-xl font-bold">
          What is CSVGuard?
        </h2>

        <p>
          CSVGuard helps users preview CSV files and identify
          data quality problems such as missing values,
          duplicate records and invalid formats.
        </p>

        <p className="mt-4">
          CSV analysis runs locally in your browser.
          No account or database is required.
        </p>
      </div>
    </div>
  );
}
