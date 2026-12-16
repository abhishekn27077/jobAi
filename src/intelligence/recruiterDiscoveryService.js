/**
 * CareerOS — Recruiter Hub & Controlled Contact Discovery Service
 * Discovers hiring contacts strictly from verified inbound communications,
 * official company career/ATS pages, and lawful public search links.
 * Never fabricates recruiter names or guesses unverified emails as verified.
 */

import { getDatabase } from '../db/schema.js';
import { generateCommunicationDraft } from '../email/communicationAssistant.js';
import { loadCandidateProfile } from '../profile/profileManager.js';

export const CONTACT_VERIFICATION_STATUSES = [
  'Verified',
  'Publicly Listed',
  'Estimated',
  'Probable',
  'Unverified',
  'Invalid',
  'Unavailable'
];
export const EMAIL_EVIDENCE_LABELS = [
  'Verified',
  'Publicly sourced',
  'Likely pattern',
  'Unverified',
  'Not found'
];
export const OUTREACH_STATUSES = [
  'Not Contacted',
  'Connection Request Sent',
  'Message Sent',
  'Email Sent',
  'Contacted',
  'Awaiting Reply',
  'Replied',
  'Follow-up Due',
  'Referral Received',
  'Not Interested',
  'Archived',
  'Draft',
  'Approved',
  'Sent',
  'Reply Received',
  'No Response',
  'Closed'
];

const CONTACTED_STATUS_SET = new Set([
  'Connection Request Sent',
  'Message Sent',
  'Email Sent',
  'Contacted',
  'Awaiting Reply',
  'Replied',
  'Follow-up Due',
  'Referral Received',
  'Sent',
  'Reply Received'
]);
export const OUTREACH_CHANNELS = [
  'email',
  'linkedin_message',
  'connection_request',
  'recruiter_follow_up',
  'application_follow_up',
  'interview_thank_you'
];

export const HIRING_ROLE_PRIORITIES = [
  'Vacancy Recruiter',
  'Technical Recruiter',
  'Talent Acquisition',
  'Campus Recruiter',
  'Engineering Manager',
  'Hiring Manager'
];

const JUNK_EMAIL_DOMAINS = [
  'example.com', 'test.com', 'sentry.io', 'wixpress.com', 'schema.org',
  'w3.org', 'googleapis.com', 'github.com', 'linkedin.com', 'naukri.com',
  'indeed.com', 'internshala.com', 'freshersworld.com'
];

export function extractPublicEmailsFromText(text = '') {
  if (!text || typeof text !== 'string') return [];
  const matches = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
  const unique = [];
  const seen = new Set();
  for (const raw of matches) {
    const email = raw.toLowerCase().replace(/[.,;:!?]+$/, '');
    if (seen.has(email)) continue;
    const [local, domain] = email.split('@');
    if (!local || !domain || !domain.includes('.')) continue;
    if (/^(no-?reply|donotreply|do-not-reply|privacy|legal|abuse|postmaster|mailer-daemon|support|bounce)/i.test(local)) continue;
    if (/\.(png|jpg|jpeg|gif|svg|webp|css|js|woff2?)$/i.test(domain)) continue;
    if (JUNK_EMAIL_DOMAINS.some(d => domain === d || domain.endsWith(`.${d}`))) continue;
    seen.add(email);
    const isRecruiting = /(career|job|recruit|talent|hr|hiring|people|campus|intern)/i.test(local);
    unique.push({ email, isRecruiting });
  }
  return unique.sort((a, b) => Number(b.isRecruiting) - Number(a.isRecruiting));
}

export function inferEmailEvidenceLabel(verificationStatus, email) {
  if (!email) return 'Not found';
  if (verificationStatus === 'Verified') return 'Verified';
  if (verificationStatus === 'Publicly Listed') return 'Publicly sourced';
  if (verificationStatus === 'Estimated' || verificationStatus === 'Probable') return 'Likely pattern';
  return 'Unverified';
}

export function computeContactRelevanceScore({ role = '', email = '', verification_status = 'Unverified', profile_url = '', jobSkills = [] } = {}) {
  const r = String(role || '').toLowerCase();
  let score = 40;

  // Penalize overly senior executives for junior/fresher outreach
  if (/\b(ceo|cto|coo|cfo|vp|vice president|chief|svp|evp|managing director)\b/i.test(r)) {
    score = 20;
  } else if (/\b(java|spring|backend|full\s*stack|software engineer|software developer|associate software|sde)\b/i.test(r)) {
    // Priority 1: Relevant technical employees
    score = 78;
  } else if (/\b(technical recruiter|talent acquisition|university recruiter|early career|it recruiter|recruitment specialist|vacancy recruiter)\b/i.test(r)) {
    // Priority 2: Relevant recruiters
    score = 74;
  } else if (/\b(recruiter|hr)\b/i.test(r)) {
    score = 68;
  } else if (/\b(engineering manager|technical lead|tech lead|team lead|hiring manager|software engineering manager)\b/i.test(r)) {
    // Priority 3: Engineering managers & tech leads
    score = 66;
  }

  // Boost if contact role shares skills with the job
  if (Array.isArray(jobSkills) && jobSkills.length > 0) {
    const matched = jobSkills.some(s => r.includes(String(s).toLowerCase()));
    if (matched) score += 8;
  }

  if (profile_url) score += 10;
  if (email) {
    if (verification_status === 'Verified') score += 12;
    else if (verification_status === 'Publicly Listed' || verification_status === 'Provider found') score += 10;
    else score += 4;
  }
  return Math.max(0, Math.min(100, score));
}

export const OPTIONAL_ENRICHMENT_PROVIDERS = [
  {
    id: 'hunter',
    name: 'Hunter.io',
    freeAllowance: '25 searches / 50 verifications per month (Free plan)',
    cost: '$0 on Free plan; paid plans start at $49/mo',
    requiresKey: 'HUNTER_API_KEY',
    enabledByDefault: false,
    privacyNote: 'Sends company domain to Hunter API only when explicitly triggered by user.'
  },
  {
    id: 'apollo',
    name: 'Apollo.io',
    freeAllowance: 'Limited free export credits on Free tier',
    cost: '$0 on Free tier; paid plans start at $49/mo',
    requiresKey: 'APOLLO_API_KEY',
    enabledByDefault: false,
    privacyNote: 'Requires explicit user API key and confirmation; disabled by default.'
  },
  {
    id: 'snovio',
    name: 'Snov.io',
    freeAllowance: '50 credits/month on Trial/Free plan',
    cost: '$0 Trial; paid plans start at $39/mo',
    requiresKey: 'SNOV_API_KEY',
    enabledByDefault: false,
    privacyNote: 'Optional enrichment only; never auto-executed.'
  },
  {
    id: 'monid',
    name: 'Monid / Public Domain Lookup',
    freeAllowance: 'Manual public web lookup only',
    cost: '$0',
    requiresKey: null,
    enabledByDefault: false,
    privacyNote: 'No automated scraping; user-assisted public search only.'
  }
];

function safeExtractDomain(urlStr) {
  try {
    if (!urlStr || !urlStr.startsWith('http')) return null;
    const host = new URL(urlStr).hostname.replace(/^www\./, '');
    const atsHosts = ['boards.greenhouse.io', 'jobs.lever.co', 'jobs.ashbyhq.com', 'jobs.smartrecruiters.com', 'apply.workable.com'];
    if (atsHosts.some(h => host.includes(h))) return null;
    return host;
  } catch {
    return null;
  }
}

/**
 * Controlled discovery workflow for a selected job:
 * 1. Check verified inbound recruiter communications in SQLite.
 * 2. Check existing recruiter_contacts records for company/job.
 * 3. Build lawful public search URLs (Official Careers, Talent Acquisition search, domain search).
 */
