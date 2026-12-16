/**
 * CareerOS Phase 20 — Controlled Browser & Guest Portal Collector
 * Extracts publicly visible job cards from Naukri, Internshala, Indeed India,
 * Freshersworld (via Playwright/CDP) and LinkedIn public guest search.
 * Never bypasses CAPTCHAs, login walls, or anti-bot challenges.
 */

import { chromium } from 'playwright';
import { importJobsFromInput } from './jobImportService.js';
import { recordScanHistory } from '../tracker/jobTracker.js';

/**
 * Parses legitimate relative or explicit posting date text from portal cards.
 * Returns ISO string or null if ambiguous/unparseable (never substitutes current date).
 */
export function parseRelativePostedDate(rawText = '', nowMs = Date.now()) {
  const txt = String(rawText || '').trim();
  if (!txt) return null;
  const lower = txt.toLowerCase();

  // Reject vague phrases that cannot be reliably interpreted
  if (/30\+|active\s*recently|few\s*days|recently/i.test(lower) && !/\b\d+\s*(?:day|hour|hr|week|minute|min)/i.test(lower)) {
    return null;
  }

  if (/\b(just\s*now|today|posted\s*today|0\s*days?\s*ago|few\s*hours?\s*ago)\b/i.test(lower)) {
    return new Date(nowMs).toISOString();
  }
  if (/\byesterday\b/i.test(lower)) {
    return new Date(nowMs - 86400000).toISOString();
  }

  const hoursMatch = lower.match(/\b(\d{1,2})\s*(?:hours?|hrs?|h)\s*ago\b/i);
  if (hoursMatch) {
    return new Date(nowMs - Number(hoursMatch[1]) * 3600000).toISOString();
  }

  const daysMatch = lower.match(/\b(\d{1,2})\s*(?:days?|d)\s*ago\b/i);
  if (daysMatch) {
    const days = Number(daysMatch[1]);
    if (days >= 0 && days <= 90) {
      return new Date(nowMs - days * 86400000).toISOString();
    }
  }

  const weeksMatch = lower.match(/\b(\d{1,2})\s*(?:weeks?|w)\s*ago\b/i);
  if (weeksMatch) {
    return new Date(nowMs - Number(weeksMatch[1]) * 7 * 86400000).toISOString();
  }

  // Explicit ISO or calendar date (e.g. "2026-12-01" or "Nov 28, 2026")
  if (/\d{4}-\d{2}-\d{2}/.test(txt) || /[a-z]{3,9}\s+\d{1,2},?\s+\d{4}/i.test(txt)) {
    const d = new Date(txt);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }

  return null;
}

/**
 * Parses explicit experience requirements from portal card text.
 * Never infers 0 experience from job title alone.
 */
