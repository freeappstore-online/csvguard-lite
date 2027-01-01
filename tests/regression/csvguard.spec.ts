import { test, expect, type Page } from '@playwright/test';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const input = (page: Page) => page.getByLabel('Choose CSV JSON or XML files');
const alert = (page: Page) => page.locator('.cg-error[role="alert"]');
const fileList = (page: Page) => page.getByLabel('Imported files', { exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: /Edit row/ });
const saveButton = (page: Page) => dialog(page).getByRole('button', { name: 'Save changes' });
const FORMAT = {
  csv: 'text/csv',
  json: 'application/json',
  xml: 'application/xml',
} as const;
type Format = keyof typeof FORMAT;
const fixture = (name: string, text: string) => ({
  name,
  mimeType: FORMAT[name.split('.').at(-1) as Format],
  buffer: Buffer.from(text, 'utf8'),
});

async function upload(page: Page, ...files: ReturnType<typeof fixture>[]) {
  await input(page).setInputFiles(files);
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
  for (const file of files) {
    await expect(fileList(page).getByText(file.name, { exact: true })).toBeVisible();
  }
}

async function nav(page: Page, name: 'Home' | 'Records' | 'Export') {
  // Use the actual navigation, not a direct reload (the workspace is session-only).
  await page.getByRole('link', { name, exact: true }).click();
  if (name === 'Home') await expect(page.getByRole('heading', { name: /Overview|Import your files/ })).toBeVisible();
  else await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
}

async function openRow(page: Page, row = 1) {
  await page.getByRole('button', { name: new RegExp('^Edit row ' + row + '(,|$)') }).click();
  await expect(dialog(page)).toBeVisible();
}

async function editName(page: Page, value: string) {
  await openRow(page);
  const name = dialog(page).getByRole('textbox', { name: 'name', exact: true });
  await name.fill(value);
  await saveButton(page).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('.cg-toast')).toHaveText('Record saved');
}

async function download(page: Page, name: string | RegExp, expectedFilename: string) {
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name }).click();
  const file = await pending;
  expect(file.suggestedFilename()).toBe(expectedFilename);
  expect(await file.failure()).toBeNull();
  return readFile(await file.path());
}

const normalizedCsv = (bytes: Buffer) => bytes.toString('utf8')
  .replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\n$/, '');

// Dispatching a cancelable event probes the real registered beforeunload
// handler, without relying on browser-specific prompt suppression rules.
async function hasLeaveGuard(page: Page) {
  return page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
}
async function expectGuard(page: Page, active: boolean) {
  await expect.poll(() => hasLeaveGuard(page)).toBe(active);
}

// In addition to the handler probes, assert a real Chromium reload prompt.
async function reloadWithPrompt(page: Page, accept: boolean) {
  const waiting = page.waitForEvent('dialog', { timeout: 10_000 });
  await page.evaluate(() => { setTimeout(() => window.location.reload(), 0); });
  const prompt = await waiting;
  expect(prompt.type()).toBe('beforeunload');
  if (accept) await prompt.accept();
  else await prompt.dismiss();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Import your files', exact: true })).toBeVisible();
});

// Generate real byte-accurate files at runtime; never commit large fixtures.
const MAX_BYTES = 20 * 1024 * 1024;
function sized(format: Format, size: number): Buffer {
  const edges: Record<Format, [string, string]> = {
    csv: ['id,notes\n1,', '\n'],
    json: ['[{"id":"1","notes":"', '"}]'],
    xml: ['<records><record><id>1</id><notes>', '</notes></record></records>'],
  };
  const [prefix, suffix] = edges[format];
  return Buffer.concat([
    Buffer.from(prefix), Buffer.alloc(size - Buffer.byteLength(prefix + suffix), 'x'),
    Buffer.from(suffix),
  ]);
}