export function discoverRecruitersForJob(jobId) {
  const db = getDatabase();
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);
  if (!job) throw new Error(`Job #${jobId} not found.`);

  const company = (job.company || 'Company').trim();
  const domain = safeExtractDomain(job.url) || safeExtractDomain(job.canonical_url);

  // 1. Check existing stored contacts and associate this jobId if needed
  const stored = db.prepare(`
    SELECT * FROM recruiter_contacts
    WHERE job_id = ? OR LOWER(company) = LOWER(?)
    ORDER BY relevance_score DESC, id DESC
  `).all(jobId, company);

  for (const row of stored) {
    const linked = safeParseHistory(row.associated_job_ids_json);
    if (!linked.includes(jobId)) {
      linked.push(jobId);
      db.prepare('UPDATE recruiter_contacts SET associated_job_ids_json = ? WHERE id = ?').run(JSON.stringify(linked), row.id);
    }
  }

  // 2. Check verified inbound communications for this company or job (cap 3 per company)
  const comms = db.prepare(`
    SELECT * FROM communications
    WHERE job_id = ? OR LOWER(sender) LIKE LOWER(?)
    ORDER BY id DESC LIMIT 5
  `).all(jobId, `%${company.split(/\s+/)[0]}%`);

  const newlyDiscovered = [];
  for (const c of comms) {
    if (stored.length + newlyDiscovered.length >= 3) break;
    const emailMatch = (c.sender || '').match(/[\w.+-]+@[\w.-]+\.\w+/);
    const email = emailMatch ? emailMatch[0].toLowerCase() : null;
    const senderName = (c.sender || '').replace(/<[^>]+>/g, '').trim() || 'Hiring Contact';
    const alreadyExists = [...stored, ...newlyDiscovered].some(
      s => (email && s.email && s.email.toLowerCase() === email) || (s.name === senderName && s.company.toLowerCase() === company.toLowerCase())
    );
    if (!alreadyExists && email) {
      const relScore = computeContactRelevanceScore({ role: 'Recruiter / Hiring Contact', email, verification_status: 'Verified' });
      const info = db.prepare(`
        INSERT INTO recruiter_contacts (
          job_id, company, name, role, email, verification_status, email_evidence,
          discovery_source, source_url, confidence, relevance_score, outreach_status,
          associated_job_ids_json, contact_history_json
        ) VALUES (?, ?, ?, ?, ?, 'Verified', 'Verified', 'Inbound Gmail / Communication', ?, 'high', ?, 'Reply Received', ?, ?)
      `).run(
        jobId,
        company,
        senderName,
        'Recruiter / Hiring Contact',
        email,
        job.url || '',
        relScore,
        JSON.stringify([jobId]),
        JSON.stringify([{ event: 'discovered_from_inbox', timestamp: new Date().toISOString(), subject: c.subject }])
      );
      newlyDiscovered.push(db.prepare('SELECT * FROM recruiter_contacts WHERE id = ?').get(info.lastInsertRowid));
    }
  }

  // 2b. Extract explicitly published recruiting emails from job description (never guessed)
  const jdEmails = extractPublicEmailsFromText(job.description || '');
  for (const item of jdEmails) {
    if (stored.length + newlyDiscovered.length >= 3) break;
    const alreadyExists = [...stored, ...newlyDiscovered].some(
      s => s.email && s.email.toLowerCase() === item.email
    );
    if (!alreadyExists) {
      const roleLabel = item.isRecruiting ? 'Official Recruiting Contact' : 'Company Job Posting Contact';
      const relScore = computeContactRelevanceScore({ role: roleLabel, email: item.email, verification_status: 'Publicly Listed' });
      const info = db.prepare(`
        INSERT INTO recruiter_contacts (
          job_id, company, name, role, email, verification_status, email_evidence,
          discovery_source, source_url, confidence, relevance_score, evidence_notes,
          outreach_status, associated_job_ids_json, contact_history_json
        ) VALUES (?, ?, ?, ?, ?, 'Publicly Listed', 'Publicly sourced', 'Job Posting Description', ?, ?, ?, ?, 'Not Contacted', ?, ?)
      `).run(
        jobId,
        company,
        `${company} Recruiting`,
        roleLabel,
        item.email,
        job.url || '',
        item.isRecruiting ? 'high' : 'medium',
        relScore,
        'Explicitly published in job posting description.',
        JSON.stringify([jobId]),
        JSON.stringify([{ event: 'discovered_from_jd', timestamp: new Date().toISOString(), sourceUrl: job.url || '' }])
      );
      newlyDiscovered.push(db.prepare('SELECT * FROM recruiter_contacts WHERE id = ?').get(info.lastInsertRowid));
    }
  }

  // 3. Build lawful public discovery links (never guessing emails)
  const searchLinks = [
    {
      label: 'Official Company Careers / Recruiting Page',
      source: 'Official Career Page',
      url: job.url || `https://www.google.com/search?q=${encodeURIComponent(`${company} careers talent acquisition`)}`
    },
    {
      label: 'Google site:linkedin.com/in (Technical Recruiter)',
      source: 'Public Profile Search',
      url: `https://www.google.com/search?q=${encodeURIComponent(`site:linkedin.com/in "${company}" ("Technical Recruiter" OR "Talent Acquisition" OR "Campus Recruiter") India`)}`
    },
    {
      label: 'Google site:linkedin.com/in (Hiring / Engineering Manager)',
      source: 'Public Profile Search',
      url: `https://www.google.com/search?q=${encodeURIComponent(`site:linkedin.com/in "${company}" ("Engineering Manager" OR "Hiring Manager") Bengaluru`)}`
    },
    {
      label: 'Public Recruiting Email Search',
      source: 'Public Email Search',
      url: `https://www.google.com/search?q=${encodeURIComponent(`"${company}" ("careers@" OR "jobs@" OR "talent@" OR "hr@" OR "recruiting@")`)}`
    }
  ];

  if (domain) {
    searchLinks.push({
      label: `Domain Recruiting Contact Search (${domain})`,
      source: 'Company Domain Search',
      url: `https://www.google.com/search?q=${encodeURIComponent(`site:${domain} careers OR jobs OR "@${domain}"`)}`
    });
  }

  const allContacts = db.prepare(`
    SELECT * FROM recruiter_contacts
    WHERE job_id = ? OR LOWER(company) = LOWER(?)
    ORDER BY relevance_score DESC, id DESC
    LIMIT 10
  `).all(jobId, company);

  const jobSkills = extractJobSkillTerms(job);
  const searchShortcuts = buildJobSpecificSearchShortcuts(job, domain, jobSkills);

  return {
    job: {
      id: job.id,
      title: job.title,
      company,
      location: job.location || 'Bengaluru, India',
      url: job.url,
      domain,
      skills: jobSkills
    },
    contacts: allContacts.map(formatContactRow),
    newlyDiscoveredCount: newlyDiscovered.length,
    searchLinks,
    searchShortcuts,
    optionalExtensions: OPTIONAL_USER_EXTENSIONS,
    optionalProviders: OPTIONAL_ENRICHMENT_PROVIDERS.map(p => ({
      ...p,
      configured: p.requiresKey ? Boolean(process.env[p.requiresKey]) : false
    }))
  };
}

/**
 * Controlled async contact discovery: runs local discovery + optional 1-request public
 * official careers page email check (cached per company, 4s timeout, never bypasses gates).
 */
export async function discoverContactsForJobAsync(jobId, { fetchPublicDomain = false } = {}) {
  const base = discoverRecruitersForJob(jobId);
  if (!fetchPublicDomain || !base.job.domain || base.contacts.length >= 3) {
    return base;
  }

  const db = getDatabase();
  const domain = base.job.domain;
  const company = base.job.company;

  // Check cache in company_research so we don't re-hit the same company domain repeatedly
  const cached = db.prepare('SELECT recruiter_info_json, updated_at FROM company_research WHERE LOWER(company_name) = LOWER(?)').get(company);
  if (cached && cached.recruiter_info_json && cached.recruiter_info_json !== 'null') {
    return base;
  }

  const candidateUrls = [`https://${domain}/careers`, `https://${domain}/contact`];
  for (const pageUrl of candidateUrls) {
    if (base.contacts.length >= 3) break;
    try {
      const resp = await fetch(pageUrl, {
        headers: { 'User-Agent': 'CareerOS-LocalResearch/1.0' },
        signal: AbortSignal.timeout(4000)
      });
      if (!resp.ok) continue;
      const html = await resp.text();
      if (/captcha|cf-chl|verify you are human/i.test(html)) continue;
      const found = extractPublicEmailsFromText(html).filter(e => e.isRecruiting).slice(0, 2);
      for (const item of found) {
        const saved = saveRecruiterContact({
          jobId,
          company,
          name: `${company} Careers`,
          role: 'Official Recruiting Contact',
          email: item.email,
          verificationStatus: 'Publicly Listed',
          discoverySource: 'Official Company Careers Page',
          sourceUrl: pageUrl,
          publicSourceUrls: [pageUrl],
          evidenceNotes: `Publicly listed on ${pageUrl}`,
          confidence: 'high'
        });
        if (saved && !base.contacts.some(c => c.id === saved.id)) {
          base.contacts.push(saved);
          base.newlyDiscoveredCount++;
        }
      }
      if (found.length > 0) break;
    } catch {
      // Timeout or network error: skip cleanly without blocking
    }
  }

  return base;
}

