import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import ExcelJS from 'exceljs';

const ROOT_DIR = path.resolve(process.cwd());
const OUTPUT_XLSX = path.join(ROOT_DIR, 'output', 'digests', 'Bengaluru_Fresher_Job_Matches_2026.xlsx');
const OUTPUT_JSON = path.join(ROOT_DIR, 'output', 'audits', 'bangalore_startup_map_results.json');

const CANDIDATE_PROFILE = {
  name: 'Abhishek N',
  education: [
    'MCA, AIMS Institute, Bangalore (2024–2026)',
    'BCA, SSA Government First Grade College, Ballari',
  ],
  internship: 'Java Full Stack Internship – Anudip Foundation (Employee Leave Management application using Java, Spring Boot, Hibernate/JPA, MySQL, React)',
  github: 'https://github.com/abhishekn27077',
  skills: [
    { name: 'Java', aliases: ['java', 'core java', 'advanced java', 'j2ee', 'jdk'], weight: 6 },
    { name: 'Spring Boot', aliases: ['spring boot', 'springboot', 'spring framework', 'spring mvc', 'spring data'], weight: 5 },
    { name: 'Hibernate / JPA', aliases: ['hibernate', 'jpa', 'object-relational'], weight: 3 },
    { name: 'React.js', aliases: ['react', 'reactjs', 'react.js', 'next.js', 'nextjs'], weight: 5 },
    { name: 'JavaScript', aliases: ['javascript', 'js', 'es6', 'typescript'], weight: 4 },
    { name: 'HTML / CSS', aliases: ['html', 'html5', 'css', 'css3', 'tailwind'], weight: 2 },
    { name: 'MySQL / SQL', aliases: ['mysql', 'sql', 'postgresql', 'postgres', 'rdbms', 'database'], weight: 4 },
    { name: 'Python', aliases: ['python', 'fastapi', 'flask', 'django'], weight: 4 },
    { name: 'AI / ML / GenAI', aliases: ['ai', 'machine learning', 'ml', 'generative ai', 'genai', 'llm', 'langchain', 'rag', 'computer vision', 'opencv'], weight: 4 },
    { name: 'REST APIs', aliases: ['rest api', 'restful', 'rest apis', 'api integration', 'microservices', 'json'], weight: 3 },
    { name: 'Postman', aliases: ['postman', 'api testing', 'swagger', 'openapi'], weight: 1 },
    { name: 'Git / GitHub', aliases: ['git', 'github', 'version control'], weight: 2 },
  ],
  projects: [
    {
      name: 'NEARVIA',
      keywords: ['marketplace', 'full stack', 'full-stack', 'react', 'backend', 'api', 'location', 'hyperlocal', 'node', 'spring'],
      desc: 'Hyperlocal on-demand work marketplace',
    },
    {
      name: 'Employee Leave Management System',
      keywords: ['java', 'spring', 'hibernate', 'jpa', 'mysql', 'sql', 'react', 'enterprise', 'saas', 'crud', 'hr', 'workflow'],
      desc: 'Java, Spring Boot, Hibernate/JPA, MySQL & React application',
    },
    {
      name: 'FinSight',
      keywords: ['fintech', 'finance', 'payment', 'expense', 'analytics', 'dashboard', 'sql', 'tracking', 'api'],
      desc: 'Smart Expense Tracking application',
    },
    {
      name: 'Smart Rover',
      keywords: ['iot', 'embedded', 'robotics', 'hardware', 'esp32', 'telegram', 'bot', 'automation', 'python'],
      desc: 'ESP32-CAM and Telegram integration',
    },
    {
      name: 'Drowsiness Detection',
      keywords: ['python', 'computer vision', 'opencv', 'ai', 'ml', 'deep learning', 'detection', 'vision'],
      desc: 'Python & Computer Vision safety system',
    },
  ],
};

const GAP_SKILLS_WATCHLIST = [
  { name: 'Docker / Kubernetes', aliases: ['docker', 'kubernetes', 'k8s', 'container'] },
  { name: 'AWS / Cloud (GCP/Azure)', aliases: ['aws', 'amazon web services', 'gcp', 'azure', 'cloud'] },
  { name: 'TypeScript', aliases: ['typescript', 'ts'] },
  { name: 'Node.js / Express', aliases: ['node.js', 'nodejs', 'express.js'] },
  { name: 'Kafka / Redis / Queues', aliases: ['kafka', 'redis', 'rabbitmq', 'celery'] },
  { name: 'System Design / Microservices', aliases: ['microservices', 'distributed systems', 'system design'] },
  { name: 'CI/CD / DevOps', aliases: ['ci/cd', 'github actions', 'jenkins', 'terraform'] },
  { name: 'DSA / Problem Solving', aliases: ['data structures', 'algorithms', 'dsa', 'competitive programming'] },
  { name: 'LLM / RAG / Agents', aliases: ['rag', 'llm', 'langchain', 'langgraph', 'agent', 'openai'] },
  { name: 'Go / Rust / C++', aliases: ['golang', 'rust', 'c++'] },
];

