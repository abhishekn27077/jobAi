import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'careeros-phase25-'));
const tempDbPath = path.join(tempDir, 'test_career_vault.db');
process.env.CAREER_DB_PATH = tempDbPath;

const { getDatabase } = await import('../src/db/schema.js');
const {
  updateApplicationStatus,
  saveJobJdSnapshot,
  getJobJdSnapshot,
  getApplicationReportSummary
} = await import('../src/tracker/applicationTracker.js');
const { getReminders } = await import('../src/tracker/followUpManager.js');
const { getScreeningAnswersVault, saveScreeningAnswerOverride } = await import('../src/automation/screeningEngine.js');
const { writeDailyRunMarkdownReport } = await import('../src/scheduler/careerosDaily.js');

function seedTestJob(db, { title = 'Junior Java Developer', company = 'Acme Tech', description = 'Full JD: Java 17, Spring Boot, SQL, REST APIs.' } = {}) {
  const res = db.prepare(`
    INSERT INTO jobs (external_slug, source, title, company, location, url, description, status)
    VALUES (?, 'greenhouse', ?, ?, 'Bengaluru, India', ?, ?, 'discovered')
  `).run(
    `test-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    title,
    company,
    `https://example.com/jobs/${Math.random().toString(36).slice(2)}`,
    description
  );
  return Number(res.lastInsertRowid);
}

test('JD snapshot is preserved on save/apply and not overwritten if live JD later changes', () => {
  const db = getDatabase();
  const originalJd = 'Original Full JD: Build Spring Boot microservices and PostgreSQL schemas.';
  const jobId = seedTestJob(db, { description: originalJd });

  const saved = saveJobJdSnapshot(jobId);
  assert.equal(saved.jobId, jobId);
  assert.equal(saved.jdSnapshot, originalJd);
  assert.ok(saved.jdSavedAt);

  // Simulate live posting being edited/truncated later
  db.prepare('UPDATE jobs SET description = ? WHERE id = ?').run('Posting closed or removed.', jobId);

  // Non-forced save keeps original archived snapshot
  const afterEdit = saveJobJdSnapshot(jobId);
  assert.equal(afterEdit.jdSnapshot, originalJd);

  const fetched = getJobJdSnapshot(jobId);
  assert.equal(fetched.jdSnapshot, originalJd);
  assert.equal(fetched.liveDescription, 'Posting closed or removed.');
});

test('Marking application applied/submitted requires userConfirmed and auto-creates 7-day follow-up reminder', () => {
  const db = getDatabase();
  const jobId = seedTestJob(db, { title: 'Software Engineer I', company: 'Beta Corp' });

  assert.throws(
    () => updateApplicationStatus(jobId, 'applied', { userConfirmed: false }),
    /Approval Gate Violation/
  );

  const res = updateApplicationStatus(jobId, 'applied', {
    userConfirmed: true,
    notes: 'Submitted via company portal'
  });

  assert.equal(res.success, true);
  assert.equal(res.newStatus, 'applied');
  assert.ok(res.followUpReminder, 'Expected 7-day follow-up reminder to be created');

  const expectedDue = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const reminders = getReminders({ status: 'pending', limit: 50 });
  const match = reminders.find(r => r.job_id === jobId && r.reminder_type === 'application_follow_up');
  assert.ok(match, 'Follow-up reminder should exist in reminders table');
  assert.equal(match.due_date.slice(0, 10), expectedDue);
});

test('getApplicationReportSummary aggregates counts by status, portal, JD snapshots, and reminders', () => {
  const report = getApplicationReportSummary();
  assert.ok(report.generatedAt);
  assert.ok(report.totals.totalApplications >= 2);
  assert.ok(report.totals.appliedCount >= 1);
  assert.ok(report.totals.jdSnapshotsSaved >= 2);
  assert.ok(report.pendingFollowUps >= 1);
  assert.ok(typeof report.byStatus === 'object');
  assert.ok(typeof report.byPortal === 'object');
});

test('Screening answers vault supports reading and saving overrides without losing existing keys', () => {
  const vaultPath = path.resolve(process.cwd(), 'data', 'screening_answers_vault.json');
  const hadFile = fs.existsSync(vaultPath);
  const originalContent = hadFile ? fs.readFileSync(vaultPath, 'utf8') : null;

  try {
    const before = getScreeningAnswersVault();
    assert.ok(before && typeof before === 'object');

    const testKey = '__phase25_test_override__';
    saveScreeningAnswerOverride(testKey, 'MCA 2026 fresher, immediate joiner');
    const after = getScreeningAnswersVault();
    assert.equal(after[testKey].answer, 'MCA 2026 fresher, immediate joiner');
  } finally {
    if (hadFile && originalContent !== null) {
      fs.writeFileSync(vaultPath, originalContent, 'utf8');
    } else if (!hadFile && fs.existsSync(vaultPath)) {
      fs.unlinkSync(vaultPath);
    }
  }
});