function normalizeLinkedInUrl(rawUrl = '') {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    return `${u.origin}${u.pathname}`.replace(/\/+$/, '').toLowerCase();
  } catch {
    return trimmed.toLowerCase().replace(/\/+$/, '');
  }
}

function inferContactTypeFromRole(role = '') {
  const r = String(role || '').toLowerCase();
  if (r.includes('technical lead') || r.includes('tech lead') || r.includes('team lead')) return 'Technical Lead';
  if (r.includes('engineering manager')) return 'Engineering Manager';
  if (r.includes('hiring manager')) return 'Hiring Manager';
  if (/\b(java|spring|backend|full\s*stack|software engineer|software developer|sde|developer|engineer)\b/i.test(r)) return 'Employee';
  return 'Recruiter';
}

export function saveRecruiterContact({
  jobId = null,
  company,
  name = '',
  role = 'Recruiter / Talent Acquisition',
  contactType = null,
  companyDomain = null,
  location = null,
  skills = [],
  profileEvidence = '',
  email = null,
  verificationStatus = null,
  discoverySource = 'Manual / Public Research',
  sourceUrl = '',
  profileUrl = '',
  publicSourceUrls = [],
  evidenceNotes = '',
  notes = '',
  confidence = 'medium'
}) {
  if (!company) throw new Error('Company is required.');
  const db = getDatabase();

  const cleanCompany = company.trim();
  const cleanName = (name || '').trim() || 'Hiring Contact';
  const cleanRole = (role || '').trim() || 'Recruiter';
  const cleanEmail = email ? email.trim().toLowerCase() : null;
  const cleanProfileUrl = profileUrl ? profileUrl.trim() : '';
  const normProfile = normalizeLinkedInUrl(cleanProfileUrl);
  const resolvedType = contactType || inferContactTypeFromRole(cleanRole);

  let finalVerif = verificationStatus;
  if (!finalVerif || !CONTACT_VERIFICATION_STATUSES.includes(finalVerif)) {
    finalVerif = cleanEmail ? 'Unverified' : 'Unavailable';
  }
  if (!cleanEmail && finalVerif === 'Verified') {
    finalVerif = 'Unavailable';
  }

  // Global Deduplication: 1) LinkedIn/Profile URL, 2) Normalized Email, 3) Name + Company + Role
  let existing = null;
  if (normProfile) {
    const candidates = db.prepare(`SELECT * FROM recruiter_contacts WHERE profile_url IS NOT NULL AND profile_url != ''`).all();
    existing = candidates.find(r => normalizeLinkedInUrl(r.profile_url) === normProfile) || null;
  }
  if (!existing && cleanEmail) {
    existing = db.prepare(`
      SELECT * FROM recruiter_contacts
      WHERE LOWER(email) = LOWER(?)
      LIMIT 1
    `).get(cleanEmail);
  }
  if (!existing && cleanName && cleanName !== 'Hiring Contact') {
    existing = db.prepare(`
      SELECT * FROM recruiter_contacts
      WHERE LOWER(company) = LOWER(?) AND LOWER(name) = LOWER(?) AND LOWER(role) = LOWER(?)
      LIMIT 1
    `).get(cleanCompany, cleanName, cleanRole);
  }

  const now = new Date().toISOString();
  if (existing) {
    // Merge associated job IDs & fill missing evidence without overwriting outreach_status or user notes
    const linked = safeParseHistory(existing.associated_job_ids_json);
    if (existing.job_id && !linked.includes(existing.job_id)) linked.push(existing.job_id);
    if (jobId && !linked.includes(jobId)) linked.push(jobId);

    const existingSources = safeParseHistory(existing.public_source_urls_json);
    const mergedSources = Array.from(new Set([
      ...existingSources,
      ...(Array.isArray(publicSourceUrls) ? publicSourceUrls : []),
      ...(sourceUrl ? [sourceUrl] : [])
    ].filter(Boolean)));

    const nextEmail = existing.email || cleanEmail;
    const nextProfile = existing.profile_url || cleanProfileUrl || null;
    const nextVerif = existing.email ? existing.verification_status : finalVerif;
    const nextEvidence = inferEmailEvidenceLabel(nextVerif, nextEmail);

    db.prepare(`
      UPDATE recruiter_contacts
      SET associated_job_ids_json = ?,
          email = COALESCE(email, ?),
          profile_url = COALESCE(profile_url, ?),
          company_domain = COALESCE(company_domain, ?),
          location = COALESCE(location, ?),
          profile_evidence = COALESCE(profile_evidence, ?),
          public_source_urls_json = ?,
          verification_status = ?,
          email_evidence = ?,
          last_verified_at = ?,
          updated_at = datetime('now')
      WHERE id = ?
    `).run(
      JSON.stringify(linked),
      cleanEmail,
      cleanProfileUrl || null,
      companyDomain || null,
      location || null,
      profileEvidence || null,
      JSON.stringify(mergedSources),
      nextVerif,
      nextEvidence,
      now,
      existing.id
    );
    return formatContactRow(db.prepare('SELECT * FROM recruiter_contacts WHERE id = ?').get(existing.id));
  }

  const sourcesJson = JSON.stringify(
    Array.isArray(publicSourceUrls) && publicSourceUrls.length > 0
      ? publicSourceUrls
      : (sourceUrl ? [sourceUrl] : [])
  );
  const emailEvidence = inferEmailEvidenceLabel(finalVerif, cleanEmail);
  const relevanceScore = computeContactRelevanceScore({
    role: cleanRole,
    email: cleanEmail,
    verification_status: finalVerif,
    profile_url: cleanProfileUrl
  });
  const associatedJobIds = jobId ? [jobId] : [];
  const skillsJson = JSON.stringify(Array.isArray(skills) ? skills : []);

  const info = db.prepare(`
    INSERT INTO recruiter_contacts (
      job_id, company, name, role, contact_type, company_domain, location, skills_json,
      profile_evidence, email, verification_status, email_evidence,
      discovery_source, source_url, profile_url, public_source_urls_json,
      research_timestamp, last_verified_at, evidence_notes, notes, confidence, relevance_score,
      outreach_status, associated_job_ids_json, contact_history_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Not Contacted', ?, ?)
  `).run(
    jobId,
    cleanCompany,
    cleanName,
    cleanRole,
    resolvedType,
    companyDomain || null,
    location || null,
    skillsJson,
    profileEvidence || (cleanProfileUrl ? 'Public profile URL' : 'Public company/job source'),
    cleanEmail,
    finalVerif,
    emailEvidence,
    discoverySource,
    sourceUrl,
    cleanProfileUrl || null,
    sourcesJson,
    now,
    now,
    evidenceNotes || '',
    notes || '',
    confidence,
    relevanceScore,
    JSON.stringify(associatedJobIds),
    JSON.stringify([{ event: 'contact_discovered', timestamp: now, source: discoverySource }])
  );

  return formatContactRow(db.prepare('SELECT * FROM recruiter_contacts WHERE id = ?').get(info.lastInsertRowid));
}

export function getRecruiterContacts({ company = null, jobId = null } = {}) {
  const db = getDatabase();
  let query = `
    SELECT rc.*, j.title as job_title, j.url as job_url
    FROM recruiter_contacts rc
    LEFT JOIN jobs j ON rc.job_id = j.id
    WHERE 1=1
  `;
  const params = [];
  if (company) {
    query += ' AND LOWER(rc.company) LIKE LOWER(?)';
    params.push(`%${company.trim()}%`);
  }
  if (jobId) {
    query += ' AND rc.job_id = ?';
    params.push(jobId);
  }
  query += ' ORDER BY rc.id DESC LIMIT 100';
  return db.prepare(query).all(...params).map(formatContactRow);
}