const SENIOR_TITLE_RE = /\b(senior|sr\.?|staff|principal|lead|manager|director|vp|head of|architect|chief|iii|iv|v|distinguished|fellow|engineering manager|team lead|tech lead)\b/i;
const NON_TECH_TITLE_RE = /\b(recruiter|talent acquisition|hr|human resources|people partner|people operations|accountant|finance|sales|business development|business intern|sdr|bdr|marketing|content writer|copywriter|graphic designer|ui\/ux|product designer|legal|counsel|operations manager|operations intern|product ops|supply chain|warehouse|customer success|support executive|procurement|admin|office manager)\b/i;
const TECH_TITLE_RE = /\b(java|full\s*stack|spring|backend|back-end|software|sde|developer|engineer|programmer|react|frontend|front-end|python|ai|ml|machine learning|generative ai|genai|llm|data scientist|data engineer|data analyst|web developer|api|qa|sdet|test|automation|devops|cloud|security|cybersecurity|robotics|computer vision)\b/i;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cleanText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectAtsPlatform(url) {
  const u = String(url || '').toLowerCase();
  if (u.includes('lever.co')) return 'Lever';
  if (u.includes('greenhouse.io')) return 'Greenhouse';
  if (u.includes('ashbyhq.com')) return 'Ashby';
  if (u.includes('workable.com')) return 'Workable';
  if (u.includes('myworkdayjobs.com') || u.includes('workday.com')) return 'Workday';
  if (u.includes('smartrecruiters.com')) return 'SmartRecruiters';
  if (u.includes('darwinbox.in')) return 'Darwinbox';
  if (u.includes('keka.com')) return 'Keka';
  if (u.includes('zohorecruit')) return 'Zoho Recruit';
  if (u.includes('wellfound.com') || u.includes('angel.co')) return 'Wellfound';
  if (u.includes('naukri.com')) return 'Naukri';
  if (u.includes('linkedin.com')) return 'LinkedIn';
  if (u.includes('rippling.com')) return 'Rippling';
  if (u.includes('bamboohr.com')) return 'BambooHR';
  if (u.includes('recruitee.com')) return 'Recruitee';
  if (u.includes('breezy.hr')) return 'BreezyHR';
  if (u.includes('freshteam.com')) return 'Freshteam';
  if (u.includes('instahyre.com')) return 'Instahyre';
  if (u.includes('cutshort.io')) return 'Cutshort';
  if (u.includes('internshala.com')) return 'Internshala';
  return 'Official Career Page';
}

function extractExperience(text, title, bsmLevel) {
  const combined = `${title} \n ${text}`;
  // Explicit ranges like 0-1 years, 0-2 yrs, 1-3 years
  const rangeMatch = combined.match(/\b(\d{1,2})\s*(?:-|to|–|—)\s*(\d{1,2})\s*(?:\+?\s*)?(?:years?|yrs?)\b/i);
  if (rangeMatch) {
    const min = Number(rangeMatch[1]);
    const max = Number(rangeMatch[2]);
    return { text: `${min}–${max} years`, min, max };
  }
  const plusMatch = combined.match(/\b(\d{1,2})\s*\+\s*(?:years?|yrs?)\b/i);
  if (plusMatch) {
    const min = Number(plusMatch[1]);
    return { text: `${min}+ years`, min, max: min + 3 };
  }
  const exactMatch = combined.match(/\b(?:minimum|min\.?|at least|around|requires?)\s*(\d{1,2})\s*(?:years?|yrs?)\b/i);
  if (exactMatch) {
    const min = Number(exactMatch[1]);
    return { text: `${min}+ years`, min, max: min + 1 };
  }
  if (/\b(fresher|freshers|fresh graduate|0\s*years?|no prior experience|entry[\s-]level|graduate engineer trainee|trainee)\b/i.test(combined)) {
    return { text: 'Fresher / 0 years', min: 0, max: 0 };
  }
  if (/\b(intern|internship|stipend)\b/i.test(title)) {
    return { text: 'Internship (0 years)', min: 0, max: 0 };
  }
  if (bsmLevel === 'Fresher') return { text: 'Fresher (per BSM)', min: 0, max: 0 };
  if (bsmLevel === 'Junior') return { text: 'Junior / Entry-level (verify JD)', min: 0, max: 2 };
  return { text: 'Not specified', min: null, max: null };
}

function extractSalary(text) {
  const m = text.match(/(?:₹|INR|Rs\.?)\s*[\d,.]+\s*(?:LPA|lpa|lakhs?|k|K|\/month|per month|pm|pa)?(?:\s*(?:-|to|–)\s*(?:₹|INR|Rs\.?)?\s*[\d,.]+\s*(?:LPA|lpa|lakhs?|k|K|\/month|per month|pm|pa)?)?/);
  if (m && /\d/.test(m[0])) return cleanText(m[0]).slice(0, 50);
  const usd = text.match(/\$\s*[\d,]+(?:\s*(?:-|to|–)\s*\$?\s*[\d,]+)?\s*(?:k|K|\/yr|per year)?/);
  if (usd && /\d/.test(usd[0])) return cleanText(usd[0]).slice(0, 40);
  return 'Not disclosed';
}

function extractEducation(text) {
  const matches = [];
  if (/\b(mca|master of computer applications)\b/i.test(text)) matches.push('MCA');
  if (/\b(bca)\b/i.test(text)) matches.push('BCA');
  if (/\b(b\.?tech|b\.?e\.?|bachelor of engineering|bachelor of technology)\b/i.test(text)) matches.push('B.E/B.Tech');
  if (/\b(m\.?tech|m\.?sc|b\.?sc|computer science|cs\/it|information technology)\b/i.test(text)) matches.push('CS/IT Degree');
  if (/\b(any graduate|graduate|bachelor'?s degree|master'?s degree)\b/i.test(text)) matches.push('Graduate');
  if (/\b(2025|2026)\b/i.test(text)) matches.push('2025/2026 batch mentioned');
  return matches.length > 0 ? Array.from(new Set(matches)).join(', ') : 'Not explicitly specified';
}

