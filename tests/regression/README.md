# CSVGuard Lite regression tests

These tests exercise the real locally built application in Chromium, rather
than duplicating the parser or mocking the editor. The production deploy workflow
is unchanged. The new workflow runs on pull requests and changes to main.

## Run locally

From the repository root, using Node.js 22+ and the pnpm version declared in
package.json:

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm typecheck
pnpm test
pnpm test:regression
```

On Linux, use `pnpm exec playwright install --with-deps chromium` if required.
The regression command builds the PWA, starts Vite preview on port 4173 and
automatically shuts the server down. Close any other process on that port first.
Open the generated HTML report with `pnpm exec playwright show-report`.
The optional `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` environment variable allows
a locally installed Chromium binary to be used; CI uses Playwright Chromium.

## Coverage

- Exact 20 MiB upload and one byte over-limit rejection for CSV, JSON and XML.
  The UI labels this 20 MB. The fixtures are generated during each test.
- Semicolon CSV with decimal commas, quoted delimiters, escaped quotes and
  embedded newlines; exact exported data.
- Explicit empty records for both delimiters plus quoted empty single-column
  records, excluding physical blank lines; row counts, missing-value report
  row numbers, corrected export and reimport.
- Invalid inconsistent-width CSV rejected.
- Clean workspace, dirty drafts, real reload dialogs (cancel/accept), saved
  unexported edits, missing-values reports, corrected downloads, re-editing,
  reset, and per-file vs ZIP export warning state.
- JSON/XML long-field typing at 390 px width, 460/320 px available heights;
  visible, hit-testable Save and verified exported content.

The mobile test shrinks Chromium's viewport to model a keyboard. It is not a
native iPhone keyboard test. Service workers are disabled for this suite; PWA
installation/offline cold starts, device-specific keyboard behavior and the
live deployed application remain separate test scopes.

CI publishes an HTML report and JUnit result, plus traces/screenshots on
failure. No production credentials or real customer data are used.