/**
 * Prepares or updates outreach for a contact with mandatory human approval gate.
 */
export function prepareContactOutreach(contactId, { draftType = 'application_follow_up', customContext = '' } = {}) {
  const db = getDatabase();
  const contact = db.prepare('SELECT * FROM recruiter_contacts WHERE id = ?').get(contactId);
  if (!contact) throw new Error(`Contact #${contactId} not found.`);

  const job = contact.job_id ? db.prepare('SELECT * FROM jobs WHERE id = ?').get(contact.job_id) : { company: contact.company, title: 'Software Engineer' };
  const draft = generateCommunicationDraft({
    draftType,
    job,
    recruiterName: contact.name || 'Hiring Team',
    recruiterEmail: contact.email || '',
    customContext
  });

  const history = safeParseHistory(contact.contact_history_json);
  history.push({ event: 'draft_prepared', timestamp: new Date().toISOString(), subject: draft.subject });

  db.prepare(`
    UPDATE recruiter_contacts
    SET outreach_status = 'Draft', contact_history_json = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(JSON.stringify(history), contactId);

  return {
    contact: formatContactRow(db.prepare('SELECT * FROM recruiter_contacts WHERE id = ?').get(contactId)),
    draft
  };
}

export function updateContactOutreachStatus(contactId, newStatus, { userApproved = false, notes = '' } = {}) {
  if (!OUTREACH_STATUSES.includes(newStatus)) {
    throw new Error(`Invalid outreach status "${newStatus}".`);
  }
  if (['Approved', 'Sent'].includes(newStatus) && !userApproved) {
    throw new Error(`Approval Gate Violation: Outreach cannot be marked "${newStatus}" without explicit user approval.`);
  }

  const db = getDatabase();
  const contact = db.prepare('SELECT * FROM recruiter_contacts WHERE id = ?').get(contactId);
  if (!contact) throw new Error(`Contact #${contactId} not found.`);

  const now = new Date().toISOString();
  const history = safeParseHistory(contact.contact_history_json);
  history.push({
    event: `status_${newStatus.toLowerCase().replace(/\s+/g, '_')}`,
    timestamp: now,
    userApproved: Boolean(userApproved),
    notes: notes || undefined
  });

  const lastContactDate = newStatus === 'Sent' ? now : contact.last_contact_date;

  db.prepare(`
    UPDATE recruiter_contacts
    SET outreach_status = ?,
        last_contact_date = ?,
        notes = CASE WHEN ? != '' THEN ? ELSE notes END,
        contact_history_json = ?,
        updated_at = datetime('now')
    WHERE id = ?
  `).run(newStatus, lastContactDate, notes || '', notes || '', JSON.stringify(history), contactId);

  return formatContactRow(db.prepare('SELECT * FROM recruiter_contacts WHERE id = ?').get(contactId));
}

function safeParseHistory(raw) {
  try { return raw ? JSON.parse(raw) : []; } catch { return []; }
}

function formatContactRow(row) {
  if (!row) return null;
  let publicSourceUrls = [];
  try {
    publicSourceUrls = row.public_source_urls_json ? JSON.parse(row.public_source_urls_json) : [];
  } catch {
    publicSourceUrls = [];
  }
  const associatedJobIds = safeParseHistory(row.associated_job_ids_json);
  const emailEvidence = row.email_evidence || inferEmailEvidenceLabel(row.verification_status, row.email);
  const relevanceScore = row.relevance_score || computeContactRelevanceScore(row);
  return {
    ...row,
    email_evidence: emailEvidence,
    relevance_score: relevanceScore,
    associatedJobIds,
    publicSourceUrls,
    contactHistory: safeParseHistory(row.contact_history_json)
  };
}

/**
 * Phase 4: Prioritized Hiring Team research for a job (aims for 1-3 top contacts).
 * Never scrapes LinkedIn or fabricates contacts/emails; generates manual LinkedIn search links.
 */
export function researchHiringTeamForJob(jobId) {
  const base = discoverRecruitersForJob(jobId);
  const company = base.job.company;
  const roleTitle = base.job.title;

  const manualLinkedInLinks = [
    {
      label: `LinkedIn People Search: ${company} Technical Recruiter`,
      priority: 2,
      url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${company} Technical Recruiter`)}`
    },
    {
      label: `LinkedIn People Search: ${company} Talent Acquisition`,
      priority: 3,
      url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${company} Talent Acquisition`)}`
    },
    {
      label: `LinkedIn People Search: ${company} Engineering Manager`,
      priority: 4,
      url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${company} Engineering Manager`)}`
    }
  ];

  // Prioritize up to 3 most relevant stored contacts by role & verification status
  const roleScore = (role = '') => {
    const r = role.toLowerCase();
    if (r.includes('technical recruiter')) return 5;
    if (r.includes('recruiter')) return 4;
    if (r.includes('talent')) return 3;
    if (r.includes('engineering manager')) return 2;
    if (r.includes('hiring manager')) return 1;
    return 0;
  };
  const topContacts = [...base.contacts]
    .sort((a, b) => roleScore(b.role) - roleScore(a.role))
    .slice(0, 3);

  return {
    ...base,
    roleTitle,
    topContacts,
    manualLinkedInLinks,
    researchTimestamp: new Date().toISOString(),
    complianceNote: 'Public sources & manual search links only. No automated LinkedIn scraping or outreach.'
  };
}

/**
 * Phase 5: Outreach Composer with duplicate-outreach guard and manual LinkedIn enforcement.
 */
export function createOutreachDraft({
  jobId = null,
  contactId = null,
  taskId = null,
  channel = 'email',
  recipientName = 'Hiring Team',
  recipientEmail = '',
  subject = '',
  body = '',
  evidence = []
}) {
  if (!OUTREACH_CHANNELS.includes(channel)) {
    throw new Error(`Invalid outreach channel "${channel}".`);
  }
  const db = getDatabase();

  // Prevent repeated identical outreach to same contact & channel for the same job
  if (contactId) {
    const recent = db.prepare(`
      SELECT * FROM outreach_drafts
      WHERE contact_id = ? AND channel = ? AND (job_id IS ? OR (job_id IS NULL AND ? IS NULL))
        AND status IN ('draft', 'awaiting_approval', 'approved', 'sent')
      ORDER BY id DESC LIMIT 1
    `).get(contactId, channel, jobId, jobId);
    if (recent) {
      return {
        created: false,
        duplicatePrevented: true,
        draft: formatOutreachDraftRow(recent)
      };
    }
  }

  let finalSubject = subject;
  let finalBody = body;
  if (!finalBody) {
    const job = jobId ? db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId) : null;
    const contact = contactId ? db.prepare('SELECT * FROM recruiter_contacts WHERE id = ?').get(contactId) : null;
    const isHiringManager = /engineering manager|hiring manager|tech lead|architect/i.test(contact?.role || '');
    const profile = loadCandidateProfile();
    const p = profile.personal || {};
    const companyName = job?.company || contact?.company || 'your team';
    const roleTitle = job?.title || 'Software Engineer';
    const greetingName = recipientName && recipientName !== 'Hiring Team' ? recipientName : 'there';

    if (channel === 'connection_request') {
      finalSubject = finalSubject || `Connecting re: ${roleTitle} at ${companyName}`;
      finalBody = `Hi ${greetingName}, I'm an MCA 2026 graduate (Bengaluru) skilled in Java, Spring Boot, React & PostgreSQL. I applied for ${roleTitle} at ${companyName} and would love to connect!`;
    } else if (channel === 'linkedin_message') {
      finalSubject = finalSubject || `${roleTitle} at ${companyName} — ${p.fullName || 'Abhishek N'}`;
      finalBody = isHiringManager
        ? `Hi ${greetingName},\n\nI recently applied for the ${roleTitle} role at ${companyName}. I'm an MCA 2026 graduate from AIMS Institutes, Bangalore, with hands-on Java Full Stack training (Anudip Foundation) and projects like NEARVIA (hyperlocal job platform with PostGIS & row-level locking) and FinSight (FastAPI + React).\n\nIf you're open to a quick look at my profile (${p.portfolio || p.gitHub || ''}), I'd truly appreciate any guidance.\n\nBest,\n${p.fullName || 'Abhishek N'}`
        : `Hi ${greetingName},\n\nI hope you're doing well. I recently applied for the ${roleTitle} opening at ${companyName}. I'm an MCA 2026 graduate based in Bengaluru with hands-on experience in Core Java, Spring Boot, React, and SQL (built NEARVIA & FinSight).\n\nWould love to be considered if my profile fits what your team is looking for.\n\nPortfolio: ${p.portfolio || p.gitHub || ''}\nThanks!\n${p.fullName || 'Abhishek N'}`;
    } else {
      const draftTypeMap = {
        email: 'application_follow_up',
        recruiter_follow_up: 'application_follow_up',
        application_follow_up: 'application_follow_up',
        interview_thank_you: 'thank_you_message'
      };
      const generated = generateCommunicationDraft({
        draftType: draftTypeMap[channel] || 'application_follow_up',
        job,
        recruiterName: recipientName || 'Hiring Team',
        recruiterEmail: recipientEmail || ''
      });
      finalSubject = finalSubject || generated.subject;
      finalBody = generated.body;
    }
  }

  const res = db.prepare(`
    INSERT INTO outreach_drafts (
      job_id, contact_id, task_id, channel, recipient_name, recipient_email,
      subject, body, evidence_json, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')
  `).run(
    jobId,
    contactId,
    taskId,
    channel,
    recipientName,
    recipientEmail,
    finalSubject,
    finalBody,
    JSON.stringify(evidence || [])
  );

  return {
    created: true,
    duplicatePrevented: false,
    draft: formatOutreachDraftRow(db.prepare('SELECT * FROM outreach_drafts WHERE id = ?').get(res.lastInsertRowid))
  };
}