function containsKeyword(text, alias) {
  const lower = text.toLowerCase();
  if (/^[a-z0-9.+#/]{1,6}$/i.test(alias)) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(lower);
  }
  return lower.includes(alias.toLowerCase());
}

function scoreCandidateMatch(job) {
  const titleLower = job.title.toLowerCase();
  const fullText = `${job.title}\n${job.jdText || ''}\n${job.companySector || ''}\n${job.companyTags || ''}`;

  // 1. Technical Skills Match (0-35)
  const matchedSkills = [];
  let skillPoints = 0;
  for (const sk of CANDIDATE_PROFILE.skills) {
    if (sk.aliases.some((al) => containsKeyword(fullText, al))) {
      matchedSkills.push(sk.name);
      skillPoints += sk.weight;
    }
  }
  const techScore = Math.min(35, Math.round((skillPoints / 22) * 35));

  // Missing skills from watchlist
  const missingSkills = [];
  for (const g of GAP_SKILLS_WATCHLIST) {
    if (g.aliases.some((al) => containsKeyword(fullText, al))) {
      missingSkills.push(g.name);
    }
  }

  // 2. Education & Eligibility (0-15)
  let eduScore = 9; // baseline tech degree compatibility
  const edText = (job.jdText || '').toLowerCase();
  let mcaEligible = 'Likely eligible (verify CS/IT degree criteria)';
  if (/\bmca\b/i.test(edText) || /\bmaster'?s\b/i.test(edText) || /\bany graduate\b/i.test(edText) || /\bcomputer science\b/i.test(edText)) {
    eduScore = 15;
    mcaEligible = 'Yes — MCA / CS-IT graduate eligible';
  } else if (/\bb\.?tech\s*only\b|\bonly\s*b\.?e\b/i.test(edText)) {
    eduScore = 6;
    mcaEligible = 'Verify — JD mentions B.E/B.Tech';
  } else if (/\b2026\b|\b2025\b|\bfresher\b|\bgraduate\b/i.test(edText)) {
    eduScore = 13;
    mcaEligible = 'Yes — Graduate / Fresher role';
  }

  // 3. Experience Level Fit (0-20)
  let expScore = 12;
  let expCheck = 'Experience not explicitly stated; verify on apply link';
  const minExp = job.expMin;
  const maxExp = job.expMax;
  if (minExp === 0 && (maxExp === 0 || maxExp === 1)) {
    expScore = 20;
    expCheck = 'Ideal fit — 0 to 1 year / Fresher / Intern role';
  } else if (minExp === 0 && maxExp === 2) {
    expScore = 16;
    expCheck = 'Good fit — 0–2 years (Anudip internship + 5 projects help)';
  } else if (minExp === 1 && maxExp <= 2) {
    expScore = 11;
    expCheck = 'Stretch — asks 1–2 years; apply with strong Java/React projects';
  } else if (job.bsmLevel === 'Fresher') {
    expScore = 20;
    expCheck = 'Listed as Fresher on Bangalore Startup Map';
  } else if (job.bsmLevel === 'Junior') {
    expScore = 15;
    expCheck = 'Listed as Junior on Bangalore Startup Map';
  } else if (/\b(intern|trainee|graduate|associate|entry)\b/i.test(titleLower)) {
    expScore = 18;
    expCheck = 'Entry-level / Intern / Associate title';
  } else if (minExp !== null && minExp >= 2) {
    expScore = 3;
    expCheck = `High stretch — requires ${job.experienceText}`;
  }

  // 4. Project Relevance (0-15)
  const matchedProjects = [];
  for (const proj of CANDIDATE_PROFILE.projects) {
    const hits = proj.keywords.filter((kw) => containsKeyword(fullText, kw)).length;
    if (hits >= 2) matchedProjects.push(proj.name);
  }
  const projectScore = Math.min(15, matchedProjects.length * 4 + (matchedProjects.length > 0 ? 3 : 2));

  // 5. Role & Career Alignment (0-15)
  let roleScore = 7;
  let roleCategory = 'Software Engineering';
  if (/\b(\.net|c#|asp\.net|ruby on rails|php|laravel|ios|swift|kotlin|android|flutter)\b/i.test(titleLower) && !/\b(java|react|python|ai|ml)\b/i.test(titleLower)) {
    roleScore = 3;
    roleCategory = 'Other Stack (Non-Java/React/Python)';
  } else if (/\b(java|spring)\b/i.test(titleLower)) {
    roleScore = 15;
    roleCategory = 'Java / Spring Boot Developer';
  } else if (/\b(full\s*stack|fullstack)\b/i.test(titleLower)) {
    roleScore = 15;
    roleCategory = 'Full Stack Developer';
  } else if (/\b(backend|back-end)\b/i.test(titleLower)) {
    roleScore = 14;
    roleCategory = 'Backend Developer';
  } else if (/\b(software engineer|software developer|sde|associate software|junior software)\b/i.test(titleLower)) {
    roleScore = 14;
    roleCategory = 'Software Engineer / SDE';
  } else if (/\b(react|frontend|front-end|web developer)\b/i.test(titleLower)) {
    roleScore = 13;
    roleCategory = 'Frontend / React Developer';
  } else if (/\b(ai|ml|machine learning|genai|generative ai|llm|python)\b/i.test(titleLower)) {
    roleScore = 13;
    roleCategory = 'AI / ML / Python Engineer';
  } else if (/\b(intern|trainee|graduate)\b/i.test(titleLower)) {
    roleScore = 13;
    roleCategory = 'Engineering Intern / Trainee';
  } else if (/\b(qa|sdet|test|automation)\b/i.test(titleLower)) {
    roleScore = 9;
    roleCategory = 'QA / SDET / Automation';
  } else if (/\b(data|analyst|cloud|devops)\b/i.test(titleLower)) {
    roleScore = 10;
    roleCategory = 'Data / Cloud / DevOps';
  }

  const totalScore = Math.min(100, techScore + eduScore + expScore + projectScore + roleScore);

  let classification = 'Low Priority';
  let applyVerdict = 'Skip / Low Fit';
  if (totalScore >= 85) {
    classification = 'Excellent Match';
    applyVerdict = 'Apply Immediately';
  } else if (totalScore >= 70) {
    classification = 'Strong Match';
    applyVerdict = 'Strong Apply';
  } else if (totalScore >= 55) {
    classification = 'Possible Match';
    applyVerdict = 'Worth Applying';
  } else {
    classification = 'Low Priority';
    applyVerdict = 'Stretch / Verify';
  }

  const matchReasonParts = [];
  if (matchedSkills.length > 0) matchReasonParts.push(`Matches ${matchedSkills.slice(0, 5).join(', ')}`);
  if (matchedProjects.length > 0) matchReasonParts.push(`aligns with ${matchedProjects.slice(0, 2).join(' & ')} projects`);
  if (job.bsmLevel === 'Fresher' || job.bsmLevel === 'Junior') matchReasonParts.push(`${job.bsmLevel} level in Bengaluru`);
  const matchReason = matchReasonParts.length > 0 ? matchReasonParts.join('; ') : 'General Bengaluru engineering entry-level listing';

  return {
    totalScore,
    breakdown: { techScore, eduScore, expScore, projectScore, roleScore },
    classification,
    applyVerdict,
    roleCategory,
    matchedSkills,
    missingSkills,
    matchedProjects,
    matchReason,
    expCheck,
    mcaEligible,
  };
}

async function fetchJsonWithTimeout(url, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'CareerOS-ResearchAgent/1.0 (+https://github.com/abhishekn27077)',
        Accept: 'application/json, text/html;q=0.9, */*;q=0.8',
      },
    });
    const contentType = res.headers.get('content-type') || '';
    const text = await res.text();
    return { ok: res.ok, status: res.status, contentType, text, finalUrl: res.url };
  } catch (err) {
    return { ok: false, status: 0, error: err?.message || 'Fetch error', text: '' };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJobDescriptionDetails(applyUrl) {
  if (!applyUrl) {
    return { activeStatus: 'No Apply URL', jdText: '', atsPlatform: 'Unknown', postedOnAts: '' };
  }
  const atsPlatform = detectAtsPlatform(applyUrl);

  // Fast structured ATS JSON endpoints where public
  try {
    // Lever: https://jobs.lever.co/<company>/<id> -> https://api.lever.co/v0/postings/<company>/<id>
    const leverMatch = applyUrl.match(/jobs\.lever\.co\/([^/]+)\/([a-f0-9-]+)/i);
    if (leverMatch) {
      const apiUrl = `https://api.lever.co/v0/postings/${leverMatch[1]}/${leverMatch[2]}`;
      const r = await fetchJsonWithTimeout(apiUrl, 10000);
      if (r.ok && r.text.startsWith('{')) {
        const data = JSON.parse(r.text);
        const listsText = (data.lists || []).map((l) => `${l.text}: ${stripHtml(l.content)}`).join('\n');
        const jdText = cleanText(`${data.descriptionPlain || stripHtml(data.description)} ${listsText} ${data.additionalPlain || ''}`);
        const posted = data.createdAt ? new Date(data.createdAt).toISOString().slice(0, 10) : '';
        return { activeStatus: 'Active (Verified)', jdText, atsPlatform: 'Lever', postedOnAts: posted };
      }
      if (r.status === 404) return { activeStatus: 'Closed / 404', jdText: '', atsPlatform: 'Lever', postedOnAts: '' };
    }

    // Greenhouse: boards.greenhouse.io/<board>/jobs/<id> or job-boards.greenhouse.io/<board>/jobs/<id>
    const ghMatch = applyUrl.match(/greenhouse\.io\/([^/]+)\/jobs\/(\d+)/i);
    if (ghMatch) {
      const apiUrl = `https://boards-api.greenhouse.io/v1/boards/${ghMatch[1]}/jobs/${ghMatch[2]}`;
      const r = await fetchJsonWithTimeout(apiUrl, 10000);
      if (r.ok && r.text.startsWith('{')) {
        const data = JSON.parse(r.text);
        const jdText = stripHtml(data.content || '');
        const posted = data.updated_at ? String(data.updated_at).slice(0, 10) : '';
        return { activeStatus: 'Active (Verified)', jdText, atsPlatform: 'Greenhouse', postedOnAts: posted };
      }
      if (r.status === 404) return { activeStatus: 'Closed / 404', jdText: '', atsPlatform: 'Greenhouse', postedOnAts: '' };
    }

    // Ashby: jobs.ashbyhq.com/<board>/<uuid>
    const ashbyMatch = applyUrl.match(/jobs\.ashbyhq\.com\/([^/]+)\/([a-zA-Z0-9-]+)/i);
    if (ashbyMatch) {
      const apiUrl = `https://api.ashbyhq.com/posting-api/job-board/${ashbyMatch[1]}?includeCompensation=true`;
      const r = await fetchJsonWithTimeout(apiUrl, 10000);
      if (r.ok && r.text.startsWith('{')) {
        const data = JSON.parse(r.text);
        const found = (data.jobs || []).find((j) => j.id === ashbyMatch[2] || (j.jobUrl && j.jobUrl.includes(ashbyMatch[2])));
        if (found) {
          const jdText = cleanText(`${found.descriptionPlain || stripHtml(found.descriptionHtml)} ${found.compensation?.compensationTierSummary || ''}`);
          const posted = found.publishedAt ? String(found.publishedAt).slice(0, 10) : '';
          return { activeStatus: 'Active (Verified)', jdText, atsPlatform: 'Ashby', postedOnAts: posted };
        }
      }
    }
  } catch {
    // Fall through to HTML fetch
  }

  // Generic HTML fetch
  const res = await fetchJsonWithTimeout(applyUrl, 12000);
  if (!res.ok) {
    if (res.status === 404 || res.status === 410) {
      return { activeStatus: `Closed / HTTP ${res.status}`, jdText: '', atsPlatform, postedOnAts: '' };
    }
    if (res.status === 401 || res.status === 403 || res.status === 429) {
      return { activeStatus: `Restricted (HTTP ${res.status})`, jdText: '', atsPlatform, postedOnAts: '' };
    }
    return { activeStatus: `Access Error (${res.error || res.status})`, jdText: '', atsPlatform, postedOnAts: '' };
  }

  // Check JSON-LD JobPosting
  let ldText = '';
  const ldMatches = res.text.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const m of ldMatches) {
    try {
      const parsed = JSON.parse(m[1]);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const it of items) {
        if (it?.['@type'] === 'JobPosting' && it.description) {
          ldText += ' ' + stripHtml(it.description);
        }
      }
    } catch {
      // ignore invalid json-ld
    }
  }

  const bodyText = stripHtml(res.text);
  const combinedText = cleanText(ldText || bodyText).slice(0, 12000);
  if (/captcha|verify you are human|cloudflare|enable javascript/i.test(combinedText) && combinedText.length < 800) {
    return { activeStatus: 'Blocked / JS or CAPTCHA Gate', jdText: '', atsPlatform, postedOnAts: '' };
  }
  return {
    activeStatus: combinedText.length > 200 ? 'Active (Verified)' : 'Active (Thin Page)',
    jdText: combinedText,
    atsPlatform,
    postedOnAts: '',
  };
}

