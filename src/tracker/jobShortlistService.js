/**
 * CareerOS Phase 30 — My Job Shortlist & Fresher Location Filter
 * Generates CareerOS_My_Job_Shortlist.xlsx from existing SQLite records (no discovery sweep),
 * prioritizing Bengaluru (1) -> Hyderabad (2) -> Mumbai (3) with strict fresher bucketing.
 */

import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { getDatabase } from '../db/schema.js';
import { getDigestOutputDir, formatIstDate } from './dailyDigestExporter.js';
import { classifyDegreeRequirement } from '../matcher/degreeClassifier.js';
import { isNonTechnicalExclusion } from '../discovery/itTaxonomy.js';
import { normalizeCanonicalUrl } from '../discovery/urlNormalizer.js';
import { EXCEL_APPLICATION_STATUSES } from './masterTrackerService.js';

export const SHORTLIST_FILENAME = 'CareerOS_My_Job_Shortlist.xlsx';

export const SHORTLIST_COLUMNS = [
  { header: 'Application Status', key: 'appStatus', width: 18 },
  { header: 'City Priority', key: 'cityPriorityLabel', width: 16 },
  { header: 'Job Title', key: 'title', width: 34 },
  { header: 'Company', key: 'company', width: 22 },
  { header: 'Location', key: 'location', width: 24 },
  { header: 'Experience', key: 'experience', width: 16 },
  { header: 'Job Type', key: 'jobType', width: 14 },
  { header: 'Posted Date', key: 'postedDate', width: 14 },
  { header: 'Match Score', key: 'matchScore', width: 13 },
  { header: 'Source', key: 'source', width: 15 },
  { header: 'Job Link', key: 'jobLink', width: 42 }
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

export function getShortlistPath() {
  return path.join(getDigestOutputDir(), SHORTLIST_FILENAME);
}

/**
 * Classifies target city priority strictly:
 * 1 = Bengaluru, 2 = Hyderabad, 3 = Mumbai, null = excluded (other cities/countries/generic remote).
 */
export function classifyTargetCityPriority(location = '', workMode = '') {
  const loc = String(location || '').trim();
  if (!loc) return null;

  const isBengaluru = /\b(bengaluru|bangalore|bangalore\s*urban|greater\s*bengaluru|whitefield|electronic\s*city|koramangala|indiranagar|marathahalli)\b/i.test(loc);
  if (isBengaluru) {
    return { rank: 1, city: 'Bengaluru', label: '1 - Bengaluru' };
  }

  const isHyderabad = /\b(hyderabad|greater\s*hyderabad|secunderabad|hitec\s*city|gachibowli|madhapur)\b/i.test(loc);
  if (isHyderabad) {
    return { rank: 2, city: 'Hyderabad', label: '2 - Hyderabad' };
  }

  const isMumbai = /\b(mumbai|mumbai\s*city|navi\s*mumbai|thane|andheri|powai|bkc)\b/i.test(loc);
  if (isMumbai) {
    return { rank: 3, city: 'Mumbai', label: '3 - Mumbai' };
  }

  // Generic remote or other cities/countries are excluded by default
  return null;
}

/**
 * Classifies job experience into:
 * - 'APPLY_FIRST' (Fresher / 0 / 0-1 / Graduate Trainee / Trainee / Entry-level / Intern)
 * - 'REVIEW_0_2' (0-2 years clearly stated)
 * - 'VERIFY_EXPERIENCE' (Unknown / unextracted / ambiguous, including unverified Junior)
 * - 'EXCLUDE' (1+ / 2+ / 3+ / 5+ years, Senior/Lead/Principal/Manager/Architect, non-tech, degree-restricted)
 */
export function classifyShortlistExperienceBucket(job = {}) {
  const title = String(job.title || '');
  const titleLower = title.toLowerCase();
  const desc = String(job.description || '');
  const combined = `${title} ${desc}`;

  if (isNonTechnicalExclusion(job)) {
    return { bucket: 'EXCLUDE', reason: 'Non-technical role' };
  }

  const degreeEval = classifyDegreeRequirement(desc || combined);
  if (degreeEval.isStrictlyIneligible) {
    return { bucket: 'EXCLUDE', reason: `Degree restricted: ${degreeEval.reason}` };
  }

  if (/\b(senior|sr\.?|lead|principal|staff|architect|director|head\s+of|vp|manager|experienced\s+consultant)\b/i.test(titleLower)) {
    return { bucket: 'EXCLUDE', reason: 'Senior / Lead / Manager role' };
  }

  const structMin = job.experience_min !== undefined && job.experience_min !== null ? Number(job.experience_min) : null;
  const structMax = job.experience_max !== undefined && job.experience_max !== null ? Number(job.experience_max) : null;

  let expMin = structMin;
  let expMax = structMax;

  if (expMin === null) {
    const rangeMatch = combined.match(/\b(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*\+?\s*(?:years?|yrs?)\b/i);
    if (rangeMatch) {
      expMin = Number(rangeMatch[1]);
      expMax = Number(rangeMatch[2]);
    } else {
      const plusMatch = combined.match(/(?:minimum|at\s+least|min\.?|requires?)\s*(\d{1,2})\s*\+?\s*(?:years?|yrs?)\b/i)
        || combined.match(/\b(\d{1,2})\s*\+\s*(?:years?|yrs?)\b/i);
      if (plusMatch) {
        expMin = Number(plusMatch[1]);
      }
    }
  }

  // Explicit 1+ / 2+ / 3+ / 4+ / 5+ years -> Exclude
  if (expMin !== null && expMin >= 1) {
    return { bucket: 'EXCLUDE', reason: `Requires ${expMin}+ years experience` };
  }

  // Clearly stated 0-2 years -> Review 0-2 Years
  if (expMin === 0 && expMax === 2) {
    return { bucket: 'REVIEW_0_2', reason: '0-2 years stated' };
  }
  if (/\b0\s*(?:-|–|to)\s*2\s*(?:years?|yrs?)\b/i.test(combined)) {
    return { bucket: 'REVIEW_0_2', reason: '0-2 years stated in JD' };
  }

  // Strict fresher signals (0, 0-1, fresher, graduate trainee, trainee, entry-level, technical internship)
  const strictFresherRegex = /\b(fresher|freshers|0\s*[-–to]+\s*1\s*(?:years?|yrs?)|0\s*(?:years?|yrs?)|0\+\s*(?:years?|yrs?)|graduate\s*(?:software\s*)?(?:engineer\s*)?trainee|entry[\s-]level|no\s+prior\s+experience|2025\s*batch|2026\s*batch)\b/i;
  const traineeOrInternTitle = /\b(intern|internship|trainee|graduate)\b/i;

  if ((expMin === 0 && (expMax === null || expMax <= 1)) || strictFresherRegex.test(combined) || traineeOrInternTitle.test(titleLower)) {
    return { bucket: 'APPLY_FIRST', reason: 'Fresher / 0-1 yr / Graduate Trainee / Entry-level' };
  }

  // Unknown or ambiguous (e.g. Junior without explicit 0/0-1/fresher confirmation) -> Verify Experience
  return { bucket: 'VERIFY_EXPERIENCE', reason: 'Experience unknown or ambiguous — verify manually' };
}

function formatExpDisplay(min, max, bucket) {
  if (min !== null && min !== undefined) {
    if (max !== null && max !== undefined && max !== min) return `${min}-${max} yrs`;
    return min === 0 ? 'Fresher (0 yrs)' : `${min}+ yrs`;
  }
  if (bucket === 'APPLY_FIRST') return 'Fresher / 0-1 yrs';
  if (bucket === 'REVIEW_0_2') return '0-2 yrs';
  return 'Unknown';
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

async function readExistingShortlistEdits(filePath) {
  const byJobId = new Map();
  const byUrl = new Map();
  if (!fs.existsSync(filePath)) return { byJobId, byUrl };

  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(filePath);

    const metaMap = new Map();
    const metaSheet = wb.getWorksheet('_CareerOS_Shortlist_Meta');
    if (metaSheet) {
      for (let r = 2; r <= metaSheet.rowCount; r++) {
        const urlKey = cellText(metaSheet.getRow(r).getCell(1).value);
        const jid = Number(cellText(metaSheet.getRow(r).getCell(2).value));
        if (urlKey && jid) metaMap.set(normalizeCanonicalUrl(urlKey) || urlKey, jid);
      }
    }

    for (const sName of ['Apply First', 'Verify Experience', 'Review 0–2 Years']) {
      const sheet = wb.getWorksheet(sName);
      if (!sheet) continue;
      const headers = [];
      sheet.getRow(1).eachCell((c, idx) => { headers[idx] = cellText(c.value); });
      const statusCol = headers.indexOf('Application Status');
      const linkCol = headers.indexOf('Job Link');
      if (statusCol <= 0 || linkCol <= 0) continue;

      for (let r = 2; r <= sheet.rowCount; r++) {
        const row = sheet.getRow(r);
        const link = cellText(row.getCell(linkCol).value);
        const appStatus = cellText(row.getCell(statusCol).value);
        if (!link) continue;
        const normLink = normalizeCanonicalUrl(link) || link;
        const jid = metaMap.get(normLink) || null;
        if (jid) byJobId.set(jid, { ...(byJobId.get(jid) || {}), appStatus });
        byUrl.set(normLink, { appStatus });
      }
    }

    const sLog = wb.getWorksheet('Application Log');
    if (sLog) {
      const lHeaders = [];
      sLog.getRow(1).eachCell((c, idx) => { lHeaders[idx] = cellText(c.value); });
      const idCol = lHeaders.indexOf('CareerOS Job ID');
      const notesCol = lHeaders.indexOf('Notes');
      const followCol = lHeaders.indexOf('Follow-up Date');
      const dateCol = lHeaders.indexOf('Application Date');
      if (idCol > 0) {
        for (let r = 2; r <= sLog.rowCount; r++) {
          const row = sLog.getRow(r);
          const jid = Number(cellText(row.getCell(idCol).value));
          if (!jid) continue;
          const prev = byJobId.get(jid) || {};
          byJobId.set(jid, {
            ...prev,
            notes: notesCol > 0 ? cellText(row.getCell(notesCol).value) : (prev.notes || ''),
            followUpDate: followCol > 0 ? cellText(row.getCell(followCol).value) : (prev.followUpDate || ''),
            appliedDate: dateCol > 0 ? cellText(row.getCell(dateCol).value) : (prev.appliedDate || '')
          });
        }
      }
    }
  } catch {
    // Non-fatal fallback
  }
  return { byJobId, byUrl };
}

/**
 * Generates output/digests/CareerOS_My_Job_Shortlist.xlsx from existing DB records.
 * Does NOT run a discovery sweep or mutate database job/application rows.
 */
export async function generateMyJobShortlist() {
  const db = getDatabase();
  const dir = getDigestOutputDir();
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const filePath = getShortlistPath();
  const { byJobId: prevById, byUrl: prevByUrl } = await readExistingShortlistEdits(filePath);

  const rows = db.prepare(`
    SELECT j.*,
           e.score as eval_score,
           a.id as app_id,
           a.status as app_status,
           a.applied_date as app_applied_date,
           a.notes as app_notes,
           a.follow_up_date as app_follow_up_date
    FROM jobs j
    LEFT JOIN job_evaluations e ON e.job_id = j.id
    LEFT JOIN applications a ON a.job_id = j.id
    WHERE COALESCE(j.status, 'discovered') NOT IN ('duplicate', 'dismissed', 'expired', 'closed', 'archived', 'rejected')
    ORDER BY j.id DESC
  `).all();

  const seenCanonicalUrls = new Set();
  const seenTitleCompany = new Set();

  const applyFirst = [];
  const verifyExperience = [];
  const review02 = [];
  const cityCounts = { Bengaluru: 0, Hyderabad: 0, Mumbai: 0 };

  for (const r of rows) {
    if (!r.title || !r.company || !r.url || !/^https?:\/\//i.test(r.url)) continue;

    const cityInfo = classifyTargetCityPriority(r.location, r.work_mode);
    if (!cityInfo) continue;

    const expEval = classifyShortlistExperienceBucket(r);
    if (expEval.bucket === 'EXCLUDE') continue;

    const normUrl = normalizeCanonicalUrl(r.canonical_url || r.url) || r.url;
    const tcKey = `${r.title.toLowerCase().trim()}||${r.company.toLowerCase().trim()}`;
    if (seenCanonicalUrls.has(normUrl) || seenTitleCompany.has(tcKey)) continue;
    seenCanonicalUrls.add(normUrl);
    seenTitleCompany.add(tcKey);

    const excelEdit = prevById.get(r.id) || prevByUrl.get(normUrl);
    const dbExcelStatus = DB_TO_EXCEL_STATUS[String(r.app_status || r.status || 'discovered').toLowerCase()] || 'Not Applied';
    const appStatus = (r.app_id && dbExcelStatus !== 'Not Applied')
      ? dbExcelStatus
      : (EXCEL_APPLICATION_STATUSES.includes(excelEdit?.appStatus) ? excelEdit.appStatus : dbExcelStatus);

    const postedTs = r.posted_at ? new Date(r.posted_at).getTime() : 0;
    const item = {
      jobId: r.id,
      canonicalUrl: normUrl,
      appStatus,
      cityRank: cityInfo.rank,
      city: cityInfo.city,
      cityPriorityLabel: cityInfo.label,
      title: r.title,
      company: r.company,
      location: r.location,
      experience: formatExpDisplay(r.experience_min, r.experience_max, expEval.bucket),
      jobType: (r.employment_type || 'full_time').replace(/_/g, ' '),
      postedDate: r.posted_at ? formatIstDate(r.posted_at) : 'Unknown',
      postedTs: Number.isNaN(postedTs) ? 0 : postedTs,
      matchScore: Math.round(Number(r.eval_score ?? 0)),
      source: r.source || 'direct',
      url: r.url,
      hasApp: Boolean(r.app_id),
      appliedDate: (r.app_applied_date ? String(r.app_applied_date).slice(0, 10) : '') || excelEdit?.appliedDate || '',
      followUpDate: r.app_follow_up_date || excelEdit?.followUpDate || '',
      notes: r.app_notes || excelEdit?.notes || ''
    };

    cityCounts[cityInfo.city]++;
    if (expEval.bucket === 'APPLY_FIRST') applyFirst.push(item);
    else if (expEval.bucket === 'REVIEW_0_2') review02.push(item);
    else verifyExperience.push(item);
  }

  const sortShortlist = (a, b) => {
    if (a.cityRank !== b.cityRank) return a.cityRank - b.cityRank; // Bengaluru -> Hyderabad -> Mumbai
    if (b.postedTs !== a.postedTs) return b.postedTs - a.postedTs; // Freshest posted date first
    return b.matchScore - a.matchScore; // Higher match score next
  };

  applyFirst.sort(sortShortlist);
  verifyExperience.sort(sortShortlist);
  review02.sort(sortShortlist);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'CareerOS';
  wb.created = new Date();

  const writeSheet = (sheet, list) => {
    sheet.columns = SHORTLIST_COLUMNS;
    styleHeader(sheet);
    for (const j of list) {
      const row = sheet.addRow({
        appStatus: j.appStatus,
        cityPriorityLabel: j.cityPriorityLabel,
        title: j.title,
        company: j.company,
        location: j.location,
        experience: j.experience,
        jobType: j.jobType,
        postedDate: j.postedDate,
        matchScore: j.matchScore,
        source: j.source,
        jobLink: { text: j.url, hyperlink: j.url }
      });
      row.getCell('appStatus').dataValidation = {
        type: 'list',
        allowBlank: false,
        formulae: [`"${EXCEL_APPLICATION_STATUSES.join(',')}"`]
      };
      row.getCell('matchScore').numFmt = '0';
      row.getCell('jobLink').font = { color: { argb: 'FF2563EB' }, underline: true };
    }
    if (list.length > 0) {
      sheet.addConditionalFormatting({
        ref: `A2:A${list.length + 1}`,
        rules: [
          { type: 'containsText', operator: 'containsText', text: 'Applied', style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFD1FAE5' } } } },
          { type: 'containsText', operator: 'containsText', text: 'Interview', style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFDBEAFE' } } } },
          { type: 'containsText', operator: 'containsText', text: 'Offer', style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFBBF7D0' } } } },
          { type: 'containsText', operator: 'containsText', text: 'Rejected', style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFEE2E2' } } } }
        ]
      });
    }
  };

  writeSheet(wb.addWorksheet('Apply First'), applyFirst);
  writeSheet(wb.addWorksheet('Verify Experience'), verifyExperience);
  writeSheet(wb.addWorksheet('Review 0–2 Years'), review02);

  // Sheet 4: Application Log
  const allShortlisted = [...applyFirst, ...verifyExperience, ...review02];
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
  for (const j of allShortlisted.filter(x => x.hasApp || x.appStatus !== 'Not Applied' || x.notes || x.appliedDate || x.followUpDate)) {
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

  // Also preserve any historical application records from DB even if outside target cities
  const shortlistedIds = new Set(allShortlisted.map(x => x.jobId));
  const extraDbApps = db.prepare(`
    SELECT a.job_id, j.title, j.company, a.applied_date, a.status, a.notes, a.follow_up_date
    FROM applications a
    JOIN jobs j ON j.id = a.job_id
    ORDER BY a.id DESC
  `).all();
  for (const a of extraDbApps) {
    if (shortlistedIds.has(a.job_id)) continue;
    sLog.addRow({
      jobId: a.job_id,
      title: a.title,
      company: a.company,
      appliedDate: a.applied_date ? String(a.applied_date).slice(0, 10) : '',
      appStatus: DB_TO_EXCEL_STATUS[String(a.status || 'saved').toLowerCase()] || a.status,
      notes: a.notes || '',
      followUpDate: a.follow_up_date || ''
    });
  }

  const metaSheet = wb.addWorksheet('_CareerOS_Shortlist_Meta', { state: 'veryHidden' });
  metaSheet.addRow(['canonical_url', 'job_id']);
  for (const j of allShortlisted) {
    metaSheet.addRow([j.canonicalUrl, j.jobId]);
  }

  const tmpPath = `${filePath}.tmp`;
  await wb.xlsx.writeFile(tmpPath);
  fs.renameSync(tmpPath, filePath);

  return {
    success: true,
    fileName: SHORTLIST_FILENAME,
    filePath,
    downloadUrl: '/api/shortlist/download',
    counts: {
      total: allShortlisted.length,
      applyFirst: applyFirst.length,
      verifyExperience: verifyExperience.length,
      review02: review02.length,
      bengaluru: cityCounts.Bengaluru,
      hyderabad: cityCounts.Hyderabad,
      mumbai: cityCounts.Mumbai
    }
  };
}
