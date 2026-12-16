import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const BASE_URL = process.env.FREEHIRE_BASE_URL || 'https://freehire.me/api/v1';

let cachedFreehireToken;
function getFreehireAuthToken() {
  if (cachedFreehireToken !== undefined) return cachedFreehireToken;
  if (process.env.FREEHIRE_API_KEY) {
    cachedFreehireToken = process.env.FREEHIRE_API_KEY.trim();
    return cachedFreehireToken;
  }
  try {
    const winCreds = path.join(os.homedir(), '.freehire', 'creds.json');
    if (fs.existsSync(winCreds)) {
      const parsed = JSON.parse(fs.readFileSync(winCreds, 'utf8'));
      if (parsed?.token) {
        cachedFreehireToken = String(parsed.token).trim();
        return cachedFreehireToken;
      }
    }
  } catch {}
  if (process.platform === 'win32' && process.env.NODE_ENV !== 'test') {
    try {
      const raw = execFileSync('wsl', ['bash', '-lc', 'cat ~/.freehire/creds.json 2>/dev/null'], {
        encoding: 'utf8',
        timeout: 2500
      });
      const parsed = JSON.parse(raw);
      if (parsed?.token) {
        cachedFreehireToken = String(parsed.token).trim();
        return cachedFreehireToken;
      }
    } catch {}
  }
  cachedFreehireToken = null;
  return cachedFreehireToken;
}

export async function searchFreehireJobs({ query, countries = ['in'], limit = 20, offset = 0 }) {
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (countries && countries.length > 0) {
    for (const c of countries) {
      params.append('countries', c);
    }
  }
  params.set('limit', String(limit));
  params.set('offset', String(offset));

  const url = `${BASE_URL}/agent/jobs/search?${params.toString()}`;
  const headers = {
    'User-Agent': 'Career-Agent/1.0 (+https://github.com/abhishekn27077)',
    'Accept': 'application/json'
  };
  const token = getFreehireAuthToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(url, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(12000)
  });

  if (!response.ok) {
    throw new Error(`FreeHire API error: ${response.status} ${response.statusText}`);
  }

  const payload = await response.json();
  const jobs = payload.data || [];
  const meta = payload.meta || {};

  return {
    total: meta.total || jobs.length,
    jobs: jobs.map(normalizeFreehireJob)
  };
}

export function resolveOriginSourceFromUrl(rawUrl = '', fallback = 'freehire') {
  try {
    const host = new URL(String(rawUrl)).hostname.toLowerCase().replace(/^www\./, '');
    if (host.includes('linkedin.com')) return 'linkedin';
    if (host.includes('naukri.com')) return 'naukri';
    if (host.includes('internshala.com')) return 'internshala';
    if (host.includes('indeed.')) return 'indeed';
    if (host.includes('hirist.tech')) return 'hirist';
    if (host.includes('cutshort.io')) return 'cutshort';
    if (host.includes('foundit.in')) return 'foundit';
    if (host.includes('instahyre.com')) return 'instahyre';
    if (host.includes('shine.com')) return 'shine';
    if (host.includes('jobleads.com')) return 'jobleads';
    if (host.includes('smartrecruiters.com')) return 'smartrecruiters';
    if (host.includes('greenhouse.io')) return 'greenhouse';
    if (host.includes('lever.co')) return 'lever';
    if (host.includes('ashbyhq.com')) return 'ashby';
    if (host.includes('workable.com')) return 'workable';
    if (host.includes('myworkdayjobs.com')) return 'workday';
    if (host.includes('freehire.me')) return 'freehire';
  } catch {}
  return fallback;
}

export function normalizeFreehireJob(job) {
  let cleanDesc = job.description || '';
  // Convert HTML markup to clean text for scoring while keeping key terms
  cleanDesc = cleanDesc.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

  let expMin = null;
  let expMax = null;
  if (job.enrichment && typeof job.enrichment.experience_years_min === 'number') {
    expMin = job.enrichment.experience_years_min;
  }

  // Fallback regex to parse years of experience if not explicitly enriched
  const expMatch = cleanDesc.match(/(\d+)(?:\s*-\s*|\s*to\s*)(\d+)\s*(?:years?|yrs?)/i) || 
                   cleanDesc.match(/(\d+)\+?\s*(?:years?|yrs?)\s*(?:of\s*)?experience/i);
  if (expMatch) {
    if (expMatch[2]) {
      expMin = parseInt(expMatch[1], 10);
      expMax = parseInt(expMatch[2], 10);
    } else {
      const num = parseInt(expMatch[1], 10);
      if (expMin === null) expMin = num;
    }
  }

  const destUrl = job.url || job.apply_url || `https://freehire.me/jobs/${job.public_slug}`;
  const explicitSource = (job.source && !['freehire', 'unknown', 'other'].includes(String(job.source).toLowerCase()))
    ? String(job.source).toLowerCase().trim()
    : null;
  const resolvedSource = explicitSource || resolveOriginSourceFromUrl(destUrl, 'freehire');

  return {
    externalSlug: job.public_slug || job.slug || `${job.company || 'unknown'}-${job.id || Date.now()}`,
    source: resolvedSource,
    discoveryProvider: 'freehire',
    title: (job.title || '').trim(),
    company: (job.company || 'Unknown Company').trim(),
    location: (job.location || '').trim(),
    url: destUrl,
    description: cleanDesc,
    salary: job.salary ? String(job.salary) : null,
    // Strictly preserve posted_at; never substitute ingestion created_at
    postedAt: job.posted_at || null,
    experienceMin: expMin,
    experienceMax: expMax,
    skills: Array.isArray(job.skills) ? job.skills : [],
    raw: job
  };
}
