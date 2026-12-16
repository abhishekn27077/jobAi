/**
 * CareerOS Phase 20 — Additional ATS Platform Clients (Workday, iCIMS, Jobvite, JazzHR)
 * Uses strictly free, public, unauthenticated career endpoints and server-rendered HTML.
 * Never bypasses CAPTCHAs, login walls, or anti-bot protections.
 */

import { normalizeCanonicalUrl, normalizeLocation } from './urlNormalizer.js';
import { extractBasicSkills } from './directAtsClient.js';

const USER_AGENT = 'CareerOS/2.0 (+https://github.com/abhishekn27077/jobAi)';

function decodeHtmlEntities(str = '') {
  return String(str)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function isBlockedHtml(html = '') {
  return /cf-chl|cloudflare|verify you are human|captcha|access denied|enable javascript and cookies/i.test(html);
}

/**
 * 7. Workday public CXS JSON endpoint:
 * POST https://{host}/wday/cxs/{tenant}/{site}/jobs
 */
export async function fetchWorkdayJobs({
  host,
  tenant,
  site,
  companyName = null,
  query = '',
  limit = 20,
  timeoutMs = 10000
} = {}) {
  if (!host || !tenant || !site) {
    throw new Error('Workday requires host, tenant, and site');
  }
  const cleanHost = host.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const endpoint = `https://${cleanHost}/wday/cxs/${encodeURIComponent(tenant)}/${encodeURIComponent(site)}/jobs`;

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'User-Agent': USER_AGENT,
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'Origin': `https://${cleanHost}`,
      'Referer': `https://${cleanHost}/en-US/${site}`
    },
    body: JSON.stringify({
      appliedFacets: {},
      limit: Math.min(20, Math.max(1, limit)),
      offset: 0,
      searchText: query || ''
    }),
    signal: AbortSignal.timeout(timeoutMs)
  });

  if (resp.status === 429 || resp.status === 403) {
    throw new Error(`Workday rate-limited or blocked (${resp.status}) for ${cleanHost}`);
  }
  if (!resp.ok) {
    throw new Error(`Workday API error (${resp.status}) for ${cleanHost}`);
  }

  const data = await resp.json();
  const postings = Array.isArray(data?.jobPostings) ? data.jobPostings : [];
  const resolvedCompany = companyName || tenant.charAt(0).toUpperCase() + tenant.slice(1);

  return postings
    .filter(p => p && p.title && p.externalPath)
    .map(p => {
      const applyUrl = `https://${cleanHost}/en-US/${site}${p.externalPath}`;
      const rawLoc = p.locationsText || 'India';
      const postedText = p.postedOn || null;
      return {
        externalSlug: `workday-${tenant}-${p.bulletFields?.[0] || Buffer.from(p.externalPath).toString('base64url').slice(0, 16)}`,
        source: 'workday',
        sourceConfidence: 1.0,
        title: String(p.title).trim(),
        company: resolvedCompany,
        location: normalizeLocation(rawLoc),
        url: applyUrl,
        canonicalUrl: normalizeCanonicalUrl(applyUrl),
        description: `${p.title} at ${resolvedCompany}. Location: ${rawLoc}.${postedText ? ` Posted: ${postedText}.` : ''}`,
        salary: null,
        postedAt: null, // Workday CXS list returns relative text ("Posted 3 Days Ago"); never invent ISO dates
        experienceMin: /fresher|intern|trainee|graduate|entry/i.test(p.title) ? 0 : null,
        experienceMax: /fresher|intern|trainee|graduate|entry/i.test(p.title) ? 1 : null,
        workMode: /remote/i.test(rawLoc) ? 'remote' : (/hybrid/i.test(rawLoc) ? 'hybrid' : 'onsite'),
        employmentType: /intern/i.test(p.title) ? 'internship' : 'full_time',
        skills: extractBasicSkills(p.title, { title: p.title })
      };
    });
}

/**
 * 8. iCIMS public iframe search page:
 * GET https://{host}/jobs/search?ss=1&in_iframe=1
 */
