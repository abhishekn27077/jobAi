/**
 * CareerOS Phase 29 — Unified Master Job Tracker & Continuously Updated Excel
 * Includes ALL valid stored jobs in CareerOS_Master_Job_Tracker.xlsx across 3 clean sheets:
 *   1. Master Job Tracker (13 essential columns)
 *   2. Overview (live summary metrics)
 *   3. Application Log (CareerOS Job ID, Title, Company, Date, Status, Notes, Follow-up Date)
 */

import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { getDatabase } from '../db/schema.js';
import { getDigestOutputDir, formatIstDate, formatIstDateTime } from './dailyDigestExporter.js';
import { classifyCompanySize } from '../intelligence/companyClassifier.js';
import { normalizeCanonicalUrl } from '../discovery/urlNormalizer.js';

export const MASTER_TRACKER_FILENAME = 'CareerOS_Master_Job_Tracker.xlsx';

export const MASTER_TRACKER_COLUMNS = [
  { header: 'Application Status', key: 'appStatus', width: 18 },
  { header: 'Priority', key: 'priority', width: 15 },
  { header: 'Job Title', key: 'title', width: 34 },
  { header: 'Company', key: 'company', width: 22 },
  { header: 'Company Type', key: 'companyType', width: 18 },
  { header: 'Experience', key: 'experience', width: 15 },
  { header: 'Location', key: 'location', width: 22 },
  { header: 'Posted Date', key: 'postedDate', width: 14 },
  { header: 'First Discovered', key: 'firstDiscovered', width: 20 },
  { header: 'Last Seen', key: 'lastSeen', width: 20 },
  { header: 'Source', key: 'source', width: 15 },
  { header: 'Match Score', key: 'matchScore', width: 13 },
  { header: 'Job Link', key: 'jobLink', width: 42 }
];

export const EXCEL_APPLICATION_STATUSES = [
  'Not Applied',
  'Applied',
  'Interview',
  'Rejected',
  'Offer',
  'Closed'
];

export const EXCEL_PRIORITIES = [
  'Apply First',
  'Strong Match',
  'Review'
];

const DB_TO_EXCEL_STATUS = {
  discovered: 'Not Applied',
  saved: 'Not Applied',
  interested: 'Not Applied',
  preparing: 'Not Applied',
  ready_for_review: 'Not Applied',
  submission_verification_pending: 'Not Applied',
  applied: 'Applied',
  submitted: 'Applied',
  user_submitted: 'Applied',
  recruiter_contacted: 'Applied',
  assessment: 'Interview',
  interview: 'Interview',
  interviewing: 'Interview',
  offer: 'Offer',
  rejected: 'Rejected',
  withdrawn: 'Closed',
  closed: 'Closed',
  expired: 'Closed'
};

const EXCEL_TO_DB_STATUS = {
  'Not Applied': 'saved',
  'Applied': 'applied',
  'Interview': 'interview',
  'Rejected': 'rejected',
  'Offer': 'offer',
  'Closed': 'closed'
};

export function getMasterTrackerPath() {
  return path.join(getDigestOutputDir(), MASTER_TRACKER_FILENAME);
}

export function isExactBengaluruLocation(location = '') {
  const loc = String(location || '').toLowerCase();
  return /\b(bengaluru|bangalore|whitefield|electronic city|koramangala|indiranagar|marathahalli)\b/i.test(loc);
}

function formatExp(min, max) {
  if (min === null || min === undefined) {
    return max !== null && max !== undefined ? `0-${max} yrs` : 'Unknown';
  }
  if (max === null || max !== undefined && max !== min) {
    if (max === null || max === undefined) return min === 0 ? 'Fresher (0 yrs)' : `${min}+ yrs`;
    return `${min}-${max} yrs`;
  }
  return min === 0 ? 'Fresher (0 yrs)' : `${min} yrs`;
}

function cellText(val) {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'object' && val.text) return String(val.text).trim();
  return String(val).trim();
}

function styleHeader(sheet) {
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
  header.alignment = { vertical: 'middle', horizontal: 'left' };
  header.height = 24;
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  if (sheet.columnCount > 0) {
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sheet.columnCount } };
  }
}

