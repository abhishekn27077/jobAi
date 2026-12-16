/**
 * CareerOS Phase 20 — Daily Integrated Job Discovery, Career-Board Discovery & Outreach Drafting
 * Runs a controlled, $0-cost local-first workflow. Never auto-applies or auto-sends outreach.
 */

import fs from 'node:fs';
import path from 'node:path';
import { getDatabase } from '../db/schema.js';
import { runCareerOsJobSweep } from '../discovery/discoveryService.js';
import { discoverCompanyCareerBoards } from '../discovery/careerBoardDiscovery.js';
import { runBrowserAndGuestPortals } from '../discovery/browserPortalCollector.js';
import { getAtsPlatformAudit } from '../discovery/additionalAtsClients.js';
import { getMultiTrackSweepQueries, classifyJobCategory, IT_JOB_CATEGORIES } from '../discovery/itTaxonomy.js';
import { classifyJobFreshness, FRESHNESS_STATES } from '../matcher/qualityDetector.js';
import {
  discoverContactsForJobAsync,
  createOutreachDraft
} from '../intelligence/recruiterDiscoveryService.js';
import { generateDailyDigestExcel, getLastSuccessfulDigest } from '../tracker/dailyDigestExporter.js';
import { refreshMasterJobTracker } from '../tracker/masterTrackerService.js';
import { runDatabaseIntegrityCheck } from '../db/backupService.js';

async function checkChromeCdpAvailability() {
  try {
    const resp = await fetch('http://127.0.0.1:9222/json/version', {
      signal: AbortSignal.timeout(1500)
    });
    if (!resp.ok) return { available: false, reason: `HTTP ${resp.status}` };
    const info = await resp.json();
    return { available: true, browser: info.Browser || 'Chrome CDP' };
  } catch (err) {
    return { available: false, reason: err.message || 'CDP port 9222 not running' };
  }
}

/**
 * Writes a persistent human-readable Markdown summary for the daily CareerOS run
 * under output/reports/YYYY-MM-DD_run.md.
 */
export function writeDailyRunMarkdownReport(reportData, { outputDir = path.resolve(process.cwd(), 'output', 'reports') } = {}) {
  fs.mkdirSync(outputDir, { recursive: true });
  const dateStr = (reportData.startedAt || new Date().toISOString()).slice(0, 10);
  const filePath = path.join(outputDir, `${dateStr}_run.md`);

  const sources = Array.isArray(reportData.allSourcesAudit) ? reportData.allSourcesAudit : [];
  const fetchedSources = sources.filter(s => s.status === 'fetched');
  const unavailable = sources.filter(s => s.status !== 'fetched');

  const lines = [
    `# CareerOS Daily Run Report — ${dateStr}`,
    '',
    `- **Started:** ${reportData.startedAt || 'N/A'}`,
    `- **Completed:** ${reportData.completedAt || 'N/A'}`,
    `- **Duration:** ${reportData.durationMs ?? 0} ms`,
    `- **Database Integrity:** ${reportData.databaseIntegrity ? 'OK' : 'CHECK REQUIRED'}`,
    '',
    '## Job Discovery Summary',
    `- **Jobs Discovered:** ${reportData.jobsDiscovered ?? 0}`,
    `- **New Jobs Imported:** ${reportData.jobsImported ?? 0}`,
    `- **Jobs Updated:** ${reportData.jobsUpdated ?? 0}`,
    `- **Duplicates Avoided:** ${reportData.duplicatesAvoided ?? 0}`,
    `- **High-Fit Jobs (Score >= 70):** ${reportData.highFitJobs ?? 0}`,
    `- **Fresh Jobs (<= 7d):** ${reportData.freshJobs ?? 0}`,
    '',
    '## Daily Excel Digest',
    reportData.dailyDigest?.success
      ? `- **File:** \`${reportData.dailyDigest.fileName || reportData.dailyDigest.filePath || 'generated'}\` (${reportData.dailyDigest.jobCount ?? 0} new jobs)`
      : `- **Status:** ${reportData.dailyDigest?.exportStatus || 'skipped'} ${reportData.dailyDigest?.error ? `(${reportData.dailyDigest.error})` : ''}`,
    '',
    '## Category Breakdown',
    ...Object.entries(reportData.categoryBreakdown || {}).map(([cat, count]) => `- **${cat}:** ${count}`),
    '',
    `## Source Audit (${fetchedSources.length} fetched / ${sources.length} total)`,
    ...sources.map(s => `- **${s.id}** (${s.category}): \`${s.status}\` — found ${s.jobsFound ?? 0}, DB total ${s.dbTotal ?? 0} (${s.reason || 'OK'})`),
    '',
    '## Contact Research & Outreach',
    `- **Jobs Evaluated:** ${reportData.contactResearch?.jobsEvaluated ?? 0}`,
    `- **Companies Researched:** ${reportData.contactResearch?.companiesResearched ?? 0}`,
    `- **Contacts Discovered:** ${reportData.contactResearch?.contactsNewlyDiscovered ?? 0}`,
    `- **Drafts Generated:** ${reportData.contactResearch?.draftsNewlyGenerated ?? 0}`,
    '',
    unavailable.length > 0 ? `> Note: ${unavailable.length} sources returned 0 results or required manual/browser access.` : ''
  ];

  fs.writeFileSync(filePath, lines.filter(l => l !== undefined).join('\n'), 'utf8');
  return filePath;
}