export async function fetchIcimsJobs({
  host,
  companyName = null,
  query = '',
  limit = 20,
  timeoutMs = 10000
} = {}) {
  if (!host) throw new Error('iCIMS requires host');
  const cleanHost = host.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const url = `https://${cleanHost}/jobs/search?ss=1&in_iframe=1${query ? `&searchKeyword=${encodeURIComponent(query)}` : ''}`;

  const resp = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, 'Accept': 'text/html' },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!resp.ok) {
    throw new Error(`iCIMS HTTP ${resp.status} for ${cleanHost}`);
  }
  const html = await resp.text();
  if (isBlockedHtml(html)) {
    throw new Error(`iCIMS anti-bot/CAPTCHA detected for ${cleanHost}`);
  }

  const jobs = [];
  const seen = new Set();
  const linkRegex = /<a[^>]+href=["'](https?:\/\/[^"']*icims\.com\/jobs\/\d+\/[^"']+|\/jobs\/\d+\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = linkRegex.exec(html)) !== null && jobs.length < limit) {
    const rawHref = match[1];
    const fullUrl = rawHref.startsWith('http') ? rawHref : `https://${cleanHost}${rawHref}`;
    const title = decodeHtmlEntities(match[2].replace(/<[^>]+>/g, ' '));
    if (!title || title.length < 3 || seen.has(fullUrl)) continue;
    seen.add(fullUrl);
    const idMatch = fullUrl.match(/\/jobs\/(\d+)\//);
    const company = companyName || cleanHost.replace(/^careers-?/i, '').split('.')[0];
    jobs.push({
      externalSlug: `icims-${cleanHost}-${idMatch ? idMatch[1] : jobs.length}`,
      source: 'icims',
      sourceConfidence: 0.95,
      title,
      company: company.charAt(0).toUpperCase() + company.slice(1),
      location: 'India',
      url: fullUrl,
      canonicalUrl: normalizeCanonicalUrl(fullUrl),
      description: `${title} at ${company} via iCIMS career portal.`,
      salary: null,
      postedAt: null,
      experienceMin: /fresher|intern|trainee|graduate/i.test(title) ? 0 : null,
      experienceMax: null,
      workMode: /remote/i.test(title) ? 'remote' : 'onsite',
      employmentType: /intern/i.test(title) ? 'internship' : 'full_time',
      skills: extractBasicSkills(title, { title })
    });
  }
  return jobs;
}

/**
 * 9. Jobvite public career board:
 * GET https://jobs.jobvite.com/{companyToken}/jobs
 */
export async function fetchJobviteJobs({
  companyToken,
  companyName = null,
  query = '',
  limit = 25,
  timeoutMs = 10000
} = {}) {
  if (!companyToken) throw new Error('Jobvite requires companyToken');
  const cleanToken = companyToken.trim();
  const url = `https://jobs.jobvite.com/${encodeURIComponent(cleanToken)}/jobs`;

  const resp = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, 'Accept': 'text/html' },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!resp.ok) {
    throw new Error(`Jobvite HTTP ${resp.status} for ${cleanToken}`);
  }
  const html = await resp.text();
  if (isBlockedHtml(html)) {
    throw new Error(`Jobvite anti-bot/CAPTCHA detected for ${cleanToken}`);
  }

  const jobs = [];
  const seen = new Set();
  const linkRegex = /<a[^>]+href=["'](\/[^"']*\/job\/[a-zA-Z0-9_-]+|https?:\/\/jobs\.jobvite\.com\/[^"']*\/job\/[a-zA-Z0-9_-]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  const resolvedCompany = companyName || cleanToken.charAt(0).toUpperCase() + cleanToken.slice(1);
  while ((match = linkRegex.exec(html)) !== null && jobs.length < limit) {
    const rawHref = match[1];
    const fullUrl = rawHref.startsWith('http') ? rawHref : `https://jobs.jobvite.com${rawHref}`;
    const title = decodeHtmlEntities(match[2].replace(/<[^>]+>/g, ' '));
    if (!title || title.length < 3 || seen.has(fullUrl)) continue;
    if (query && !title.toLowerCase().includes(query.toLowerCase())) continue;
    seen.add(fullUrl);
    const idMatch = fullUrl.match(/\/job\/([a-zA-Z0-9_-]+)/);
    jobs.push({
      externalSlug: `jobvite-${cleanToken}-${idMatch ? idMatch[1] : jobs.length}`,
      source: 'jobvite',
      sourceConfidence: 0.95,
      title,
      company: resolvedCompany,
      location: 'India',
      url: fullUrl,
      canonicalUrl: normalizeCanonicalUrl(fullUrl),
      description: `${title} at ${resolvedCompany} via Jobvite career portal.`,
      salary: null,
      postedAt: null,
      experienceMin: /fresher|intern|trainee|graduate/i.test(title) ? 0 : null,
      experienceMax: null,
      workMode: /remote/i.test(title) ? 'remote' : 'onsite',
      employmentType: /intern/i.test(title) ? 'internship' : 'full_time',
      skills: extractBasicSkills(title, { title })
    });
  }
  return jobs;
}

/**
 * 10. JazzHR public career board:
 * GET https://{companyToken}.applytojob.com/apply
 */
