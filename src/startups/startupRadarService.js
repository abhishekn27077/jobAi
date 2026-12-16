import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { getDatabase } from '../db/schema.js';
import { normalizeCanonicalUrl } from '../discovery/urlNormalizer.js';
import { fetchWorkableJobs } from '../discovery/workableClient.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BSM_JSON = path.resolve(__dirname, '../../output/audits/bangalore_startup_map_results.json');
export const STARTUP_RADAR_FILENAME = 'CareerOS_Startup_Opportunity_Radar.xlsx';
export const STARTUP_RADAR_XLSX = path.resolve(__dirname, '../../output/digests', STARTUP_RADAR_FILENAME);

let _refreshInProgress = false;

export const STARTUP_SOURCE_REGISTRY = [
  { id: 'wellfound', name: 'Wellfound', category: 'Priority Startup Board', priority_rank: 1, integration_method: 'browser_assisted', base_url: 'https://wellfound.com/jobs', status_note: 'No open unauthenticated API; syncs imported/browser-collected Wellfound listings.' },
  { id: 'yc_workatastartup', name: 'Y Combinator Work at a Startup', category: 'Priority Startup Board', priority_rank: 2, integration_method: 'browser_assisted', base_url: 'https://www.workatastartup.com/jobs', status_note: 'Auth-gated for full apply details; syncs public/imported YC startup listings.' },
  { id: 'cutshort', name: 'Cutshort', category: 'Priority Startup Board', priority_rank: 3, integration_method: 'browser_assisted', base_url: 'https://cutshort.io/jobs', status_note: 'Uses authorized session/imported listings; respects login/anti-bot rules.' },
  { id: 'peerlist', name: 'Peerlist', category: 'Priority Startup Board', priority_rank: 4, integration_method: 'public_page_sync', base_url: 'https://peerlist.io/jobs', status_note: 'Syncs discovered Peerlist startup listings without bypassing restrictions.' },
  { id: 'hasjob', name: 'Hasjob', category: 'Priority Startup Board', priority_rank: 5, integration_method: 'public_feed', base_url: 'https://hasjob.co/', status_note: 'Active public feed integrated via CareerOS SQLite.' },
  { id: 'hirist', name: 'Hirist', category: 'Priority Startup Board', priority_rank: 6, integration_method: 'browser_assisted', base_url: 'https://www.hirist.tech/', status_note: 'Syncs authorized/imported Hirist fresher listings.' },
  { id: 'internshala', name: 'Internshala', category: 'Priority Startup Board', priority_rank: 7, integration_method: 'browser_assisted', base_url: 'https://internshala.com/internships/', status_note: 'Syncs discovered/imported Internshala internship & fresher listings.' },
  { id: 'instahyre', name: 'Instahyre', category: 'Priority Startup Board', priority_rank: 8, integration_method: 'browser_assisted', base_url: 'https://www.instahyre.com/', status_note: 'Auth-gated board; syncs CareerOS-imported Instahyre startup listings.' },
  { id: 'otto_sensei', name: 'Otto Sensei', category: 'Supplementary', priority_rank: 9, integration_method: 'manual_or_feed', base_url: 'https://ottosensei.com/', status_note: 'No verified public API found; supports manual/imported entries.' },
  { id: 'orbiter', name: 'Orbiter', category: 'Supplementary', priority_rank: 10, integration_method: 'manual_or_feed', base_url: 'https://orbiter.app/', status_note: 'No verified public API found; supports manual/imported entries.' },
  { id: 'early_stage_startups', name: 'Early Stage Startups', category: 'Supplementary', priority_rank: 11, integration_method: 'local_directory', base_url: 'https://www.bangalorestartupmap.com/', status_note: 'Powered by Bengaluru Startup Map directory stored locally.' },
  { id: 'founder_posts', name: 'Public Founder Hiring Posts', category: 'Supplementary', priority_rank: 12, integration_method: 'authorized_linkedin_sync', base_url: 'http://127.0.0.1:3000/#linkedin-networking', status_note: 'Syncs startup & founder hiring posts saved in LinkedIn Networking.' },
  { id: 'greenhouse', name: 'Greenhouse ATS', category: 'Direct ATS', priority_rank: 13, integration_method: 'public_api', base_url: 'https://boards-api.greenhouse.io/', status_note: 'Reuses existing CareerOS Greenhouse integration.' },
  { id: 'lever', name: 'Lever ATS', category: 'Direct ATS', priority_rank: 14, integration_method: 'public_api', base_url: 'https://api.lever.co/', status_note: 'Reuses existing CareerOS Lever integration.' },
  { id: 'ashby', name: 'Ashby ATS', category: 'Direct ATS', priority_rank: 15, integration_method: 'public_api', base_url: 'https://api.ashbyhq.com/', status_note: 'Reuses existing CareerOS Ashby integration.' },
  { id: 'smartrecruiters', name: 'SmartRecruiters ATS', category: 'Direct ATS', priority_rank: 16, integration_method: 'public_api', base_url: 'https://api.smartrecruiters.com/', status_note: 'Reuses existing CareerOS SmartRecruiters integration.' },
  { id: 'workable', name: 'Workable ATS', category: 'Direct ATS', priority_rank: 17, integration_method: 'public_api', base_url: 'https://apply.workable.com/', status_note: 'Reuses existing CareerOS Workable public API client.' },
];

