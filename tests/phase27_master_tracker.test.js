import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'careeros-phase29-'));
process.env.CAREEROS_DB_PATH = path.join(tempDir, 'test_career_vault.db');
process.env.CAREEROS_DIGEST_DIR = path.join(tempDir, 'digests');

const { getDatabase } = await import('../src/db/schema.js');
const { saveOrUpdateJob } = await import('../src/tracker/jobTracker.js');
const {
  refreshMasterJobTracker,
  syncMasterTrackerFromBuffer,
  getMasterTrackerStatus,
  MASTER_TRACKER_FILENAME
} = await import('../src/tracker/masterTrackerService.js');
const { executeUnifiedSearch } = await import('../src/discovery/unifiedSearchService.js');

test('Phase 29: Master Tracker includes ALL valid stored jobs across 3 clean sheets and 13 columns', async () => {
  const todayIso = new Date().toISOString();
  const oldIso = new Date(Date.now() - 45 * 86400000).toISOString(); // 45 days old

  // 1. Fresher Bengaluru job
  const j1 = saveOrUpdateJob({
    title: 'Junior Java Developer',
    company: 'Infosys',
    location: 'Bengaluru, Karnataka, India',
    url: 'https://careers.infosys.com/jobs/java-blr-1',
    source: 'greenhouse',
    postedAt: todayIso,
    experienceMin: 0,
    experienceMax: 1,
    workMode: 'onsite',
    description: 'MCA fresher 0-1 years Java Spring Boot SQL.'
  });

  // 2. Experienced 3+ years job (MUST still be retained in Master Tracker!)
  saveOrUpdateJob({
    title: 'Senior Java Engineer',
    company: 'Thoughtworks',
    location: 'Remote, India',
    url: 'https://boards.greenhouse.io/thoughtworks/jobs/sr-java-2',
    source: 'greenhouse',
    postedAt: oldIso,
    experienceMin: 3,
    experienceMax: 5,
    workMode: 'remote',
    description: 'Requires 3-5 years Java microservices experience.'
  });

  // 3. Unknown experience & unknown posting date (MUST still be retained!)
  saveOrUpdateJob({
    title: 'Software Developer',
    company: 'Unlisted Startup',
    location: 'Hyderabad, India',
    url: 'https://example.com/jobs/unk-3',
    source: 'naukri',
    postedAt: null,
    description: 'Build web services.'
  });

  // 4. Duplicate canonical URL should NOT create a duplicate row
  saveOrUpdateJob({
    title: 'Junior Java Developer',
    company: 'Infosys',
    location: 'Bengaluru, Karnataka, India',
    url: 'https://careers.infosys.com/jobs/java-blr-1',
    source: 'linkedin',
    postedAt: todayIso,
    experienceMin: 0,
    experienceMax: 1,
    description: 'Duplicate URL from another source.'
  });

  const r1 = await refreshMasterJobTracker();
  assert.equal(r1.success, true);
  assert.equal(r1.fileName, MASTER_TRACKER_FILENAME);
  assert.equal(r1.fileVersion, 1);
  assert.equal(r1.jobsIncluded, 3);
  assert.ok(fs.existsSync(r1.filePath));

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(r1.filePath);
  const visibleSheets = wb.worksheets.filter(w => w.state !== 'veryHidden').map(w => w.name);
  assert.deepEqual(visibleSheets, ['Master Job Tracker', 'Overview', 'Application Log']);

  const sMain = wb.getWorksheet('Master Job Tracker');
  const headers = [];
  sMain.getRow(1).eachCell((c, idx) => { headers[idx] = String(c.value); });
  assert.deepEqual(headers.filter(Boolean), [
    'Application Status',
    'Priority',
    'Job Title',
    'Company',
    'Company Type',
    'Experience',
    'Location',
    'Posted Date',
    'First Discovered',
    'Last Seen',
    'Source',
    'Match Score',
    'Job Link'
  ]);
  assert.equal(sMain.rowCount, 4); // 1 header + 3 jobs
  assert.equal(sMain.getRow(2).getCell(1).dataValidation.type, 'list');
  assert.ok(sMain.getRow(2).getCell(13).value.hyperlink.startsWith('https://'));

  // Edit Application Status on Master Job Tracker, refresh SAME workbook, verify status preserved
  sMain.getRow(2).getCell(1).value = 'Applied';
  await wb.xlsx.writeFile(r1.filePath);

  const r2 = await refreshMasterJobTracker();
  assert.equal(r2.filePath, r1.filePath);
  assert.equal(r2.fileVersion, 2);
  assert.equal(r2.jobsIncluded, 3);

  const wb2 = new ExcelJS.Workbook();
  await wb2.xlsx.readFile(r2.filePath);
  const sMain2 = wb2.getWorksheet('Master Job Tracker');
  assert.equal(sMain2.getRow(2).getCell(1).value, 'Applied');

  // Safe Sync into SQLite
  const syncRes = await syncMasterTrackerFromBuffer(fs.readFileSync(r2.filePath), { commit: true });
  assert.equal(syncRes.success, true);
  assert.ok(syncRes.committedCount >= 1);

  const db = getDatabase();
  const appRow = db.prepare('SELECT * FROM applications WHERE job_id = ?').get(j1.jobId);
  assert.equal(appRow.status, 'applied');

  // Verify combinable dashboard search filters (experience='unknown', datePosted='older', datePosted='unknown')
  const unkExpSearch = executeUnifiedSearch({ experience: 'unknown', excludeNonMatching: false });
  assert.ok(unkExpSearch.results.some(r => r.title === 'Software Developer'));

  const olderSearch = executeUnifiedSearch({ datePosted: 'older', excludeNonMatching: false });
  assert.ok(olderSearch.results.some(r => r.title === 'Senior Java Engineer'));

  const unkDateSearch = executeUnifiedSearch({ datePosted: 'unknown', excludeNonMatching: false });
  assert.ok(unkDateSearch.results.some(r => r.title === 'Software Developer'));

  const statusObj = getMasterTrackerStatus();
  assert.equal(statusObj.counts.totalTracked, 3);
  assert.equal(statusObj.counts.applied, 1);
  assert.equal(statusObj.counts.notApplied, 2);
});