export async function fetchJazzHrJobs({
  companyToken,
  companyName = null,
  query = '',
  limit = 25,
  timeoutMs = 10000
} = {}) {
  if (!companyToken) throw new Error('JazzHR requires companyToken');
  const cleanToken = companyToken.trim().toLowerCase();
  const url = `https://${encodeURIComponent(cleanToken)}.applytojob.com/apply`;

  const resp = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, 'Accept': 'text/html' },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!resp.ok) {
    throw new Error(`JazzHR HTTP ${resp.status} for ${cleanToken}`);
  }
  const html = await resp.text();
  if (isBlockedHtml(html)) {
    throw new Error(`JazzHR anti-bot/CAPTCHA detected for ${cleanToken}`);
  }

  const jobs = [];
  const seen = new Set();
  const linkRegex = /<a[^>]+href=["'](https?:\/\/[^"']*applytojob\.com\/apply\/[a-zA-Z0-9]+\/[^"']*|\/apply\/[a-zA-Z0-9]+\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  const resolvedCompany = companyName || cleanToken.charAt(0).toUpperCase() + cleanToken.slice(1);
  while ((match = linkRegex.exec(html)) !== null && jobs.length < limit) {
    const rawHref = match[1];
    const fullUrl = rawHref.startsWith('http') ? rawHref : `https://${cleanToken}.applytojob.com${rawHref}`;
    const title = decodeHtmlEntities(match[2].replace(/<[^>]+>/g, ' '));
    if (!title || title.length < 3 || seen.has(fullUrl)) continue;
    if (query && !title.toLowerCase().includes(query.toLowerCase())) continue;
    seen.add(fullUrl);
    const idMatch = fullUrl.match(/\/apply\/([a-zA-Z0-9]+)/);
    jobs.push({
      externalSlug: `jazzhr-${cleanToken}-${idMatch ? idMatch[1] : jobs.length}`,
      source: 'jazzhr',
      sourceConfidence: 0.95,
      title,
      company: resolvedCompany,
      location: 'India',
      url: fullUrl,
      canonicalUrl: normalizeCanonicalUrl(fullUrl),
      description: `${title} at ${resolvedCompany} via JazzHR career board.`,
      salary: null,
      postedAt: null,
      experienceMin: /fresher|intern|trainee|graduate/i.test(title) ? 0 : null,
      experienceMax: null,
      workMode: /remote/i.test(title) ? 'remote' : 'onsite',
      employmentType: /intern/i.test(title) ? 'internship' : 'full_time',
      skills: extractBasicSkills(title, { title })
    });
  }
  return jobs;
}

export function getAtsPlatformAudit() {
  return [
    { id: 'greenhouse', name: 'Greenhouse', status: 'working', method: 'Public JSON API (boards-api.greenhouse.io)', requiresBoardId: true, free: true, limitations: 'Requires company board token; no global search.' },
    { id: 'lever', name: 'Lever', status: 'working', method: 'Public JSON API (api.lever.co/v0/postings)', requiresBoardId: true, free: true, limitations: 'Requires company token; no global search.' },
    { id: 'ashby', name: 'Ashby', status: 'working', method: 'Public JSON API (api.ashbyhq.com/posting-api)', requiresBoardId: true, free: true, limitations: 'Requires company token; no global search.' },
    { id: 'workable', name: 'Workable', status: 'working', method: 'Public Widget JSON API (apply.workable.com/api/v1)', requiresBoardId: true, free: true, limitations: 'Requires company token; throttled to avoid 429.' },
    { id: 'smartrecruiters', name: 'SmartRecruiters', status: 'working', method: 'Public Postings JSON API (api.smartrecruiters.com)', requiresBoardId: true, free: true, limitations: 'Requires company token.' },
    { id: 'recruitee', name: 'Recruitee', status: 'working', method: 'Public Offers JSON API ({company}.recruitee.com/api/offers/)', requiresBoardId: true, free: true, limitations: 'Requires company subdomain token.' },
    { id: 'workday', name: 'Workday', status: 'partial', method: 'Public CXS JSON endpoint (/wday/cxs/{tenant}/{site}/jobs)', requiresBoardId: true, free: true, limitations: 'Requires tenant+site; some tenants return HTTP 429 or omit ISO posting dates.' },
    { id: 'icims', name: 'iCIMS', status: 'partial', method: 'Public iframe HTML (/jobs/search?ss=1&in_iframe=1)', requiresBoardId: true, free: true, limitations: 'Requires company iCIMS host; some portals use JS rendering or anti-bot.' },
    { id: 'jobvite', name: 'Jobvite', status: 'partial', method: 'Public HTML career board (jobs.jobvite.com/{company}/jobs)', requiresBoardId: true, free: true, limitations: 'Requires company slug; some boards timeout or render dynamically.' },
    { id: 'jazzhr', name: 'JazzHR', status: 'partial', method: 'Public HTML board ({company}.applytojob.com/apply)', requiresBoardId: true, free: true, limitations: 'Requires company subdomain; posting dates often omitted.' }
  ];
}