const CANDIDATE_SKILLS = [
  'java', 'core java', 'advanced java', 'spring boot', 'spring', 'hibernate', 'jpa',
  'mysql', 'sql', 'react', 'react.js', 'javascript', 'html', 'css', 'python',
  'rest api', 'rest apis', 'git', 'github', 'postman', 'ai/ml', 'machine learning',
  'generative ai', 'genai', 'llm', 'full stack', 'backend',
];

const TARGET_TITLES_RX = /\b(java|spring|backend|full[\s-]?stack|software engineer|software developer|associate software|graduate engineer trainee|get\b|python|ai[\s/-]?ml|ai developer|generative ai|genai|junior software|intern|react developer|sde[\s-]?1|entry[\s-]?level|trainee)\b/i;
const DISQUALIFY_TITLE_RX = /\b(senior|sr\.?|staff|principal|lead|manager|director|vp|head of|architect|distinguished|qa lead|sales|hr\b|recruiter|marketing|finance|accountant|content writer|designer|operations manager)\b/i;
const SCAM_RX = /\b(registration fee|security deposit|pay to apply|training fee mandatory|upi payment|processing fee|pay rs\.?|refundable deposit)\b/i;
const EXPIRED_RX = /\b(position has been filled|no longer accepting applications|job expired|vacancy closed|listing removed)\b/i;

export function isSafeExternalUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '::1') return false;
    if (/^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return false;
    return true;
  } catch {
    return false;
  }
}