export function getOutreachDrafts({ jobId = null, contactId = null } = {}) {
  const db = getDatabase();
  const clauses = [];
  const params = [];
  if (jobId) { clauses.push('job_id = ?'); params.push(jobId); }
  if (contactId) { clauses.push('contact_id = ?'); params.push(contactId); }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  return db.prepare(`SELECT * FROM outreach_drafts ${where} ORDER BY id DESC LIMIT 100`).all(...params).map(formatOutreachDraftRow);
}

export function updateOutreachDraft(draftId, { subject = null, body = null } = {}) {
  const db = getDatabase();
  const existing = db.prepare('SELECT * FROM outreach_drafts WHERE id = ?').get(draftId);
  if (!existing) throw new Error(`Outreach draft #${draftId} not found.`);
  db.prepare(`
    UPDATE outreach_drafts
    SET subject = COALESCE(?, subject),
        body = COALESCE(?, body),
        updated_at = datetime('now')
    WHERE id = ?
  `).run(subject, body, draftId);
  return formatOutreachDraftRow(db.prepare('SELECT * FROM outreach_drafts WHERE id = ?').get(draftId));
}

function formatOutreachDraftRow(row) {
  if (!row) return null;
  let evidence = [];
  try {
    evidence = row.evidence_json ? JSON.parse(row.evidence_json) : [];
  } catch {
    evidence = [];
  }
  const mailtoUrl = row.recipient_email
    ? `mailto:${encodeURIComponent(row.recipient_email)}?subject=${encodeURIComponent(row.subject || '')}&body=${encodeURIComponent(row.body || '')}`
    : null;
  return {
    ...row,
    evidence,
    mailtoUrl,
    manualSendRequired: row.channel === 'linkedin_message' || row.channel === 'connection_request'
  };
}

export const CONTACT_TYPES = ['Employee', 'Recruiter', 'Hiring Manager', 'Engineering Manager', 'Technical Lead'];

export const OPTIONAL_USER_EXTENSIONS = [
  { name: 'Apollo Chrome Extension', cost: 'Free tier / optional user extension', note: 'User-operated browser lookup only; no paid API required.' },
  { name: 'Hunter', cost: 'Free tier / optional', note: 'Optional domain email lookup operated by user.' },
  { name: 'Prospeo', cost: 'Free tier / optional', note: 'Optional user-operated lookup tool.' },
  { name: 'Lusha', cost: 'Free tier / optional', note: 'Optional user-operated lookup tool.' },
  { name: 'ContactOut', cost: 'Free tier / optional', note: 'Optional user-operated lookup tool.' }
];

export function extractJobSkillTerms(job = {}) {
  const raw = `${job.title || ''} ${job.required_skills || ''} ${job.description || ''}`;
  const catalog = ['Java', 'Spring Boot', 'Hibernate', 'JPA', 'MySQL', 'PostgreSQL', 'React', 'Backend', 'Full Stack', 'Python', 'REST API', 'Microservices', 'AI', 'ML'];
  const found = [];
  for (const term of catalog) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(raw)) {
      found.push(term);
    }
  }
  return found.length > 0 ? found.slice(0, 6) : ['Software Engineer', 'Java'];
}

export function buildJobSpecificSearchShortcuts(job = {}, domain = null, jobSkills = null) {
  const company = (job.company || 'Company').trim();
  const title = (job.title || 'Software Engineer').trim();
  const skills = Array.isArray(jobSkills) && jobSkills.length > 0 ? jobSkills : extractJobSkillTerms(job);
  const isJavaRole = /\bjava\b|\bspring\b/i.test(`${title} ${skills.join(' ')}`);
  const employeeKeywords = isJavaRole
    ? `${company} Java OR "Spring Boot" OR "Backend Developer" OR "Software Engineer"`
    : `${company} ${skills.slice(0, 2).join(' ')} "${title.split(' ').slice(0, 2).join(' ')}"`;
  const googleSkillOr = skills.slice(0, 3).map(s => `"${s}"`).join(' OR ');

  return {
    priority1Employees: [
      {
        label: 'LinkedIn Employee Search',
        category: 'Employee',
        url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(employeeKeywords)}`
      },
      {
        label: 'LinkedIn Engineering Search',
        category: 'Employee',
        url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${company} ${skills.slice(0, 3).join(' ')} Developer`)}`
      },
      {
        label: 'Google Profile Search (Employees)',
        category: 'Employee',
        url: `https://www.google.com/search?q=${encodeURIComponent(`site:linkedin.com/in "${company}" (${googleSkillOr})`)}`
      },
      {
        label: 'GitHub Engineering Lookup',
        category: 'Employee',
        url: `https://github.com/search?q=${encodeURIComponent(`${company} ${skills[0] || 'Java'}`)}&type=users`
      }
    ],
    priority2Recruiters: [
      {
        label: 'LinkedIn Recruiter Search',
        category: 'Recruiter',
        url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${company} Technical Recruiter OR Talent Acquisition`)}`
      },
      {
        label: 'LinkedIn Early Career / Campus Search',
        category: 'Recruiter',
        url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${company} University Recruiter OR Early Career Recruiter`)}`
      },
      {
        label: 'Google Profile Search (Recruiters)',
        category: 'Recruiter',
        url: `https://www.google.com/search?q=${encodeURIComponent(`site:linkedin.com/in "${company}" ("Technical Recruiter" OR "Talent Acquisition" OR "IT Recruiter" OR "Early Career Recruiter")`)}`
      }
    ],
    priority3Managers: [
      {
        label: 'LinkedIn Management Search',
        category: 'Engineering Manager',
        url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${company} Engineering Manager OR Technical Lead OR Team Lead`)}`
      },
      {
        label: 'Google Profile Search (EM / Tech Lead)',
        category: 'Engineering Manager',
        url: `https://www.google.com/search?q=${encodeURIComponent(`site:linkedin.com/in "${company}" ("Engineering Manager" OR "Technical Lead" OR "Team Lead")`)}`
      }
    ],
    companyDomainSearch: [
      {
        label: domain ? `Google Domain Search (${domain})` : 'Google Company Contact Search',
        category: 'Company Domain',
        url: domain
          ? `https://www.google.com/search?q=${encodeURIComponent(`site:${domain} careers OR team OR jobs OR "@${domain}"`)}`
          : `https://www.google.com/search?q=${encodeURIComponent(`"${company}" (careers OR team OR "careers@" OR "jobs@")`)}`
      }
    ]
  };
}

