/**
 * CareerOS Phase 17 — Multi-Job URL, Search Result & Batch Import Service
 *
 * Fixes single-job import limitations:
 * - LinkedIn search-results URLs -> extracts multiple public guest listings via jobs-guest API
 * - Single LinkedIn job URLs -> enriches real title, company, location, description via jobs-guest API
 * - Anti-bot search pages (Naukri/Indeed/Foundit/Cutshort/Hirist) -> honestly flagged as unsupported
 *   extraction (never saved as a fake single job record)
 * - Batch URLs (multi-line/comma-separated), JSON arrays, and CSV import with preview mode
 * - Strict deduplication and honest counters (discovered, imported, duplicates, invalidLinks, unsupportedExtraction)
 */

import { getDatabase } from '../db/schema.js';
import { resolveSource } from './sourceRegistry.js';
import { normalizeCanonicalUrl, extractAtsJobId } from './urlNormalizer.js';
import { saveOrUpdateJob } from '../tracker/jobTracker.js';
import { evaluateJobFit } from '../matcher/scoringEngine.js';

const FETCH_TIMEOUT_MS = 8000;

function decodeHtmlEntities(str = '') {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchHtmlWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml'
      }
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    return await resp.text();
  } finally {
    clearTimeout(timer);
  }
}

export function isLinkedInSearchUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    return u.hostname.includes('linkedin.com') &&
      (u.pathname.includes('/jobs/search') || u.pathname.includes('/jobs/collections'));
  } catch {
    return false;
  }
}

export function extractLinkedInJobId(urlStr) {
  try {
    const u = new URL(urlStr);
    const viewMatch = u.pathname.match(/\/jobs\/view\/(?:[^/]*-)?(\d+)/i);
    if (viewMatch) return viewMatch[1];
    const currentId = u.searchParams.get('currentJobId');
    if (currentId && /^\d+$/.test(currentId)) return currentId;
  } catch {}
  return null;
}

export function isRestrictedSearchResultsUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    const host = u.hostname.toLowerCase();
    const path = u.pathname.toLowerCase();
    if (host.includes('naukri.com') && (path.includes('-jobs') || path.includes('/mnjuser/') || u.searchParams.has('k'))) {
      return !path.includes('job-listings-');
    }
    if (host.includes('indeed.') && path === '/jobs') {
      return true;
    }
    if (host.includes('foundit.in') && path.includes('/srp/')) {
      return true;
    }
    if (host.includes('cutshort.io') && path.startsWith('/jobs/') && !path.includes('/job/')) {
      return true;
    }
    if (host.includes('hirist.tech') && path.includes('/search/')) {
      return true;
    }
  } catch {}
  return false;
}

export function parseLinkedInGuestSearchHtml(html = '') {
  const cards = [];
  const liBlocks = String(html || '').match(/<li[\s\S]*?<\/li>/gi) || [];

  for (const block of liBlocks) {
    const urlMatch = block.match(/href="(https:\/\/[^"]*linkedin\.com\/jobs\/view\/[^"?]+[^"]*)"/i);
    const titleMatch = block.match(/<h3[^>]*class="[^"]*base-search-card__title[^"]*"[^>]*>([\s\S]*?)<\/h3>/i);
    const companyMatch = block.match(/<h4[^>]*class="[^"]*base-search-card__subtitle[^"]*"[^>]*>([\s\S]*?)<\/h4>/i);
    const locMatch = block.match(/<span[^>]*class="[^"]*job-search-card__location[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
    const timeMatch = block.match(/<time[^>]*datetime="([^"]+)"/i);

    if (!urlMatch || !titleMatch) continue;
    const rawUrl = decodeHtmlEntities(urlMatch[1]).split('?')[0];
    const jobId = extractLinkedInJobId(rawUrl);
    cards.push({
      externalSlug: jobId ? `linkedin-${jobId}` : undefined,
      title: decodeHtmlEntities(titleMatch[1]),
      company: companyMatch ? decodeHtmlEntities(companyMatch[1]) : 'External Employer',
      location: locMatch ? decodeHtmlEntities(locMatch[1]) : 'India',
      url: rawUrl,
      canonicalUrl: normalizeCanonicalUrl(rawUrl),
      postedAt: timeMatch ? timeMatch[1] : null,
      source: 'linkedin',
      sourceConfidence: 0.9,
      description: `Imported from LinkedIn public job listing (${rawUrl}).`
    });
  }
  return cards;
}