function buildHiddenMetaLookup(wb) {
  const metaMap = new Map();
  const metaSheet = wb.getWorksheet('_CareerOS_Meta');
  if (!metaSheet) return metaMap;
  for (let r = 2; r <= metaSheet.rowCount; r++) {
    const row = metaSheet.getRow(r);
    const urlKey = cellText(row.getCell(1).value);
    const jobId = Number(cellText(row.getCell(2).value));
    if (urlKey && Number.isInteger(jobId) && jobId > 0) {
      metaMap.set(normalizeCanonicalUrl(urlKey) || urlKey, jobId);
    }
  }
  return metaMap;
}

/**
 * Reads existing user-entered Application Status, Priority, Notes, and Follow-up Date
 * from CareerOS_Master_Job_Tracker.xlsx keyed by CareerOS Job ID and canonical Job Link.
 */
export async function readExistingMasterTrackingEdits(filePath = getMasterTrackerPath()) {
  const byJobId = new Map();
  const byUrl = new Map();
  if (!fs.existsSync(filePath)) return { byJobId, byUrl };

  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(filePath);
    const metaMap = buildHiddenMetaLookup(wb);

    const sMain = wb.getWorksheet('Master Job Tracker');
    if (sMain) {
      const headers = [];
      sMain.getRow(1).eachCell((c, idx) => { headers[idx] = cellText(c.value); });
      const statusCol = headers.indexOf('Application Status');
      const prioCol = headers.indexOf('Priority');
      const linkCol = headers.indexOf('Job Link');

      if (linkCol > 0) {
        for (let r = 2; r <= sMain.rowCount; r++) {
          const row = sMain.getRow(r);
          const link = cellText(row.getCell(linkCol).value);
          if (!link) continue;
          const normLink = normalizeCanonicalUrl(link) || link;
          const jobId = metaMap.get(normLink) || null;
          const entry = {
            appStatus: statusCol > 0 ? cellText(row.getCell(statusCol).value) : '',
            priority: prioCol > 0 ? cellText(row.getCell(prioCol).value) : ''
          };
          if (jobId) byJobId.set(jobId, entry);
          byUrl.set(normLink, entry);
        }
      }
    }

    const sLog = wb.getWorksheet('Application Log');
    if (sLog) {
      const lHeaders = [];
      sLog.getRow(1).eachCell((c, idx) => { lHeaders[idx] = cellText(c.value); });
      const idCol = lHeaders.indexOf('CareerOS Job ID');
      const statusCol = lHeaders.indexOf('Application Status');
      const notesCol = lHeaders.indexOf('Notes');
      const followCol = lHeaders.indexOf('Follow-up Date');
      const dateCol = lHeaders.indexOf('Application Date');

      if (idCol > 0) {
        for (let r = 2; r <= sLog.rowCount; r++) {
          const row = sLog.getRow(r);
          const jobId = Number(cellText(row.getCell(idCol).value));
          if (!jobId) continue;
          const prev = byJobId.get(jobId) || {};
          byJobId.set(jobId, {
            ...prev,
            appStatus: (statusCol > 0 ? cellText(row.getCell(statusCol).value) : '') || prev.appStatus || '',
            notes: notesCol > 0 ? cellText(row.getCell(notesCol).value) : (prev.notes || ''),
            followUpDate: followCol > 0 ? cellText(row.getCell(followCol).value) : (prev.followUpDate || ''),
            appliedDate: dateCol > 0 ? cellText(row.getCell(dateCol).value) : (prev.appliedDate || '')
          });
        }
      }
    }
  } catch {
    // Non-fatal fallback to DB state
  }
  return { byJobId, byUrl };
}

/**
 * Refreshes CareerOS_Master_Job_Tracker.xlsx with ALL valid stored jobs in CareerOS,
 * regardless of experience, freshness, unknown dates, match score, or company size.
 * Preserves existing Application Status, Priority, Notes, Follow-up Date, and First Discovered.
 */
