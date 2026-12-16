/**
 * CareerOS Phase 20 — Lightweight Company Career-Board Discovery & Caching
 * Reuses company_research in career_vault.db to cache discovered ATS boards (7-day TTL).
 * Prioritizes Java / Software / Full Stack / entry-level companies already in the DB.
 */

import { getDatabase } from '../db/schema.js';
import {
  fetchGreenhouseJobs,
  fetchLeverJobs,
  fetchAshbyJobs,
  fetchWorkableJobs,
  fetchSmartRecruitersJobs,
  fetchRecruiteeJobs
} from './directAtsClient.js';
import {
  fetchWorkdayJobs,
  fetchIcimsJobs,
  fetchJobviteJobs,
  fetchJazzHrJobs
} from './additionalAtsClients.js';
import { saveOrUpdateJob } from '../tracker/jobTracker.js';

export function detectAtsFromUrl(urlStr = '') {
  if (!urlStr || typeof urlStr !== 'string') return null;
  try {
    const u = new URL(urlStr);
    const host = u.hostname.toLowerCase();
    const parts = u.pathname.split('/').filter(Boolean);

    if (host.includes('boards.greenhouse.io') || host.includes('job-boards.greenhouse.io')) {
      if (parts[0]) return { portal: 'greenhouse', companyToken: parts[0], boardUrl: `https://boards.greenhouse.io/${parts[0]}` };
    }
    if (host.includes('jobs.lever.co') && parts[0]) {
      return { portal: 'lever', companyToken: parts[0], boardUrl: `https://jobs.lever.co/${parts[0]}` };
    }
    if (host.includes('jobs.ashbyhq.com') && parts[0]) {
      return { portal: 'ashby', companyToken: parts[0], boardUrl: `https://jobs.ashbyhq.com/${parts[0]}` };
    }
    if (host.includes('apply.workable.com') && parts[0]) {
      return { portal: 'workable', companyToken: parts[0], boardUrl: `https://apply.workable.com/${parts[0]}` };
    }
    if (host.includes('jobs.smartrecruiters.com') && parts[0]) {
      return { portal: 'smartrecruiters', companyToken: parts[0], boardUrl: `https://jobs.smartrecruiters.com/${parts[0]}` };
    }
    if (host.endsWith('.recruitee.com')) {
      const token = host.replace(/\.recruitee\.com$/, '');
      if (token && token !== 'www') return { portal: 'recruitee', companyToken: token, boardUrl: `https://${host}` };
    }
    if (host.includes('.myworkdayjobs.com')) {
      const tenant = host.split('.')[0];
      const site = parts[0] === 'en-US' || parts[0] === 'en-GB' ? parts[1] : parts[0];
      if (tenant && site) return { portal: 'workday', host, tenant, site, companyToken: `${tenant}/${site}`, boardUrl: `https://${host}/${site}` };
    }
    if (host.endsWith('.icims.com')) {
      return { portal: 'icims', host, companyToken: host, boardUrl: `https://${host}/jobs/search` };
    }
    if (host.includes('jobs.jobvite.com') && parts[0]) {
      return { portal: 'jobvite', companyToken: parts[0], boardUrl: `https://jobs.jobvite.com/${parts[0]}/jobs` };
    }
    if (host.endsWith('.applytojob.com')) {
      const token = host.replace(/\.applytojob\.com$/, '');
      if (token) return { portal: 'jazzhr', companyToken: token, boardUrl: `https://${host}/apply` };
    }
  } catch {
    return null;
  }
  return null;
}

async function fetchFromDetectedAts(ats, companyName) {
  switch (ats.portal) {
    case 'greenhouse': return await fetchGreenhouseJobs(ats.companyToken);
    case 'lever': return await fetchLeverJobs(ats.companyToken, { query: null });
    case 'ashby': return await fetchAshbyJobs(ats.companyToken, { query: null });
    case 'workable': return await fetchWorkableJobs(ats.companyToken, { query: null });
    case 'smartrecruiters': return await fetchSmartRecruitersJobs(ats.companyToken, '');
    case 'recruitee': return await fetchRecruiteeJobs(ats.companyToken, { query: null });
    case 'workday': return await fetchWorkdayJobs({ host: ats.host, tenant: ats.tenant, site: ats.site, companyName });
    case 'icims': return await fetchIcimsJobs({ host: ats.host, companyName });
    case 'jobvite': return await fetchJobviteJobs({ companyToken: ats.companyToken, companyName });
    case 'jazzhr': return await fetchJazzHrJobs({ companyToken: ats.companyToken, companyName });
    default: return [];
  }
}

export async function discoverCompanyCareerBoards({
  limit = 10,
  refreshDays = 7,
  fetchBoards = true
} = {}) {
  const db = getDatabase();
  const report = {
    companiesChecked: 0,
    boardsDiscovered: 0,
    boardsCachedHit: 0,
    jobsFetched: 0,
    jobsImported: 0,
    jobsUpdated: 0,
    errors: []
  };

  // Prioritize companies from Java/Software/Full Stack/entry-level jobs already in DB
  const candidates = db.prepare(`
    SELECT j.company, j.url, j.canonical_url, j.source
    FROM jobs j
    LEFT JOIN job_evaluations je ON je.job_id = j.id
    WHERE j.company IS NOT NULL AND j.company != '' AND j.company != 'External Employer'
      AND (LOWER(j.title) LIKE '%java%' OR LOWER(j.title) LIKE '%software%' OR LOWER(j.title) LIKE '%full stack%' OR LOWER(j.title) LIKE '%backend%')
    GROUP BY LOWER(j.company)
    ORDER BY COALESCE(MAX(je.score), 50) DESC
    LIMIT ?
  `).all(Math.max(1, limit));

  const cutoffMs = Date.now() - refreshDays * 24 * 60 * 60 * 1000;

  for (const row of candidates) {
    report.companiesChecked++;
    const companyName = row.company.trim();
    const existingCache = db.prepare('SELECT * FROM company_research WHERE LOWER(company_name) = LOWER(?)').get(companyName);

    let ats = detectAtsFromUrl(row.url) || detectAtsFromUrl(row.canonical_url);
    if (!ats && existingCache?.career_page_url) {
      ats = detectAtsFromUrl(existingCache.career_page_url);
    }

    if (!ats) continue;

    // Cache discovered career board in company_research
    const updatedMs = existingCache?.updated_at ? new Date(existingCache.updated_at).getTime() : 0;
    const isFreshCache = existingCache && updatedMs > cutoffMs;

    if (!existingCache) {
      db.prepare(`
        INSERT INTO company_research (company_name, career_page_url, verified_status, created_at, updated_at)
        VALUES (?, ?, 'ats_discovered', datetime('now'), datetime('now'))
      `).run(companyName, ats.boardUrl);
      report.boardsDiscovered++;
    } else if (isFreshCache) {
      report.boardsCachedHit++;
    } else {
      db.prepare(`
        UPDATE company_research SET career_page_url = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(ats.boardUrl, existingCache.id);
    }

    if (!fetchBoards) continue;

    try {
      const jobs = await fetchFromDetectedAts(ats, companyName);
      report.jobsFetched += jobs.length;
      for (const job of jobs) {
        const res = saveOrUpdateJob(job);
        if (res?.isNew) report.jobsImported++;
        else if (res?.jobId) report.jobsUpdated++;
      }
    } catch (err) {
      report.errors.push(`${companyName} (${ats.portal}): ${err.message}`);
    }
  }

  return report;
}