export function parseLinkedInGuestJobHtml(html = '', fallbackUrl = '') {
  const titleMatch = html.match(/<h[12][^>]*class="[^"]*top-card-layout__title[^"]*"[^>]*>([\s\S]*?)<\/h[12]>/i) ||
    html.match(/<title>([^<|]+)/i);
  const companyMatch = html.match(/<a[^>]*class="[^"]*topcard__org-name-link[^"]*"[^>]*>([\s\S]*?)<\/a>/i) ||
    html.match(/<span[^>]*class="[^"]*topcard__flavor[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
  const locMatch = html.match(/<span[^>]*class="[^"]*topcard__flavor--bullet[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
  const descMatch = html.match(/<div[^>]*class="[^"]*show-more-less-html__markup[^"]*"[^>]*>([\s\S]*?)<\/div>/i);

  const title = titleMatch ? decodeHtmlEntities(titleMatch[1]) : '';
  if (!title) return null;

  const jobId = extractLinkedInJobId(fallbackUrl);
  return {
    externalSlug: jobId ? `linkedin-${jobId}` : undefined,
    title,
    company: companyMatch ? decodeHtmlEntities(companyMatch[1]) : 'External Employer',
    location: locMatch ? decodeHtmlEntities(locMatch[1]) : 'India',
    url: fallbackUrl,
    canonicalUrl: normalizeCanonicalUrl(fallbackUrl),
    source: 'linkedin',
    sourceConfidence: 0.92,
    description: descMatch ? decodeHtmlEntities(descMatch[1]) : `Imported from LinkedIn (${fallbackUrl}).`
  };
}

export function parseCsvJobs(csvText = '') {
  const lines = String(csvText || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const parseRow = (line) => {
    const cols = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        cols.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cols.push(cur.trim());
    return cols;
  };

  const headers = parseRow(lines[0]).map(h => h.toLowerCase());
  const items = [];
  for (let i = 1; i < lines.length; i++) {
    const values = parseRow(lines[i]);
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = values[idx] || '';
    });
    if (obj.url || obj.title) {
      items.push(obj);
    }
  }
  return items;
}

function checkExistingJobInDb(job) {
  const db = getDatabase();
  const canon = normalizeCanonicalUrl(job.canonicalUrl || job.url);
  const atsId = extractAtsJobId(job.url || canon);

  if (canon) {
    const byUrl = db.prepare('SELECT id, status FROM jobs WHERE canonical_url = ? OR url = ?').get(canon, canon);
    if (byUrl) return byUrl;
  }
  if (atsId && job.company) {
    const bySlug = db.prepare('SELECT id, status FROM jobs WHERE external_slug = ? AND LOWER(company) = LOWER(?)').get(atsId, job.company);
    if (bySlug) return bySlug;
  }
  if (job.title && job.company && job.company !== 'External Employer') {
    const byTitle = db.prepare('SELECT id, status FROM jobs WHERE LOWER(title) = LOWER(?) AND LOWER(company) = LOWER(?)').get(job.title, job.company);
    if (byTitle) return byTitle;
  }
  return null;
}

async function resolveSingleUrl(rawUrl, defaults = {}, fetchRemote = true) {
  const url = String(rawUrl || '').trim();
  const sourceDef = resolveSource(defaults.source || url);

  // 1. LinkedIn Search Results URL -> extract multiple public guest listings
  if (isLinkedInSearchUrl(url)) {
    const u = new URL(url);
    const keywords = u.searchParams.get('keywords') || '';
    const location = u.searchParams.get('location') || '';
    const fE = u.searchParams.get('f_E') || '';
    const fTpr = u.searchParams.get('f_TPR') || '';
    const currentJobId = extractLinkedInJobId(url);

    if (!fetchRemote) {
      return {
        jobs: [],
        unsupported: [{
          url,
          source: 'linkedin',
          reason: 'LinkedIn search URL requires live guest fetch; disabled in offline mode.'
        }]
      };
    }

    const guestParams = new URLSearchParams();
    if (keywords) guestParams.set('keywords', keywords);
    if (location) guestParams.set('location', location);
    if (fE) guestParams.set('f_E', fE);
    if (fTpr) guestParams.set('f_TPR', fTpr);
    guestParams.set('start', '0');

    const extracted = [];
    try {
      const guestUrl = `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?${guestParams.toString()}`;
      const html = await fetchHtmlWithTimeout(guestUrl);
      extracted.push(...parseLinkedInGuestSearchHtml(html));
    } catch {
      // Fall through to currentJobId check or unsupported message
    }

    if (currentJobId && !extracted.some(j => j.url.includes(currentJobId))) {
      try {
        const jobHtml = await fetchHtmlWithTimeout(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${currentJobId}`);
        const single = parseLinkedInGuestJobHtml(jobHtml, `https://www.linkedin.com/jobs/view/${currentJobId}/`);
        if (single) extracted.unshift(single);
      } catch {}
    }

    if (extracted.length === 0) {
      return {
        jobs: [],
        unsupported: [{
          url,
          source: 'linkedin',
          reason: 'LinkedIn guest search returned no extractable listings (rate-limited or auth-gated). Paste individual /jobs/view/ URLs or JSON/CSV.'
        }]
      };
    }

    return { jobs: extracted, unsupported: [] };
  }

  // 2. Restricted portal search-results URLs (Naukri, Indeed, Foundit, Cutshort, Hirist)
  if (isRestrictedSearchResultsUrl(url)) {
    return {
      jobs: [],
      unsupported: [{
        url,
        source: sourceDef.id,
        reason: `${sourceDef.name} enforces anti-bot protection on search-results pages. Paste individual job URLs, or import JSON/CSV from your browser.`
      }]
    };
  }

  // 3. Single LinkedIn job URL -> enrich via guest endpoint if title/company not supplied
  const liJobId = extractLinkedInJobId(url);
  if (liJobId && fetchRemote && (!defaults.title || defaults.title === 'Imported Job Opportunity')) {
    try {
      const canonicalLiUrl = `https://www.linkedin.com/jobs/view/${liJobId}/`;
      const jobHtml = await fetchHtmlWithTimeout(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${liJobId}`);
      const parsed = parseLinkedInGuestJobHtml(jobHtml, canonicalLiUrl);
      if (parsed) {
        return { jobs: [parsed], unsupported: [] };
      }
    } catch {
      // Fallback to direct URL import below
    }
  }

  // 4. Standard single job URL
  return {
    jobs: [{
      title: (defaults.title || 'Imported Job Opportunity').trim(),
      company: (defaults.company || 'External Employer').trim(),
      location: (defaults.location || 'Bengaluru, India').trim(),
      url,
      canonicalUrl: normalizeCanonicalUrl(url),
      source: sourceDef.id,
      sourceConfidence: sourceDef.tier === 'direct_ats' ? 1.0 : 0.85,
      description: defaults.description || `Imported listing from ${sourceDef.name}: ${url}`,
      status: 'discovered'
    }],
    unsupported: []
  };
}

/**
 * Main unified import entry point supporting:
 * - Single URL or search URL
 * - Batch URLs (urlsText / urls[])
 * - JSON / CSV / structured items[]
 * - Preview mode (no DB writes)
 */
export async function importJobsFromInput(payload = {}) {
  const {
    url,
    urls,
    urlsText,
    jdText,
    items,
    jsonText,
    csvText,
    preview = false,
    fetchRemote = true,
    title,
    company,
    location,
    source,
    description
  } = payload || {};

  const candidateUrls = [];
  if (url) candidateUrls.push(String(url).trim());
  if (Array.isArray(urls)) candidateUrls.push(...urls.map(u => String(u).trim()));
  if (typeof urlsText === 'string' && urlsText.trim()) {
    const split = urlsText.split(/[\r\n,;\s]+/).map(s => s.trim()).filter(Boolean);
    candidateUrls.push(...split);
  }

  const structuredItems = [];
  if (Array.isArray(items)) structuredItems.push(...items);
  if (typeof jdText === 'string' && jdText.trim() && candidateUrls.length === 0) {
    const cleanJd = jdText.trim();
    const firstLine = cleanJd.split(/\r?\n/)[0].slice(0, 90).trim();
    structuredItems.push({
      title: title || firstLine || 'Pasted Job Opportunity',
      company: company || 'External Employer',
      location: location || 'Bengaluru, India',
      url: '',
      source: source || 'other',
      description: cleanJd
    });
  }
  if (typeof jsonText === 'string' && jsonText.trim()) {
    const parsedJson = JSON.parse(jsonText);
    if (Array.isArray(parsedJson)) structuredItems.push(...parsedJson);
    else if (parsedJson && typeof parsedJson === 'object') structuredItems.push(parsedJson);
  }
  if (typeof csvText === 'string' && csvText.trim()) {
    structuredItems.push(...parseCsvJobs(csvText));
  }

  const invalidLinks = [];
  const unsupportedExtraction = [];
  const resolvedJobs = [];
  const sourceBreakdown = {};

  const bumpSource = (srcId) => {
    const key = srcId || 'other';
    sourceBreakdown[key] = (sourceBreakdown[key] || 0) + 1;
  };

  // Deduplicate input URLs before resolving
  const uniqueUrls = Array.from(new Set(candidateUrls));
  for (const rawUrl of uniqueUrls) {
    if (!/^https?:\/\/.+/i.test(rawUrl)) {
      invalidLinks.push({ url: rawUrl, reason: 'Invalid HTTP/HTTPS URL' });
      continue;
    }
    const res = await resolveSingleUrl(rawUrl, { title, company, location, source, description }, fetchRemote);
    for (const u of res.unsupported) {
      unsupportedExtraction.push(u);
    }
    for (const j of res.jobs) {
      resolvedJobs.push(j);
    }
  }

  for (const item of structuredItems) {
    const itemUrl = String(item.url || '').trim();
    if (itemUrl && !/^https?:\/\/.+/i.test(itemUrl)) {
      invalidLinks.push({ url: itemUrl, reason: 'Invalid HTTP/HTTPS URL in structured item' });
      continue;
    }
    const sourceDef = resolveSource(item.source || itemUrl || 'other');
    resolvedJobs.push({
      title: String(item.title || 'Imported Job Opportunity').trim(),
      company: String(item.company || 'External Employer').trim(),
      location: String(item.location || 'Bengaluru, India').trim(),
      url: itemUrl,
      canonicalUrl: itemUrl ? normalizeCanonicalUrl(itemUrl) : '',
      source: sourceDef.id,
      sourceConfidence: sourceDef.tier === 'direct_ats' ? 1.0 : 0.85,
      description: item.description || (itemUrl ? `Imported listing from ${sourceDef.name}: ${itemUrl}` : ''),
      postedAt: item.postedAt || null,
      experienceMin: item.experienceMin ?? null,
      experienceMax: item.experienceMax ?? null,
      workMode: item.workMode || null,
      status: 'discovered'
    });
  }

  let imported = 0;
  let duplicates = 0;
  const resultItems = [];

  for (const job of resolvedJobs) {
    bumpSource(job.source);
    const hasDescription = Boolean(job.description && job.description.length >= 40 && !job.description.startsWith('Imported listing from'));
    const dataQuality = hasDescription && job.company !== 'External Employer' ? 'complete' : (job.url ? 'partial_metadata' : 'text_only');
    const applyUrl = job.applyUrl || job.url || '';

    if (preview) {
      const existing = checkExistingJobInDb(job);
      const fit = evaluateJobFit(job);
      if (existing) {
        duplicates++;
        resultItems.push({
          ...job,
          applyUrl,
          hasDescription,
          dataQuality,
          matchScore: fit.score,
          duplicateStatus: 'duplicate',
          action: 'duplicate',
          existingJobId: existing.id
        });
      } else {
        imported++;
        resultItems.push({
          ...job,
          applyUrl,
          hasDescription,
          dataQuality,
          matchScore: fit.score,
          duplicateStatus: 'new',
          action: 'preview_ready'
        });
      }
    } else {
      const saveRes = saveOrUpdateJob(job);
      if (saveRes.isNew) {
        imported++;
        resultItems.push({
          ...job,
          applyUrl,
          hasDescription,
          dataQuality,
          matchScore: saveRes.evaluation?.score ?? null,
          duplicateStatus: 'new',
          jobId: saveRes.jobId,
          action: 'imported',
          evaluation: saveRes.evaluation
        });
      } else {
        duplicates++;
        resultItems.push({
          ...job,
          applyUrl,
          hasDescription,
          dataQuality,
          matchScore: saveRes.evaluation?.score ?? null,
          duplicateStatus: 'duplicate',
          jobId: saveRes.jobId,
          action: 'duplicate',
          evaluation: saveRes.evaluation
        });
      }
    }
  }

  return {
    success: true,
    preview: Boolean(preview),
    discovered: resolvedJobs.length,
    imported,
    duplicates,
    invalidLinks,
    unsupportedExtraction,
    sourceBreakdown,
    items: resultItems
  };
}

const KNOWN_SKILLS_PATTERN = [
  'Java', 'Spring Boot', 'Spring', 'Python', 'JavaScript', 'TypeScript', 'React', 'Node.js',
  'SQL', 'PostgreSQL', 'MySQL', 'MongoDB', 'Docker', 'Kubernetes', 'AWS', 'Azure', 'GCP',
  'REST API', 'Microservices', 'Git', 'HTML', 'CSS', 'C++', 'Go', 'Selenium', 'JUnit', 'Linux'
];

function extractSkillsFromText(text = '') {
  const lower = String(text || '').toLowerCase();
  return KNOWN_SKILLS_PATTERN.filter(skill => {
    const escaped = skill.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(lower);
  });
}

function extractExperienceRange(text = '') {
  const str = String(text || '');
  if (/\bfresher\b|\bentry[\s-]level\b|\bgraduate trainee\b/i.test(str)) {
    const range = str.match(/(\d+)\s*[-–to]+\s*(\d+)\s*(?:yrs?|years?)/i);
    if (range) return { min: Number(range[1]), max: Number(range[2]) };
    return { min: 0, max: 1 };
  }
  const rangeMatch = str.match(/(\d+)\s*[-–to]+\s*(\d+)\s*(?:yrs?|years?)/i);
  if (rangeMatch) return { min: Number(rangeMatch[1]), max: Number(rangeMatch[2]) };
  const plusMatch = str.match(/(\d+)\s*\+\s*(?:yrs?|years?)/i);
  if (plusMatch) return { min: Number(plusMatch[1]), max: null };
  return { min: null, max: null };
}

function inferWorkMode(text = '') {
  const str = String(text || '').toLowerCase();
  if (/\bremote\b|\bwork from home\b|\bwfh\b/.test(str)) return 'remote';
  if (/\bhybrid\b/.test(str)) return 'hybrid';
  if (/\bonsite\b|\bon-site\b|\bin[\s-]office\b/.test(str)) return 'onsite';
  return 'onsite';
}

function inferEmploymentType(text = '') {
  const str = String(text || '').toLowerCase();
  if (/\bintern\b|\binternship\b/.test(str)) return 'internship';
  if (/\bcontract\b|\bfreelance\b/.test(str)) return 'contract';
  return 'full_time';
}

/**
 * Parses pasted Job Description text into structured fields without fabricating employer data.
 */
export function parseJobDescriptionText(jdText = '', overrides = {}) {
  const clean = String(jdText || '').trim();
  const lines = clean.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

  let title = overrides.title ? String(overrides.title).trim() : '';
  if (!title) {
    const titleHeader = clean.match(/(?:Job\s*Title|Role|Position)\s*[:\-]\s*([^\n\r]{3,90})/i);
    title = titleHeader ? titleHeader[1].trim() : (lines[0] || '').slice(0, 90);
  }

  let company = overrides.company ? String(overrides.company).trim() : '';
  if (!company) {
    const compHeader = clean.match(/(?:Company|Organization|Employer)\s*[:\-]\s*([^\n\r]{2,70})/i);
    const aboutComp = clean.match(/\bAbout\s+([A-Z][A-Za-z0-9&.\- ]{2,45})(?:\n|:|\s+is\b)/);
    company = compHeader ? compHeader[1].trim() : (aboutComp ? aboutComp[1].trim() : '');
  }

  let location = overrides.location ? String(overrides.location).trim() : '';
  if (!location) {
    const locHeader = clean.match(/(?:Location|City|Workplace)\s*[:\-]\s*([^\n\r]{2,60})/i);
    const cityMatch = clean.match(/\b(Bengaluru|Bangalore|Hyderabad|Pune|Mumbai|Chennai|Gurugram|Noida|Delhi|Kolkata|Remote)\b/i);
    location = locHeader ? locHeader[1].trim() : (cityMatch ? cityMatch[1] : '');
  }

  const exp = extractExperienceRange(clean);
  const salaryMatch = clean.match(/(?:₹|INR|Rs\.?|\$)\s*\d[\d,.]*(?:\s*[-–to]+\s*(?:₹|INR|Rs\.?|\$)?\s*\d[\d,.]*)?\s*(?:LPA|lac|lakhs|per annum|k|K|\/year|\/yr)?/i);
  const skills = extractSkillsFromText(clean);

  return {
    title: title || 'Pasted Job Opportunity',
    company: company || '',
    location: location || 'India',
    workMode: overrides.workMode || inferWorkMode(clean),
    employmentType: overrides.employmentType || inferEmploymentType(clean),
    experienceMin: overrides.experienceMin ?? exp.min,
    experienceMax: overrides.experienceMax ?? exp.max,
    salary: overrides.salary || (salaryMatch ? salaryMatch[0].trim() : ''),
    postedAt: overrides.postedAt || null,
    url: overrides.url ? String(overrides.url).trim() : '',
    canonicalUrl: overrides.url ? normalizeCanonicalUrl(overrides.url) : '',
    source: overrides.source || 'manual_jd',
    skills,
    description: clean,
    extractionMeta: {
      titleSource: overrides.title ? 'manual' : 'extracted',
      companySource: overrides.company ? 'manual' : (company ? 'extracted' : 'unavailable'),
      locationSource: overrides.location ? 'manual' : (location ? 'extracted' : 'inferred')
    }
  };
}

function parseJsonLdJobPosting(html = '') {
  const scripts = String(html || '').match(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) || [];
  for (const tag of scripts) {
    const inner = tag.replace(/^<script[^>]*>/i, '').replace(/<\/script>$/i, '').trim();
    try {
      const parsed = JSON.parse(inner);
      const candidates = Array.isArray(parsed) ? parsed : (Array.isArray(parsed['@graph']) ? parsed['@graph'] : [parsed]);
      const posting = candidates.find(item => {
        const t = item?.['@type'];
        return t === 'JobPosting' || (Array.isArray(t) && t.includes('JobPosting'));
      });
      if (posting) {
        const locObj = Array.isArray(posting.jobLocation) ? posting.jobLocation[0] : posting.jobLocation;
        const addr = locObj?.address || {};
        const locParts = [addr.addressLocality, addr.addressRegion, addr.addressCountry].filter(Boolean);
        return {
          title: decodeHtmlEntities(posting.title || ''),
          company: decodeHtmlEntities(posting.hiringOrganization?.name || ''),
          location: decodeHtmlEntities(locParts.join(', ')) || (posting.jobLocationType === 'TELECOMMUTE' ? 'Remote' : ''),
          workMode: posting.jobLocationType === 'TELECOMMUTE' ? 'remote' : null,
          employmentType: Array.isArray(posting.employmentType) ? posting.employmentType[0] : (posting.employmentType || ''),
          postedAt: posting.datePosted || null,
          description: decodeHtmlEntities(posting.description || '')
        };
      }
    } catch {
      // ignore malformed JSON-LD blocks
    }
  }
  return null;
}

/**
 * Extracts public job metadata from a single URL without bypassing login, CAPTCHAs, or bot walls.
 */
export async function extractJobFromUrl(rawUrl, fetchRemote = true) {
  const url = String(rawUrl || '').trim();
  if (!/^https?:\/\/.+/i.test(url)) {
    return { extractionSuccess: false, extractionError: 'Invalid HTTP/HTTPS URL.', url };
  }

  const sourceDef = resolveSource(url);
  if (isRestrictedSearchResultsUrl(url) || isLinkedInSearchUrl(url)) {
    return {
      extractionSuccess: false,
      extractionError: `${sourceDef.name} search-results or anti-bot pages cannot be auto-extracted as a single job. Paste the job description or enter details manually.`,
      url,
      source: sourceDef.id
    };
  }

  if (!fetchRemote) {
    return {
      extractionSuccess: false,
      extractionError: 'Remote fetch disabled in offline/test mode.',
      url,
      source: sourceDef.id
    };
  }

  const liJobId = extractLinkedInJobId(url);
  if (liJobId) {
    try {
      const canonicalLiUrl = `https://www.linkedin.com/jobs/view/${liJobId}/`;
      const html = await fetchHtmlWithTimeout(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${liJobId}`);
      const parsed = parseLinkedInGuestJobHtml(html, canonicalLiUrl);
      if (parsed) {
        return {
          extractionSuccess: true,
          extractedJob: {
            ...parsed,
            workMode: inferWorkMode(parsed.description || parsed.location),
            employmentType: inferEmploymentType(parsed.title + ' ' + parsed.description),
            skills: extractSkillsFromText(parsed.description)
          }
        };
      }
    } catch (err) {
      return {
        extractionSuccess: false,
        extractionError: `LinkedIn public guest extraction failed (${err.message}). Paste the job description or enter details manually.`,
        url,
        source: 'linkedin'
      };
    }
  }

  try {
    const html = await fetchHtmlWithTimeout(url);
    if (/cf-browser-verification|captcha|verify you are human|access denied/i.test(html)) {
      return {
        extractionSuccess: false,
        extractionError: `${sourceDef.name} presented bot protection / CAPTCHA. Automated bypass is disabled; paste the job description or enter details manually.`,
        url,
        source: sourceDef.id
      };
    }

    const jsonLd = parseJsonLdJobPosting(html);
    if (jsonLd && jsonLd.title) {
      const desc = jsonLd.description || '';
      const exp = extractExperienceRange(desc);
      return {
        extractionSuccess: true,
        extractedJob: {
          title: jsonLd.title,
          company: jsonLd.company || '',
          location: jsonLd.location || 'India',
          workMode: jsonLd.workMode || inferWorkMode(desc || jsonLd.location),
          employmentType: inferEmploymentType(jsonLd.employmentType || desc),
          experienceMin: exp.min,
          experienceMax: exp.max,
          postedAt: jsonLd.postedAt,
          url,
          canonicalUrl: normalizeCanonicalUrl(url),
          source: sourceDef.id,
          skills: extractSkillsFromText(desc),
          description: desc
        }
      };
    }

    const ogTitle = html.match(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i)?.[1]
      || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]
      || '';
    const ogDesc = html.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["']/i)?.[1]
      || html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i)?.[1]
      || '';

    const cleanTitle = decodeHtmlEntities(ogTitle).split('|')[0].split(' - ')[0].trim();
    const cleanDesc = decodeHtmlEntities(ogDesc);

    if (!cleanTitle) {
      return {
        extractionSuccess: false,
        extractionError: `Could not extract structured job fields from ${sourceDef.name}. Paste the job description or enter details manually.`,
        url,
        source: sourceDef.id
      };
    }

    return {
      extractionSuccess: true,
      partialExtraction: !cleanDesc,
      extractedJob: {
        title: cleanTitle,
        company: '',
        location: 'India',
        workMode: inferWorkMode(cleanDesc),
        employmentType: inferEmploymentType(cleanTitle + ' ' + cleanDesc),
        url,
        canonicalUrl: normalizeCanonicalUrl(url),
        source: sourceDef.id,
        skills: extractSkillsFromText(cleanDesc),
        description: cleanDesc
      }
    };
  } catch (err) {
    return {
      extractionSuccess: false,
      extractionError: `Unable to fetch URL (${err.message}). Paste the job description or enter details manually.`,
      url,
      source: sourceDef.id
    };
  }
}

/**
 * Universal Quick Import workflow (Phase 25):
 * Supports 'url', 'jd', or 'manual' mode with preview, duplicate detection,
 * existing record update, and profile match evaluation.
 */
export async function quickImportJob(payload = {}) {
  const {
    mode = 'url',
    action = 'preview',
    url = '',
    jdText = '',
    fetchRemote = true,
    updateExisting = false,
    job: manualOverrides = {}
  } = payload || {};

  let extractionSuccess = true;
  let extractionError = null;
  let candidate = null;

  if (mode === 'url' && action === 'preview' && !manualOverrides.title) {
    const ext = await extractJobFromUrl(url, fetchRemote);
    extractionSuccess = ext.extractionSuccess;
    extractionError = ext.extractionError || null;
    candidate = ext.extractedJob || {
      title: '',
      company: '',
      location: 'Bengaluru, India',
      workMode: 'onsite',
      employmentType: 'full_time',
      url: String(url || '').trim(),
      canonicalUrl: url ? normalizeCanonicalUrl(url) : '',
      source: resolveSource(url || 'other').id,
      skills: [],
      description: ''
    };
  } else if (mode === 'jd') {
    candidate = parseJobDescriptionText(jdText || manualOverrides.description || '', {
      ...manualOverrides,
      url: url || manualOverrides.url || ''
    });
  } else {
    const rawUrl = String(manualOverrides.url || url || '').trim();
    const sourceDef = resolveSource(manualOverrides.source || rawUrl || 'manual');
    candidate = {
      title: String(manualOverrides.title || '').trim(),
      company: String(manualOverrides.company || '').trim(),
      location: String(manualOverrides.location || 'Bengaluru, India').trim(),
      workMode: manualOverrides.workMode || inferWorkMode(manualOverrides.description || ''),
      employmentType: manualOverrides.employmentType || 'full_time',
      experienceMin: manualOverrides.experienceMin ?? null,
      experienceMax: manualOverrides.experienceMax ?? null,
      salary: manualOverrides.salary || '',
      postedAt: manualOverrides.postedAt || null,
      url: rawUrl,
      canonicalUrl: rawUrl ? normalizeCanonicalUrl(rawUrl) : '',
      source: sourceDef.id,
      skills: extractSkillsFromText(manualOverrides.description || ''),
      description: String(manualOverrides.description || '').trim()
    };
  }

  const evalInput = {
    ...candidate,
    company: candidate.company || 'External Employer',
    required_skills: Array.isArray(candidate.skills) ? candidate.skills.join(', ') : '',
    experience_min: candidate.experienceMin ?? null,
    experience_max: candidate.experienceMax ?? null,
    work_mode: candidate.workMode || 'onsite'
  };
  const evaluation = candidate.title ? evaluateJobFit(evalInput) : null;
  const existing = (candidate.url || (candidate.title && candidate.company))
    ? checkExistingJobInDb({ ...candidate, company: candidate.company || 'External Employer' })
    : null;

  let existingRecord = null;
  if (existing) {
    const db = getDatabase();
    existingRecord = db.prepare('SELECT id, title, company, location, url, source, status, created_at FROM jobs WHERE id = ?').get(existing.id);
  }

  if (action === 'preview') {
    return {
      success: true,
      preview: true,
      mode,
      extractionSuccess,
      extractionError,
      extractedJob: candidate,
      evaluation,
      duplicate: Boolean(existingRecord),
      existingJob: existingRecord
    };
  }

  if (!candidate.title) {
    throw new Error('Job title is required to save.');
  }
  if (!candidate.company) {
    throw new Error('Company name is required (please enter the employer name).');
  }
  if (!candidate.url && !candidate.description) {
    throw new Error('Provide either a Job URL or a Job Description.');
  }

  const jobPayload = {
    title: candidate.title,
    company: candidate.company,
    location: candidate.location || 'Bengaluru, India',
    url: candidate.url || `manual://careeros/${Date.now()}`,
    canonicalUrl: candidate.canonicalUrl || (candidate.url ? normalizeCanonicalUrl(candidate.url) : ''),
    source: candidate.source || (mode === 'jd' ? 'manual_jd' : 'manual'),
    sourceConfidence: 0.9,
    description: candidate.description || `Imported listing: ${candidate.title} at ${candidate.company}`,
    salary: candidate.salary || null,
    postedAt: candidate.postedAt || null,
    experienceMin: candidate.experienceMin ?? null,
    experienceMax: candidate.experienceMax ?? null,
    workMode: candidate.workMode || 'onsite',
    employmentType: candidate.employmentType || 'full_time',
    requiredSkills: Array.isArray(candidate.skills) ? candidate.skills.join(', ') : null,
    status: 'discovered'
  };

  if (existingRecord && !updateExisting) {
    return {
      success: true,
      preview: false,
      duplicate: true,
      updatedExisting: false,
      jobId: existingRecord.id,
      existingJob: existingRecord,
      evaluation
    };
  }

  if (existingRecord && updateExisting) {
    const db = getDatabase();
    db.prepare(`
      UPDATE jobs
      SET location = COALESCE(NULLIF(?, ''), location),
          description = CASE WHEN length(?) > length(COALESCE(description, '')) THEN ? ELSE description END,
          salary = COALESCE(NULLIF(?, ''), salary),
          work_mode = COALESCE(NULLIF(?, ''), work_mode),
          employment_type = COALESCE(NULLIF(?, ''), employment_type),
          posted_at = COALESCE(?, posted_at),
          updated_at = datetime('now')
      WHERE id = ?
    `).run(
      jobPayload.location,
      jobPayload.description,
      jobPayload.description,
      jobPayload.salary,
      jobPayload.workMode,
      jobPayload.employmentType,
      jobPayload.postedAt,
      existingRecord.id
    );
    const saveRes = saveOrUpdateJob({ ...jobPayload, externalSlug: undefined });
    return {
      success: true,
      preview: false,
      duplicate: true,
      updatedExisting: true,
      jobId: existingRecord.id,
      existingJob: existingRecord,
      evaluation: saveRes.evaluation || evaluation
    };
  }

  const saveRes = saveOrUpdateJob(jobPayload);
  return {
    success: true,
    preview: false,
    duplicate: !saveRes.isNew,
    updatedExisting: false,
    jobId: saveRes.jobId,
    job: jobPayload,
    evaluation: saveRes.evaluation || evaluation
  };
}