/**
 * Phase 21: 3-Stage Personalized LinkedIn & Email Draft Generator.
 * Never invents metrics, emails, or prior acquaintance. Never auto-sends.
 */
export function generateJobOutreachDraft({
  jobId = null,
  job = null,
  contact = null,
  recipientName = '',
  contactType = 'Employee',
  stage = 'stage_1_connect',
  channel = 'linkedin'
} = {}) {
  const db = getDatabase();
  const targetJob = job || (jobId ? db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId) : null);
  const company = targetJob?.company || contact?.company || 'your company';
  const role = targetJob?.title || 'Software Engineer';
  const jobRef = targetJob?.url ? `${targetJob.url}` : (targetJob?.id ? `Job #${targetJob.id}` : '');
  const skills = extractJobSkillTerms(targetJob || {});
  const isPythonAi = /\bpython\b|\bai\b|\bml\b/i.test(`${role} ${skills.join(' ')}`);
  const projectLine = isPythonAi
    ? 'FinSight (FastAPI + React) and NEARVIA (a full-stack hyperlocal job platform)'
    : 'NEARVIA (a full-stack hyperlocal job platform with PostgreSQL/PostGIS) and an Employee Leave Management System (Java, Spring Boot, Hibernate/JPA, React)';

  const profile = loadCandidateProfile();
  const p = profile.personal || {};
  const myName = p.fullName || 'Abhishek N';
  const greetingName = (recipientName || contact?.name || '').trim();
  const safeName = greetingName && !/hiring contact|recruiting/i.test(greetingName) ? greetingName : 'there';

  if (channel === 'email') {
    const subject = stage === 'stage_3_referral'
      ? `Referral Inquiry: ${role} at ${company} — ${myName} (MCA 2026)`
      : `Regarding ${role} at ${company} — ${myName} (MCA 2026)`;

    const askParagraph = stage === 'stage_3_referral'
      ? `If my background looks relevant for this opening, I would be grateful if you could consider referring me—and completely understand if your bandwidth doesn't permit it right now.`
      : `I would appreciate any brief guidance on what your team values most for this role, or consideration if my profile fits.`;

    const body = `Hi ${safeName},

I hope you're doing well. I am reaching out regarding the ${role} opening at ${company}${jobRef ? ` (${jobRef})` : ''}.

I am an MCA 2026 graduate (BCA background) based in Bengaluru with hands-on experience in Core Java, Spring Boot, Hibernate/JPA, MySQL, and React, including Advanced Java Full Stack training with Anudip Foundation. Recently, I built ${projectLine}.

${askParagraph}

Portfolio: ${p.portfolio || ''}
GitHub: ${p.gitHub || ''}

Thank you for your time!

Best regards,
${myName}
${p.email || ''} | ${p.phone || ''}`.trim();

    return { channel: 'email', stage, contactType, subject, body };
  }

  // LinkedIn 3-Stage Progression
  if (stage === 'stage_1_connect') {
    const body = `Hi ${safeName}, I saw the ${role} opening at ${company} and noticed your work there. I'm an MCA 2026 graduate (Bengaluru) skilled in Java, Spring Boot & React. Would love to connect and follow your work!`;
    return { channel: 'linkedin', stage, contactType, subject: `Connect: ${role} @ ${company}`, body };
  }

  if (stage === 'stage_2_conversation') {
    const body = `Hi ${safeName}, thanks for connecting! I'm preparing for the ${role} opening at ${company}${jobRef ? ` (${jobRef})` : ''} and have been working with Java, Spring Boot, and React (recently built ${projectLine}). What technical areas or engineering practices does your team focus on most for entry-level engineers?`;
    return { channel: 'linkedin', stage, contactType, subject: `Question re: ${role} @ ${company}`, body };
  }

  // Stage 3: Polite Referral Request
  const body = `Hi ${safeName}, I hope you're doing well. I'm applying for the ${role} position at ${company}${jobRef ? ` (${jobRef})` : ''}. As an MCA 2026 graduate with hands-on Java, Spring Boot, SQL, and React experience (built ${projectLine}), I feel it aligns well with my background. If you think I'm a reasonable fit, would you be open to referring me? Completely understand if not—thank you either way!\n\nPortfolio: ${p.portfolio || p.gitHub || ''}\nBest,\n${myName}`;
  return { channel: 'linkedin', stage, contactType, subject: `Referral Request: ${role} @ ${company}`, body };
}

/**
 * Phase 22: Mark contact as contacted with Already-Contacted protection & method tracking.
 */
export function markContactContacted(contactId, {
  method = 'linkedin_message',
  jobId = null,
  notes = '',
  followUpDate = null,
  draftUsed = '',
  force = false
} = {}) {
  const db = getDatabase();
  const contact = db.prepare('SELECT * FROM recruiter_contacts WHERE id = ?').get(contactId);
  if (!contact) throw new Error(`Contact #${contactId} not found.`);

  const wasAlreadyContacted = CONTACTED_STATUS_SET.has(contact.outreach_status) || Boolean(contact.last_contact_date);
  if (wasAlreadyContacted && !force) {
    return {
      updated: false,
      alreadyContactedWarning: true,
      previousStatus: contact.outreach_status,
      lastContactDate: contact.last_contact_date,
      contactMethod: contact.contact_method || 'previous outreach',
      contact: formatContactRow(contact)
    };
  }

  const statusByMethod = {
    linkedin_connection: 'Connection Request Sent',
    linkedin_message: 'Message Sent',
    email: 'Email Sent',
    other: 'Contacted'
  };
  const nextStatus = statusByMethod[method] || 'Contacted';
  const now = new Date().toISOString();
  const history = safeParseHistory(contact.contact_history_json);
  history.push({
    event: `contacted_${method}`,
    timestamp: now,
    jobId: jobId || contact.job_id || null,
    method,
    notes: notes || undefined,
    draftSnippet: draftUsed ? String(draftUsed).slice(0, 140) : undefined
  });

  const linked = safeParseHistory(contact.associated_job_ids_json);
  if (jobId && !linked.includes(Number(jobId))) linked.push(Number(jobId));

  db.prepare(`
    UPDATE recruiter_contacts
    SET outreach_status = ?,
        contact_method = ?,
        last_contact_date = ?,
        follow_up_date = COALESCE(?, follow_up_date),
        associated_job_ids_json = ?,
        notes = CASE WHEN ? != '' THEN ? ELSE notes END,
        contact_history_json = ?,
        updated_at = datetime('now')
    WHERE id = ?
  `).run(
    nextStatus,
    method,
    now,
    followUpDate || null,
    JSON.stringify(linked),
    notes || '',
    notes || '',
    JSON.stringify(history),
    contactId
  );

  return {
    updated: true,
    alreadyContactedWarning: false,
    contact: formatContactRow(db.prepare('SELECT * FROM recruiter_contacts WHERE id = ?').get(contactId))
  };
}

/**
 * Phase 22: Update contact fields, follow-up schedule, or archive state.
 */
