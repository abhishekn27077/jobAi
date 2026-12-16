import { getProfile, upsertJob } from './db.js';
import { matchJobToProfile } from './matcher.js';

const LEVER_BOARDS = [
  { company: 'Hevo Data', slug: 'hevodata' },
  { company: 'FamPay', slug: 'fampay' },
  { company: 'CRED', slug: 'cred' },
  { company: 'Meesho', slug: 'meesho' },
];

const ASHBY_BOARDS = [
  { company: 'Atlan', slug: 'atlan' },
  { company: 'Bolna', slug: 'bolna' },
  { company: 'Interview Kickstart', slug: 'interview-kickstart' },
];

const GREENHOUSE_BOARDS = [
  { company: 'HackerRank', slug: 'hackerrank' },
  { company: 'Razorpay', slug: 'razorpay' },
];

const TECH_RE = /\b(java|spring|full\s*stack|backend|software|sde|developer|engineer|react|python|ai|ml|genai|intern|trainee|graduate|associate)\b/i;
const SENIOR_RE = /\b(senior|sr\.?|staff|principal|lead|manager|director|architect|vp|head|iii|iv)\b/i;

async function fetchJson(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'CareerPilot-AI/1.0' },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function runLiveAtsJobSearch(db, { query = '', location = 'Bengaluru' } = {}) {
  const profile = getProfile(db);
  const discovered = [];
  const errors = [];

  // 1. Lever
  for (const b of LEVER_BOARDS) {
    const data = await fetchJson(`https://api.lever.co/v0/postings/${b.slug}?mode=json`);
    if (!Array.isArray(data)) {
      errors.push(`Lever:${b.slug} unavailable`);
      continue;
    }
    for (const p of data) {
      const title = p.text || '';
      const loc = p.categories?.location || 'Bengaluru';
      if (!TECH_RE.test(title) || SENIOR_RE.test(title)) continue;
      if (location && !new RegExp(location, 'i').test(loc) && !/bangalore|india|remote/i.test(loc)) continue;
      if (query && !new RegExp(query, 'i').test(`${title} ${p.descriptionPlain || ''}`)) continue;
      discovered.push({
        title,
        company: b.company,
        location: loc,
        experience_req: /\bintern\b/i.test(title) ? 'Internship (0 years)' : 'Entry-level / Verify JD',
        required_skills: (p.descriptionPlain || '').slice(0, 300),
        apply_url: p.hostedUrl || p.applyUrl || '',
        source_url: p.hostedUrl || '',
        source_type: 'Lever ATS',
        posted_date: p.createdAt ? new Date(p.createdAt).toISOString().slice(0, 10) : '',
        verification_status: 'Verified',
      });
    }
  }

  // 2. Ashby
  for (const b of ASHBY_BOARDS) {
    const data = await fetchJson(`https://api.ashbyhq.com/posting-api/job-board/${b.slug}`);
    if (!data || !Array.isArray(data.jobs)) {
      errors.push(`Ashby:${b.slug} unavailable`);
      continue;
    }
    for (const p of data.jobs) {
      const title = p.title || '';
      const loc = p.location || 'Bengaluru';
      if (!TECH_RE.test(title) || SENIOR_RE.test(title)) continue;
      if (location && !new RegExp(location, 'i').test(loc) && !/bangalore|india|remote/i.test(loc)) continue;
      if (query && !new RegExp(query, 'i').test(`${title} ${p.descriptionPlain || ''}`)) continue;
      discovered.push({
        title,
        company: b.company,
        location: loc,
        experience_req: /\bintern\b/i.test(title) ? 'Internship (0 years)' : 'Entry-level / Verify JD',
        required_skills: (p.descriptionPlain || '').slice(0, 300),
        apply_url: p.jobUrl || p.applyUrl || '',
        source_url: p.jobUrl || '',
        source_type: 'Ashby ATS',
        posted_date: p.publishedAt ? String(p.publishedAt).slice(0, 10) : '',
        verification_status: 'Verified',
      });
    }
  }

  // 3. Greenhouse
  for (const b of GREENHOUSE_BOARDS) {
    const data = await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${b.slug}/jobs`);
    if (!data || !Array.isArray(data.jobs)) {
      errors.push(`Greenhouse:${b.slug} unavailable`);
      continue;
    }
    for (const p of data.jobs) {
      const title = p.title || '';
      const loc = p.location?.name || 'Bengaluru';
      if (!TECH_RE.test(title) || SENIOR_RE.test(title)) continue;
      if (location && !new RegExp(location, 'i').test(loc) && !/bangalore|india|remote/i.test(loc)) continue;
      if (query && !new RegExp(query, 'i').test(title)) continue;
      discovered.push({
        title,
        company: b.company,
        location: loc,
        experience_req: /\bintern\b/i.test(title) ? 'Internship (0 years)' : 'Entry-level / Verify JD',
        required_skills: '',
        apply_url: p.absolute_url || '',
        source_url: p.absolute_url || '',
        source_type: 'Greenhouse ATS',
        posted_date: p.updated_at ? String(p.updated_at).slice(0, 10) : '',
        verification_status: 'Verified',
      });
    }
  }

  let insertedCount = 0;
  let updatedCount = 0;
  for (const item of discovered) {
    const match = matchJobToProfile(item, profile);
    item.match_score = match.match_score;
    item.eligibility_assessment = match.eligibility_assessment;
    const res = upsertJob(db, item);
    if (res.inserted) insertedCount++;
    else updatedCount++;
  }

  return {
    scannedCount: discovered.length,
    insertedCount,
    updatedCount,
    errors,
  };
}