export async function refreshMasterJobTracker({ sweepStats = null } = {}) {
  const db = getDatabase();
  const dir = getDigestOutputDir();
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const filePath = getMasterTrackerPath();
  const { byJobId: prevById, byUrl: prevByUrl } = await readExistingMasterTrackingEdits(filePath);

  const rows = db.prepare(`
    SELECT j.*,
           e.score as eval_score,
           e.recommendation as eval_recommendation,
           a.id as app_id,
           a.status as app_status,
           a.applied_date as app_applied_date,
           a.notes as app_notes,
           a.follow_up_date as app_follow_up_date
    FROM jobs j
    LEFT JOIN job_evaluations e ON e.job_id = j.id
    LEFT JOIN applications a ON a.job_id = j.id
    WHERE COALESCE(j.status, 'discovered') NOT IN ('duplicate', 'dismissed')
    ORDER BY
      COALESCE(NULLIF(j.posted_at, ''), j.created_at) DESC,
      j.created_at DESC,
      COALESCE(e.score, 0) DESC,
      j.id DESC
  `).all();

  const seenCanonicalUrls = new Set();
  const tracked = [];
  let preservedCount = 0;
  let excludedCount = 0;

  for (const r of rows) {
    // Keep out only malformed records or duplicate canonical URLs
    if (!r.title || !r.company || !r.url || !/^https?:\/\//i.test(r.url)) {
      excludedCount++;
      continue;
    }
    const normUrl = normalizeCanonicalUrl(r.canonical_url || r.url) || r.url;
    if (seenCanonicalUrls.has(normUrl)) {
      excludedCount++;
      continue;
    }
    seenCanonicalUrls.add(normUrl);

    const excelEdit = prevById.get(r.id) || prevByUrl.get(normUrl);
    if (excelEdit && (excelEdit.notes || (excelEdit.appStatus && excelEdit.appStatus !== 'Not Applied'))) {
      preservedCount++;
    }

    const score = Math.round(Number(r.eval_score ?? 0));
    const defaultPriority = score >= 75 ? 'Apply First' : (score >= 65 ? 'Strong Match' : 'Review');
    const priority = EXCEL_PRIORITIES.includes(excelEdit?.priority) ? excelEdit.priority : defaultPriority;

    const dbExcelStatus = DB_TO_EXCEL_STATUS[String(r.app_status || r.status || 'discovered').toLowerCase()] || 'Not Applied';
    const appStatus = (r.app_id && dbExcelStatus !== 'Not Applied')
      ? dbExcelStatus
      : (EXCEL_APPLICATION_STATUSES.includes(excelEdit?.appStatus) ? excelEdit.appStatus : dbExcelStatus);

    const companyType = (r.company_size && r.company_size !== 'Unknown')
      ? r.company_size
      : classifyCompanySize(r.company, r.description, r.source);

    tracked.push({
      jobId: r.id,
      canonicalUrl: normUrl,
      appStatus,
      priority,
      title: r.title,
      company: r.company,
      companyType,
      experience: formatExp(r.experience_min, r.experience_max),
      location: r.location || 'India',
      workMode: r.work_mode || 'onsite',
      postedDate: r.posted_at ? formatIstDate(r.posted_at) : 'Unknown',
      postedAtRaw: r.posted_at || null,
      firstDiscovered: r.created_at ? formatIstDateTime(r.created_at) : 'Unknown',
      createdAtRaw: r.created_at || null,
      lastSeen: r.last_seen_at ? formatIstDateTime(r.last_seen_at) : (r.updated_at ? formatIstDateTime(r.updated_at) : 'Unknown'),
      source: r.source || 'direct',
      matchScore: score,
      url: r.url,
      appliedDate: (r.app_applied_date ? String(r.app_applied_date).slice(0, 10) : '') || excelEdit?.appliedDate || '',
      followUpDate: r.app_follow_up_date || excelEdit?.followUpDate || '',
      notes: r.app_notes || excelEdit?.notes || '',
      hasApp: Boolean(r.app_id)
    });
  }

  const nowMs = Date.now();
  const isNewInHours = (j, hours) => {
    const ref = j.postedAtRaw || j.createdAtRaw;
    if (!ref) return false;
    const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(ref) ? ref.replace(' ', 'T') + 'Z' : ref;
    const ts = new Date(iso).getTime();
    return !Number.isNaN(ts) && (nowMs - ts) <= hours * 3600000;
  };

  const overviewCounts = {
    totalJobs: tracked.length,
    new24h: tracked.filter(j => isNewInHours(j, 24)).length,
    new7d: tracked.filter(j => isNewInHours(j, 168)).length,
    notApplied: tracked.filter(j => j.appStatus === 'Not Applied').length,
    applied: tracked.filter(j => j.appStatus === 'Applied').length,
    interview: tracked.filter(j => j.appStatus === 'Interview').length,
    strongMatches: tracked.filter(j => j.matchScore >= 65).length,
    bengaluru: tracked.filter(j => isExactBengaluruLocation(j.location)).length,
    remote: tracked.filter(j => j.workMode === 'remote' || /\bremote\b/i.test(j.location)).length,
    mnc: tracked.filter(j => j.companyType === 'MNC / Enterprise').length,
    startup: tracked.filter(j => j.companyType === 'Startup').length,
    midSize: tracked.filter(j => j.companyType === 'Mid-size').length
  };

  const prevVersion = db.prepare("SELECT COALESCE(MAX(file_version), 0) as v FROM master_tracker_history WHERE action_type = 'refresh' AND status = 'success'").get()?.v || 0;
  const nextVersion = prevVersion + 1;

  const wb = new ExcelJS.Workbook();
  wb.creator = 'CareerOS';
  wb.created = new Date();

  // Sheet 1: Master Job Tracker (13 clean columns)
  const sMain = wb.addWorksheet('Master Job Tracker');
  sMain.columns = MASTER_TRACKER_COLUMNS;
  styleHeader(sMain);

  for (const j of tracked) {
    const row = sMain.addRow({
      appStatus: j.appStatus,
      priority: j.priority,
      title: j.title,
      company: j.company,
      companyType: j.companyType,
      experience: j.experience,
      location: j.location,
      postedDate: j.postedDate,
      firstDiscovered: j.firstDiscovered,
      lastSeen: j.lastSeen,
      source: j.source,
      matchScore: j.matchScore,
      jobLink: { text: j.url, hyperlink: j.url }
    });
    row.getCell('appStatus').dataValidation = {
      type: 'list',
      allowBlank: false,
      formulae: [`"${EXCEL_APPLICATION_STATUSES.join(',')}"`]
    };
    row.getCell('priority').dataValidation = {
      type: 'list',
      allowBlank: false,
      formulae: [`"${EXCEL_PRIORITIES.join(',')}"`]
    };
    row.getCell('matchScore').numFmt = '0';
    row.getCell('jobLink').font = { color: { argb: 'FF2563EB' }, underline: true };
  }

  if (tracked.length > 0) {
    sMain.addConditionalFormatting({
      ref: `A2:A${tracked.length + 1}`,
      rules: [
        { type: 'containsText', operator: 'containsText', text: 'Applied', style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFD1FAE5' } } } },
        { type: 'containsText', operator: 'containsText', text: 'Interview', style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFDBEAFE' } } } },
        { type: 'containsText', operator: 'containsText', text: 'Offer', style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFBBF7D0' } } } },
        { type: 'containsText', operator: 'containsText', text: 'Rejected', style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFEE2E2' } } } }
      ]
    });
    sMain.addConditionalFormatting({
      ref: `B2:B${tracked.length + 1}`,
      rules: [
        { type: 'containsText', operator: 'containsText', text: 'Apply First', style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFDCFCE7' } } } },
        { type: 'containsText', operator: 'containsText', text: 'Strong Match', style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFE0F2FE' } } } }
      ]
    });
  }

  // Sheet 2: Overview
  const sOverview = wb.addWorksheet('Overview');
  sOverview.columns = [
    { header: 'Metric', key: 'metric', width: 32 },
    { header: 'Value', key: 'value', width: 28 }
  ];
  styleHeader(sOverview);
  const overviewRows = [
    ['Total jobs', overviewCounts.totalJobs],
    ['New jobs in last 24 hours', overviewCounts.new24h],
    ['New jobs in last 7 days', overviewCounts.new7d],
    ['Not Applied', overviewCounts.notApplied],
    ['Applied', overviewCounts.applied],
    ['Interview', overviewCounts.interview],
    ['Strong Matches', overviewCounts.strongMatches],
    ['Bengaluru', overviewCounts.bengaluru],
    ['Remote', overviewCounts.remote],
    ['MNC / Enterprise', overviewCounts.mnc],
    ['Startup', overviewCounts.startup],
    ['Mid-size', overviewCounts.midSize],
    ['Last updated (IST)', formatIstDateTime(new Date())]
  ];
  for (const [metric, value] of overviewRows) sOverview.addRow({ metric, value });

  // Sheet 3: Application Log
  const sLog = wb.addWorksheet('Application Log');
  sLog.columns = [
    { header: 'CareerOS Job ID', key: 'jobId', width: 16 },
    { header: 'Job Title', key: 'title', width: 34 },
    { header: 'Company', key: 'company', width: 22 },
    { header: 'Application Date', key: 'appliedDate', width: 16 },
    { header: 'Application Status', key: 'appStatus', width: 18 },
    { header: 'Notes', key: 'notes', width: 38 },
    { header: 'Follow-up Date', key: 'followUpDate', width: 16 }
  ];
  styleHeader(sLog);
  const activeApps = tracked.filter(j => j.hasApp || j.appStatus !== 'Not Applied' || j.notes || j.appliedDate || j.followUpDate);
  for (const j of activeApps) {
    sLog.addRow({
      jobId: j.jobId,
      title: j.title,
      company: j.company,
      appliedDate: j.appliedDate,
      appStatus: j.appStatus,
      notes: j.notes,
      followUpDate: j.followUpDate
    });
  }

  // Hidden internal identity map so Sheet 1 stays 13 clean columns without exposing CareerOS Job ID
  const metaSheet = wb.addWorksheet('_CareerOS_Meta', { state: 'veryHidden' });
  metaSheet.addRow(['canonical_url', 'job_id']);
  for (const j of tracked) {
    metaSheet.addRow([j.canonicalUrl, j.jobId]);
  }

  const tmpPath = `${filePath}.tmp`;
  await wb.xlsx.writeFile(tmpPath);
  fs.renameSync(tmpPath, filePath);

  const historyDetails = {
    ...overviewCounts,
    excludedCount,
    newJobsAdded: sweepStats?.newJobsAdded ?? overviewCounts.new24h,
    updatedJobs: sweepStats?.updatedJobs ?? 0
  };

  db.prepare(`
    INSERT INTO master_tracker_history (
      action_type, file_name, file_version, jobs_included, newly_added_jobs, updated_jobs,
      preserved_tracking_fields, status, details_json
    ) VALUES ('refresh', ?, ?, ?, ?, ?, ?, 'success', ?)
  `).run(
    MASTER_TRACKER_FILENAME,
    nextVersion,
    tracked.length,
    historyDetails.newJobsAdded,
    historyDetails.updatedJobs,
    preservedCount,
    JSON.stringify(historyDetails)
  );

  return {
    success: true,
    fileName: MASTER_TRACKER_FILENAME,
    filePath,
    downloadUrl: '/api/master-tracker/download',
    fileVersion: nextVersion,
    jobsIncluded: tracked.length,
    preservedTrackingFields: preservedCount,
    excludedCount,
    counts: overviewCounts,
    refreshedAtIst: formatIstDateTime(new Date())
  };
}

/**
 * Validates and previews or commits supported tracking edits (Application Status, Notes, Follow-up Date)
 * from an uploaded Master Tracker .xlsx workbook using stable Job Link / CareerOS Job ID identity.
 */
export async function syncMasterTrackerFromBuffer(buffer, { commit = false } = {}) {
  const db = getDatabase();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);

  const mainSheet = wb.getWorksheet('Master Job Tracker');
  if (!mainSheet) {
    throw new Error('Invalid workbook: missing required "Master Job Tracker" sheet.');
  }

  const metaMap = buildHiddenMetaLookup(wb);
  const headers = [];
  mainSheet.getRow(1).eachCell((c, idx) => { headers[idx] = cellText(c.value); });
  const statusCol = headers.indexOf('Application Status');
  const linkCol = headers.indexOf('Job Link');
  if (statusCol <= 0 || linkCol <= 0) {
    throw new Error('Invalid columns on "Master Job Tracker": "Application Status" and "Job Link" are required.');
  }

  const logEditsById = new Map();
  const sLog = wb.getWorksheet('Application Log');
  if (sLog) {
    const lHeaders = [];
    sLog.getRow(1).eachCell((c, idx) => { lHeaders[idx] = cellText(c.value); });
    const lIdCol = lHeaders.indexOf('CareerOS Job ID');
    const lNotesCol = lHeaders.indexOf('Notes');
    const lFollowCol = lHeaders.indexOf('Follow-up Date');
    if (lIdCol > 0) {
      for (let r = 2; r <= sLog.rowCount; r++) {
        const row = sLog.getRow(r);
        const jid = Number(cellText(row.getCell(lIdCol).value));
        if (!jid) continue;
        logEditsById.set(jid, {
          notes: lNotesCol > 0 ? cellText(row.getCell(lNotesCol).value) : '',
          followUpDate: lFollowCol > 0 ? cellText(row.getCell(lFollowCol).value) : ''
        });
      }
    }
  }

  const seenIds = new Set();
  const toUpdate = [];
  const invalidRecords = [];
  const missingRecords = [];
  let unchangedCount = 0;

  for (let r = 2; r <= mainSheet.rowCount; r++) {
    const row = mainSheet.getRow(r);
    const rawLink = cellText(row.getCell(linkCol).value);
    if (!rawLink) continue;

    const excelStatus = cellText(row.getCell(statusCol).value);
    if (!EXCEL_APPLICATION_STATUSES.includes(excelStatus)) {
      invalidRecords.push({ row: r, url: rawLink, reason: `Invalid Application Status "${excelStatus}"` });
      continue;
    }

    const normLink = normalizeCanonicalUrl(rawLink) || rawLink;
    const metaId = metaMap.get(normLink) || null;
    const jobRow = metaId
      ? db.prepare('SELECT id, title, company, url, source FROM jobs WHERE id = ?').get(metaId)
      : db.prepare('SELECT id, title, company, url, source FROM jobs WHERE canonical_url = ? OR url = ? LIMIT 1').get(normLink, rawLink);

    if (!jobRow) {
      missingRecords.push({ row: r, url: rawLink });
      continue;
    }
    if (seenIds.has(jobRow.id)) {
      throw new Error(`Duplicate Job ID ${jobRow.id} found in row ${r}. Sync aborted.`);
    }
    seenIds.add(jobRow.id);

    const logExtra = logEditsById.get(jobRow.id) || {};
    const existingApp = db.prepare('SELECT * FROM applications WHERE job_id = ?').get(jobRow.id);
    const currentExcelStatus = DB_TO_EXCEL_STATUS[String(existingApp?.status || 'saved').toLowerCase()] || 'Not Applied';

    const notes = logExtra.notes ?? '';
    const followUpDate = logExtra.followUpDate ?? '';
    const hasDiff = (excelStatus !== currentExcelStatus) ||
      (notes && notes !== (existingApp?.notes || '')) ||
      (followUpDate && followUpDate !== (existingApp?.follow_up_date || ''));

    if (!hasDiff) {
      unchangedCount++;
    } else if (excelStatus === 'Not Applied' && !existingApp && !notes && !followUpDate) {
      unchangedCount++;
    } else {
      toUpdate.push({
        jobId: jobRow.id,
        jobRow,
        excelStatus,
        dbStatus: EXCEL_TO_DB_STATUS[excelStatus],
        notes,
        followUpDate,
        existingApp
      });
    }
  }

  if (!commit) {
    return {
      success: true,
      preview: true,
      toUpdateCount: toUpdate.length,
      unchangedCount,
      invalidRecords,
      missingRecords,
      changes: toUpdate.slice(0, 50).map(u => ({
        jobId: u.jobId,
        title: u.jobRow.title,
        company: u.jobRow.company,
        status: u.excelStatus,
        notes: u.notes,
        followUpDate: u.followUpDate
      }))
    };
  }

  if (invalidRecords.length > 0) {
    throw new Error(`Sync rejected: ${invalidRecords.length} invalid row(s) found (${invalidRecords[0].reason}).`);
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const item of toUpdate) {
      const { jobId, dbStatus, jobRow, existingApp, notes, followUpDate } = item;
      const isApplied = ['applied', 'interview', 'offer'].includes(dbStatus);
      const appliedDateVal = isApplied ? new Date().toISOString().slice(0, 10) : null;

      if (!existingApp) {
        db.prepare(`
          INSERT INTO applications (
            job_id, portal_type, resume_version, applied_date, user_approved,
            notes, status, job_url, job_source, follow_up_date
          ) VALUES (?, ?, 'v1_Resume.pdf', ?, ?, ?, ?, ?, ?, ?)
        `).run(
          jobId,
          jobRow.source || 'Direct',
          appliedDateVal,
          isApplied ? 1 : 0,
          notes || null,
          dbStatus,
          jobRow.url || '',
          jobRow.source || 'direct',
          followUpDate || null
        );
      } else {
        db.prepare(`
          UPDATE applications
          SET status = ?,
              applied_date = COALESCE(applied_date, ?),
              follow_up_date = COALESCE(NULLIF(?, ''), follow_up_date),
              notes = COALESCE(NULLIF(?, ''), notes),
              user_approved = CASE WHEN ? = 1 THEN 1 ELSE user_approved END,
              updated_at = datetime('now')
          WHERE job_id = ?
        `).run(
          dbStatus,
          appliedDateVal,
          followUpDate,
          notes,
          isApplied ? 1 : 0,
          jobId
        );
      }
    }

    db.prepare(`
      INSERT INTO master_tracker_history (
        action_type, file_name, synced_records, status, details_json
      ) VALUES ('sync_commit', ?, ?, 'success', ?)
    `).run(MASTER_TRACKER_FILENAME, toUpdate.length, JSON.stringify({ unchangedCount, missingRecords: missingRecords.length }));

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    success: true,
    preview: false,
    committedCount: toUpdate.length,
    unchangedCount,
    invalidRecords,
    missingRecords
  };
}

export function getMasterTrackerStatus() {
  const db = getDatabase();
  const filePath = getMasterTrackerPath();
  const fileExists = fs.existsSync(filePath);
  const lastRefresh = db.prepare("SELECT * FROM master_tracker_history WHERE action_type = 'refresh' ORDER BY id DESC LIMIT 1").get() || null;
  const lastScan = db.prepare('SELECT MAX(scanned_at) as ts FROM scan_history').get()?.ts || null;
  const history = db.prepare('SELECT * FROM master_tracker_history ORDER BY id DESC LIMIT 10').all();

  const dbCounts = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM jobs WHERE COALESCE(status, 'discovered') NOT IN ('duplicate', 'dismissed')) as totalTracked,
      (SELECT COUNT(*) FROM jobs WHERE COALESCE(status, 'discovered') NOT IN ('duplicate', 'dismissed') AND julianday('now') - julianday(COALESCE(posted_at, created_at)) <= 1) as new24h,
      (SELECT COUNT(*) FROM jobs WHERE COALESCE(status, 'discovered') NOT IN ('duplicate', 'dismissed') AND julianday('now') - julianday(COALESCE(posted_at, created_at)) <= 7) as new7d,
      (SELECT COUNT(*) FROM applications WHERE status IN ('applied', 'submitted', 'user_submitted', 'assessment', 'interview', 'offer')) as applied
  `).get();

  const totalTracked = dbCounts?.totalTracked || 0;
  const applied = dbCounts?.applied || 0;

  return {
    fileName: MASTER_TRACKER_FILENAME,
    fileExists,
    downloadUrl: fileExists ? '/api/master-tracker/download' : null,
    fileVersion: lastRefresh?.file_version || 0,
    lastRefreshAt: lastRefresh?.created_at || null,
    lastRefreshAtIst: lastRefresh?.created_at ? formatIstDateTime(lastRefresh.created_at) : 'Not refreshed yet',
    lastDiscoveryAtIst: lastScan ? formatIstDateTime(lastScan) : 'Not scanned yet',
    status: lastRefresh?.status || (fileExists ? 'ready' : 'not_generated'),
    counts: {
      totalTracked,
      new24h: dbCounts?.new24h || 0,
      new7d: dbCounts?.new7d || 0,
      applied,
      notApplied: Math.max(0, totalTracked - applied)
    },
    history
  };
}