test.describe('20 MiB upload boundary (20 MB in the UI)', () => {
  for (const format of ['csv', 'json', 'xml'] as const) {
    test(`${format.toUpperCase()}: accepts exactly 20 MiB and rejects 20 MiB + 1 byte`, async ({ page }) => {
      const dir = await mkdtemp(join(tmpdir(), 'csvguard-boundary-'));
      const validName = `at-limit.${format}`, invalidName = `over-limit.${format}`;
      try {
        const valid = join(dir, validName), invalid = join(dir, invalidName);
        await writeFile(valid, sized(format, MAX_BYTES));
        await writeFile(invalid, sized(format, MAX_BYTES + 1));
        expect((await stat(valid)).size).toBe(MAX_BYTES);
        expect((await stat(invalid)).size).toBe(MAX_BYTES + 1);
        await input(page).setInputFiles([valid, invalid]);
        await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
        await expect(alert(page)).toContainText(`${invalidName}: File exceeds 20 MB.`);
        await expect(fileList(page).getByText(validName, { exact: true })).toBeVisible();
        await expect(fileList(page).getByText(invalidName, { exact: true })).toHaveCount(0);
        await expect(fileList(page).locator('.cg-file-select')).toHaveCount(1);
        await expect(fileList(page)).toContainText('1 row');
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  }
});

test.describe('CSV delimiter and record integrity', () => {
  test('semicolon CSV preserves quoted delimiters, decimal commas and multiline fields', async ({ page }) => {
    const text = 'id;name;price;notes\n1;"A;B";12,50;"He said ""hi"""\n2;Milk;5,25;"first\nsecond"';
    await upload(page, fixture('semicolon.csv', text));
    await nav(page, 'Records');
    await expect(page.getByText('2 matching records', { exact: true })).toBeVisible();
    await openRow(page);
    await expect(dialog(page).getByRole('textbox', { name: 'name', exact: true })).toHaveValue('A;B');
    await expect(dialog(page).getByRole('textbox', { name: 'price', exact: true })).toHaveValue('12,50');
    await expect(dialog(page).getByRole('textbox', { name: 'notes', exact: true })).toHaveValue('He said "hi"');
    await dialog(page).getByRole('button', { name: 'Close editor' }).click();
    await openRow(page, 2);
    await expect(dialog(page).getByRole('textbox', { name: 'notes', exact: true })).toHaveValue('first\nsecond');
    await dialog(page).getByRole('button', { name: 'Close editor' }).click();
    await nav(page, 'Export');
    const result = await download(page, 'Download CSV', 'semicolon_corrected.csv');
    expect(normalizedCsv(result)).toBe(text);
  });

  for (const delimiter of [',', ';']) {
    test(`${delimiter === ',' ? 'comma' : 'semicolon'}: explicit empty row retained, physical blanks skipped, export round-trip`, async ({ page }) => {
      const header = ['id', 'name', 'notes'].join(delimiter);
      const first = ['1', 'Alice', 'ok'].join(delimiter);
      const empty = delimiter.repeat(2);
      const last = ['2', 'Bob', 'ok'].join(delimiter);
      const original = [header, first, '', empty, '  ', last, ''].join('\n');
      const fileName = delimiter === ',' ? 'empty-comma.csv' : 'empty-semicolon.csv';
      await upload(page, fixture(fileName, original));
      await nav(page, 'Records');
      await expect(page.getByText('3 matching records')).toBeVisible();
      await page.getByRole('button', { name: /^Missing\s+1$/ }).click();
      await expect(page.getByRole('button', { name: 'Edit row 2, 3 missing values' })).toBeVisible();
      await expect(page.getByText('Empty record', { exact: true })).toBeVisible();
      await nav(page, 'Export');
      const report = normalizedCsv(await download(page, /Missing values report/, fileName.replace('.csv', '_missing_values.csv')));
      expect(report.split('\n')).toEqual([
        ['Row Number', 'Missing Column', 'id', 'name', 'notes'].join(delimiter),
        ['2', 'id', '', '', ''].join(delimiter),
        ['2', 'name', '', '', ''].join(delimiter),
        ['2', 'notes', '', '', ''].join(delimiter),
      ]);
      const correctedName = fileName.replace('.csv', '_corrected.csv');
      const corrected = await download(page, 'Download CSV', correctedName);
      expect(normalizedCsv(corrected)).toBe([header, first, empty, last].join('\n'));
      await page.goto('/');
      await upload(page, fixture(correctedName, corrected.toString('utf8')));
      await nav(page, 'Records');
      await expect(page.getByText('3 matching records')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Edit row 2, 3 missing values' })).toBeVisible();
    });
  }

  test('single-column quoted empty record survives export and reimport', async ({ page }) => {
    await upload(page, fixture('single.csv', 'name\nAlice\n\n""\nBob\n'));
    await nav(page, 'Records');
    await expect(page.getByText('3 matching records')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit row 2, 1 missing values' })).toBeVisible();
    await nav(page, 'Export');
    const corrected = await download(page, 'Download CSV', 'single_corrected.csv');
    expect(normalizedCsv(corrected)).toBe('name\nAlice\n""\nBob');
    await page.goto('/');
    await upload(page, fixture('single_corrected.csv', corrected.toString('utf8')));
    await nav(page, 'Records');
    await expect(page.getByRole('button', { name: 'Edit row 2, 1 missing values' })).toBeVisible();
  });

  test('rejects inconsistent CSV columns rather than silently dropping data', async ({ page }) => {
    await input(page).setInputFiles(fixture('malformed.csv', 'id,name\n1,Alice,extra'));
    await expect(alert(page)).toContainText('different number of columns');
    await expect(page.getByRole('heading', { name: 'Import your files' })).toBeVisible();
  });
});

test.describe('unexported-edit protection', () => {
  const source = 'id,name,notes\n1,Alice,\n';
  test('clean workspace/import does not register a leave warning', async ({ page }) => {
    await expectGuard(page, false);
    await upload(page, fixture('clean.csv', source));
    await expectGuard(page, false);
  });

  test('draft triggers warning; discarding draft clears it', async ({ page }) => {
    await upload(page, fixture('draft.csv', source));
    await nav(page, 'Records');
    await openRow(page);
    await dialog(page).getByRole('textbox', { name: 'name', exact: true }).fill('Draft');
    await expectGuard(page, true);
    await reloadWithPrompt(page, false);
    await expect(dialog(page).getByRole('textbox', { name: 'name', exact: true })).toHaveValue('Draft');
    page.once('dialog', prompt => prompt.accept());
    await dialog(page).getByRole('button', { name: 'Close editor' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expectGuard(page, false);
  });

  test('saved unexported edit warns on real reload; cancel preserves it, accept loses session only', async ({ page }) => {
    await upload(page, fixture('refresh.csv', source));
    await nav(page, 'Records');
    await editName(page, 'Edited Alice');
    await expectGuard(page, true);
    await reloadWithPrompt(page, false);
    await openRow(page);
    await expect(dialog(page).getByRole('textbox', { name: 'name', exact: true })).toHaveValue('Edited Alice');
    await dialog(page).getByRole('button', { name: 'Close editor' }).click();
    const loaded = page.waitForEvent('load');
    await reloadWithPrompt(page, true);
    await loaded;
    await expect(page.getByRole('heading', { name: 'No file imported' })).toBeVisible();
    await nav(page, 'Home');
    await upload(page, fixture('refresh.csv', source));
    await nav(page, 'Records');
    await openRow(page);
    await expect(dialog(page).getByRole('textbox', { name: 'name', exact: true })).toHaveValue('Alice');
  });

  test('missing-values report does not clear warning; corrected export clears it; next edit re-arms it', async ({ page }) => {
    await upload(page, fixture('export.csv', source));
    await nav(page, 'Records');
    await editName(page, 'Edited Alice');
    await nav(page, 'Export');
    await expectGuard(page, true);
    await download(page, /Missing values report/, 'export_missing_values.csv');
    await expectGuard(page, true);
    const corrected = await download(page, 'Download CSV', 'export_corrected.csv');
    expect(normalizedCsv(corrected)).toBe('id,name,notes\n1,Edited Alice,');
    await expectGuard(page, false);
    await nav(page, 'Records');
    await editName(page, 'Another edit');
    await expectGuard(page, true);
    await nav(page, 'Export');
    page.once('dialog', prompt => prompt.accept());
    await page.getByRole('button', { name: /Reset edits/ }).click();
    await expectGuard(page, false);
  });

  test('exporting one edited file must not clear another; ZIP export clears both', async ({ page }) => {
    await upload(page, fixture('first.csv', source), fixture('second.csv', source));
    await nav(page, 'Records');
    await editName(page, 'First edited');
    await page.getByLabel('Active file').selectOption({ label: '2. second.csv' });
    await editName(page, 'Second edited');
    await nav(page, 'Export');
    await download(page, 'Download CSV', 'second_corrected.csv');
    await expectGuard(page, true);
    const zip = await download(page, 'Download all as ZIP', 'CSVGuard_corrected_files.zip');
    expect(zip.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    expect(zip.includes(Buffer.from('first_corrected.csv'))).toBe(true);
    expect(zip.includes(Buffer.from('second_corrected.csv'))).toBe(true);
    await expectGuard(page, false);
  });
});

test.describe('390 px mobile editor regressions (simulated keyboard viewport)', () => {
  const notes = 'A deliberately long notes field for mobile keyboard testing. '.repeat(5);
  const addition = ' QA verified.';
  for (const format of ['json', 'xml'] as const) {
    for (const height of [460, 320]) {
      test(`${format.toUpperCase()}: Save remains accessible at 390 × ${height} and export retains edit`, async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        const source = format === 'json'
          ? JSON.stringify([{ id: '1', name: 'Test', notes }])
          : `<records><record><id>1</id><name>Test</name><notes>${notes}</notes></record></records>`;
        await upload(page, fixture(`mobile.${format}`, source));
        await nav(page, 'Records');
        await openRow(page);
        const field = dialog(page).getByRole('textbox', { name: 'notes', exact: true });
        await field.click();
        await field.press('Control+End');
        await field.pressSequentially(addition);
        await expect(field).toHaveValue(notes + addition);
        await page.setViewportSize({ width: 390, height });
        await expect(field).toBeFocused();
        const save = saveButton(page);
        await expect(save).toBeVisible();
        await expect.poll(() => save.evaluate(button => {
          const r = button.getBoundingClientRect();
          const v = window.visualViewport;
          const bottom = v ? v.offsetTop + v.height : window.innerHeight;
          const top = v?.offsetTop ?? 0;
          const left = v?.offsetLeft ?? 0;
          const right = left + (v?.width ?? window.innerWidth);
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return r.top >= top && r.bottom <= bottom && r.left >= left && r.right <= right &&
            r.width > 0 && r.height > 0 && !!hit && button.contains(hit);
        })).toBe(true);
        await save.click();
        await expect(dialog(page)).toHaveCount(0);
        await expect(page.locator('.cg-toast')).toHaveText('Record saved');
        await page.setViewportSize({ width: 390, height: 844 });
        await nav(page, 'Export');
        const bytes = await download(page, `Download ${format.toUpperCase()}`, `mobile_corrected.${format}`);
        const output = bytes.toString('utf8');
        if (format === 'json') expect(JSON.parse(output)[0].notes).toBe(notes + addition);
        else expect(await page.evaluate(data => new DOMParser().parseFromString(data, 'application/xml')
          .querySelector('record > notes')?.textContent, output)).toBe(notes + addition);
      });
    }
  }
});