export function updateContactDetails(contactId, {
  name = null,
  role = null,
  contactType = null,
  profileUrl = null,
  email = null,
  verificationStatus = null,
  followUpDate = undefined,
  notes = undefined,
  archived = undefined,
  outreachStatus = null
} = {}) {
  const db = getDatabase();
  const contact = db.prepare('SELECT * FROM recruiter_contacts WHERE id = ?').get(contactId);
  if (!contact) throw new Error(`Contact #${contactId} not found.`);

  if (outreachStatus && !OUTREACH_STATUSES.includes(outreachStatus)) {
    throw new Error(`Invalid outreach status "${outreachStatus}".`);
  }

  const now = new Date().toISOString();
  const history = safeParseHistory(contact.contact_history_json);
  if (followUpDate) history.push({ event: 'follow_up_scheduled', timestamp: now, followUpDate });
  if (archived === true || outreachStatus === 'Archived') history.push({ event: 'archived', timestamp: now });
  if (outreachStatus && outreachStatus !== contact.outreach_status) {
    history.push({ event: `status_${outreachStatus.toLowerCase().replace(/\s+/g, '_')}`, timestamp: now });
  }

  const nextEmail = email !== null ? (email.trim() || null) : contact.email;
  const nextVerif = verificationStatus || contact.verification_status;
  const nextEvidence = inferEmailEvidenceLabel(nextVerif, nextEmail);
  const nextArchived = archived !== undefined ? (archived ? 1 : 0) : (outreachStatus === 'Archived' ? 1 : contact.archived || 0);
  const nextStatus = outreachStatus || (archived ? 'Archived' : contact.outreach_status);

  db.prepare(`
    UPDATE recruiter_contacts
    SET name = COALESCE(?, name),
        role = COALESCE(?, role),
        contact_type = COALESCE(?, contact_type),
        profile_url = COALESCE(?, profile_url),
        email = ?,
        verification_status = ?,
        email_evidence = ?,
        follow_up_date = ?,
        notes = ?,
        archived = ?,
        outreach_status = ?,
        contact_history_json = ?,
        updated_at = datetime('now')
    WHERE id = ?
  `).run(
    name,
    role,
    contactType,
    profileUrl,
    nextEmail,
    nextVerif,
    nextEvidence,
    followUpDate !== undefined ? followUpDate : contact.follow_up_date,
    notes !== undefined ? notes : contact.notes,
    nextArchived,
    nextStatus,
    JSON.stringify(history),
    contactId
  );

  return formatContactRow(db.prepare('SELECT * FROM recruiter_contacts WHERE id = ?').get(contactId));
}

function classifyFollowUpState(followUpDate, status) {
  if (!followUpDate || ['Replied', 'Reply Received', 'Archived', 'Closed', 'Not Interested', 'Referral Received'].includes(status)) {
    return 'none';
  }
  const today = new Date().toISOString().slice(0, 10);
  const target = String(followUpDate).slice(0, 10);
  if (target < today) return 'overdue';
  if (target === today) return 'due_today';
  return 'upcoming';
}

/**
 * Phase 22: Centralized Contacts & Outreach Dashboard query (live SQLite data only).
 */
