import { chromium } from 'playwright';
import {
  getProfile,
  upsertAlumni,
  upsertContact,
  upsertHiringPost,
  upsertJob,
  upsertReferral,
} from './db.js';
import { matchJobToProfile } from './matcher.js';

const BENGALURU_GEO = '%5B%22105214831%22%5D';

function dateFilterParam(dateRange) {
  if (dateRange === 'Last 24 hours') return '%22past-24h%22';
  if (dateRange === 'Last 7 days') return '%22past-week%22';
  return '%22past-month%22';
}

function logResearchRun(db, { runType, searchQuery, sourceUrl, status, summary }) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO research_runs (run_type, search_query, source_url, status, summary_json, created_at, last_checked_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(runType, searchQuery, sourceUrl || '', status, JSON.stringify(summary), now, now);
}

async function acquireVisibleLinkedInPage() {
  try {
    const browser = await chromium.connectOverCDP('http://127.0.0.1:9222', { timeout: 2500 });
    const ctx = browser.contexts()[0];
    const page = await ctx.newPage();
    return { browser, page, closeBrowserOnExit: false, mode: 'cdp' };
  } catch {
    const browser = await chromium.launch({ channel: 'chrome', headless: false });
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    return { browser, page, closeBrowserOnExit: true, mode: 'visible_chrome' };
  }
}

