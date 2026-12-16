import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { getDatabase } from '../src/db/schema.js';
import {
  generateDailyDigestExcel,
  listDigestExports,
  getSafeDigestFilePath,
  formatIstDateTime
} from '../src/tracker/dailyDigestExporter.js';

test('Phase 23: Digest eligibility, exclusions, hyperlinks, 4 sheets & checkpointing', async () => {
  const db = getDatabase();
  const ts = Date.now();
  const digestDir = path.resolve(process.cwd(), 'data/test_db', `digests_${ts}`);
  process.env.CAREEROS_DIGEST_DIR = digestDir;

  // Insert test jobs with explicit created_at in current window
  const nowUtc = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const startUtc = new Date(Date.now() - 3600000).toISOString().slice(0, 19).replace('T', ' ');

  const insertJob = (slug, title, company, url, status, score, rec, postedAt = null, expMin = null) => {
    const id = Number(db.prepare(`
      INSERT INTO jobs (external_slug, source, title, company, location, url, canonical_url, status, posted_at, experience_min, created_at, updated_at)
      VALUES (?, 'greenhouse', ?, ?, 'Bengaluru', ?, ?, ?, ?, ?, ?, ?)
    `).run(`${slug}-${ts}`, title, company, url, url, status, postedAt, expMin, nowUtc, nowUtc).lastInsertRowid);
    db.prepare(`INSERT INTO job_evaluations (job_id, score, rating, recommendation, fresher_eligible, summary_reason, skills_matched) VALUES (?, ?, 4, ?, 1, 'Match', '["Java","Spring Boot"]')`)
      .run(id, score, rec);
    return id;
  };

  const todayIso = new Date().toISOString().slice(0, 10);
  const strongId = insertJob('strong', 'Junior Java Developer', 'AcmeCo', 'https://boards.greenhouse.io/acme/jobs/1', 'discovered', 88, 'RECOMMENDED', todayIso, 0);
  const reviewId = insertJob('review', 'Software Engineer', 'BetaCo', 'https://boards.greenhouse.io/beta/jobs/2', 'discovered', 62, 'REVIEW', null, null);
  const appliedId = insertJob('applied', 'Java Applied', 'GammaCo', 'https://boards.greenhouse.io/gamma/jobs/3', 'applied', 90, 'RECOMMENDED');
  const rejectedId = insertJob('rejected', 'Java Rejected', 'DeltaCo', 'https://boards.greenhouse.io/delta/jobs/4', 'rejected', 80, 'RECOMMENDED');
  const archivedId = insertJob('archived', 'Java Archived', 'EpsCo', 'https://boards.greenhouse.io/eps/jobs/5', 'archived', 80, 'RECOMMENDED');
  const noUrlId = insertJob('nourl', 'Java No URL', 'ZetaCo', 'not-a-url', 'discovered', 80, 'RECOMMENDED');

  const res = await generateDailyDigestExcel({
    mode: 'since_last_digest',
    periodStart: startUtc,
    periodEnd: new Date(Date.now() + 60000).toISOString(),
    sweepMeta: { jobsDiscovered: 6, totalSourcesAttempted: 2, successfulSources: 2, failedSources: 0, allSourcesAudit: [] }
  });

  assert.equal(res.success, true);
  assert.equal(res.exportStatus, 'success');
  assert.ok(res.fileName.startsWith('CareerOS_New_Jobs_'));
  assert.ok(res.fileName.endsWith('.xlsx'));
  assert.ok(fs.existsSync(res.filePath));
  assert.ok(res.jobCount >= 1);
  assert.ok(res.strongMatchCount >= 1);

  // Verify 7-sheet Excel workbook, columns, sorting, and real hyperlinks
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(res.filePath);
  const sheetNames = wb.worksheets.map(w => w.name);
  assert.deepEqual(sheetNames, [
    'Apply First',
    'Strong Matches',
    'All Eligible Jobs',
    'Company Categories',
    'Needs Verification',
    'Excluded',
    'Source & Search Summary'
  ]);

  const sAll = wb.getWorksheet('All Eligible Jobs');
  const exportedIds = [];
  let foundStrongRow = null;
  sAll.eachRow((row, rowNum) => {
    if (rowNum === 1) return;
    const jid = row.getCell(19).value;
    exportedIds.push(jid);
    if (jid === strongId) foundStrongRow = row;
  });

  assert.ok(exportedIds.includes(strongId));
  assert.ok(!exportedIds.includes(reviewId)); // Unknown experience & unknown date routed to Needs Verification
  assert.ok(!exportedIds.includes(appliedId));
  assert.ok(!exportedIds.includes(rejectedId));
  assert.ok(!exportedIds.includes(archivedId));
  assert.ok(!exportedIds.includes(noUrlId));
  assert.equal(foundStrongRow.getCell(18).value.hyperlink, 'https://boards.greenhouse.io/acme/jobs/1');

  const sNeeds = wb.getWorksheet('Needs Verification');
  const needsIds = [];
  sNeeds.eachRow((row, rowNum) => {
    if (rowNum > 1) needsIds.push(row.getCell(10).value);
  });
  assert.ok(needsIds.includes(reviewId));

  // Verify Strong Matches only contains strong matches
  const s2 = wb.getWorksheet('Strong Matches');
  const strongIds = [];
  s2.eachRow((row, rowNum) => {
    if (rowNum > 1) strongIds.push(row.getCell(19).value);
  });
  assert.ok(strongIds.includes(strongId));
  assert.ok(!strongIds.includes(reviewId));

  // Verify second default run does NOT re-export previously exported canonical jobs
  const res2 = await generateDailyDigestExcel({
    mode: 'since_last_digest',
    periodStart: startUtc,
    periodEnd: new Date(Date.now() + 120000).toISOString()
  });
  assert.equal(res2.exportStatus, 'no_new_jobs');
  assert.equal(res2.jobCount, 0);

  // Verify export history & path traversal guard
  const history = listDigestExports(5);
  assert.ok(history.some(h => h.file_name === res.fileName && h.fileExists === true));
  assert.throws(() => getSafeDigestFilePath('../secret.xlsx'), /Invalid|Path traversal/);
  assert.ok(formatIstDateTime(new Date()).includes('IST'));

  delete process.env.CAREEROS_DIGEST_DIR;
});