export function getCentralContactsDashboard({
  search = '',
  statusTab = 'all',
  company = '',
  contactType = '',
  source = '',
  emailFilter = 'all',
  followUpFilter = 'all'
} = {}) {
  const db = getDatabase();
  const rows = db.prepare(`
    SELECT rc.*, j.title as primary_job_title, j.url as primary_job_url
    FROM recruiter_contacts rc
    LEFT JOIN jobs j ON rc.job_id = j.id
    ORDER BY rc.relevance_score DESC, rc.id DESC
  `).all();

  const allJobsMap = new Map();
  for (const j of db.prepare('SELECT id, title, company, url FROM jobs').all()) {
    allJobsMap.set(j.id, j);
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  const stats = {
    totalContacts: 0,
    notContacted: 0,
    contacted: 0,
    awaitingReply: 0,
    replied: 0,
    followUpDue: 0,
    referralOpportunities: 0,
    foundToday: 0
  };

  const companiesMap = new Map();
  const enriched = [];

  for (const r of rows) {
    const formatted = formatContactRow(r);
    const isArchived = Boolean(r.archived) || r.outreach_status === 'Archived';
    const cType = r.contact_type || inferContactTypeFromRole(r.role);
    const followUpState = classifyFollowUpState(r.follow_up_date, r.outreach_status);
    const isContacted = CONTACTED_STATUS_SET.has(r.outreach_status);
    const isAwaiting = ['Connection Request Sent', 'Message Sent', 'Email Sent', 'Contacted', 'Awaiting Reply', 'Sent'].includes(r.outreach_status);
    const isReplied = ['Replied', 'Reply Received', 'Referral Received'].includes(r.outreach_status);
    const isFollowUpDue = r.outreach_status === 'Follow-up Due' || followUpState === 'due_today' || followUpState === 'overdue';
    const isReferralOpp = !isArchived && (cType === 'Employee' || cType === 'Engineering Manager' || cType === 'Technical Lead');

    if (!isArchived) {
      stats.totalContacts++;
      if (r.outreach_status === 'Not Contacted' || r.outreach_status === 'Draft') stats.notContacted++;
      if (isContacted) stats.contacted++;
      if (isAwaiting) stats.awaitingReply++;
      if (isReplied) stats.replied++;
      if (isFollowUpDue) stats.followUpDue++;
      if (isReferralOpp) stats.referralOpportunities++;
      if ((r.date_discovered || '').slice(0, 10) === todayStr || (r.research_timestamp || '').slice(0, 10) === todayStr) {
        stats.foundToday++;
      }
    }

    const jobIds = Array.from(new Set([
      ...(r.job_id ? [r.job_id] : []),
      ...safeParseHistory(r.associated_job_ids_json)
    ])).filter(Boolean);
    const associatedJobs = jobIds.map(id => allJobsMap.get(id)).filter(Boolean);

    const compKey = (r.company || 'Unknown').trim();
    if (!companiesMap.has(compKey)) {
      companiesMap.set(compKey, {
        company: compKey,
        totalContacts: 0,
        recruiters: 0,
        employees: 0,
        managers: 0,
        contacted: 0,
        notContacted: 0,
        awaitingReply: 0,
        jobIds: new Set()
      });
    }
    const cs = companiesMap.get(compKey);
    if (!isArchived) {
      cs.totalContacts++;
      if (cType === 'Recruiter') cs.recruiters++;
      else if (cType === 'Employee') cs.employees++;
      else cs.managers++;
      if (isContacted) cs.contacted++;
      else cs.notContacted++;
      if (isAwaiting) cs.awaitingReply++;
      jobIds.forEach(id => cs.jobIds.add(id));
    }

    enriched.push({
      ...formatted,
      contact_type: cType,
      archived: isArchived,
      followUpState,
      alreadyContacted: isContacted,
      isReferralOpportunity: isReferralOpp,
      associatedJobs,
      job_title: formatted.job_title || associatedJobs[0]?.title || r.primary_job_title || null,
      job_url: formatted.job_url || associatedJobs[0]?.url || r.primary_job_url || null
    });
  }

  // Filter contacts for requested tab/search/filters
  const q = String(search || '').trim().toLowerCase();
  const filtered = enriched.filter(c => {
    if (statusTab === 'archived') {
      if (!c.archived) return false;
    } else {
      if (c.archived) return false;
      if (statusTab === 'not_contacted' && !['Not Contacted', 'Draft'].includes(c.outreach_status)) return false;
      if (statusTab === 'contacted' && !c.alreadyContacted) return false;
      if (statusTab === 'awaiting_reply' && !['Connection Request Sent', 'Message Sent', 'Email Sent', 'Contacted', 'Awaiting Reply', 'Sent'].includes(c.outreach_status)) return false;
      if (statusTab === 'replied' && !['Replied', 'Reply Received', 'Referral Received'].includes(c.outreach_status)) return false;
      if (statusTab === 'follow_up_due' && !(c.outreach_status === 'Follow-up Due' || c.followUpState === 'due_today' || c.followUpState === 'overdue')) return false;
      if (statusTab === 'referrals' && !c.isReferralOpportunity) return false;
    }

    if (company && c.company.toLowerCase() !== company.toLowerCase()) return false;
    if (contactType && c.contact_type.toLowerCase() !== contactType.toLowerCase()) return false;
    if (source && (c.discovery_source || '').toLowerCase() !== source.toLowerCase()) return false;
    if (emailFilter === 'has_email' && !c.email) return false;
    if (emailFilter === 'no_email' && c.email) return false;
    if (followUpFilter !== 'all' && c.followUpState !== followUpFilter) return false;

    if (q) {
      const hay = [
        c.name, c.company, c.role, c.email, c.contact_type,
        c.profile_url, c.location,
        ...(c.associatedJobs || []).map(j => j.title)
      ].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const companies = Array.from(companiesMap.values())
    .filter(c => c.totalContacts > 0)
    .map(c => ({ ...c, jobsCount: c.jobIds.size, jobIds: Array.from(c.jobIds) }))
    .sort((a, b) => b.totalContacts - a.totalContacts);

  const filterOptions = {
    companies: Array.from(new Set(enriched.map(c => c.company).filter(Boolean))).sort(),
    contactTypes: CONTACT_TYPES,
    sources: Array.from(new Set(enriched.map(c => c.discovery_source).filter(Boolean))).sort()
  };

  return { stats, contacts: filtered, companies, filterOptions };
}

/**
 * Phase 22: One-command Contact Discovery Sweep across saved/high-fit jobs.
 * Uses strictly free public sources (inbox, JDs, official careers/contact pages, public GitHub API).
 * Respects company cooldowns, deduplicates globally, and never overwrites outreach status.
 */
export async function runCareerOsContactDiscoverySweep({
  maxCompanies = 15,
  cooldownDays = 7,
  forceRefresh = false,
  generateDrafts = true,
  includeGitHub = true,
  includeCompanyPages = true
} = {}) {
  const startedAt = new Date().toISOString();
  const db = getDatabase();

  const targetJobs = db.prepare(`
    SELECT j.id, j.title, j.company, j.location, j.url, j.canonical_url, j.description, j.status,
           COALESCE(je.score, 50) as fit_score
    FROM jobs j
    LEFT JOIN job_evaluations je ON je.job_id = j.id
    WHERE j.status NOT IN ('rejected', 'expired', 'duplicate')
      AND j.company IS NOT NULL AND j.company != '' AND j.company != 'External Employer'
      AND (j.status = 'saved' OR je.score >= 65 OR je.recommendation = 'RECOMMENDED')
      AND (je.fresher_eligible IS NULL OR je.fresher_eligible = 1)
    ORDER BY CASE WHEN j.status = 'saved' THEN 0 ELSE 1 END, fit_score DESC, j.created_at DESC
    LIMIT 120
  `).all();

  const byCompany = new Map();
  for (const j of targetJobs) {
    const key = j.company.trim().toLowerCase();
    if (!byCompany.has(key)) {
      byCompany.set(key, { company: j.company.trim(), jobs: [] });
    }
    byCompany.get(key).jobs.push(j);
  }

  const cutoffMs = Date.now() - cooldownDays * 24 * 60 * 60 * 1000;
  const report = {
    startedAt,
    completedAt: null,
    companiesSelected: 0,
    companiesSkippedCooldown: 0,
    jobsAssociated: 0,
    contactsDiscovered: 0,
    contactsImported: 0,
    contactsUpdatedOrDeduplicated: 0,
    draftsGenerated: 0,
    sourcesUsed: ['Job Descriptions', 'Inbound Communications', ...(includeCompanyPages ? ['Official Company Pages'] : []), ...(includeGitHub ? ['Public GitHub Profiles'] : [])],
    limitations: [],
    errors: [],
    costIncurred: '$0'
  };

  let processed = 0;
  for (const group of byCompany.values()) {
    if (processed >= maxCompanies) break;
    const { company, jobs } = group;

    const cached = db.prepare('SELECT updated_at FROM company_research WHERE LOWER(company_name) = LOWER(?)').get(company);
    const updatedMs = cached?.updated_at ? new Date(cached.updated_at).getTime() : 0;
    if (!forceRefresh && cached && updatedMs > cutoffMs) {
      report.companiesSkippedCooldown++;
      continue;
    }

    processed++;
    report.companiesSelected++;
    const primaryJob = jobs[0];
    const domain = safeExtractDomain(primaryJob.url) || safeExtractDomain(primaryJob.canonical_url);
    const beforeIds = new Set(db.prepare('SELECT id FROM recruiter_contacts WHERE LOWER(company) = LOWER(?)').all(company).map(r => r.id));

    // 1. Scan all active job descriptions + inbound communications for this company
    for (const job of jobs.slice(0, 5)) {
      report.jobsAssociated++;
      try {
        const res = discoverRecruitersForJob(job.id);
        report.contactsDiscovered += res.newlyDiscoveredCount || 0;
      } catch (e) {
        report.errors.push(`${company} JD#${job.id}: ${e.message}`);
      }
    }

    // 2. Check official company careers/contact pages if domain known
    if (includeCompanyPages && domain) {
      for (const pageUrl of [`https://${domain}/careers`, `https://${domain}/contact`]) {
        try {
          const resp = await fetch(pageUrl, {
            headers: { 'User-Agent': 'CareerOS-LocalResearch/1.0' },
            signal: AbortSignal.timeout(3500)
          });
          if (!resp.ok) continue;
          const html = await resp.text();
          if (/captcha|cf-chl|verify you are human/i.test(html)) continue;
          const found = extractPublicEmailsFromText(html).filter(e => e.isRecruiting).slice(0, 2);
          for (const item of found) {
            const saved = saveRecruiterContact({
              jobId: primaryJob.id,
              company,
              companyDomain: domain,
              name: `${company} Recruiting`,
              role: 'Official Recruiting Contact',
              contactType: 'Recruiter',
              email: item.email,
              verificationStatus: 'Publicly Listed',
              discoverySource: 'Official Company Website',
              sourceUrl: pageUrl,
              publicSourceUrls: [pageUrl],
              evidenceNotes: `Publicly listed on ${pageUrl}`,
              confidence: 'high'
            });
            for (const extraJob of jobs.slice(1, 4)) {
              saveRecruiterContact({ jobId: extraJob.id, company, name: saved.name, role: saved.role, email: saved.email, verificationStatus: saved.verification_status });
            }
          }
          if (found.length > 0) break;
        } catch {
          // Non-fatal timeout/network skip
        }
      }
    }

    // 3. Public GitHub engineering lookup (free unauthenticated API, 1 request per company, respects rate limits)
    if (includeGitHub) {
      try {
        const ghUrl = `https://api.github.com/search/users?q=${encodeURIComponent(`"${company}" in:bio`)}&per_page=2`;
        const ghResp = await fetch(ghUrl, {
          headers: { 'User-Agent': 'CareerOS-LocalResearch/1.0', 'Accept': 'application/vnd.github+json' },
          signal: AbortSignal.timeout(3500)
        });
        if (ghResp.ok) {
          const ghData = await ghResp.json();
          const users = Array.isArray(ghData.items) ? ghData.items.slice(0, 2) : [];
          for (const u of users) {
            if (!u.login || !u.html_url) continue;
            saveRecruiterContact({
              jobId: primaryJob.id,
              company,
              companyDomain: domain,
              name: u.login,
              role: 'Software Engineer (GitHub Public Profile)',
              contactType: 'Employee',
              profileUrl: u.html_url,
              profileEvidence: 'Public GitHub profile mentioning company',
              verificationStatus: 'Unavailable',
              discoverySource: 'GitHub Public Search',
              sourceUrl: u.html_url,
              evidenceNotes: `Public GitHub user matching "${company}"`,
              confidence: 'medium'
            });
          }
        } else if (ghResp.status === 403 || ghResp.status === 429) {
          report.limitations.push('GitHub unauthenticated search rate limit reached; skipped remaining GitHub lookups.');
          includeGitHub = false;
        }
      } catch {
        // Non-fatal
      }
    }

    const afterRows = db.prepare('SELECT * FROM recruiter_contacts WHERE LOWER(company) = LOWER(?)').all(company);
    for (const row of afterRows) {
      if (!beforeIds.has(row.id)) report.contactsImported++;
      else report.contactsUpdatedOrDeduplicated++;

      if (generateDrafts) {
        const d = createOutreachDraft({
          jobId: primaryJob.id,
          contactId: row.id,
          channel: row.email ? 'email' : 'linkedin_message',
          recipientName: row.name || 'Hiring Team',
          recipientEmail: row.email || ''
        });
        if (d.created) report.draftsGenerated++;
      }
    }

    // Update cooldown timestamp in company_research
    if (cached) {
      db.prepare(`UPDATE company_research SET updated_at = datetime('now') WHERE LOWER(company_name) = LOWER(?)`).run(company);
    } else {
      db.prepare(`INSERT INTO company_research (company_name, career_page_url, verified_status, created_at, updated_at) VALUES (?, ?, 'contact_researched', datetime('now'), datetime('now'))`)
        .run(company, domain ? `https://${domain}` : primaryJob.url);
    }
  }

  report.completedAt = new Date().toISOString();
  return report;
}
