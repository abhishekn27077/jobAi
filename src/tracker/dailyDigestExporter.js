/**
 * CareerOS Phase 23 — Automatic Daily New Jobs Excel Digest
 * Generates formatted .xlsx workbooks (New Jobs, Strong Matches, Summary, Excluded)
 * with real clickable Apply URL hyperlinks and transactional checkpointing.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { getDatabase } from '../db/schema.js';
import { evaluateStrictFresherEligibility } from '../matcher/scoringEngine.js';
import { classifyDegreeRequirement } from '../matcher/degreeClassifier.js';
import { classifyJobFreshness, FRESHNESS_STATES } from '../matcher/qualityDetector.js';
import { isNonTechnicalExclusion, classifyJobCategory } from '../discovery/itTaxonomy.js';
import { classifyCompanySize } from '../intelligence/companyClassifier.js';
import { runRetentionCleanup } from '../utils/retentionManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_DIGEST_DIR = path.resolve(__dirname, '../../output/digests');

export function getDigestOutputDir() {
  return process.env.CAREEROS_DIGEST_DIR || DEFAULT_DIGEST_DIR;
}

export function formatIstDate(dateInput = new Date()) {
  const d = normalizeDate(dateInput);
  if (!d) return 'Unknown';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(d);
  const map = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

export function formatIstDateTime(dateInput = new Date()) {
  const d = normalizeDate(dateInput);
  if (!d) return 'Unknown';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  }).format(d) + ' IST';
}

function normalizeDate(val) {
  if (!val) return null;
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val;
  const s = String(val).trim();
  if (!s) return null;
  // SQLite datetime('now') produces 'YYYY-MM-DD HH:MM:SS' in UTC
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? s.replace(' ', 'T') + 'Z' : s;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

function toSqliteUtc(dateInput = new Date()) {
  const d = normalizeDate(dateInput) || new Date();
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function formatExperience(min, max) {
  if (min === null || min === undefined) {
    if (max === null || max === undefined) return 'Unknown';
    return `0-${max} yrs`;
  }
  if (max === null || max === undefined) return `${min}+ yrs`;
  return min === max ? `${min} yrs` : `${min}-${max} yrs`;
}

function safeParseSkills(raw) {
  if (!raw) return '';
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.slice(0, 8).join(', ') : String(raw);
  } catch {
    return String(raw);
  }
}

export function getSafeDigestFilePath(fileName) {
  if (!fileName || !/^[a-zA-Z0-9._-]+\.xlsx$/.test(fileName)) {
    throw new Error('Invalid digest file name.');
  }
  const dir = getDigestOutputDir();
  const resolved = path.resolve(dir, fileName);
  const resolvedDir = path.resolve(dir);
  if (!resolved.startsWith(resolvedDir + path.sep) && resolved !== resolvedDir) {
    throw new Error('Access denied: Path traversal detected.');
  }
  return resolved;
}

export function getLastSuccessfulDigest() {
  const db = getDatabase();
  return db.prepare(`
    SELECT * FROM digest_exports
    WHERE status = 'success' AND export_type = 'since_last_digest'
    ORDER BY id DESC LIMIT 1
  `).get() || null;
}

export function listDigestExports(limit = 20) {
  const db = getDatabase();
  return db.prepare(`
    SELECT id, export_type, period_start, period_end, job_count, strong_match_count,
           excluded_count, file_name, status, summary_json, error_message, created_at
    FROM digest_exports
    ORDER BY id DESC
    LIMIT ?
  `).all(Math.max(1, Math.min(100, Number(limit) || 20))).map(row => {
    let summary = {};
    try { summary = row.summary_json ? JSON.parse(row.summary_json) : {}; } catch { summary = {}; }
    const fileExists = row.file_name ? fs.existsSync(getSafeDigestFilePath(row.file_name)) : false;
    return {
      ...row,
      summary,
      fileExists,
      generatedAtIst: formatIstDateTime(row.created_at),
      downloadUrl: row.file_name && fileExists ? `/api/digest/download/${encodeURIComponent(row.file_name)}` : null
    };
  });
}

function styleHeaderRow(sheet) {
  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
  headerRow.alignment = { vertical: 'middle', horizontal: 'left' };
  headerRow.height = 22;
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  if (sheet.columnCount > 0) {
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: sheet.columnCount }
    };
  }
}

export async function generateDailyDigestExcel({
  mode = 'since_last_digest',
  periodStart = null,
  periodEnd = null,
  selectedDate = null,
  allowEmpty = false,
  strictFresher = true,
  maxAgeDays = 7,
  sweepMeta = null
} = {}) {
  const db = getDatabase();
  const now = new Date();
  const cutoffUtc = toSqliteUtc(periodEnd || now);

  let startUtc = periodStart ? toSqliteUtc(periodStart) : null;
  const lastSuccess = getLastSuccessfulDigest();

  if (mode === 'since_last_digest') {
    if (!startUtc) {
      startUtc = lastSuccess?.period_end || toSqliteUtc(new Date(now.getTime() - 24 * 60 * 60 * 1000));
    }
  } else if (mode === 'last_24_hours') {
    startUtc = toSqliteUtc(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  } else if (mode === 'selected_date') {
    const target = selectedDate || formatIstDate(now);
    startUtc = `${target} 00:00:00`;
  } else if (mode === 'strong_matches_only') {
    startUtc = lastSuccess?.period_end || toSqliteUtc(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  } else {
    throw new Error(`Unsupported digest export mode "${mode}".`);
  }

  // Query all jobs created within window
  const windowRows = db.prepare(`
    SELECT j.*,
           e.score as eval_score,
           e.recommendation as eval_recommendation,
           e.skills_matched as eval_skills_matched,
           e.skills_missing as eval_skills_missing
    FROM jobs j
    LEFT JOIN job_evaluations e ON e.job_id = j.id
    WHERE j.created_at > ? AND j.created_at <= ?
    ORDER BY COALESCE(e.score, 0) DESC, j.created_at DESC, j.id DESC
  `).all(startUtc, cutoffUtc);

  // Already exported job IDs in previous successful default digests
  const previouslyExportedIds = new Set(
    db.prepare(`
      SELECT DISTINCT dei.job_id
      FROM digest_export_items dei
      JOIN digest_exports de ON de.id = dei.export_id
      WHERE de.status = 'success'
    `).all().map(r => r.job_id)
  );

  const eligible = [];
  const needsVerification = [];
  const excluded = [];
  const exclusionCounts = {
    alreadyApplied: 0,
    duplicate: 0,
    invalidOrRejected: 0,
    expired: 0,
    missingUrl: 0,
    alreadyExported: 0,
    experiencedExcluded: 0,
    unknownExperienceExcluded: 0,
    oldJobExcluded: 0,
    unknownDateExcluded: 0,
    irrelevantExcluded: 0
  };

  for (const row of windowRows) {
    const status = String(row.status || '').toLowerCase();
    const verif = String(row.verification_status || '').toLowerCase();
    const score = Number(row.eval_score ?? 0);
    const rec = String(row.eval_recommendation || 'REVIEW').toUpperCase();
    const companySize = row.company_size && row.company_size !== 'Unknown'
      ? row.company_size
      : classifyCompanySize(row.company, row.description, row.source);
    const category = classifyJobCategory(row);

    if (mode === 'since_last_digest' && previouslyExportedIds.has(row.id)) {
      exclusionCounts.alreadyExported++;
      excluded.push({ id: row.id, title: row.title, company: row.company, source: row.source, reason: 'Already exported in previous digest' });
      continue;
    }
    if (status === 'applied' || status === 'submitted' || status === 'user_submitted') {
      exclusionCounts.alreadyApplied++;
      excluded.push({ id: row.id, title: row.title, company: row.company, source: row.source, reason: 'Already applied' });
      continue;
    }
    if (status === 'duplicate') {
      exclusionCounts.duplicate++;
      excluded.push({ id: row.id, title: row.title, company: row.company, source: row.source, reason: 'Duplicate listing' });
      continue;
    }
    if (status === 'expired' || verif === 'expired' || verif === 'closed') {
      exclusionCounts.expired++;
      excluded.push({ id: row.id, title: row.title, company: row.company, source: row.source, reason: 'Expired or closed' });
      continue;
    }
    if (status === 'rejected' || status === 'archived' || rec === 'REJECTED') {
      exclusionCounts.invalidOrRejected++;
      excluded.push({ id: row.id, title: row.title, company: row.company, source: row.source, reason: status === 'archived' ? 'Archived' : 'Rejected / low relevance' });
      continue;
    }
    if (!row.url || !/^https?:\/\//i.test(row.url)) {
      exclusionCounts.missingUrl++;
      excluded.push({ id: row.id, title: row.title, company: row.company, source: row.source, reason: 'Missing valid application URL' });
      continue;
    }
    if (!row.title || !row.company) {
      exclusionCounts.invalidOrRejected++;
      excluded.push({ id: row.id, title: row.title || 'Unknown', company: row.company || 'Unknown', source: row.source, reason: 'Invalid job metadata' });
      continue;
    }
    if (isNonTechnicalExclusion(row)) {
      exclusionCounts.irrelevantExcluded++;
      excluded.push({ id: row.id, title: row.title, company: row.company, source: row.source, reason: 'Irrelevant / non-technical role' });
      continue;
    }

    const degreeEval = classifyDegreeRequirement(row.description || `${row.title} ${row.description || ''}`);
    const strictEval = evaluateStrictFresherEligibility(row, degreeEval);

    if (strictEval.status === 'EXPERIENCED_EXCLUDED') {
      exclusionCounts.experiencedExcluded++;
      excluded.push({ id: row.id, title: row.title, company: row.company, source: row.source, reason: strictEval.reason });
      continue;
    }
    if (strictEval.status === 'DEGREE_EXCLUDED') {
      exclusionCounts.invalidOrRejected++;
      excluded.push({ id: row.id, title: row.title, company: row.company, source: row.source, reason: strictEval.reason });
      continue;
    }

    const freshness = classifyJobFreshness(row);
    const postedTs = row.posted_at ? new Date(row.posted_at).getTime() : NaN;
    const ageDays = !Number.isNaN(postedTs) ? Math.max(0, Math.floor((now.getTime() - postedTs) / 86400000)) : null;

    if (freshness === FRESHNESS_STATES.STALE || (ageDays !== null && ageDays > 30)) {
      exclusionCounts.oldJobExcluded++;
      excluded.push({ id: row.id, title: row.title, company: row.company, source: row.source, reason: `Posted ${ageDays ?? '>30'} days ago (>30d stale)` });
      continue;
    }

    const uncertainReasons = [];
    if (strictFresher && strictEval.status === 'NEEDS_VERIFICATION') {
      exclusionCounts.unknownExperienceExcluded++;
      uncertainReasons.push('Unknown experience requirement');
    }
    if (freshness === FRESHNESS_STATES.UNKNOWN_DATE || ageDays === null) {
      exclusionCounts.unknownDateExcluded++;
      uncertainReasons.push('Unknown posting date');
    } else if (ageDays > maxAgeDays) {
      uncertainReasons.push(`Posted ${ageDays}d ago (older than ${maxAgeDays}d default window)`);
    }

    const enrichedRow = {
      ...row,
      score,
      recommendation: rec,
      companySize,
      category,
      ageDays,
      fresherStatus: strictEval.status,
      degreeEligibility: degreeEval.eligibilityStatus || degreeEval.classification || 'Review',
      skillsMatchedText: safeParseSkills(row.eval_skills_matched || row.required_skills),
      skillsMissingText: safeParseSkills(row.eval_skills_missing || ''),
      priorityLabel: score >= 75 ? 'Apply First' : (score >= 65 ? 'Strong Match' : 'Review'),
      isApplyFirst: score >= 75 && strictEval.status === 'ELIGIBLE',
      isStrongMatch: rec === 'RECOMMENDED' || score >= 65
    };

    if (uncertainReasons.length > 0) {
      needsVerification.push({ ...enrichedRow, verificationReason: uncertainReasons.join('; ') });
      continue;
    }

    if (mode === 'strong_matches_only' && !enrichedRow.isStrongMatch) {
      continue;
    }

    eligible.push(enrichedRow);
  }

  // Stable sort: Match Score DESC, Posted Age ASC, Discovered Date DESC
  eligible.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return String(b.created_at).localeCompare(String(a.created_at));
  });

  const applyFirstJobs = eligible.filter(j => j.isApplyFirst);
  const strongMatches = eligible.filter(j => j.isStrongMatch);

  const companyBreakdown = {};
  const categoryBreakdown = {};
  const locationBreakdown = {};
  for (const j of eligible) {
    companyBreakdown[j.companySize] = (companyBreakdown[j.companySize] || 0) + 1;
    categoryBreakdown[j.category] = (categoryBreakdown[j.category] || 0) + 1;
    const locKey = (j.location || 'Unknown').split(',')[0].trim() || 'Unknown';
    locationBreakdown[locKey] = (locationBreakdown[locKey] || 0) + 1;
  }

  const auditList = sweepMeta?.allSourcesAudit || [];
  const summaryData = {
    digestTitle: 'CareerOS Daily New Jobs Digest',
    generatedAtIst: formatIstDateTime(now),
    timezone: 'Asia/Kolkata',
    mode,
    periodStartUtc: startUtc,
    periodEndUtc: cutoffUtc,
    periodStartIst: formatIstDateTime(startUtc),
    periodEndIst: formatIstDateTime(cutoffUtc),
    totalDiscoveredInSweep: sweepMeta?.jobsDiscovered ?? windowRows.length,
    newlyEligibleJobs: eligible.length,
    jobsExported: eligible.length,
    applyFirstCount: applyFirstJobs.length,
    strongMatches: strongMatches.length,
    needsVerificationCount: needsVerification.length,
    jobsExcluded: excluded.length,
    alreadyAppliedExclusions: exclusionCounts.alreadyApplied,
    duplicateExclusions: exclusionCounts.duplicate,
    experiencedExclusions: exclusionCounts.experiencedExcluded,
    unknownExperienceExclusions: exclusionCounts.unknownExperienceExcluded,
    oldJobExclusions: exclusionCounts.oldJobExcluded,
    unknownDateExclusions: exclusionCounts.unknownDateExcluded,
    irrelevantExclusions: exclusionCounts.irrelevantExcluded,
    alreadyExportedExclusions: exclusionCounts.alreadyExported,
    invalidListings: exclusionCounts.invalidOrRejected,
    missingApplicationUrls: exclusionCounts.missingUrl,
    sourcesAttempted: sweepMeta?.totalSourcesAttempted ?? auditList.length,
    sourcesSucceeded: sweepMeta?.successfulSources ?? auditList.filter(s => s.status === 'fetched').length,
    sourcesPartial: auditList.filter(s => String(s.reason || '').includes('partial')).length,
    sourcesFailed: sweepMeta?.failedSources ?? auditList.filter(s => s.status === 'error').length,
    sourcesZeroResults: auditList.filter(s => s.status === 'zero_results').length,
    companyBreakdown,
    categoryBreakdown,
    locationBreakdown,
    sweepCompletionStatus: sweepMeta ? (sweepMeta.failedSources === 0 ? 'Completed' : 'Partial') : 'Manual Digest',
    exportStatus: eligible.length === 0 && needsVerification.length === 0 && !allowEmpty ? 'No New Jobs' : 'Success'
  };

  if (eligible.length === 0 && needsVerification.length === 0 && !allowEmpty) {
    return {
      success: true,
      exportStatus: 'no_new_jobs',
      fileName: null,
      filePath: null,
      downloadUrl: null,
      jobCount: 0,
      strongMatchCount: 0,
      needsVerificationCount: 0,
      excludedCount: excluded.length,
      summary: summaryData
    };
  }

  const dir = getDigestOutputDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const istDate = formatIstDate(now);
  const modeSuffix = mode === 'since_last_digest' ? '' : `_${mode}`;
  let fileName = `CareerOS_New_Jobs_${istDate}${modeSuffix}.xlsx`;
  if (fs.existsSync(path.join(dir, fileName))) {
    const timeTag = String(now.getTime()).slice(-6);
    fileName = `CareerOS_New_Jobs_${istDate}${modeSuffix}_${timeTag}.xlsx`;
  }
  const filePath = getSafeDigestFilePath(fileName);

  // Insert pending ledger record first
  const pendingInsert = db.prepare(`
    INSERT INTO digest_exports (
      export_type, period_start, period_end, job_count, strong_match_count,
      excluded_count, file_name, file_path, status, summary_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
  `).run(
    mode,
    startUtc,
    cutoffUtc,
    eligible.length,
    strongMatches.length,
    excluded.length,
    fileName,
    filePath,
    JSON.stringify(summaryData)
  );
  const exportId = Number(pendingInsert.lastInsertRowid);

  try {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'CareerOS';
    workbook.created = now;

    const MAIN_JOB_COLUMNS = [
      { header: 'Priority', key: 'priority', width: 15 },
      { header: 'Job Title', key: 'title', width: 32 },
      { header: 'Company', key: 'company', width: 22 },
      { header: 'Company Size', key: 'companySize', width: 17 },
      { header: 'Location', key: 'location', width: 22 },
      { header: 'Work Mode', key: 'workMode', width: 12 },
      { header: 'Experience', key: 'experience', width: 13 },
      { header: 'Fresher Eligibility', key: 'fresherElig', width: 18 },
      { header: 'Degree Eligibility', key: 'degreeElig', width: 18 },
      { header: 'Posted Date', key: 'postedDate', width: 14 },
      { header: 'Job Age', key: 'jobAge', width: 11 },
      { header: 'Match Score', key: 'score', width: 12 },
      { header: 'Match Category', key: 'category', width: 18 },
      { header: 'Skills Matched', key: 'skillsMatched', width: 26 },
      { header: 'Skills Missing', key: 'skillsMissing', width: 24 },
      { header: 'Discovered Date', key: 'discoveredDate', width: 22 },
      { header: 'Source', key: 'source', width: 14 },
      { header: 'Apply URL', key: 'applyUrl', width: 40 },
      { header: 'CareerOS Job ID', key: 'jobId', width: 14 },
      { header: 'Last Verified', key: 'lastVerified', width: 20 }
    ];

    const writeEligibleRows = (sheet, rowsList) => {
      sheet.columns = MAIN_JOB_COLUMNS;
      styleHeaderRow(sheet);
      for (const j of rowsList) {
        const r = sheet.addRow({
          priority: j.priorityLabel,
          title: j.title,
          company: j.company,
          companySize: j.companySize || 'Unknown',
          location: j.location || 'Unknown',
          workMode: j.work_mode || 'onsite',
          experience: formatExperience(j.experience_min, j.experience_max),
          fresherElig: j.fresherStatus,
          degreeElig: j.degreeEligibility,
          postedDate: j.posted_at ? formatIstDate(j.posted_at) : 'Unknown',
          jobAge: j.ageDays !== null ? `${j.ageDays}d` : 'Unknown',
          score: Math.round(j.score),
          category: j.category || j.recommendation,
          skillsMatched: j.skillsMatchedText || '',
          skillsMissing: j.skillsMissingText || '',
          discoveredDate: formatIstDateTime(j.created_at),
          source: j.source,
          applyUrl: { text: j.url, hyperlink: j.url },
          jobId: j.id,
          lastVerified: j.last_verified_at ? formatIstDateTime(j.last_verified_at) : 'Unverified'
        });
        r.getCell('title').alignment = { wrapText: true, vertical: 'top' };
        r.getCell('location').alignment = { wrapText: true, vertical: 'top' };
        r.getCell('score').numFmt = '0';
        r.getCell('applyUrl').font = { color: { argb: 'FF2563EB' }, underline: true };
      }
    };

    // Sheet 1: Apply First
    writeEligibleRows(workbook.addWorksheet('Apply First'), applyFirstJobs);

    // Sheet 2: Strong Matches
    writeEligibleRows(workbook.addWorksheet('Strong Matches'), strongMatches);

    // Sheet 3: All Eligible Jobs
    writeEligibleRows(workbook.addWorksheet('All Eligible Jobs'), eligible);

    // Sheet 4: Company Categories
    const sComp = workbook.addWorksheet('Company Categories');
    sComp.columns = [
      { header: 'Company Size', key: 'size', width: 22 },
      { header: 'Eligible Jobs', key: 'count', width: 16 },
      { header: 'Sample Companies', key: 'samples', width: 55 }
    ];
    styleHeaderRow(sComp);
    for (const size of ['MNC / Enterprise', 'Mid-size', 'Startup', 'Unknown']) {
      const matching = eligible.filter(j => (j.companySize || 'Unknown') === size);
      const uniqueCos = Array.from(new Set(matching.map(j => j.company))).slice(0, 8).join(', ');
      sComp.addRow({ size, count: matching.length, samples: uniqueCos || '—' });
    }

    // Sheet 5: Needs Verification
    const sNeeds = workbook.addWorksheet('Needs Verification');
    sNeeds.columns = [
      { header: 'Job Title', key: 'title', width: 32 },
      { header: 'Company', key: 'company', width: 22 },
      { header: 'Company Size', key: 'companySize', width: 17 },
      { header: 'Experience', key: 'experience', width: 13 },
      { header: 'Posted Date', key: 'postedDate', width: 14 },
      { header: 'Match Score', key: 'score', width: 12 },
      { header: 'Verification Reason', key: 'reason', width: 40 },
      { header: 'Source', key: 'source', width: 14 },
      { header: 'Apply URL', key: 'applyUrl', width: 40 },
      { header: 'CareerOS Job ID', key: 'jobId', width: 14 }
    ];
    styleHeaderRow(sNeeds);
    for (const j of needsVerification.slice(0, 300)) {
      const r = sNeeds.addRow({
        title: j.title,
        company: j.company,
        companySize: j.companySize || 'Unknown',
        experience: formatExperience(j.experience_min, j.experience_max),
        postedDate: j.posted_at ? formatIstDate(j.posted_at) : 'Unknown',
        score: Math.round(j.score),
        reason: j.verificationReason,
        source: j.source,
        applyUrl: { text: j.url, hyperlink: j.url },
        jobId: j.id
      });
      r.getCell('applyUrl').font = { color: { argb: 'FF2563EB' }, underline: true };
    }

    // Sheet 6: Excluded
    const sExcluded = workbook.addWorksheet('Excluded');
    sExcluded.columns = [
      { header: 'CareerOS Job ID', key: 'jobId', width: 16 },
      { header: 'Job Title', key: 'title', width: 34 },
      { header: 'Company', key: 'company', width: 22 },
      { header: 'Source', key: 'source', width: 16 },
      { header: 'Exclusion Reason', key: 'reason', width: 40 }
    ];
    styleHeaderRow(sExcluded);
    for (const ex of excluded.slice(0, 300)) {
      sExcluded.addRow({
        jobId: ex.id,
        title: ex.title,
        company: ex.company,
        source: ex.source,
        reason: ex.reason
      });
    }

    // Sheet 7: Source & Search Summary
    const sSummary = workbook.addWorksheet('Source & Search Summary');
    sSummary.columns = [
      { header: 'Metric', key: 'metric', width: 36 },
      { header: 'Value', key: 'value', width: 52 }
    ];
    styleHeaderRow(sSummary);
    const summaryRows = [
      ['Digest Title', summaryData.digestTitle],
      ['Generated Timestamp', summaryData.generatedAtIst],
      ['Timezone', summaryData.timezone],
      ['Export Mode', summaryData.mode],
      ['Digest Period Start', summaryData.periodStartIst],
      ['Digest Period End', summaryData.periodEndIst],
      ['Sources Attempted', summaryData.sourcesAttempted],
      ['Sources Succeeded', summaryData.sourcesSucceeded],
      ['Sources Partially Succeeded', summaryData.sourcesPartial],
      ['Sources Failed', summaryData.sourcesFailed],
      ['Sources With Zero Results', summaryData.sourcesZeroResults],
      ['Total Jobs Discovered in Sweep', summaryData.totalDiscoveredInSweep],
      ['Apply First Count', summaryData.applyFirstCount],
      ['Strong Matches Count', summaryData.strongMatches],
      ['Needs Verification Count', summaryData.needsVerificationCount],
      ['Total Eligible Jobs Exported', summaryData.jobsExported],
      ['Experienced Exclusions', summaryData.experiencedExclusions],
      ['Unknown Experience (Needs Verification)', summaryData.unknownExperienceExclusions],
      ['Old Job Exclusions (>30d)', summaryData.oldJobExclusions],
      ['Unknown Date (Needs Verification)', summaryData.unknownDateExclusions],
      ['Irrelevant Exclusions', summaryData.irrelevantExclusions],
      ['Already Applied Exclusions', summaryData.alreadyAppliedExclusions],
      ['Already Exported Exclusions', summaryData.alreadyExportedExclusions],
      ['Duplicate Exclusions', summaryData.duplicateExclusions],
      ['Invalid / Rejected Listings', summaryData.invalidListings],
      ['Missing Application URLs', summaryData.missingApplicationUrls],
      ['Company Classification Breakdown', JSON.stringify(summaryData.companyBreakdown)],
      ['Category Breakdown', JSON.stringify(summaryData.categoryBreakdown)],
      ['Location Breakdown', JSON.stringify(summaryData.locationBreakdown)],
      ['Sweep Completion Status', summaryData.sweepCompletionStatus],
      ['Export Status', summaryData.exportStatus]
    ];
    for (const [metric, value] of summaryRows) {
      sSummary.addRow({ metric, value });
    }

    await workbook.xlsx.writeFile(filePath);
    if (!fs.existsSync(filePath)) {
      throw new Error('Generated Excel file was not found on disk after write.');
    }

    // Transactional checkpoint commit
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(`UPDATE digest_exports SET status = 'success' WHERE id = ?`).run(exportId);
      const insertItem = db.prepare(`
        INSERT OR IGNORE INTO digest_export_items (export_id, job_id, canonical_url, sheet_name)
        VALUES (?, ?, ?, ?)
      `);
      for (const j of eligible) {
        insertItem.run(exportId, j.id, j.canonical_url || j.url, 'All Eligible Jobs');
      }
      for (const j of needsVerification) {
        insertItem.run(exportId, j.id, j.canonical_url || j.url, 'Needs Verification');
      }
      db.exec('COMMIT');
    } catch (txErr) {
      db.exec('ROLLBACK');
      throw txErr;
    }

    try {
      runRetentionCleanup(db, { retentionDays: 2, vacuum: false });
    } catch { /* non-fatal cleanup */ }

    return {
      success: true,
      exportId,
      exportStatus: 'success',
      mode,
      fileName,
      filePath,
      downloadUrl: `/api/digest/download/${encodeURIComponent(fileName)}`,
      jobCount: eligible.length,
      applyFirstCount: applyFirstJobs.length,
      strongMatchCount: strongMatches.length,
      needsVerificationCount: needsVerification.length,
      excludedCount: excluded.length,
      summary: summaryData
    };
  } catch (err) {
    db.prepare(`UPDATE digest_exports SET status = 'failed', error_message = ? WHERE id = ?`)
      .run(err.message, exportId);
    return {
      success: false,
      exportId,
      exportStatus: 'failed',
      error: err.message,
      fileName: null,
      filePath: null,
      downloadUrl: null,
      jobCount: 0,
      strongMatchCount: 0,
      excludedCount: excluded.length,
      summary: { ...summaryData, exportStatus: `Failed: ${err.message}` }
    };
  }
}