export function parseExperienceText(rawText = '') {
  const txt = String(rawText || '').trim();
  if (!txt) {
    return { experienceMin: null, experienceMax: null, experienceText: 'Not specified', confidence: 'unavailable' };
  }
  const lower = txt.toLowerCase();

  const rangeMatch = lower.match(/\b(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*(?:yrs?|years?)\b/i);
  if (rangeMatch) {
    return {
      experienceMin: Number(rangeMatch[1]),
      experienceMax: Number(rangeMatch[2]),
      experienceText: txt,
      confidence: 'extracted'
    };
  }

  const plusMatch = lower.match(/\b(\d{1,2})\s*\+\s*(?:yrs?|years?)\b/i);
  if (plusMatch) {
    return {
      experienceMin: Number(plusMatch[1]),
      experienceMax: null,
      experienceText: txt,
      confidence: 'extracted'
    };
  }

  const singleMatch = lower.match(/\b(\d{1,2})\s*(?:yrs?|years?)\b/i);
  if (singleMatch) {
    const val = Number(singleMatch[1]);
    return {
      experienceMin: val,
      experienceMax: val,
      experienceText: txt,
      confidence: 'extracted'
    };
  }

  if (/\b(fresher|freshers|entry[\s-]level)\b/i.test(lower)) {
    return {
      experienceMin: 0,
      experienceMax: 1,
      experienceText: txt,
      confidence: 'extracted'
    };
  }

  return { experienceMin: null, experienceMax: null, experienceText: txt, confidence: 'unavailable' };
}

const LINKEDIN_GUEST_URLS = [
  'https://www.linkedin.com/jobs/search/?keywords=Java%20Developer%20Fresher&location=Bengaluru%2C%20Karnataka%2C%20India',
  'https://www.linkedin.com/jobs/search/?keywords=Python%20Developer%20Fresher&location=Bengaluru%2C%20Karnataka%2C%20India',
  'https://www.linkedin.com/jobs/search/?keywords=Associate%20Software%20Engineer&location=Bengaluru%2C%20Karnataka%2C%20India',
  'https://www.linkedin.com/jobs/search/?keywords=QA%20Engineer%20Fresher&location=Bengaluru%2C%20Karnataka%2C%20India'
];

const BROWSER_TARGETS = [
  {
    source: 'naukri',
    url: 'https://www.naukri.com/java-developer-jobs-in-bengaluru?k=java%20developer&l=bengaluru&experience=0',
    extract: () => {
      const cards = Array.from(document.querySelectorAll('.srp-jobtuple-wrapper, article.jobTuple, [data-job-id]'));
      return cards.map(c => {
        const titleEl = c.querySelector('a.title, .title a, a[title]');
        const compEl = c.querySelector('a.comp-name, .comp-name, .subTitle a');
        const expEl = c.querySelector('.expwdth, .experience, .exp');
        const locEl = c.querySelector('.locWdth, .location, .loc');
        const salEl = c.querySelector('.sal-wrap, .salary');
        const descEl = c.querySelector('.job-desc');
        const dateEl = c.querySelector('.job-post-day, .fleft.postedDate, span[class*="post"]');
        return {
          title: titleEl?.innerText?.trim() || '',
          url: titleEl?.href || '',
          company: compEl?.innerText?.trim() || '',
          location: locEl?.innerText?.trim() || 'Bengaluru',
          expText: expEl?.innerText?.trim() || '',
          postedText: dateEl?.innerText?.trim() || '',
          description: [descEl?.innerText?.trim(), expEl?.innerText?.trim(), salEl?.innerText?.trim()].filter(Boolean).join(' | '),
          source: 'naukri'
        };
      }).filter(j => j.title && j.url);
    }
  },
  {
    source: 'naukri',
    url: 'https://www.naukri.com/software-engineer-fresher-jobs-in-bengaluru?k=software%20engineer%20fresher&l=bengaluru&experience=0',
    extract: () => {
      const cards = Array.from(document.querySelectorAll('.srp-jobtuple-wrapper, article.jobTuple, [data-job-id]'));
      return cards.map(c => {
        const titleEl = c.querySelector('a.title, .title a, a[title]');
        const compEl = c.querySelector('a.comp-name, .comp-name, .subTitle a');
        const expEl = c.querySelector('.expwdth, .experience, .exp');
        const locEl = c.querySelector('.locWdth, .location, .loc');
        const descEl = c.querySelector('.job-desc');
        return {
          title: titleEl?.innerText?.trim() || '',
          url: titleEl?.href || '',
          company: compEl?.innerText?.trim() || '',
          location: locEl?.innerText?.trim() || 'Bengaluru',
          description: [descEl?.innerText?.trim(), expEl?.innerText?.trim()].filter(Boolean).join(' | '),
          source: 'naukri'
        };
      }).filter(j => j.title && j.url);
    }
  },
  {
    source: 'internshala',
    url: 'https://internshala.com/jobs/java-jobs-in-bangalore/',
    extract: () => {
      const cards = Array.from(document.querySelectorAll('.individual_internship, .internship_meta, [data-internshipid]'));
      const seen = new Set();
      return cards.map(c => {
        const titleEl = c.querySelector('h3 a, .job-internship-name a, a.job-title-href');
        const compEl = c.querySelector('.company_name, .company-name');
        const locEl = c.querySelector('#location_names, .locations a, .location_link');
        const dateEl = c.querySelector('.status-success, .status-info, .status-inactive, [class*="posted"]');
        const expEl = c.querySelector('.item_body, .other_label_container');
        const relUrl = titleEl?.getAttribute('href') || '';
        const fullUrl = relUrl ? (relUrl.startsWith('http') ? relUrl : 'https://internshala.com' + relUrl) : '';
        return {
          title: titleEl?.innerText?.trim() || '',
          url: fullUrl,
          company: (compEl?.innerText || '').split('\n')[0].trim(),
          location: locEl?.innerText?.trim() || 'Bengaluru',
          postedText: dateEl?.innerText?.trim() || '',
          expText: expEl?.innerText?.trim() || '',
          source: 'internshala'
        };
      }).filter(j => {
        if (!j.title || !j.url || seen.has(j.url)) return false;
        seen.add(j.url);
        return true;
      });
    }
  },
  {
    source: 'internshala',
    url: 'https://internshala.com/jobs/software-development-jobs-in-bangalore/',
    extract: () => {
      const cards = Array.from(document.querySelectorAll('.individual_internship, .internship_meta, [data-internshipid]'));
      const seen = new Set();
      return cards.map(c => {
        const titleEl = c.querySelector('h3 a, .job-internship-name a, a.job-title-href');
        const compEl = c.querySelector('.company_name, .company-name');
        const locEl = c.querySelector('#location_names, .locations a, .location_link');
        const dateEl = c.querySelector('.status-success, .status-info, .status-inactive, [class*="posted"]');
        const expEl = c.querySelector('.item_body, .other_label_container');
        const relUrl = titleEl?.getAttribute('href') || '';
        const fullUrl = relUrl ? (relUrl.startsWith('http') ? relUrl : 'https://internshala.com' + relUrl) : '';
        return {
          title: titleEl?.innerText?.trim() || '',
          url: fullUrl,
          company: (compEl?.innerText || '').split('\n')[0].trim(),
          location: locEl?.innerText?.trim() || 'Bengaluru',
          postedText: dateEl?.innerText?.trim() || '',
          expText: expEl?.innerText?.trim() || '',
          source: 'internshala'
        };
      }).filter(j => {
        if (!j.title || !j.url || seen.has(j.url)) return false;
        seen.add(j.url);
        return true;
      });
    }
  },
  {
    source: 'freshersworld',
    url: 'https://www.freshersworld.com/jobs/jobsearch/java-developer-jobs-in-bangalore',
    extract: () => {
      const cards = Array.from(document.querySelectorAll('.job-container, .job-listing'));
      return cards.map(c => {
        const linkEl = c.querySelector('a[href*="/jobs/"]') || c.closest('a');
        const compEl = c.querySelector('.company-name');
        const locEl = c.querySelector('.job-location, .location-name');
        const expEl = c.querySelector('.experience');
        const url = linkEl?.href || '';
        const slug = (url.split('/jobs/')[1] || '').split('-in-')[0].split('-at-')[0].split('-for-')[0];
        const title = slug.replace(/-/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase());
        return {
          title,
          url,
          company: (compEl?.innerText || '').trim(),
          location: (locEl?.innerText || '').trim() || 'Bengaluru',
          description: expEl?.innerText?.trim() ? `Experience: ${expEl.innerText.trim()}` : '',
          source: 'freshersworld'
        };
      }).filter(j => j.title && j.url);
    }
  },
  {
    source: 'indeed',
    url: 'https://in.indeed.com/jobs?q=java+developer+fresher&l=Bengaluru%2C+Karnataka',
    extract: () => {
      const cards = Array.from(document.querySelectorAll('.job_seen_beacon, [data-jk], .tapItem'));
      const seen = new Set();
      return cards.map(c => {
        const titleEl = c.querySelector('h2.jobTitle a, a.jcs-JobTitle, h2 a');
        const compEl = c.querySelector('[data-testid="company-name"], .companyName');
        const locEl = c.querySelector('[data-testid="text-location"], .companyLocation');
        const dateEl = c.querySelector('.date, [data-testid="myJobsStateDate"], span[class*="date"]');
        const url = titleEl?.href || '';
        const title = (titleEl?.innerText || '').trim();
        return {
          title,
          url,
          company: (compEl?.innerText || '').trim(),
          location: (locEl?.innerText || '').trim() || 'Bengaluru',
          postedText: (dateEl?.innerText || '').trim(),
          source: 'indeed'
        };
      }).filter(j => {
        if (!j.title || !j.url || seen.has(j.url)) return false;
        seen.add(j.url);
        return true;
      });
    }
  },
  {
    source: 'foundit',
    url: 'https://www.foundit.in/srp/results?query=java+developer&locations=Bengaluru&experienceRanges=0~1',
    extract: () => {
      const cards = Array.from(document.querySelectorAll('.cardContainer, [class*="jobCard"], a[href*="/job/"]'));
      const seen = new Set();
      return cards.map(c => {
        const a = c.tagName === 'A' ? c : (c.querySelector('a[href*="/job/"]') || c.querySelector('a'));
        const url = a?.href || '';
        const title = (c.querySelector('.jobTitle, h3, h2')?.innerText || a?.innerText || '').trim();
        const company = (c.querySelector('.companyName, [class*="company"]')?.innerText || '').trim();
        return { title, url, company, location: 'Bengaluru', source: 'foundit' };
      }).filter(j => j.title && j.url && !seen.has(j.url) && seen.add(j.url)).slice(0, 20);
    }
  },
  {
    source: 'cutshort',
    url: 'https://cutshort.io/jobs/java-jobs-in-bangalore',
    extract: () => {
      const links = Array.from(document.querySelectorAll('a[href*="/job/"]'));
      const seen = new Set();
      return links.map(a => {
        const url = a.href || '';
        const lines = (a.closest('div, li, article')?.innerText || a.innerText || '').split('\n').map(s => s.trim()).filter(Boolean);
        return { title: lines[0] || '', company: lines[1] || '', location: 'Bengaluru', url, source: 'cutshort' };
      }).filter(j => j.title && j.url && !seen.has(j.url) && seen.add(j.url)).slice(0, 20);
    }
  },
  {
    source: 'hirist',
    url: 'https://www.hirist.tech/k/java-jobs-in-bangalore?exp=0-1',
    extract: () => {
      const links = Array.from(document.querySelectorAll('a[href*="/j/"]'));
      const seen = new Set();
      return links.map(a => ({
        title: (a.innerText || '').trim(),
        company: '',
        location: 'Bengaluru',
        url: a.href || '',
        source: 'hirist'
      })).filter(j => j.title && j.url && !seen.has(j.url) && seen.add(j.url)).slice(0, 20);
    }
  },
  {
    source: 'wellfound',
    url: 'https://wellfound.com/role/l/software-engineer/bengaluru',
    extract: () => {
      const links = Array.from(document.querySelectorAll('a[href*="/jobs/"]'));
      const seen = new Set();
      return links.map(a => ({
        title: (a.innerText || '').trim(),
        company: '',
        location: 'Bengaluru',
        url: a.href || '',
        source: 'wellfound'
      })).filter(j => j.title && j.url && !seen.has(j.url) && seen.add(j.url)).slice(0, 20);
    }
  },
  {
    source: 'apna',
    url: 'https://apna.co/jobs/software_engineer-jobs-in-bangalore',
    extract: () => {
      const links = Array.from(document.querySelectorAll('a[href*="/job/"]'));
      const seen = new Set();
      return links.map(a => ({
        title: (a.innerText || '').split('\n')[0].trim(),
        company: '',
        location: 'Bengaluru',
        url: a.href || '',
        source: 'apna'
      })).filter(j => j.title && j.url && !seen.has(j.url) && seen.add(j.url)).slice(0, 20);
    }
  },
  {
    source: 'workindia',
    url: 'https://www.workindia.in/software-developer-jobs-in-bengaluru/',
    extract: () => {
      const links = Array.from(document.querySelectorAll('a[href*="/jobs/"], a[href*="/job-"]'));
      const seen = new Set();
      return links.map(a => ({
        title: (a.innerText || '').split('\n')[0].trim(),
        company: '',
        location: 'Bengaluru',
        url: a.href || '',
        source: 'workindia'
      })).filter(j => j.title && j.url && !seen.has(j.url) && seen.add(j.url)).slice(0, 20);
    }
  },
  {
    source: 'ncs',
    url: 'https://www.ncs.gov.in/job-seeker/Pages/SearchJobs.aspx',
    extract: () => {
      const links = Array.from(document.querySelectorAll('a[href*="JobDetail"], a[href*="ViewJob"]'));
      const seen = new Set();
      return links.map(a => ({
        title: (a.innerText || '').trim(),
        company: '',
        location: 'India',
        url: a.href || '',
        source: 'ncs'
      })).filter(j => j.title && j.url && !seen.has(j.url) && seen.add(j.url)).slice(0, 20);
    }
  },
  {
    source: 'yc_waas',
    url: 'https://www.workatastartup.com/jobs',
    extract: () => {
      const links = Array.from(document.querySelectorAll('a[href*="/companies/"]'));
      const seen = new Set();
      return links.map(a => ({
        title: (a.innerText || '').trim(),
        company: '',
        location: 'Remote / India',
        url: a.href || '',
        source: 'yc_waas'
      })).filter(j => j.title && j.title.length > 3 && j.url && !seen.has(j.url) && seen.add(j.url)).slice(0, 20);
    }
  },
  {
    source: 'peerlist',
    url: 'https://peerlist.io/jobs',
    extract: () => {
      const links = Array.from(document.querySelectorAll('a[href*="/jobs/"], a[href*="/job/"]'));
      const seen = new Set();
      return links.map(a => ({
        title: (a.innerText || '').split('\n')[0].trim(),
        company: '',
        location: 'India / Remote',
        url: a.href || '',
        source: 'peerlist'
      })).filter(j => j.title && j.title.length > 3 && j.url && !seen.has(j.url) && seen.add(j.url)).slice(0, 20);
    }
  }
];

export async function runBrowserAndGuestPortals({
  useCdp = false,
  includeLinkedInGuest = true,
  includeBrowserPortals = true
} = {}) {
  const summary = {
    linkedInGuest: { discovered: 0, imported: 0, duplicates: 0, unsupported: 0, reason: '' },
    browserPortals: { discovered: 0, imported: 0, duplicates: 0, blockedOrFailed: [], perSource: {}, sourceDetails: {} },
    totalImported: 0,
    totalDiscovered: 0
  };

  // 1. Public LinkedIn Guest Search
  if (includeLinkedInGuest) {
    try {
      const liRes = await importJobsFromInput({
        urls: LINKEDIN_GUEST_URLS,
        preview: false,
        fetchRemote: true
      });
      summary.linkedInGuest = {
        discovered: liRes.discovered || 0,
        imported: liRes.imported || 0,
        duplicates: liRes.duplicates || 0,
        unsupported: (liRes.unsupportedExtraction || []).length,
        reason: (liRes.unsupportedExtraction || []).length > 0
          ? `${liRes.unsupportedExtraction.length} query(ies) rate-limited or auth-gated by LinkedIn guest endpoint`
          : 'OK'
      };
      summary.totalDiscovered += summary.linkedInGuest.discovered;
      summary.totalImported += summary.linkedInGuest.imported;
    } catch (err) {
      summary.linkedInGuest.reason = err.message;
      summary.browserPortals.blockedOrFailed.push(`linkedin_guest: ${err.message}`);
    }
  }

  // 2. Playwright / CDP Controlled Browser Extraction
  if (!includeBrowserPortals) return summary;

  let browser = null;
  let ownBrowser = false;
  try {
    if (useCdp) {
      try {
        browser = await chromium.connectOverCDP('http://127.0.0.1:9222', { timeout: 4000 });
      } catch {
        browser = null;
      }
    }
    if (!browser) {
      try {
        browser = await chromium.launch({
          channel: 'chrome',
          headless: true,
          args: ['--disable-blink-features=AutomationControlled']
        });
      } catch {
        browser = await chromium.launch({
          headless: true,
          args: ['--disable-blink-features=AutomationControlled']
        });
      }
      ownBrowser = true;
    }

    const context = browser.contexts()[0] || await browser.newContext({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
      viewport: { width: 1366, height: 864 }
    });

    const extractedAll = [];
    for (const target of BROWSER_TARGETS) {
      const page = await context.newPage();
      const det = summary.browserPortals.sourceDetails[target.source] || { status: 'zero_results', extracted: 0, reason: '' };
      try {
        await page.goto(target.url, { waitUntil: 'domcontentloaded', timeout: 14000 });
        await page.waitForTimeout(1800);
        const bodyText = await page.evaluate(() => document.body?.innerText?.slice(0, 900) || '');
        const pageTitle = await page.title().catch(() => '');
        if (/verify you are human|captcha|cf-chl|just a moment|access denied|attention required/i.test(`${pageTitle} ${bodyText}`)) {
          det.status = 'blocked_or_gated';
          det.reason = 'Blocked by Cloudflare / CAPTCHA / anti-bot protection';
          summary.browserPortals.blockedOrFailed.push(`${target.source}: ${det.reason}`);
          summary.browserPortals.sourceDetails[target.source] = det;
          continue;
        }
        if (/sign in to continue|login to view|log in to view/i.test(bodyText)) {
          det.status = 'blocked_or_gated';
          det.reason = 'Requires user login / authentication';
          summary.browserPortals.blockedOrFailed.push(`${target.source}: ${det.reason}`);
          summary.browserPortals.sourceDetails[target.source] = det;
          continue;
        }
        const items = await page.evaluate(target.extract);
        const normalizedItems = items.map(it => {
          const parsedExp = parseExperienceText(it.expText || it.description || '');
          const parsedDate = parseRelativePostedDate(it.postedText || '');
          return {
            ...it,
            postedAt: it.postedAt || parsedDate || null,
            experienceMin: it.experienceMin ?? parsedExp.experienceMin,
            experienceMax: it.experienceMax ?? parsedExp.experienceMax
          };
        });
        summary.browserPortals.perSource[target.source] = (summary.browserPortals.perSource[target.source] || 0) + normalizedItems.length;
        det.extracted += normalizedItems.length;
        if (det.extracted > 0) {
          det.status = 'fetched';
          det.reason = 'OK';
        } else if (det.status !== 'blocked_or_gated') {
          det.status = 'zero_results';
          det.reason = 'Page loaded but 0 matching job cards found (client-side auth/401 or no public DOM cards)';
        }
        summary.browserPortals.sourceDetails[target.source] = det;
        recordScanHistory({
          source: target.source,
          targetName: target.source,
          query: target.url.slice(0, 120),
          jobsFound: normalizedItems.length,
          newJobsAdded: 0,
          jobsUpdated: 0,
          durationMs: 0,
          status: det.status === 'fetched' ? 'success' : det.status
        });
        extractedAll.push(...normalizedItems);
      } catch (err) {
        if (det.extracted === 0) {
          det.status = 'error';
          det.reason = err.message;
        }
        summary.browserPortals.sourceDetails[target.source] = det;
        summary.browserPortals.blockedOrFailed.push(`${target.source}: ${err.message}`);
      } finally {
        await page.close().catch(() => {});
      }
    }

    if (extractedAll.length > 0) {
      const imp = await importJobsFromInput({
        jsonText: JSON.stringify(extractedAll),
        preview: false,
        fetchRemote: false
      });
      summary.browserPortals.discovered = imp.discovered || 0;
      summary.browserPortals.imported = imp.imported || 0;
      summary.browserPortals.duplicates = imp.duplicates || 0;
      summary.totalDiscovered += summary.browserPortals.discovered;
      summary.totalImported += summary.browserPortals.imported;
    }
  } catch (err) {
    summary.browserPortals.blockedOrFailed.push(`playwright: ${err.message}`);
  } finally {
    if (ownBrowser && browser) {
      await browser.close().catch(() => {});
    }
  }

  return summary;
}