export function buildCanonicalKey({ original_url, apply_url, company, job_title, location }) {
  const candidateUrl = original_url || apply_url || '';
  if (candidateUrl) {
    try {
      const norm = normalizeCanonicalUrl(candidateUrl);
      if (norm) return `url:${norm.toLowerCase()}`;
    } catch { /* fallback below */ }
  }
  const slug = `${company || ''}|${job_title || ''}|${location || ''}`
    .toLowerCase()
    .replace(/[^a-z0-9|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `ctl:${slug}`;
}

export function classifyRemoteStatus(location = '', workMode = '', text = '') {
  const blob = `${location} ${workMode} ${text}`.toLowerCase();
  if (/hybrid/.test(blob)) return 'Hybrid';
  if (/remote/.test(blob)) {
    if (/india|bengaluru|bangalore|apac|worldwide|global|anywhere/.test(blob)) return 'Remote India';
    if (/us only|usa only|united states only|uk only|eu only|europe only|canada only|north america only/.test(blob)) return 'Remote Restricted';
    return 'Remote (Verify Eligibility)';
  }
  if (/on[\s-]?site|onsite|in[\s-]?office|work from office/.test(blob)) return 'Onsite';
  return 'Unknown';
}

export function extractExperienceBand(expMin, expMax, title = '', desc = '') {
  const t = `${title} ${desc}`.toLowerCase();
  if (typeof expMin === 'number' && !Number.isNaN(expMin)) {
    if (expMax != null && !Number.isNaN(expMax)) return `${expMin}-${expMax} yrs`;
    return `${expMin}+ yrs`;
  }
  const rangeMatch = t.match(/\b(\d)\s*(?:-|to|–)\s*(\d)\s*(?:\+)?\s*(?:years?|yrs?)\b/i);
  if (rangeMatch) return `${rangeMatch[1]}-${rangeMatch[2]} yrs`;
  const plusMatch = t.match(/\b(\d{1,2})\s*\+\s*(?:years?|yrs?)\b/i);
  if (plusMatch) return `${plusMatch[1]}+ yrs`;
  if (/\b(fresher|freshers|0 years?|new grad|graduate trainee|entry[\s-]?level|intern|internship)\b/i.test(t)) return 'Fresher / 0-1 yrs';
  return 'Unknown';
}

export function evaluateStartupEligibility(job) {
  let score = 50;
  const reasons = [];
  let disqualified = false;

  const title = String(job.job_title || '');
  const desc = String(job.description || '');
  const loc = String(job.location || '').toLowerCase();
  const remote = String(job.remote_status || classifyRemoteStatus(job.location, '', desc));
  const expText = String(job.experience_req || extractExperienceBand(null, null, title, desc)).toLowerCase();

  // Senior/non-dev title guard
  if (DISQUALIFY_TITLE_RX.test(title)) {
    disqualified = true;
    reasons.push('Disqualified: Senior/lead/non-engineering title');
  }

  // Experience check
  const plusNum = expText.match(/^(\d+)\+/);
  const rangeNum = expText.match(/^(\d+)-(\d+)/);
  if (plusNum && Number(plusNum[1]) >= 2) {
    disqualified = true;
    reasons.push(`Disqualified: Requires ${expText}`);
  } else if (rangeNum && Number(rangeNum[1]) >= 2) {
    disqualified = true;
    reasons.push(`Disqualified: Minimum ${rangeNum[1]} yrs required`);
  } else if (/\b(fresher|0-1|0-2|0\+|intern|trainee|graduate)\b/.test(expText) || /\b(fresher|intern|trainee|associate|junior|new grad)\b/i.test(title)) {
    score += 30;
    reasons.push('Fresher / 0-2 yrs compatible');
  } else if (expText === 'unknown') {
    score -= 5;
    reasons.push('Experience unknown (manual verify)');
  } else if (/\b1\+/.test(expText) || (rangeNum && Number(rangeNum[1]) === 1)) {
    score -= 10;
    reasons.push(`Tight experience band (${expText})`);
  }

  // Location check (Bengaluru first, Remote India second)
  const isBengaluru = /bengaluru|bangalore|bellandur|whitefield|indiranagar|koramangala|hsr|jayanagar|marathahalli|electronic city|hebbal/.test(loc);
  const isRemoteIndia = remote === 'Remote India';
  const isRestrictedForeign = remote === 'Remote Restricted' || /\b(us only|usa|united states|uk only|germany|munich|berlin|france|london|toronto|canada|australia|netherlands)\b/.test(loc);

  if (isBengaluru) {
    score += 25;
    reasons.push('Bengaluru location (Priority 1)');
  } else if (isRemoteIndia) {
    score += 18;
    reasons.push('Remote India (Priority 2)');
  } else if (isRestrictedForeign && !/india/.test(loc)) {
    disqualified = true;
    reasons.push('Disqualified: Non-India restricted location');
  } else if (/hyderabad|mumbai|pune|chennai|noida|gurgaon|gurugram|india/.test(loc)) {
    score += 2;
    reasons.push('Other Indian city');
  } else {
    score -= 15;
    reasons.push('Location outside Bengaluru/Remote India');
  }

  // Education hint
  if (/\b(mca|b\.?tech|b\.?e\.?|computer science|cs\/it|bca|any graduate)\b/i.test(desc)) {
    score += 5;
    reasons.push('CS/MCA education compatible');
  }

  if (disqualified) {
    score = Math.min(35, Math.max(0, score - 40));
  } else {
    score = Math.max(0, Math.min(100, score));
  }

  const status = disqualified
    ? 'Disqualified'
    : (score >= 75 ? 'Eligible' : (score >= 50 ? 'Manual review' : 'Low priority'));

  return {
    eligibility_score: score,
    eligibility_status: status,
    disqualified,
    eligibility_reasons: reasons.join('; '),
  };
}

export function evaluateTechnicalMatch(job) {
  const haystack = `${job.job_title || ''} ${job.skills || ''} ${job.description || ''}`.toLowerCase();
  const matched = [];
  for (const sk of CANDIDATE_SKILLS) {
    if (haystack.includes(sk) && !matched.includes(sk)) matched.push(sk);
  }

  let score = 0;
  const reasons = [];

  if (TARGET_TITLES_RX.test(job.job_title || '')) {
    score += 25;
    reasons.push('Target software role');
  }

  const skillPts = Math.min(45, matched.length * 9);
  score += skillPts;
  if (matched.length) reasons.push(`Skills: ${matched.slice(0, 6).join(', ')}`);

  if (/spring boot|hibernate|jpa|java/.test(haystack) && /react|mysql|rest api/.test(haystack)) {
    score += 15;
    reasons.push('Strong fit with NEARVIA / Leave Mgmt / Anudip Java Full Stack');
  } else if (/python|ai\/ml|machine learning|generative ai|genai|llm/.test(haystack)) {
    score += 12;
    reasons.push('Aligns with Python & AI/ML projects');
  } else if (/java|spring|backend|full[\s-]?stack/.test(haystack)) {
    score += 10;
    reasons.push('Aligns with Java/Backend internship');
  }

  if (/intern|fresher|entry[\s-]?level|associate|junior/.test(haystack)) {
    score += 15;
    reasons.push('Junior/internship scope matches profile');
  }

  score = Math.max(0, Math.min(100, score));
  return {
    technical_score: score,
    technical_reasons: reasons.join('; ') || 'Limited technical overlap found',
    matchedSkills: matched,
  };
}

export function computeCombinedPriority(elig, tech) {
  if (elig.disqualified) {
    return { priority_score: Math.min(40, elig.eligibility_score), priority_tier: 'Low priority' };
  }
  const combined = Math.round(elig.eligibility_score * 0.55 + tech.technical_score * 0.45);
  let tier = 'Low priority';
  if (combined >= 80 && elig.eligibility_score >= 70) tier = 'Apply first';
  else if (combined >= 65 && elig.eligibility_score >= 55) tier = 'Strong shortlist';
  else if (combined >= 50) tier = 'Manual review';
  return { priority_score: combined, priority_tier: tier };
}

export function verifyStartupJob(job) {
  const url = job.apply_url || job.original_url || '';
  const desc = String(job.description || '');
  const title = String(job.job_title || '');
  const reasons = [];

  if (SCAM_RX.test(`${title} ${desc}`)) {
    return { verification_status: 'MISMATCH', verification_reason: 'Suspicious payment/fee wording detected' };
  }
  if (EXPIRED_RX.test(`${title} ${desc}`)) {
    return { verification_status: 'MISMATCH', verification_reason: 'Listing appears expired or closed' };
  }
  if (!job.company || /^unknown$/i.test(job.company.trim())) {
    return { verification_status: 'UNSUPPORTED', verification_reason: 'Missing verified company identity' };
  }
  if (!url || !isSafeExternalUrl(url)) {
    return { verification_status: 'UNSUPPORTED', verification_reason: 'Missing or unsafe application URL' };
  }
  reasons.push('Safe external URL');
  reasons.push('Company identity present');
  if (desc.length >= 60) {
    reasons.push('Description available');
    return { verification_status: 'VERIFIED', verification_reason: reasons.join('; ') };
  }
  return { verification_status: 'UNSUPPORTED', verification_reason: 'Short description; verify original posting manually' };
}

export function seedStartupSourceRegistry(db = getDatabase()) {
  const stmt = db.prepare(`
    INSERT INTO startup_radar_sources (
      id, name, category, priority_rank, enabled, integration_method, base_url, status_note
    ) VALUES (?, ?, ?, ?, 1, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      category = excluded.category,
      priority_rank = excluded.priority_rank,
      integration_method = excluded.integration_method,
      base_url = excluded.base_url,
      status_note = excluded.status_note
  `);
  for (const s of STARTUP_SOURCE_REGISTRY) {
    stmt.run(s.id, s.name, s.category, s.priority_rank, s.integration_method, s.base_url, s.status_note);
  }
}

export function syncStartupDirectoryFromLocalMap(db = getDatabase()) {
  if (!fs.existsSync(BSM_JSON)) return 0;
  let data;
  try {
    data = JSON.parse(fs.readFileSync(BSM_JSON, 'utf8'));
  } catch {
    return 0;
  }
  const companies = Array.isArray(data.companies) ? data.companies : (Array.isArray(data) ? data : []);
  let synced = 0;
  const upsert = db.prepare(`
    INSERT INTO startup_directory (
      canonical_key, company_name, website_url, career_url, location, industry,
      startup_stage, source, open_job_count, last_checked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Bangalore Startup Map', ?, datetime('now'))
    ON CONFLICT(canonical_key) DO UPDATE SET
      website_url = COALESCE(NULLIF(excluded.website_url, ''), startup_directory.website_url),
      career_url = COALESCE(NULLIF(excluded.career_url, ''), startup_directory.career_url),
      industry = COALESCE(NULLIF(excluded.industry, ''), startup_directory.industry),
      open_job_count = MAX(startup_directory.open_job_count, excluded.open_job_count),
      last_checked_at = datetime('now')
  `);
  for (const c of companies) {
    const name = String(c.company || c.name || '').trim();
    if (!name) continue;
    const key = name.toLowerCase().replace(/[^a-z0-9]+/g, '');
    upsert.run(
      key,
      name,
      isSafeExternalUrl(c.website) ? c.website : '',
      isSafeExternalUrl(c.careersUrl || c.career_url) ? (c.careersUrl || c.career_url) : '',
      c.location || 'Bengaluru',
      c.category || c.industry || 'Technology',
      c.stage || 'Unknown',
      Number(c.relevantJobs || c.openJobs || 0),
    );
    synced++;
  }
  return synced;
}

export function upsertStartupRadarJob(db, raw) {
  const canonicalKey = buildCanonicalKey(raw);
  const remoteStatus = raw.remote_status || classifyRemoteStatus(raw.location, raw.work_mode, raw.description);
  const expReq = raw.experience_req || extractExperienceBand(raw.experience_min, raw.experience_max, raw.job_title, raw.description);
  const normalized = {
    canonical_key: canonicalKey,
    job_id: raw.job_id ?? null,
    company: String(raw.company || '').trim() || 'Unknown',
    job_title: String(raw.job_title || '').trim(),
    description: String(raw.description || '').slice(0, 4000),
    skills: String(raw.skills || '').trim(),
    location: String(raw.location || '').trim(),
    remote_status: remoteStatus,
    experience_req: expReq,
    salary: String(raw.salary || '').trim(),
    job_type: String(raw.job_type || (/intern/i.test(raw.job_title || '') ? 'Internship' : 'Full-time')),
    startup_stage: String(raw.startup_stage || 'Unknown'),
    industry: String(raw.industry || 'Technology'),
    primary_source: String(raw.primary_source || 'unknown'),
    original_url: isSafeExternalUrl(raw.original_url) ? raw.original_url : '',
    apply_url: isSafeExternalUrl(raw.apply_url) ? raw.apply_url : (isSafeExternalUrl(raw.original_url) ? raw.original_url : ''),
    posted_date: String(raw.posted_date || '').trim(),
  };

  const elig = evaluateStartupEligibility(normalized);
  const tech = evaluateTechnicalMatch(normalized);
  const pri = computeCombinedPriority(elig, tech);
  const ver = verifyStartupJob(normalized);

  const existing = db.prepare('SELECT id, sources_json, saved, application_status FROM startup_radar_jobs WHERE canonical_key = ?').get(canonicalKey);
  if (existing) {
    let sources = [];
    try { sources = JSON.parse(existing.sources_json || '[]'); } catch {}
    if (!sources.includes(normalized.primary_source)) sources.push(normalized.primary_source);
    db.prepare(`
      UPDATE startup_radar_jobs SET
        description = COALESCE(NULLIF(?, ''), description),
        skills = COALESCE(NULLIF(?, ''), skills),
        salary = COALESCE(NULLIF(?, ''), salary),
        posted_date = COALESCE(NULLIF(?, ''), posted_date),
        sources_json = ?,
        last_verified_at = datetime('now'),
        verification_status = ?,
        verification_reason = ?,
        eligibility_score = ?,
        eligibility_status = ?,
        eligibility_reasons = ?,
        technical_score = ?,
        technical_reasons = ?,
        priority_score = ?,
        priority_tier = ?
      WHERE id = ?
    `).run(
      normalized.description,
      normalized.skills,
      normalized.salary,
      normalized.posted_date,
      JSON.stringify(sources),
      ver.verification_status,
      ver.verification_reason,
      elig.eligibility_score,
      elig.eligibility_status,
      elig.eligibility_reasons,
      tech.technical_score,
      tech.technical_reasons,
      pri.priority_score,
      pri.priority_tier,
      existing.id,
    );
    return { action: 'merged', id: existing.id, verification_status: ver.verification_status };
  }

  const ins = db.prepare(`
    INSERT INTO startup_radar_jobs (
      canonical_key, job_id, company, job_title, description, skills, location,
      remote_status, experience_req, salary, job_type, startup_stage, industry,
      primary_source, sources_json, original_url, apply_url, posted_date,
      last_verified_at, verification_status, verification_reason,
      eligibility_score, eligibility_status, eligibility_reasons,
      technical_score, technical_reasons, priority_score, priority_tier
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    normalized.canonical_key,
    normalized.job_id,
    normalized.company,
    normalized.job_title,
    normalized.description,
    normalized.skills,
    normalized.location,
    normalized.remote_status,
    normalized.experience_req,
    normalized.salary,
    normalized.job_type,
    normalized.startup_stage,
    normalized.industry,
    normalized.primary_source,
    JSON.stringify([normalized.primary_source]),
    normalized.original_url,
    normalized.apply_url,
    normalized.posted_date,
    ver.verification_status,
    ver.verification_reason,
    elig.eligibility_score,
    elig.eligibility_status,
    elig.eligibility_reasons,
    tech.technical_score,
    tech.technical_reasons,
    pri.priority_score,
    pri.priority_tier,
  );
  return { action: 'inserted', id: Number(ins.lastInsertRowid), verification_status: ver.verification_status };
}

function mapDbSourceToRadarId(src = '') {
  const s = String(src || '').toLowerCase();
  if (s.includes('hasjob')) return 'hasjob';
  if (s.includes('greenhouse')) return 'greenhouse';
  if (s.includes('lever')) return 'lever';
  if (s.includes('ashby')) return 'ashby';
  if (s.includes('smartrecruiters')) return 'smartrecruiters';
  if (s.includes('workable')) return 'workable';
  if (s.includes('internshala')) return 'internshala';
  if (s.includes('instahyre')) return 'instahyre';
  if (s.includes('cutshort')) return 'cutshort';
  if (s.includes('wellfound') || s.includes('angel')) return 'wellfound';
  if (s.includes('peerlist')) return 'peerlist';
  if (s.includes('hirist')) return 'hirist';
  if (s.includes('y combinator') || s.includes('workatastartup') || s.includes('yc')) return 'yc_workatastartup';
  return null;
}

export async function refreshStartupRadar(db = getDatabase(), {
  sourceIds = null,
  triggerType = 'manual',
  fetchLiveWorkable = false,
} = {}) {
  if (_refreshInProgress) {
    return { ok: false, error: 'A Startup Opportunity Radar refresh is already in progress. Please wait.' };
  }
  _refreshInProgress = true;
  const startedAt = new Date().toISOString();
  seedStartupSourceRegistry(db);

  let attempted = 0;
  let succeeded = 0;
  let failed = 0;
  let discovered = 0;
  let inserted = 0;
  let merged = 0;
  const errors = [];

  try {
    const enabledSources = db.prepare('SELECT * FROM startup_radar_sources WHERE enabled = 1 ORDER BY priority_rank ASC').all()
      .filter((s) => !Array.isArray(sourceIds) || sourceIds.length === 0 || sourceIds.includes(s.id));

    const allowedIds = new Set(enabledSources.map((s) => s.id));
    const perSourceStats = new Map();
    for (const s of enabledSources) perSourceStats.set(s.id, { discovered: 0, verified: 0, error: '' });

    // 1. Sync startup directory from local Bengaluru Startup Map
    if (allowedIds.has('early_stage_startups')) {
      attempted++;
      try {
        const dirCount = syncStartupDirectoryFromLocalMap(db);
        perSourceStats.get('early_stage_startups').discovered = dirCount;
        succeeded++;
      } catch (err) {
        failed++;
        perSourceStats.get('early_stage_startups').error = err.message;
        errors.push({ source: 'early_stage_startups', error: err.message });
      }
    }

    // 2. Pull matching jobs from existing CareerOS jobs table (ATS + Hasjob + Startup boards)
    const vaultJobs = db.prepare(`
      SELECT id, source, title, company, location, url, canonical_url, description, salary,
             posted_at, experience_min, experience_max, work_mode, employment_type,
             required_skills, company_size
      FROM jobs
      WHERE lower(COALESCE(company_size, '')) IN ('startup', 'mid-size', 'unknown', '')
      ORDER BY id DESC
      LIMIT 4000
    `).all();

    const touchedSources = new Set();
    for (const j of vaultJobs) {
      const sid = mapDbSourceToRadarId(j.source);
      if (!sid || !allowedIds.has(sid)) continue;
      if (!TARGET_TITLES_RX.test(j.title || '')) continue;
      touchedSources.add(sid);
      const res = upsertStartupRadarJob(db, {
        job_id: j.id,
        company: j.company,
        job_title: j.title,
        description: j.description,
        skills: j.required_skills,
        location: j.location,
        work_mode: j.work_mode,
        experience_min: j.experience_min,
        experience_max: j.experience_max,
        salary: j.salary,
        job_type: j.employment_type || '',
        startup_stage: j.company_size || 'Unknown',
        primary_source: sid,
        original_url: j.canonical_url || j.url,
        apply_url: j.url || j.canonical_url,
        posted_date: j.posted_at ? String(j.posted_at).slice(0, 10) : '',
      });
      discovered++;
      if (res.action === 'inserted') inserted++;
      else merged++;
      const st = perSourceStats.get(sid);
      st.discovered++;
      if (res.verification_status === 'VERIFIED') st.verified++;
    }

    // 3. Optional live Workable board probe (reuses workableClient.js)
    if (fetchLiveWorkable && allowedIds.has('workable')) {
      try {
        const wJobs = await fetchWorkableJobs('mercari-india', { limit: 25 });
        for (const w of wJobs) {
          if (!TARGET_TITLES_RX.test(w.title || '')) continue;
          const res = upsertStartupRadarJob(db, {
            company: w.company || 'Mercari India',
            job_title: w.title,
            description: w.description || '',
            skills: (w.requiredSkills || []).join(', '),
            location: w.location || 'Bengaluru',
            primary_source: 'workable',
            original_url: w.canonicalUrl || w.url,
            apply_url: w.url || w.canonicalUrl,
            posted_date: w.postedAt ? String(w.postedAt).slice(0, 10) : '',
          });
          discovered++;
          if (res.action === 'inserted') inserted++;
          else merged++;
          perSourceStats.get('workable').discovered++;
          if (res.verification_status === 'VERIFIED') perSourceStats.get('workable').verified++;
        }
      } catch (err) {
        errors.push({ source: 'workable', error: err.message });
      }
    }

    // 4. Sync public founder / startup hiring posts from LinkedIn Networking
    if (allowedIds.has('founder_posts')) {
      attempted++;
      try {
        const posts = db.prepare('SELECT * FROM linkedin_hiring_posts ORDER BY id DESC LIMIT 200').all();
        for (const p of posts) {
          const res = upsertStartupRadarJob(db, {
            company: p.company,
            job_title: p.job_title,
            description: p.notes || '',
            skills: p.skills || '',
            location: p.location || 'Bengaluru',
            experience_req: p.experience_req || '',
            primary_source: 'founder_posts',
            original_url: p.post_url || p.apply_url || p.author_url || '',
            apply_url: p.apply_url || p.post_url || p.author_url || '',
            posted_date: p.posted_date || '',
            startup_stage: p.company_type || 'Startup',
          });
          discovered++;
          if (res.action === 'inserted') inserted++;
          else merged++;
          perSourceStats.get('founder_posts').discovered++;
          if (res.verification_status === 'VERIFIED') perSourceStats.get('founder_posts').verified++;
        }
        succeeded++;
      } catch (err) {
        failed++;
        perSourceStats.get('founder_posts').error = err.message;
        errors.push({ source: 'founder_posts', error: err.message });
      }
    }

    // Update source metadata
    const now = new Date().toISOString();
    for (const s of enabledSources) {
      const st = perSourceStats.get(s.id);
      if (s.id !== 'early_stage_startups' && s.id !== 'founder_posts') {
        attempted++;
        if (st.error) failed++;
        else succeeded++;
      }
      db.prepare(`
        UPDATE startup_radar_sources SET
          last_successful_sync = CASE WHEN ? = '' THEN ? ELSE last_successful_sync END,
          last_error = ?,
          discovered_count = ?,
          verified_count = ?,
          updated_at = ?
        WHERE id = ?
      `).run(st.error, now, st.error, st.discovered, st.verified, now, s.id);
    }

    db.prepare(`
      INSERT INTO startup_radar_runs (
        trigger_type, sources_attempted, sources_succeeded, sources_failed,
        jobs_discovered, jobs_new, jobs_updated, duplicates_merged, errors_json, status, started_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?)
    `).run(triggerType, attempted, succeeded, failed, discovered, inserted, merged, merged, JSON.stringify(errors), startedAt, now);

    const excel = await generateStartupRadarExcel(db);
    return {
      ok: true,
      summary: { attempted, succeeded, failed, discovered, inserted, merged, errors },
      excel,
      overview: getStartupRadarOverview(db),
    };
  } finally {
    _refreshInProgress = false;
  }
}

export async function generateStartupRadarExcel(db = getDatabase(), outputPath = STARTUP_RADAR_XLSX) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const wb = new ExcelJS.Workbook();
  wb.creator = 'CareerOS Startup Opportunity Radar';
  wb.created = new Date();

  const allJobs = db.prepare('SELECT * FROM startup_radar_jobs ORDER BY priority_score DESC, id DESC').all();
  const applyFirst = allJobs.filter((j) => j.priority_tier === 'Apply first' || (j.eligibility_status === 'Eligible' && j.priority_score >= 65));
  const bengaluru = allJobs.filter((j) => /bengaluru|bangalore/i.test(j.location || ''));
  const remoteIndia = allJobs.filter((j) => j.remote_status === 'Remote India');
  const directory = db.prepare('SELECT * FROM startup_directory ORDER BY open_job_count DESC, company_name ASC').all();

  const addJobSheet = (name, rows) => {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = [
      { header: 'Priority Tier', key: 'priority_tier', width: 16 },
      { header: 'Priority Score', key: 'priority_score', width: 14 },
      { header: 'Eligibility', key: 'eligibility_score', width: 12 },
      { header: 'Tech Match', key: 'technical_score', width: 12 },
      { header: 'Job Title', key: 'job_title', width: 34 },
      { header: 'Company', key: 'company', width: 22 },
      { header: 'Location', key: 'location', width: 24 },
      { header: 'Remote', key: 'remote_status', width: 16 },
      { header: 'Experience', key: 'experience_req', width: 18 },
      { header: 'Source(s)', key: 'sources', width: 20 },
      { header: 'Verification', key: 'verification_status', width: 14 },
      { header: 'Posted Date', key: 'posted_date', width: 14 },
      { header: 'Job Link', key: 'apply_url', width: 38 },
      { header: 'Match Reasons', key: 'reasons', width: 42 },
    ];
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    ws.autoFilter = 'A1:N1';
    for (const r of rows) {
      let sources = r.primary_source;
      try { sources = JSON.parse(r.sources_json || '[]').join(', ') || r.primary_source; } catch {}
      const row = ws.addRow({
        priority_tier: r.priority_tier,
        priority_score: r.priority_score,
        eligibility_score: r.eligibility_score,
        technical_score: r.technical_score,
        job_title: r.job_title,
        company: r.company,
        location: r.location,
        remote_status: r.remote_status,
        experience_req: r.experience_req,
        sources,
        verification_status: r.verification_status,
        posted_date: r.posted_date || 'Unknown',
        apply_url: r.apply_url || r.original_url || '',
        reasons: `${r.eligibility_reasons} | ${r.technical_reasons}`,
      });
      const link = r.apply_url || r.original_url || '';
      if (isSafeExternalUrl(link)) {
        const cell = row.getCell('apply_url');
        cell.value = { text: 'Apply / Open Job', hyperlink: link };
        cell.font = { color: { argb: 'FF2563EB' }, underline: true };
      }
    }
  };

  addJobSheet('Apply First (Fresher)', applyFirst);
  addJobSheet('Bengaluru Startups', bengaluru);
  addJobSheet('Remote India', remoteIndia);
  addJobSheet('All Startup Jobs', allJobs);

  const wsDir = wb.addWorksheet('Startup Directory', { views: [{ state: 'frozen', ySplit: 1 }] });
  wsDir.columns = [
    { header: 'Company', key: 'company_name', width: 26 },
    { header: 'Location', key: 'location', width: 20 },
    { header: 'Industry', key: 'industry', width: 20 },
    { header: 'Stage', key: 'startup_stage', width: 14 },
    { header: 'Open Jobs', key: 'open_job_count', width: 12 },
    { header: 'Website', key: 'website_url', width: 32 },
    { header: 'Careers Page', key: 'career_url', width: 36 },
  ];
  wsDir.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  wsDir.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
  wsDir.autoFilter = 'A1:G1';
  for (const d of directory) wsDir.addRow(d);

  const wsOv = wb.addWorksheet('Overview');
  wsOv.columns = [{ header: 'Metric', key: 'm', width: 34 }, { header: 'Value', key: 'v', width: 18 }];
  wsOv.getRow(1).font = { bold: true };
  wsOv.addRows([
    { m: 'Total Startup Radar Jobs', v: allJobs.length },
    { m: 'Apply First / Strong Fresher', v: applyFirst.length },
    { m: 'Bengaluru Startup Jobs', v: bengaluru.length },
    { m: 'Remote India Startup Jobs', v: remoteIndia.length },
    { m: 'Verified Jobs', v: allJobs.filter((j) => j.verification_status === 'VERIFIED').length },
    { m: 'Saved Jobs', v: allJobs.filter((j) => j.saved === 1).length },
    { m: 'Startup Directory Companies', v: directory.length },
    { m: 'Generated At', v: new Date().toISOString() },
  ]);

  await wb.xlsx.writeFile(outputPath);
  return {
    fileName: path.basename(outputPath),
    filePath: outputPath,
    downloadUrl: '/api/startup-radar/excel/download',
    counts: {
      all: allJobs.length,
      applyFirst: applyFirst.length,
      bengaluru: bengaluru.length,
      remoteIndia: remoteIndia.length,
      directory: directory.length,
    },
  };
}

export function getStartupRadarOverview(db = getDatabase()) {
  seedStartupSourceRegistry(db);
  const sources = db.prepare('SELECT * FROM startup_radar_sources ORDER BY priority_rank ASC').all();
  const jobs = db.prepare('SELECT * FROM startup_radar_jobs ORDER BY priority_score DESC, id DESC LIMIT 1000').all();
  const directory = db.prepare('SELECT * FROM startup_directory ORDER BY open_job_count DESC, company_name ASC').all();
  const runs = db.prepare('SELECT * FROM startup_radar_runs ORDER BY id DESC LIMIT 10').all();
  const contacts = db.prepare("SELECT * FROM linkedin_networking_contacts WHERE category IN ('Startup Founder', 'HR & Recruiter', 'Potential Referrer') ORDER BY relevance_score DESC, id DESC LIMIT 100").all();

  const counts = {
    totalJobs: db.prepare('SELECT COUNT(*) AS c FROM startup_radar_jobs').get().c,
    applyFirst: db.prepare("SELECT COUNT(*) AS c FROM startup_radar_jobs WHERE priority_tier = 'Apply first'").get().c,
    strongShortlist: db.prepare("SELECT COUNT(*) AS c FROM startup_radar_jobs WHERE priority_tier = 'Strong shortlist'").get().c,
    fresherJobs: db.prepare("SELECT COUNT(*) AS c FROM startup_radar_jobs WHERE eligibility_status = 'Eligible'").get().c,
    bengaluruJobs: db.prepare("SELECT COUNT(*) AS c FROM startup_radar_jobs WHERE lower(location) LIKE '%bengaluru%' OR lower(location) LIKE '%bangalore%'").get().c,
    remoteIndiaJobs: db.prepare("SELECT COUNT(*) AS c FROM startup_radar_jobs WHERE remote_status = 'Remote India'").get().c,
    verifiedJobs: db.prepare("SELECT COUNT(*) AS c FROM startup_radar_jobs WHERE verification_status = 'VERIFIED'").get().c,
    savedJobs: db.prepare('SELECT COUNT(*) AS c FROM startup_radar_jobs WHERE saved = 1').get().c,
    directoryCount: directory.length,
    contactsCount: contacts.length,
    enabledSources: sources.filter((s) => s.enabled === 1).length,
    totalSources: sources.length,
  };

  return {
    sources,
    jobs,
    directory,
    contacts,
    runs,
    counts,
    excelExists: fs.existsSync(STARTUP_RADAR_XLSX),
    excelDownloadUrl: '/api/startup-radar/excel/download',
    refreshInProgress: _refreshInProgress,
  };
}
