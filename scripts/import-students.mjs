// Imports the student Excel file into Supabase.
//
//   node scripts/import-students.mjs students.xlsx --inspect     show sheets, headers, sample rows
//   node scripts/import-students.mjs students.xlsx               dry run: validate and report only
//   node scripts/import-students.mjs students.xlsx --apply       write to Supabase
//
// Options:  --sheet="Sheet name"  --roll="Header"  --name="Header"  --branch="Header"
//           --skip-invalid   with --apply, import the valid rows even if some rows have problems
//
// Needs env vars SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. The service-role key must only ever be
// used here on your own machine. Never put it in the frontend or in Vercel's VITE_* variables.
//
// Repeat imports are safe: rows are upserted on roll_number, so nothing is duplicated.

import ExcelJS from 'exceljs';
import { createClient } from '@supabase/supabase-js';
import { writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const flag = (name) => args.includes(`--${name}`);
const opt = (name) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};

if (!file) {
  console.error('Usage: node scripts/import-students.mjs <file.xlsx> [--inspect] [--apply]');
  process.exit(1);
}

const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(file);

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

// ---- inspect ---------------------------------------------------------------
if (flag('inspect')) {
  for (const ws of wb.worksheets) {
    console.log(`\nSheet "${ws.name}": ${ws.rowCount} rows x ${ws.columnCount} columns`);
    for (let r = 1; r <= Math.min(6, ws.rowCount); r++) {
      const cells = [];
      ws.getRow(r).eachCell({ includeEmpty: true }, (c) => cells.push(clean(c.text)));
      console.log(`  row ${r}: ${JSON.stringify(cells)}`);
    }
  }
  process.exit(0);
}

// ---- choose sheet and columns ---------------------------------------------
const ws = opt('sheet') ? wb.getWorksheet(opt('sheet')) : wb.worksheets.find((s) => s.rowCount > 1);
if (!ws) {
  console.error('Sheet not found. Run with --inspect to see the sheets.');
  process.exit(1);
}

const noHeader = flag('no-header'); // file has no header row: columns are called "Column 1", "Column 2", ...
const headers = [];
if (noHeader) {
  for (let i = 1; i <= ws.columnCount; i++) headers[i] = `Column ${i}`;
} else {
  ws.getRow(1).eachCell({ includeEmpty: true }, (c, i) => (headers[i] = clean(c.text)));
}

const findCol = (explicit, pattern) => {
  if (explicit) return headers.findIndex((h) => h?.toLowerCase() === explicit.toLowerCase());
  return headers.findIndex((h) => h && pattern.test(h));
};
const rollCol = findCol(opt('roll'), /roll|uin|enrol|registration|univ/i);
const nameCol = findCol(opt('name'), /name/i);
const branchCol = findCol(opt('branch'), /branch|dept|department|stream|course/i);

if (rollCol < 1 || nameCol < 1) {
  console.error(`Could not find the roll number and name columns. Headers seen: ${JSON.stringify(headers.filter(Boolean))}`);
  console.error('Pass them explicitly, e.g. --roll="University Roll No" --name="Student Name"');
  process.exit(1);
}
console.log(`Sheet "${ws.name}" | roll = "${headers[rollCol]}" | name = "${headers[nameCol]}" | branch = ${branchCol > 0 ? `"${headers[branchCol]}"` : '(none)'}`);

// ---- validate --------------------------------------------------------------
const rows = [];
const problems = [];
const seenRoll = new Map();
const seenLast4 = new Map();
const PATTERN = /^\d{4}[A-Z]{3}\d{4}$/;

for (let r = noHeader ? 1 : 2; r <= ws.rowCount; r++) {
  const row = ws.getRow(r);
  const roll = clean(row.getCell(rollCol).text).toUpperCase().replace(/\s+/g, '');
  const name = clean(row.getCell(nameCol).text);
  const branch = branchCol > 0 ? clean(row.getCell(branchCol).text) : '';
  if (!roll && !name) continue; // fully blank row

  const where = `row ${r}`;
  if (!roll) { problems.push({ row: r, issue: 'missing roll number', name }); continue; }
  if (!name) { problems.push({ row: r, issue: 'missing name', roll }); continue; }
  if (!/\d{4}$/.test(roll)) { problems.push({ row: r, issue: 'roll number does not end in 4 digits', roll, name }); continue; }
  if (seenRoll.has(roll)) { problems.push({ row: r, issue: `duplicate roll number (also ${seenRoll.get(roll)})`, roll, name }); continue; }
  const last4 = roll.slice(-4);
  seenRoll.set(roll, where);
  // Shared last-4 codes are allowed (the desk asks the operator to pick); they are only reported.
  if (!seenLast4.has(last4)) seenLast4.set(last4, []);
  seenLast4.get(last4).push(`${roll} ${name}`);

  const extra = {};
  headers.forEach((h, i) => {
    if (!h || i === rollCol || i === nameCol || i === branchCol) return;
    const v = clean(row.getCell(i).text);
    if (v) extra[h] = v;
  });
  rows.push({ roll_number: roll, name, branch: branch || null, extra, oddFormat: !PATTERN.test(roll) });
}

const odd = rows.filter((r) => r.oddFormat);
console.log(`\nValid rows: ${rows.length}`);
console.log(`Rows with problems (will NOT be imported): ${problems.length}`);
for (const p of problems) console.log(`  - ${JSON.stringify(p)}`);
const ambiguous = [...seenLast4].filter(([, v]) => v.length > 1);
if (ambiguous.length) {
  console.log(`Last-4 codes shared by more than one student (imported; the desk will ask the operator to pick): ${ambiguous.length}`);
  for (const [k, v] of ambiguous.slice(0, 20)) console.log(`  - ${k}: ${v.join('  |  ')}`);
}
if (odd.length) {
  console.log(`Roll numbers not in the usual YYYYXXXNNNN shape (imported, but check them): ${odd.length}`);
  for (const o of odd.slice(0, 20)) console.log(`  - ${o.roll_number}  ${o.name}`);
}
writeFileSync('import-report.json', JSON.stringify({ valid: rows.length, problems, sharedLast4: Object.fromEntries(ambiguous), oddFormat: odd.map((o) => o.roll_number) }, null, 2));
console.log('Full report written to import-report.json');

if (!flag('apply')) {
  console.log('\nDry run only. Nothing was written. Re-run with --apply to import.');
  process.exit(0);
}
if (problems.length && !flag('skip-invalid')) {
  console.error('\nRefusing to import while there are problem rows. Fix the Excel file, or pass --skip-invalid to import only the valid rows.');
  process.exit(1);
}

// ---- apply -----------------------------------------------------------------
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.');
  process.exit(1);
}
const supabase = createClient(url, key, { auth: { persistSession: false } });

const payload = rows.map(({ roll_number, name, branch, extra }) => ({ roll_number, name, branch, extra }));
let done = 0;
for (let i = 0; i < payload.length; i += 500) {
  const chunk = payload.slice(i, i + 500);
  const { error } = await supabase.from('students').upsert(chunk, { onConflict: 'roll_number' });
  if (error) {
    console.error(`Import failed after ${done} rows: ${error.message}`);
    process.exit(1);
  }
  done += chunk.length;
  console.log(`Imported ${done}/${payload.length}`);
}
console.log('Done.');