async function discoverHiringCompanies(page) {
  console.log('[1/5] Navigating to https://www.bangalorestartupmap.com/?hiring=1 ...');
  await page.goto('https://www.bangalorestartupmap.com/?hiring=1', { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.getByRole('button', { name: /Grid/i }).waitFor({ timeout: 20000 }).catch(() => {});
  await page.getByRole('button', { name: /Grid/i }).click().catch(() => {});
  await page.waitForTimeout(2500);

  // Scroll to bottom to ensure all grid cards render
  await page.evaluate(async () => {
    for (let i = 0; i < 8; i++) {
      window.scrollBy(0, 2000);
      await new Promise((r) => setTimeout(r, 250));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(1000);

  const companies = await page.evaluate(() => {
    const anchors = Array.from(document.querySelectorAll('a[href*="/company/"]'));
    const seen = new Map();
    for (const a of anchors) {
      const href = a.href;
      const slugMatch = href.match(/\/company\/([^/?#]+)/);
      if (!slugMatch) continue;
      const slug = slugMatch[1];
      if (seen.has(slug)) continue;
      const lines = (a.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
      // Typical format: [Initial, Name, "4 open", Summary, Sector, Location, "· 2018"]
      const openLine = lines.find((l) => /\d+\s+open/i.test(l)) || '';
      const openCount = openLine ? parseInt(openLine, 10) : 0;
      const name = lines.length >= 2 && lines[0].length <= 2 ? lines[1] : lines[0] || slug;
      seen.set(slug, {
        slug,
        name,
        openCount,
        bsmUrl: href,
        cardText: lines.join(' | '),
      });
    }
    return Array.from(seen.values());
  });

  console.log(`[1/5] Found ${companies.length} hiring companies on Bangalore Startup Map.`);
  return companies;
}

async function extractCompanyDetail(context, company) {
  const page = await context.newPage();
  try {
    await page.goto(company.bsmUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page.waitForSelector('a[href^="http"]', { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(800);

    const detail = await page.evaluate(() => {
      const text = document.body?.innerText || '';
      const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
      const links = Array.from(document.querySelectorAll('a')).map((a) => ({
        text: (a.innerText || '').trim(),
        href: a.href,
      }));

      const websiteLink = links.find((l) => /Visit website/i.test(l.text))?.href
        || links.find((l) => !l.href.includes('bangalorestartupmap.com') && !l.href.includes('linkedin.com') && !/Apply/i.test(l.text) && /^https?:\/\//i.test(l.href))?.href
        || '';
      const linkedinLink = links.find((l) => l.href.includes('linkedin.com'))?.href || '';

      const getMeta = (label) => {
        const idx = lines.findIndex((l) => l.toUpperCase() === label.toUpperCase());
        return idx >= 0 && idx + 1 < lines.length ? lines[idx + 1] : '';
      };

      const sector = getMeta('SECTOR');
      const tags = getMeta('TAGS');
      const area = getMeta('AREA');
      const location = getMeta('LOCATION');
      const founded = getMeta('FOUNDED');
      const teamSize = getMeta('TEAM SIZE');
      const funding = getMeta('TOTAL FUNDING');

      // Extract open roles blocks by locating Apply links and walking back up to title/field/level/posted
      const applyLinks = Array.from(document.querySelectorAll('a')).filter((a) => /Apply/i.test(a.innerText || ''));
      const roles = applyLinks.map((a) => {
        // Walk up to container holding the role title + metadata
        let card = a.parentElement;
        for (let i = 0; i < 4 && card; i++) {
          const t = (card.innerText || '').trim();
          if (t.includes('Posted') || t.split('\n').length >= 3) break;
          card = card.parentElement;
        }
        const cardLines = (card?.innerText || '').split('\n').map((s) => s.trim()).filter((s) => s && s !== '♡' && !/^Apply/i.test(s));
        const title = cardLines[0] || 'Unknown Role';
        const posted = cardLines.find((l) => /^Posted\b/i.test(l)) || '';
        const knownFields = ['Engineering', 'Data & AI', 'Product', 'Design', 'Sales & Marketing', 'Operations', 'Other'];
        const knownLevels = ['Fresher', 'Junior', 'Mid', 'Senior', 'Lead', 'Unspecified'];
        const field = cardLines.find((l) => knownFields.includes(l)) || 'Other';
        const level = cardLines.find((l) => knownLevels.includes(l)) || 'Unspecified';
        return {
          title,
          field,
          level,
          postedText: posted,
          applyUrl: a.href,
        };
      });

      return {
        website: websiteLink,
        linkedin: linkedinLink,
        sector,
        tags,
        area,
        location,
        founded,
        teamSize,
        funding,
        roles,
      };
    });

    return {
      ...company,
      ...detail,
      status: 'Scraped',
      error: '',
    };
  } catch (err) {
    return {
      ...company,
      website: '',
      linkedin: '',
      sector: '',
      tags: '',
      area: '',
      location: 'Bengaluru',
      founded: '',
      teamSize: '',
      funding: '',
      roles: [],
      status: 'Access Error',
      error: err?.message || 'Failed to load company page',
    };
  } finally {
    await page.close().catch(() => {});
  }
}

function isCandidateRelevantRole(role) {
  const title = role.title || '';
  if (SENIOR_TITLE_RE.test(title)) return false;
  if (NON_TECH_TITLE_RE.test(title)) return false;
  if (role.level === 'Senior' || role.level === 'Lead') return false;

  const isTechField = role.field === 'Engineering' || role.field === 'Data & AI';
  const hasTechTitle = TECH_TITLE_RE.test(title);
  if (!isTechField && !hasTechTitle) return false;

  // Exclude Mid unless explicitly entry/junior/associate/intern/0-2
  if (role.level === 'Mid' && !/\b(intern|trainee|graduate|junior|jr\.?|associate|entry|0-2)\b/i.test(title)) {
    return false;
  }
  return true;
}

async function runPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  const workers = Array.from({ length: concurrency }, async () => {
    while (idx < items.length) {
      const current = idx++;
      results[current] = await fn(items[current], current);
      await sleep(100);
    }
  });
  await Promise.all(workers);
  return results;
}

function styleHeaderRow(sheet) {
  const row = sheet.getRow(1);
  row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  row.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  row.height = 28;
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: sheet.columnCount },
  };
}

function addHyperlinkCell(cell, url, label) {
  if (!url) {
    cell.value = label || '';
    return;
  }
  cell.value = { text: label || url, hyperlink: url };
  cell.font = { color: { argb: 'FF2563EB' }, underline: true };
}

async function buildExcelWorkbook({ companies, matchedJobs, gapRows }) {
  await fs.mkdir(path.dirname(OUTPUT_XLSX), { recursive: true });
  const wb = new ExcelJS.Workbook();
  wb.creator = 'CareerOS Bangalore Startup Map Agent';
  wb.created = new Date();

  // 1. BEST MATCHES
  const bestSheet = wb.addWorksheet('BEST MATCHES');
  bestSheet.columns = [
    { header: 'Rank', key: 'rank', width: 7 },
    { header: 'Score', key: 'score', width: 8 },
    { header: 'Classification', key: 'classification', width: 17 },
    { header: 'Apply Verdict', key: 'applyVerdict', width: 18 },
    { header: 'Company', key: 'company', width: 24 },
    { header: 'Job Title', key: 'title', width: 34 },
    { header: 'Role Category', key: 'roleCategory', width: 24 },
    { header: 'Experience Req', key: 'experienceText', width: 22 },
    { header: 'MCA Fresher Eligibility', key: 'mcaEligible', width: 28 },
    { header: 'Location', key: 'location', width: 20 },
    { header: 'Matched Skills', key: 'matchedSkills', width: 32 },
    { header: 'Missing / Gap Skills', key: 'missingSkills', width: 26 },
    { header: 'Relevant Projects', key: 'matchedProjects', width: 26 },
    { header: 'Match Reason', key: 'matchReason', width: 42 },
    { header: 'Realistic Experience Check', key: 'expCheck', width: 36 },
    { header: 'Posted Date', key: 'postedDate', width: 16 },
    { header: 'Salary / Stipend', key: 'salary', width: 16 },
    { header: 'ATS / Source', key: 'atsPlatform', width: 16 },
    { header: 'Link Status', key: 'activeStatus', width: 18 },
    { header: 'Direct Apply Link', key: 'applyUrl', width: 38 },
    { header: 'Official Website', key: 'website', width: 28 },
  ];
  styleHeaderRow(bestSheet);

  const bestJobs = matchedJobs.filter((j) => j.score.totalScore >= 65).slice(0, 40);
  const topList = bestJobs.length >= 15 ? bestJobs : matchedJobs.slice(0, 30);

  topList.forEach((job, i) => {
    const r = bestSheet.addRow({
      rank: i + 1,
      score: job.score.totalScore,
      classification: job.score.classification,
      applyVerdict: job.score.applyVerdict,
      company: job.companyName,
      title: job.title,
      roleCategory: job.score.roleCategory,
      experienceText: job.experienceText,
      mcaEligible: job.score.mcaEligible,
      location: job.location || 'Bengaluru',
      matchedSkills: job.score.matchedSkills.join(', ') || 'General CS/IT',
      missingSkills: job.score.missingSkills.join(', ') || 'None major',
      matchedProjects: job.score.matchedProjects.join(', ') || 'General portfolio',
      matchReason: job.score.matchReason,
      expCheck: job.score.expCheck,
      postedDate: job.postedOnAts || job.postedText || 'Not specified',
      salary: job.salaryText,
      atsPlatform: job.atsPlatform,
      activeStatus: job.activeStatus,
      applyUrl: job.applyUrl,
      website: job.companyWebsite,
    });
    r.alignment = { vertical: 'top', wrapText: true };
    addHyperlinkCell(r.getCell('applyUrl'), job.applyUrl, 'Apply Now ↗');
    addHyperlinkCell(r.getCell('website'), job.companyWebsite, job.companyWebsite);
    const scoreCell = r.getCell('score');
    scoreCell.font = { bold: true };
    if (job.score.totalScore >= 85) scoreCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1FAE5' } };
    else if (job.score.totalScore >= 70) scoreCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
  });

  // 2. ALL MATCHING JOBS
  const allSheet = wb.addWorksheet('ALL MATCHING JOBS');
  allSheet.columns = [
    { header: 'Rank', key: 'rank', width: 7 },
    { header: 'Score', key: 'score', width: 8 },
    { header: 'Classification', key: 'classification', width: 17 },
    { header: 'Company', key: 'company', width: 24 },
    { header: 'Job Title', key: 'title', width: 34 },
    { header: 'BSM Field', key: 'field', width: 15 },
    { header: 'BSM Level', key: 'level', width: 13 },
    { header: 'Experience Req', key: 'experienceText', width: 22 },
    { header: 'Education Req', key: 'educationReq', width: 24 },
    { header: 'Location', key: 'location', width: 20 },
    { header: 'Matched Skills', key: 'matchedSkills', width: 30 },
    { header: 'Missing Skills', key: 'missingSkills', width: 24 },
    { header: 'Posted Date', key: 'postedDate', width: 16 },
    { header: 'Salary / Stipend', key: 'salary', width: 16 },
    { header: 'ATS / Source', key: 'atsPlatform', width: 16 },
    { header: 'Link Status', key: 'activeStatus', width: 18 },
    { header: 'Direct Apply Link', key: 'applyUrl', width: 38 },
  ];
  styleHeaderRow(allSheet);
  matchedJobs.forEach((job, i) => {
    const r = allSheet.addRow({
      rank: i + 1,
      score: job.score.totalScore,
      classification: job.score.classification,
      company: job.companyName,
      title: job.title,
      field: job.field,
      level: job.level,
      experienceText: job.experienceText,
      educationReq: job.educationReq,
      location: job.location || 'Bengaluru',
      matchedSkills: job.score.matchedSkills.join(', '),
      missingSkills: job.score.missingSkills.join(', '),
      postedDate: job.postedOnAts || job.postedText || 'Not specified',
      salary: job.salaryText,
      atsPlatform: job.atsPlatform,
      activeStatus: job.activeStatus,
      applyUrl: job.applyUrl,
    });
    r.alignment = { vertical: 'top', wrapText: true };
    addHyperlinkCell(r.getCell('applyUrl'), job.applyUrl, job.applyUrl);
  });

  // 3. COMPANY DATABASE
  const compSheet = wb.addWorksheet('COMPANY DATABASE');
  compSheet.columns = [
    { header: 'Company Name', key: 'name', width: 28 },
    { header: 'Sector', key: 'sector', width: 16 },
    { header: 'Area / Location', key: 'location', width: 24 },
    { header: 'Team Size', key: 'teamSize', width: 14 },
    { header: 'Founded', key: 'founded', width: 10 },
    { header: 'Total Funding', key: 'funding', width: 14 },
    { header: 'Total Open Roles', key: 'totalRoles', width: 15 },
    { header: 'Fresher/Entry Tech Roles', key: 'matchingRoles', width: 20 },
    { header: 'ATS Platforms Detected', key: 'atsList', width: 24 },
    { header: 'Scrape Status', key: 'status', width: 16 },
    { header: 'Official Website', key: 'website', width: 32 },
    { header: 'BSM Profile Link', key: 'bsmUrl', width: 38 },
  ];
  styleHeaderRow(compSheet);
  companies.forEach((c) => {
    const atsList = Array.from(new Set((c.roles || []).map((r) => detectAtsPlatform(r.applyUrl)))).join(', ');
    const r = compSheet.addRow({
      name: c.name,
      sector: c.sector || 'Startup',
      location: c.area || c.location || 'Bengaluru',
      teamSize: c.teamSize || '',
      founded: c.founded || '',
      funding: c.funding || '',
      totalRoles: c.roles?.length ?? c.openCount ?? 0,
      matchingRoles: c.matchingRoleCount || 0,
      atsList,
      status: c.status,
      website: c.website,
      bsmUrl: c.bsmUrl,
    });
    r.alignment = { vertical: 'top', wrapText: true };
    addHyperlinkCell(r.getCell('website'), c.website, c.website);
    addHyperlinkCell(r.getCell('bsmUrl'), c.bsmUrl, c.bsmUrl);
  });

  // 4. SKILLS GAP
  const gapSheet = wb.addWorksheet('SKILLS GAP');
  gapSheet.columns = [
    { header: 'Skill / Technology', key: 'skill', width: 28 },
    { header: 'Jobs Requesting It', key: 'count', width: 18 },
    { header: '% of Matching Jobs', key: 'pct', width: 18 },
    { header: 'In Your Profile?', key: 'hasSkill', width: 16 },
    { header: 'Priority to Learn', key: 'priority', width: 18 },
    { header: 'Recommended Action', key: 'action', width: 52 },
  ];
  styleHeaderRow(gapSheet);
  gapRows.forEach((g) => {
    const r = gapSheet.addRow(g);
    r.alignment = { vertical: 'top', wrapText: true };
  });

  // 5. APPLICATION TRACKER
  const trackerSheet = wb.addWorksheet('APPLICATION TRACKER');
  trackerSheet.columns = [
    { header: 'Priority', key: 'priority', width: 12 },
    { header: 'Match Score', key: 'score', width: 12 },
    { header: 'Company', key: 'company', width: 24 },
    { header: 'Job Title', key: 'title', width: 34 },
    { header: 'Application Status', key: 'status', width: 18 },
    { header: 'Applied Date', key: 'appliedDate', width: 14 },
    { header: 'Resume Focus', key: 'resumeFocus', width: 28 },
    { header: 'Follow-Up Date', key: 'followUp', width: 14 },
    { header: 'Direct Apply Link', key: 'applyUrl', width: 38 },
    { header: 'Notes', key: 'notes', width: 36 },
  ];
  styleHeaderRow(trackerSheet);
  matchedJobs.slice(0, 50).forEach((job) => {
    const r = trackerSheet.addRow({
      priority: job.score.totalScore >= 85 ? 'P0 - Urgent' : job.score.totalScore >= 70 ? 'P1 - High' : 'P2 - Normal',
      score: job.score.totalScore,
      company: job.companyName,
      title: job.title,
      status: 'To Apply',
      appliedDate: '',
      resumeFocus: job.score.matchedProjects.length > 0 ? `Highlight ${job.score.matchedProjects[0]}` : 'Java/Spring Boot + React',
      followUp: '',
      applyUrl: job.applyUrl,
      notes: job.score.expCheck,
    });
    r.alignment = { vertical: 'top', wrapText: true };
    addHyperlinkCell(r.getCell('applyUrl'), job.applyUrl, 'Apply ↗');
  });

  await wb.xlsx.writeFile(OUTPUT_XLSX);
}

async function main() {
  const startedAt = Date.now();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  });
  const page = await context.newPage();

  const companies = await discoverHiringCompanies(page);
  await page.close();

  console.log(`[2/5] Visiting ${companies.length} company profile pages on Bangalore Startup Map...`);
  const detailedCompanies = await runPool(companies, 5, (c) => extractCompanyDetail(context, c));
  await browser.close();

  const totalOpenRolesRaw = detailedCompanies.reduce((sum, c) => sum + (c.roles?.length || 0), 0);
  console.log(`[2/5] Extracted ${totalOpenRolesRaw} total open roles across ${detailedCompanies.length} hiring companies.`);

  // Filter candidate-relevant roles and deduplicate by applyUrl
  const candidateRoles = [];
  const seenUrls = new Set();
  for (const c of detailedCompanies) {
    let compMatchCount = 0;
    for (const role of c.roles || []) {
      if (!isCandidateRelevantRole(role)) continue;
      const key = (role.applyUrl || `${c.slug}::${role.title}`).trim();
      if (seenUrls.has(key)) continue;
      seenUrls.add(key);
      compMatchCount++;
      candidateRoles.push({
        companySlug: c.slug,
        companyName: c.name,
        companyWebsite: c.website,
        companySector: c.sector,
        companyTags: c.tags,
        location: c.area || c.location || 'Bengaluru',
        bsmUrl: c.bsmUrl,
        ...role,
      });
    }
    c.matchingRoleCount = compMatchCount;
  }

  console.log(`[3/5] Shortlisted ${candidateRoles.length} fresher/entry-level/unspecified engineering roles for official ATS/career JD verification...`);

  // Verify each shortlisted role's official Apply URL
  const verifiedJobs = await runPool(candidateRoles, 8, async (role) => {
    const jd = await fetchJobDescriptionDetails(role.applyUrl);
    const exp = extractExperience(jd.jdText, role.title, role.level);
    const salaryText = extractSalary(jd.jdText);
    const educationReq = extractEducation(jd.jdText);
    const enriched = {
      ...role,
      atsPlatform: jd.atsPlatform,
      activeStatus: jd.activeStatus,
      jdText: jd.jdText,
      postedOnAts: jd.postedOnAts,
      experienceText: exp.text,
      expMin: exp.min,
      expMax: exp.max,
      salaryText,
      educationReq,
    };
    enriched.score = scoreCandidateMatch(enriched);
    return enriched;
  });

  // Post-JD filter: remove roles that turned out to be explicitly experienced (2+ yrs, or 1-3/1-4/1-5 yrs without fresher wording) or closed 404
  const seenCompanyTitle = new Set();
  const activeMatchingJobs = verifiedJobs
    .filter((j) => {
      if (j.activeStatus.startsWith('Closed')) return false;
      if (j.expMin !== null && j.expMin >= 2 && !/\b(0-2|fresher)\b/i.test(`${j.title} ${j.experienceText}`)) return false;
      if (j.expMin === 1 && j.expMax !== null && j.expMax >= 3 && !/\b(fresher|0-1|0-2|intern|trainee|graduate)\b/i.test(`${j.title} ${j.jdText || ''}`)) return false;
      const dedupeKey = `${j.companySlug}::${j.title.toLowerCase().replace(/\s+/g, ' ').trim()}`;
      if (seenCompanyTitle.has(dedupeKey)) return false;
      seenCompanyTitle.add(dedupeKey);
      return true;
    })
    .sort((a, b) => b.score.totalScore - a.score.totalScore);

  console.log(`[4/5] Verified ${activeMatchingJobs.length} active fresher/entry-level matching jobs after JD verification.`);

  // Skills Gap calculation
  const totalJobsCount = Math.max(1, activeMatchingJobs.length);
  const gapRows = [];
  for (const sk of CANDIDATE_PROFILE.skills) {
    const count = activeMatchingJobs.filter((j) => j.score.matchedSkills.includes(sk.name)).length;
    gapRows.push({
      skill: sk.name,
      count,
      pct: `${Math.round((count / totalJobsCount) * 100)}%`,
      hasSkill: 'Yes',
      priority: 'Strength',
      action: 'Already in profile — emphasize in resume & project bullets',
    });
  }
  for (const g of GAP_SKILLS_WATCHLIST) {
    const count = activeMatchingJobs.filter((j) => j.score.missingSkills.includes(g.name)).length;
    if (count === 0) continue;
    const pctNum = Math.round((count / totalJobsCount) * 100);
    gapRows.push({
      skill: g.name,
      count,
      pct: `${pctNum}%`,
      hasSkill: 'Gap / Learn',
      priority: pctNum >= 20 ? 'High' : pctNum >= 10 ? 'Medium' : 'Low',
      action: `Requested by ${count} matching Bengaluru roles — build a small project or add to GitHub`,
    });
  }
  gapRows.sort((a, b) => b.count - a.count);

  await buildExcelWorkbook({
    companies: detailedCompanies,
    matchedJobs: activeMatchingJobs,
    gapRows,
  });

  const inaccessible = verifiedJobs.filter((j) => !j.activeStatus.startsWith('Active'));
  const summary = {
    generatedAt: new Date().toISOString(),
    durationSeconds: Math.round((Date.now() - startedAt) / 1000),
    companiesExamined: detailedCompanies.length,
    companiesWithAccessErrors: detailedCompanies.filter((c) => c.status !== 'Scraped').length,
    totalOpenRolesScraped: totalOpenRolesRaw,
    shortlistedBeforeJdCheck: candidateRoles.length,
    verifiedMatchingJobs: activeMatchingJobs.length,
    excellentMatches: activeMatchingJobs.filter((j) => j.score.totalScore >= 85).length,
    strongMatches: activeMatchingJobs.filter((j) => j.score.totalScore >= 70 && j.score.totalScore < 85).length,
    possibleMatches: activeMatchingJobs.filter((j) => j.score.totalScore >= 55 && j.score.totalScore < 70).length,
    inaccessibleOrClosedUrls: inaccessible.length,
    excelPath: OUTPUT_XLSX,
    top20: activeMatchingJobs.slice(0, 20).map((j, i) => ({
      rank: i + 1,
      score: j.score.totalScore,
      classification: j.score.classification,
      company: j.companyName,
      title: j.title,
      experience: j.experienceText,
      ats: j.atsPlatform,
      status: j.activeStatus,
      matchedSkills: j.score.matchedSkills,
      applyUrl: j.applyUrl,
    })),
  };

  await fs.mkdir(path.dirname(OUTPUT_JSON), { recursive: true });
  await fs.writeFile(OUTPUT_JSON, JSON.stringify({ summary, companies: detailedCompanies.map((c) => ({ ...c, rolesCount: c.roles?.length || 0 })), jobs: activeMatchingJobs.map(({ jdText, ...rest }) => rest) }, null, 2));

  console.log('[5/5] SUMMARY:', JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