export async function runLinkedInResearch(db, {
  action = 'refresh_hiring_posts',
  query = '',
  company = '',
  role = '',
  dateRange = 'Last 30 days',
} = {}) {
  const profile = getProfile(db);
  const searchPhrase = company
    ? `${company} ${role || 'hiring Bengaluru fresher'}`.trim()
    : (role || query || 'Java Developer hiring Bengaluru');

  let targetUrl = `https://www.linkedin.com/search/results/content/?keywords=${encodeURIComponent(searchPhrase)}&datePosted=${dateFilterParam(dateRange)}`;
  if (action === 'find_hr') {
    targetUrl = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(query || 'Technical Recruiter Talent Acquisition Bengaluru')}&geoUrn=${BENGALURU_GEO}`;
  } else if (action === 'find_alumni') {
    targetUrl = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(query || '"AIMS Institutes" Software Engineer Bengaluru')}&geoUrn=${BENGALURU_GEO}`;
  } else if (action === 'find_referrers') {
    const targetCompany = company || 'Razorpay';
    targetUrl = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${targetCompany} ${role || 'Software Engineer'} Bengaluru`)}&geoUrn=${BENGALURU_GEO}`;
  }

  let session;
  try {
    session = await acquireVisibleLinkedInPage();
    const { page } = session;

    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page.waitForTimeout(2500);

    const currentUrl = page.url();
    const bodyText = await page.evaluate(() => (document.body?.innerText || '').slice(0, 3000));

    if (/linkedin\.com\/(login|uas\/login|checkpoint|authwall)/i.test(currentUrl) || /Sign in|Join LinkedIn|security verification/i.test(bodyText.slice(0, 600))) {
      const msg = 'LinkedIn requires an authorised logged-in Chrome session. Launch Chrome with --remote-debugging-port=9222 (already logged into LinkedIn), or sign in manually inside the visible Chrome window and retry. CareerPilot AI never stores passwords or bypasses auth walls.';
      logResearchRun(db, {
        runType: action,
        searchQuery: searchPhrase,
        sourceUrl: targetUrl,
        status: 'auth_required',
        summary: { resultsCount: 0, insertedCount: 0, mode: session.mode, error: msg },
      });
      return { ok: false, status: 'auth_required', mode: session.mode, message: msg, resultsCount: 0, inserted: 0, items: [] };
    }

    if (action === 'refresh_hiring_posts' || action === 'search_role' || action === 'search_company') {
      const posts = await page.evaluate(() => {
        const cards = Array.from(document.querySelectorAll('.feed-shared-update-v2, [data-urn*="activity"]')).slice(0, 10);
        return cards.map((card) => {
          const text = (card.innerText || '').trim();
          const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
          const authorAnchor = card.querySelector('a[href*="/in/"]');
          const extAnchor = Array.from(card.querySelectorAll('a[href^="http"]')).find((a) => !a.href.includes('linkedin.com/in/') && !a.href.includes('linkedin.com/company/'));
          const urn = card.getAttribute('data-urn') || '';
          const postUrl = urn ? `https://www.linkedin.com/feed/update/${urn}/` : '';
          return {
            authorName: authorAnchor ? authorAnchor.innerText.split('\n')[0].trim() : (lines[0] || 'LinkedIn Author'),
            authorDesignation: lines[1] || '',
            authorUrl: authorAnchor ? authorAnchor.href.split('?')[0] : '',
            postUrl,
            applicationLink: extAnchor ? extAnchor.href : '',
            snippet: text.slice(0, 600),
          };
        }).filter((c) => c.snippet.length > 40);
      });

      let inserted = 0;
      for (const p of posts) {
        const exp = /\b(0-1|0–1|0-2|0–2|fresher|intern|trainee)\b/i.test(p.snippet) ? 'Fresher / 0–2 years' : 'Verify in Post';
        const loc = /\b(bengaluru|bangalore)\b/i.test(p.snippet) ? 'Bengaluru' : 'Verify Location';
        const resPost = upsertHiringPost(db, {
          company: company || 'LinkedIn Post (Verify Company)',
          job_title: role || searchPhrase,
          author_name: p.authorName,
          author_designation: p.authorDesignation,
          author_url: p.authorUrl,
          post_date: new Date().toISOString().slice(0, 10),
          required_skills: p.snippet.slice(0, 260),
          experience_req: exp,
          location: loc,
          application_contact: p.applicationLink || p.authorUrl,
          source_url: p.postUrl || p.authorUrl,
          verification_status: p.postUrl ? 'Verified' : 'Partially Verified',
          search_query: searchPhrase,
          notes: p.snippet,
        });
        if (resPost.inserted) inserted++;

        const job = {
          title: role || searchPhrase,
          company: company || 'LinkedIn Post (Verify Company)',
          location: loc,
          experience_req: exp,
          required_skills: p.snippet.slice(0, 260),
          apply_url: p.applicationLink || p.postUrl || p.authorUrl,
          source_url: p.postUrl || p.authorUrl,
          source_type: 'LinkedIn Post',
          posted_date: new Date().toISOString().slice(0, 10),
          verification_status: p.postUrl ? 'Verified' : 'Partially Verified',
          notes: p.snippet,
        };
        const scored = matchJobToProfile(job, profile);
        job.match_score = scored.match_score;
        job.eligibility_assessment = scored.eligibility_assessment;
        upsertJob(db, job);
      }

      const msg = `Scanned ${posts.length} LinkedIn post(s) for "${searchPhrase}"; saved ${inserted} new hiring post(s).`;
      logResearchRun(db, {
        runType: action,
        searchQuery: searchPhrase,
        sourceUrl: targetUrl,
        status: 'completed',
        summary: { resultsCount: posts.length, insertedCount: inserted, mode: session.mode },
      });
      return { ok: true, status: 'completed', mode: session.mode, message: msg, resultsCount: posts.length, inserted, items: posts };
    }

    // People search (HR, Alumni, Referrers)
    const people = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll('a[href*="/in/"]'));
      const seen = new Set();
      const out = [];
      for (const a of links) {
        const href = a.href.split('?')[0];
        if (seen.has(href)) continue;
        const name = (a.innerText || '').split('\n')[0].trim();
        if (!name || name.length < 2 || /view|profile|status/i.test(name)) continue;
        seen.add(href);
        const container = a.closest('li, .entity-result, .reusable-search__result-container') || a.parentElement?.parentElement;
        const cardText = (container?.innerText || '').replace(/\s+/g, ' ').trim();
        out.push({ name, linkedin_url: href, snippet: cardText.slice(0, 280) });
        if (out.length >= 10) break;
      }
      return out;
    });

    let inserted = 0;
    for (let i = 0; i < people.length; i++) {
      const p = people[i];
      if (action === 'find_alumni') {
        let verifiedText = 'Unverified';
        let verStatus = 'Unverified';
        if (i < 3) {
          try {
            await page.goto(p.linkedin_url, { waitUntil: 'domcontentloaded', timeout: 15000 });
            await page.waitForTimeout(1500);
            const profText = await page.evaluate(() => (document.body?.innerText || '').slice(0, 4000));
            if (/aims institutes|aims institute/i.test(profText)) {
              verifiedText = 'Verified on Profile (AIMS Institutes)';
              verStatus = 'Verified';
            }
          } catch {
            // Keep Unverified if profile could not be opened
          }
        }
        const r = upsertAlumni(db, {
          name: p.name,
          company: company || 'Verify on Profile',
          designation: p.snippet.slice(0, 120),
          aims_education_verified: verifiedText,
          source_url: p.linkedin_url,
          relevance_reason: p.snippet.slice(0, 180),
          verification_status: verStatus,
          search_query: searchPhrase,
        });
        if (r.inserted) inserted++;
      } else if (action === 'find_referrers') {
        const matchingJob = company
          ? db.prepare('SELECT title FROM jobs WHERE lower(company) LIKE lower(?) ORDER BY match_score DESC LIMIT 1').get(`%${company}%`)
          : null;
        const r = upsertReferral(db, {
          name: p.name,
          company: company || 'Verify on Profile',
          designation: p.snippet.slice(0, 120),
          source_url: p.linkedin_url,
          relevant_vacancy: matchingJob?.title || role || 'Software Engineering / Entry-level',
          relevance_reason: p.snippet.slice(0, 180),
          verification_status: 'Partially Verified',
          label: 'Potential Referral Contact',
          search_query: searchPhrase,
        });
        if (r.inserted) inserted++;
      } else {
        const r = upsertContact(db, {
          name: p.name,
          company: company || 'Verify on Profile',
          designation: p.snippet.slice(0, 120),
          category: 'HR & Recruiter',
          source_url: p.linkedin_url,
          relevance_reason: p.snippet.slice(0, 180),
          verification_status: 'Partially Verified',
          search_query: searchPhrase,
        });
        if (r.inserted) inserted++;
      }
    }

    const msg = `Found ${people.length} LinkedIn profile(s) for "${searchPhrase}"; saved ${inserted} new record(s).`;
    logResearchRun(db, {
      runType: action,
      searchQuery: searchPhrase,
      sourceUrl: targetUrl,
      status: 'completed',
      summary: { resultsCount: people.length, insertedCount: inserted, mode: session.mode },
    });
    return { ok: true, status: 'completed', mode: session.mode, message: msg, resultsCount: people.length, inserted, items: people };
  } catch (err) {
    const errMsg = `Chrome browser connection error: ${err?.message || 'Unable to launch or connect to Chrome'}. Ensure Google Chrome is installed or running with --remote-debugging-port=9222.`;
    logResearchRun(db, {
      runType: action,
      searchQuery: searchPhrase,
      sourceUrl: targetUrl,
      status: 'error',
      summary: { resultsCount: 0, insertedCount: 0, error: errMsg },
    });
    return { ok: false, status: 'error', message: errMsg, resultsCount: 0, inserted: 0, items: [] };
  } finally {
    if (session?.closeBrowserOnExit) {
      await session.browser.close().catch(() => {});
    } else if (session?.page) {
      await session.page.close().catch(() => {});
    }
  }
}