export async function runCareerOsDailyWorkflow({
  skipSweep = false,
  fetchBoards = true,
  includeBrowserPortals = true,
  generateDigest = true,
  boardLimit = 10,
  fetchPublicDomain = true,
  contactLimit = 15,
  maxPerQuery = 20,
  queries = getMultiTrackSweepQueries({ queriesPerCategory: 1 })
} = {}) {
  const startMs = Date.now();
  const startedAt = new Date(startMs).toISOString();
  const cdpStatus = await checkChromeCdpAvailability();

  let sweepReport = {
    totalSourcesAttempted: 0,
    sourcesSuccessful: 0,
    sourcesFailed: 0,
    sourceErrors: [],
    jobsDiscovered: 0,
    jobsImported: 0,
    jobsUpdated: 0,
    duplicateJobs: 0,
    jobsRejected: 0,
    sources: {}
  };

  if (!skipSweep) {
    sweepReport = await runCareerOsJobSweep({
      queries,
      maxPerQuery,
      countries: ['in'],
      includeDirectAts: true,
      includePublicFeeds: true
    });
  }

  // Lightweight company career-board discovery & caching
  const careerBoardReport = await discoverCompanyCareerBoards({
    limit: boardLimit,
    refreshDays: 7,
    fetchBoards: !skipSweep && fetchBoards
  });

  // Controlled browser & LinkedIn guest extraction (Naukri, Internshala, Indeed, Freshersworld, LinkedIn Guest)
  let browserPortalReport = {
    linkedInGuest: { discovered: 0, imported: 0, duplicates: 0, unsupported: 0 },
    browserPortals: { discovered: 0, imported: 0, duplicates: 0, blockedOrFailed: [], perSource: {} },
    totalImported: 0,
    totalDiscovered: 0
  };
  if (!skipSweep && includeBrowserPortals) {
    browserPortalReport = await runBrowserAndGuestPortals({
      useCdp: cdpStatus.available,
      includeLinkedInGuest: true,
      includeBrowserPortals: true
    });
  }

  const db = getDatabase();

  // Select high-fit, non-applied jobs with valid apply URLs for controlled contact research
  const candidateJobs = db.prepare(`
    SELECT j.id, j.title, j.company, j.url, j.source, je.score, je.recommendation, je.fresher_eligible
    FROM jobs j
    LEFT JOIN job_evaluations je ON je.job_id = j.id
    WHERE j.status NOT IN ('applied', 'rejected', 'expired')
      AND j.url LIKE 'http%'
      AND (je.fresher_eligible IS NULL OR je.fresher_eligible = 1)
    ORDER BY COALESCE(je.score, 50) DESC, j.created_at DESC
    LIMIT ?
  `).all(Math.max(1, Number(contactLimit) || 15));

  let contactsDiscovered = 0;
  let draftsGenerated = 0;
  const processedCompanies = new Set();

  for (const job of candidateJobs) {
    const companyKey = (job.company || '').trim().toLowerCase();
    const shouldFetchDomain = fetchPublicDomain && !processedCompanies.has(companyKey);
    processedCompanies.add(companyKey);

    try {
      const discovery = await discoverContactsForJobAsync(job.id, { fetchPublicDomain: shouldFetchDomain });
      contactsDiscovered += discovery.newlyDiscoveredCount || 0;

      for (const contact of (discovery.contacts || []).slice(0, 2)) {
        if (contact.email) {
          const emailDraft = createOutreachDraft({
            jobId: job.id,
            contactId: contact.id,
            channel: 'email',
            recipientName: contact.name || 'Hiring Team',
            recipientEmail: contact.email,
            evidence: [`Source: ${contact.discovery_source || 'Public'}`]
          });
          if (emailDraft.created) draftsGenerated++;
        }
        const liDraft = createOutreachDraft({
          jobId: job.id,
          contactId: contact.id,
          channel: 'linkedin_message',
          recipientName: contact.name || 'Hiring Team',
          recipientEmail: '',
          evidence: ['Manual LinkedIn outreach draft']
        });
        if (liDraft.created) draftsGenerated++;
      }
    } catch {
      // Non-fatal per job
    }
  }

  // Freshness, category & quality breakdown across DB
  const allJobRows = db.prepare(`
    SELECT j.id, j.title, j.description, j.source, j.status, j.verification_status, j.posted_at, j.url,
           je.fresher_eligible
    FROM jobs j
    LEFT JOIN job_evaluations je ON je.job_id = j.id
  `).all();
  let unknownPostingDates = 0;
  let freshJobs = 0;
  let jobsWithValidApplyLinks = 0;
  const sourceCounts = {};
  const categoryBreakdown = {};
  for (const cat of IT_JOB_CATEGORIES) categoryBreakdown[cat.label] = 0;
  const experienceBreakdown = { fresherEligible: 0, nonFresherOrRejected: 0, unknownEligibility: 0 };

  for (const r of allJobRows) {
    sourceCounts[r.source] = (sourceCounts[r.source] || 0) + 1;
    if (r.url && /^https?:\/\//i.test(r.url)) jobsWithValidApplyLinks++;
    const f = classifyJobFreshness(r);
    if (f === FRESHNESS_STATES.UNKNOWN_DATE) unknownPostingDates++;
    else if (f === FRESHNESS_STATES.RECENTLY_POSTED || f === FRESHNESS_STATES.OLDER_ACTIVE) freshJobs++;

    const catLabel = classifyJobCategory(r);
    categoryBreakdown[catLabel] = (categoryBreakdown[catLabel] || 0) + 1;

    if (r.fresher_eligible === 1) experienceBreakdown.fresherEligible++;
    else if (r.fresher_eligible === 0) experienceBreakdown.nonFresherOrRejected++;
    else experienceBreakdown.unknownEligibility++;
  }

  const dbStats = db.prepare(`
    SELECT
      (SELECT COUNT(id) FROM jobs) as totalJobs,
      (SELECT COUNT(id) FROM jobs WHERE status = 'applied') as appliedJobs,
      (SELECT COUNT(id) FROM job_evaluations WHERE recommendation = 'RECOMMENDED' OR score >= 70) as highFitJobs,
      (SELECT COUNT(id) FROM recruiter_contacts) as totalContacts,
      (SELECT COUNT(id) FROM recruiter_contacts WHERE profile_url IS NOT NULL AND profile_url != '') as linkedInProfiles,
      (SELECT COUNT(id) FROM recruiter_contacts WHERE email IS NOT NULL AND verification_status = 'Publicly Listed') as publiclySourcedEmails,
      (SELECT COUNT(id) FROM recruiter_contacts WHERE email IS NOT NULL AND verification_status IN ('Estimated', 'Probable')) as inferredEmails,
      (SELECT COUNT(id) FROM recruiter_contacts WHERE email IS NOT NULL AND verification_status = 'Verified') as verifiedEmails,
      (SELECT COUNT(id) FROM outreach_drafts) as totalDrafts
  `).get();

  const integrity = runDatabaseIntegrityCheck();
  const integrityOk = Boolean(integrity.healthy ?? integrity.ok ?? true);
  const completedAt = new Date().toISOString();
  const warnings = [...(careerBoardReport.errors || [])];
  if (!cdpStatus.available) {
    warnings.push(`Chrome CDP unavailable (${cdpStatus.reason}); used headless Chrome for accessible browser portals and public API/ATS/feed sources.`);
  }

  // Build transparent per-source audit for EVERY source in CareerOS
  const allSourcesAudit = [];
  const apiFeedIds = [
    'freehire', 'greenhouse', 'lever', 'ashby', 'smartrecruiters', 'workable', 'recruitee',
    'remotive', 'arbeitnow', 'himalayas', 'jobicy', 'remoteok', 'weworkremotely', 'hn_hiring', 'hasjob', 'unstop'
  ];
  for (const id of apiFeedIds) {
    const s = sweepReport.sources?.[id] || { scanned: 0, new: 0, updated: 0, errors: 0 };
    const status = s.scanned > 0 ? 'fetched' : (s.errors > 0 ? 'error' : 'zero_results');
    const reason = s.scanned > 0
      ? (s.errors > 0 ? `OK (${s.errors} partial timeout/error)` : 'OK')
      : (s.errors > 0 ? 'HTTP error or timeout' : 'Feed returned 0 matching jobs this run');
    allSourcesAudit.push({
      id,
      category: ['freehire'].includes(id) ? 'Aggregator' : (['greenhouse', 'lever', 'ashby', 'smartrecruiters', 'workable', 'recruitee'].includes(id) ? 'Direct ATS' : 'Public Feed'),
      status,
      jobsFound: s.scanned,
      newImported: s.new,
      dbTotal: sourceCounts[id] || 0,
      reason
    });
  }

  allSourcesAudit.push({
    id: 'career_pages',
    category: 'Company Career Boards',
    status: careerBoardReport.jobsFetched > 0 ? 'fetched' : 'zero_results',
    jobsFound: careerBoardReport.jobsFetched || 0,
    newImported: careerBoardReport.jobsImported || 0,
    dbTotal: (sourceCounts.greenhouse || 0) + (sourceCounts.lever || 0) + (sourceCounts.ashby || 0) + (sourceCounts.workable || 0) + (sourceCounts.smartrecruiters || 0) + (sourceCounts.recruitee || 0),
    reason: careerBoardReport.jobsFetched > 0 ? `Checked ${careerBoardReport.companiesChecked} companies` : 'No new boards fetched'
  });

  for (const ats of getAtsPlatformAudit().filter(a => ['workday', 'icims', 'jobvite', 'jazzhr'].includes(a.id))) {
    allSourcesAudit.push({
      id: ats.id,
      category: 'Additional ATS',
      status: 'requires_board_id',
      jobsFound: 0,
      newImported: 0,
      dbTotal: sourceCounts[ats.id] || 0,
      reason: ats.limitations
    });
  }

  allSourcesAudit.push({
    id: 'linkedin',
    category: 'Guest / Browser Portal',
    status: (browserPortalReport.linkedInGuest?.discovered || 0) > 0 ? 'fetched' : 'blocked_or_gated',
    jobsFound: browserPortalReport.linkedInGuest?.discovered || 0,
    newImported: browserPortalReport.linkedInGuest?.imported || 0,
    dbTotal: sourceCounts.linkedin || 0,
    reason: browserPortalReport.linkedInGuest?.reason || 'Not run'
  });

  const browserPortalIds = ['naukri', 'internshala', 'freshersworld', 'indeed', 'foundit', 'cutshort', 'hirist', 'wellfound', 'apna', 'workindia', 'ncs', 'yc_waas', 'peerlist'];
  for (const id of browserPortalIds) {
    const det = browserPortalReport.browserPortals?.sourceDetails?.[id];
    allSourcesAudit.push({
      id,
      category: 'Browser Portal',
      status: det?.status || 'zero_results',
      jobsFound: det?.extracted || 0,
      newImported: null,
      dbTotal: sourceCounts[id] || 0,
      reason: det?.reason || 'Not attempted'
    });
  }

  // Phase 23: Automatic Daily New Jobs Excel Digest (runs after sweep & allSourcesAudit)
  let dailyDigest = null;
  if (!skipSweep && generateDigest) {
    try {
      const lastDigest = getLastSuccessfulDigest();
      dailyDigest = await generateDailyDigestExcel({
        mode: 'since_last_digest',
        periodStart: lastDigest ? null : startedAt,
        periodEnd: completedAt,
        sweepMeta: {
          jobsDiscovered: (sweepReport.jobsDiscovered || 0) + (careerBoardReport.jobsFetched || 0) + (browserPortalReport.totalDiscovered || 0),
          totalSourcesAttempted: sweepReport.totalSourcesAttempted || 0,
          successfulSources: sweepReport.sourcesSuccessful || 0,
          failedSources: sweepReport.sourcesFailed || 0,
          allSourcesAudit
        }
      });
    } catch (digestErr) {
      dailyDigest = { success: false, exportStatus: 'failed', error: digestErr.message };
    }
  }

  // Phase 27: Refresh Persistent Master Job Tracker (preserves manual Excel edits)
  let masterTracker = null;
  if (generateDigest) {
    try {
      masterTracker = await refreshMasterJobTracker();
    } catch (mtErr) {
      masterTracker = { success: false, error: mtErr.message };
    }
  }

  const summary = {
    sweepDate: startedAt,
    startedAt,
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - startMs,
    cdpStatus,
    allSourcesAudit,
    totalSourcesAttempted: sweepReport.totalSourcesAttempted || 0,
    successfulSources: sweepReport.sourcesSuccessful || 0,
    failedSources: sweepReport.sourcesFailed || 0,
    unavailableSources: sweepReport.sourcesRequiringManualAction || [],
    jobsDiscovered: (sweepReport.jobsDiscovered || 0) + (careerBoardReport.jobsFetched || 0) + (browserPortalReport.totalDiscovered || 0),
    jobsImported: (sweepReport.jobsImported || 0) + (careerBoardReport.jobsImported || 0) + (browserPortalReport.totalImported || 0),
    jobsUpdated: (sweepReport.jobsUpdated || 0) + (careerBoardReport.jobsUpdated || 0),
    duplicatesAvoided: (sweepReport.duplicateJobs || 0) + (browserPortalReport.linkedInGuest?.duplicates || 0) + (browserPortalReport.browserPortals?.duplicates || 0),
    jobsRejected: sweepReport.jobsRejected || 0,
    unknownPostingDates,
    freshJobs,
    highFitJobs: dbStats.highFitJobs || 0,
    jobsWithValidApplyLinks,
    appliedJobs: dbStats.appliedJobs || 0,
    atsBreakdown: getAtsPlatformAudit().map(a => ({
      ...a,
      dbCount: sourceCounts[a.id] || 0,
      sweepStats: sweepReport.sources?.[a.id] || null
    })),
    sourceBreakdown: sourceCounts,
    careerBoardDiscovery: careerBoardReport,
    browserAndGuestPortals: browserPortalReport,
    sweep: sweepReport,
    contactResearch: {
      jobsEvaluated: candidateJobs.length,
      companiesResearched: processedCompanies.size,
      contactsNewlyDiscovered: contactsDiscovered,
      draftsNewlyGenerated: draftsGenerated
    },
    databaseIntegrity: integrityOk,
    categoriesSearched: IT_JOB_CATEGORIES.map(c => c.label),
    queriesExecuted: queries,
    categoryBreakdown,
    experienceBreakdown,
    database: {
      ...dbStats,
      integrityOk
    },
    errors: sweepReport.sourceErrors || [],
    warnings,
    dailyDigest,
    masterTracker,
    costIncurred: '$0'
  };

  try {
    summary.runReportPath = writeDailyRunMarkdownReport(summary);
  } catch {
    summary.runReportPath = null;
  }

  return summary;
}