test('writeDailyRunMarkdownReport writes persistent YYYY-MM-DD_run.md summary', () => {
  const reportsDir = path.join(tempDir, 'reports');
  const filePath = writeDailyRunMarkdownReport({
    startedAt: '2026-12-01T05:30:00.000Z',
    completedAt: '2026-12-01T05:31:00.000Z',
    durationMs: 60000,
    databaseIntegrity: true,
    jobsDiscovered: 42,
    jobsImported: 12,
    jobsUpdated: 5,
    duplicatesAvoided: 25,
    highFitJobs: 18,
    freshJobs: 30,
    dailyDigest: {
      success: true,
      fileName: 'CareerOS_Daily_Digest_2026-12-01.xlsx',
      jobCount: 12
    },
    categoryBreakdown: {
      'Java & Full Stack': 7,
      'Python & Backend': 5
    },
    allSourcesAudit: [
      { id: 'greenhouse', category: 'Direct ATS', status: 'fetched', jobsFound: 20, dbTotal: 100, reason: 'OK' },
      { id: 'naukri', category: 'Browser Portal', status: 'blocked_or_gated', jobsFound: 0, dbTotal: 0, reason: 'Cloudflare challenge' }
    ],
    contactResearch: {
      jobsEvaluated: 10,
      companiesResearched: 5,
      contactsNewlyDiscovered: 3,
      draftsNewlyGenerated: 3
    }
  }, { outputDir: reportsDir });

  assert.ok(fs.existsSync(filePath));
  assert.equal(path.basename(filePath), '2026-12-01_run.md');
  const content = fs.readFileSync(filePath, 'utf8');
  assert.match(content, /CareerOS Daily Run Report — 2026-12-01/);
  assert.match(content, /CareerOS_Daily_Digest_2026-12-01\.xlsx/);
  assert.match(content, /greenhouse.*fetched/);
  assert.match(content, /naukri.*blocked_or_gated/);
});

const {
  parseJobDescriptionText,
  extractJobFromUrl,
  quickImportJob
} = await import('../src/discovery/jobImportService.js');

test('Universal Quick Import: parseJobDescriptionText extracts fields without fabricating missing company', () => {
  const parsed = parseJobDescriptionText(`
    Job Title: Junior Java Full Stack Developer
    Location: Bengaluru
    Experience: 0-2 years
    Skills: Java, Spring Boot, React, SQL, REST API
    Responsibilities: Build backend APIs and frontend views.
  `);

  assert.equal(parsed.title, 'Junior Java Full Stack Developer');
  assert.equal(parsed.company, '');
  assert.equal(parsed.extractionMeta.companySource, 'unavailable');
  assert.equal(parsed.location, 'Bengaluru');
  assert.equal(parsed.experienceMin, 0);
  assert.equal(parsed.experienceMax, 2);
  assert.ok(parsed.skills.includes('Java'));
  assert.ok(parsed.skills.includes('Spring Boot'));
});

test('Universal Quick Import: restricted URL fails honestly and preserves URL', async () => {
  const res = await extractJobFromUrl('https://www.naukri.com/java-developer-jobs-in-bengaluru', false);
  assert.equal(res.extractionSuccess, false);
  assert.match(res.extractionError, /anti-bot|paste/i);
  assert.equal(res.url, 'https://www.naukri.com/java-developer-jobs-in-bengaluru');
});

test('Universal Quick Import: manual preview, save, duplicate detection, and updateExisting work without duplicating', async () => {
  const preview = await quickImportJob({
    mode: 'manual',
    action: 'preview',
    job: {
      title: 'Associate Software Engineer',
      company: 'Gamma Systems',
      location: 'Bengaluru, India',
      workMode: 'hybrid',
      url: 'https://boards.greenhouse.io/gammasystems/jobs/998877',
      description: 'Fresher 0-1 years Java, Spring Boot, SQL developer role.'
    }
  });

  assert.equal(preview.success, true);
  assert.equal(preview.duplicate, false);
  assert.ok(preview.evaluation && typeof preview.evaluation.score === 'number');

  const saved = await quickImportJob({
    mode: 'manual',
    action: 'save',
    job: preview.extractedJob
  });
  assert.equal(saved.success, true);
  assert.equal(saved.duplicate, false);
  assert.ok(saved.jobId);

  const dupPreview = await quickImportJob({
    mode: 'manual',
    action: 'preview',
    job: {
      title: 'Associate Software Engineer',
      company: 'Gamma Systems',
      url: 'https://boards.greenhouse.io/gammasystems/jobs/998877',
      description: 'Updated longer description with Java, Spring Boot, PostgreSQL, Docker.'
    }
  });
  assert.equal(dupPreview.duplicate, true);
  assert.equal(dupPreview.existingJob.id, saved.jobId);

  const updated = await quickImportJob({
    mode: 'manual',
    action: 'save',
    updateExisting: true,
    job: {
      title: 'Associate Software Engineer',
      company: 'Gamma Systems',
      salary: '7 LPA',
      url: 'https://boards.greenhouse.io/gammasystems/jobs/998877',
      description: 'Updated longer description with Java, Spring Boot, PostgreSQL, Docker.'
    }
  });
  assert.equal(updated.duplicate, true);
  assert.equal(updated.updatedExisting, true);
  assert.equal(updated.jobId, saved.jobId);
});
