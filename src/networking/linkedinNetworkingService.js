import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { getDatabase } from '../db/schema.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PILOT_XLSX = path.resolve(__dirname, '../../output/digests/Bengaluru_Networking_Pilot_2026.xlsx');
const BSM_JSON = path.resolve(__dirname, '../../output/audits/bangalore_startup_map_results.json');

const PROFILE = {
  name: 'Abhishek N',
  education: 'MCA graduate from AIMS Institute, Bengaluru',
  internship: 'Java Full Stack internship with Anudip Foundation',
  project: 'NEARVIA',
  secondaryProject: 'Employee Leave Management System',
  skills: 'Java, Core Java, Spring Boot, Hibernate/JPA, MySQL, React.js, JavaScript, Python and REST APIs',
  linkedin: 'https://www.linkedin.com/in/abhishekn27077/',
  github: 'https://github.com/abhishekn27077/',
};

export const CONTACT_STATUSES = [
  'NEW',
  'DRAFT READY',
  'CONTACTED',
  'REPLIED',
  'INTERESTED',
  'REFERRAL RECEIVED',
  'INTERVIEW',
  'CLOSED',
  'NOT RELEVANT',
];

export const VERIFICATION_STATUSES = [
  'Verified individual',
  'Verified company page',
  'Email verified',
  'Profile needs review',
  'Unverified',
  'Duplicate',
  'Inactive or outdated',
];

export const OUTREACH_MESSAGE_TYPES = [
  'HR / Recruiter',
  'Hiring Manager',
  'Potential employee referrer',
  'Hiring post author',
  'Alumni',
  'Startup Founder',
  'Follow-up',
  'Thank-you',
];

export function isValidIndividualLinkedInUrl(url = '') {
  return /^https?:\/\/(www\.)?linkedin\.com\/in\/[a-zA-Z0-9_-]+\/?/i.test(String(url || '').trim());
}

export function isCompanyLinkedInUrl(url = '') {
  return /^https?:\/\/(www\.)?linkedin\.com\/company\/[a-zA-Z0-9_-]+\/?/i.test(String(url || '').trim());
}

export function addWorkingDaysIso(startDateStr, workingDays = 5) {
  const d = startDateStr ? new Date(startDateStr) : new Date();
  let added = 0;
  while (added < workingDays) {
    d.setDate(d.getDate() + 1);
    const day = d.getDay();
    if (day !== 0 && day !== 6) added++;
  }
  return d.toISOString().slice(0, 10);
}

function canonicalKey(url, ...parts) {
  const u = String(url || '').trim().toLowerCase().replace(/\/+$/, '');
  if (u && /^https?:\/\//.test(u)) return `url::${u}`;
  return `key::${parts.map((p) => String(p || '').trim().toLowerCase().replace(/\s+/g, ' ')).join('::')}`;
}

function cellText(v) {
  if (v == null) return '';
  if (typeof v === 'object') {
    if (v.hyperlink) return String(v.hyperlink);
    if (v.text) return String(v.text);
    if (Array.isArray(v.richText)) return v.richText.map((r) => r.text).join('');
  }
  return String(v).trim();
}

function readSheetRows(sheet) {
  if (!sheet || sheet.rowCount < 2) return [];
  const headers = [];
  sheet.getRow(1).eachCell((cell, col) => { headers[col] = cellText(cell.value); });
  const rows = [];
  for (let r = 2; r <= sheet.rowCount; r++) {
    const obj = {};
    let any = false;
    headers.forEach((h, col) => {
      if (!h) return;
      const val = cellText(sheet.getRow(r).getCell(col).value);
      if (val) any = true;
      obj[h] = val;
    });
    if (any) rows.push(obj);
  }
  return rows;
}

/**
 * Transparent Contact Priority / Relevance Score (0–100).
 * Measures profile-to-opening alignment only — never a probability of reply or hiring.
 */
export function computeContactRelevanceScore(contact, db) {
  const reasons = [];
  let score = 0;

  const hasJobTitle = Boolean(contact.relevant_job_title && !/verify|unknown/i.test(contact.relevant_job_title));
  const companyHasDbJob = contact.company
    ? Boolean(db.prepare("SELECT id FROM jobs WHERE lower(company) LIKE lower(?) LIMIT 1").get(`%${contact.company}%`))
    : false;
  if (hasJobTitle || companyHasDbJob) {
    score += 25;
    reasons.push('Active relevant job (+25)');
  }

  const hay = `${contact.relevant_job_title || ''} ${contact.notes || ''} ${contact.designation || ''}`.toLowerCase();
  if (/\b(fresher|0-1|0–1|0-2|0–2|intern|graduate|trainee|associate|campus|early career|entry)\b/i.test(hay)) {
    score += 20;
    reasons.push('Fresher suitability (+20)');
  } else {
    score += 10;
    reasons.push('General tech alignment (+10)');
  }

  if (contact.company && !/not listed|unknown|verify/i.test(contact.company)) {
    score += 15;
    reasons.push('Company identified (+15)');
  }

  const roleHay = `${contact.category || ''} ${contact.designation || ''}`.toLowerCase();
  if (/\b(founder|cto|engineering manager|tech lead|technical recruiter|campus recruiter|talent acquisition|java|full stack|software engineer|backend)\b/i.test(roleHay)) {
    score += 20;
    reasons.push('High-relevance role (+20)');
  } else {
    score += 10;
    reasons.push('Relevant role (+10)');
  }

  if (/bengaluru|bangalore/i.test(`${contact.location || ''} ${contact.notes || ''}`)) {
    score += 10;
    reasons.push('Bengaluru location (+10)');
  }

  if (contact.verification_status === 'Verified individual' || contact.verification_status === 'Email verified') {
    score += 10;
    reasons.push('Verified individual (+10)');
  } else if (contact.verification_status === 'Verified company page') {
    score += 5;
    reasons.push('Company page only (+5)');
  } else if (contact.verification_status === 'Profile needs review') {
    score += 4;
    reasons.push('Needs review (+4)');
  }

  return {
    relevance_score: Math.min(100, score),
    relevance_reasons: reasons.join(' | '),
  };
}

/**
 * Scores draft wording quality out of 10 (not reply/interview probability).
 */
export function scoreOutreachDraft({ body = '', subject = '', channel = 'linkedin', contact = null }) {
  const text = String(body || '');
  const lower = text.toLowerCase();
  const words = text.trim().split(/\s+/).filter(Boolean).length;

  let personalization = 0;
  const firstName = (contact?.name || '').split(/\s+/)[0] || '';
  if (firstName && lower.includes(firstName.toLowerCase())) personalization += 1;
  if (contact?.company && lower.includes(contact.company.toLowerCase())) personalization += 1;

  let relevance = 0;
  if (contact?.designation && text.length > 40) relevance += 1;
  if (contact?.relevant_job_title || /bengaluru/i.test(lower)) relevance += 1;

  let skills = 0;
  if (/java|spring boot|python|react/i.test(lower)) skills += 1;
  if (/nearvia|employee leave management/i.test(lower)) skills += 1;

  let clarity = 0;
  if (channel === 'linkedin' ? (words >= 45 && words <= 135) : (words >= 60 && words <= 220)) clarity += 1;
  if (!/amazing work|dream company|dear sir\/madam/i.test(lower)) clarity += 1;

  const cta = /\b(guidance|let me know|apply|connect|process|openings|grateful)\b/i.test(lower) ? 1 : 0;

  let tone = 0;
  if (channel === 'email' ? Boolean(subject && subject.trim().length >= 8) : !/^subject:/im.test(text)) {
    tone = 1;
  }

  const overall = Number((personalization + relevance + skills + clarity + cta + tone).toFixed(1));
  const missingInfo = [];
  const suggestions = [];

  if (personalization < 2) missingInfo.push('Recipient name or company missing');
  if (!contact?.relevant_job_title || /verify|unknown/i.test(contact.relevant_job_title)) {
    missingInfo.push('No specific verified open job linked');
    suggestions.push('Ask politely for guidance rather than assuming an open vacancy');
  }
  if (channel === 'email' && !contact?.email_verified) {
    missingInfo.push('No verified email address on record');
    suggestions.push('Use LinkedIn DM or verify official email before sending');
  }
  if (channel === 'linkedin' && words > 125) {
    suggestions.push(`Trim LinkedIn message slightly (${words} words; target ~60–120 words)`);
  }
  if (channel === 'email' && !subject) {
    suggestions.push('Add a concise, role-specific email subject line');
  }
  if (suggestions.length === 0) {
    suggestions.push('Ready for manual review and send');
  }

  return {
    overall,
    personalization,
    relevance,
    skills,
    clarity,
    cta,
    tone,
    wordCount: words,
    missingInfo,
    suggestions,
  };
}

export function normalizeExistingContacts(db = getDatabase()) {
  const rows = db.prepare('SELECT * FROM linkedin_networking_contacts').all();
  let separatedCompanyPages = 0;

  for (const r of rows) {
    const url = r.linkedin_url || '';
    const isCompany = isCompanyLinkedInUrl(url) || /hiring \/ founding team/i.test(r.name || '');
    const entityType = isCompany ? 'Company Page' : 'Individual';
    let verStatus = r.verification_status || 'Unverified';

    if (isCompany) {
      verStatus = 'Verified company page';
      separatedCompanyPages++;
    } else if (/pilot excel/i.test(r.source || '') && !/live chrome/i.test(r.source || '')) {
      verStatus = r.category === 'AIMS Alumni' && /verified/i.test(r.aims_verification || '')
        ? 'Verified individual'
        : 'Profile needs review';
    } else if (isValidIndividualLinkedInUrl(url)) {
      verStatus = 'Verified individual';
    } else if (r.email_verified) {
      verStatus = 'Email verified';
    } else if (!VERIFICATION_STATUSES.includes(verStatus)) {
      verStatus = 'Unverified';
    }

    // Reclassify real managers/leads into Hiring Manager without inventing records
    let category = r.category;
    if (category !== 'Hiring Manager' && /\b(engineering manager|hiring manager|tech lead|technical lead|head of engineering)\b/i.test(r.designation || '')) {
      category = 'Hiring Manager';
    }

    // Extract verified email only if explicitly verified in recruiter_contacts
    let verifiedEmail = r.verified_email || '';
    let emailVerified = r.email_verified ? 1 : 0;
    if (!emailVerified && r.company) {
      const rc = db.prepare("SELECT email FROM recruiter_contacts WHERE lower(company) = lower(?) AND email != '' AND (lower(email_evidence) LIKE '%verified%' OR lower(email_evidence) LIKE '%public%') LIMIT 1").get(r.company);
      if (rc?.email) {
        verifiedEmail = rc.email;
        emailVerified = 1;
      }
    }

    // Normalize legacy outreach_status into the 9 Phase-32 statuses
    let outreachStatus = r.outreach_status || 'NEW';
    if (outreachStatus === 'Not Contacted') outreachStatus = 'NEW';
    else if (outreachStatus === 'Message Drafted' || outreachStatus === 'RESEARCHED') outreachStatus = 'DRAFT READY';
    else if (outreachStatus === 'Contacted') outreachStatus = 'CONTACTED';
    else if (!CONTACT_STATUSES.includes(outreachStatus)) outreachStatus = 'NEW';

    const scored = computeContactRelevanceScore({ ...r, category, verification_status: verStatus }, db);
    db.prepare(`
      UPDATE linkedin_networking_contacts SET
        entity_type = ?,
        category = ?,
        verification_status = ?,
        verified_email = ?,
        email_verified = ?,
        outreach_status = ?,
        relevance_score = ?,
        relevance_reasons = ?
      WHERE id = ?
    `).run(
      entityType,
      category,
      verStatus,
      verifiedEmail,
      emailVerified,
      outreachStatus,
      scored.relevance_score,
      scored.relevance_reasons,
      r.id,
    );
  }
  return { normalized: rows.length, separatedCompanyPages };
}

export function upsertHiringPost(db, post) {
  const now = new Date().toISOString();
  const key = canonicalKey(post.post_url || post.apply_url, post.company, post.job_title, post.hiring_author);
  const existing = db.prepare('SELECT id FROM linkedin_hiring_posts WHERE canonical_key = ?').get(key);
  if (existing) {
    db.prepare(`
      UPDATE linkedin_hiring_posts SET
        last_checked_at = ?,
        search_query = COALESCE(NULLIF(?, ''), search_query),
        verification_status = COALESCE(NULLIF(?, ''), verification_status),
        company_type = COALESCE(NULLIF(?, ''), company_type)
      WHERE id = ?
    `).run(now, post.search_query || '', post.verification_status || '', post.company_type || '', existing.id);
    return { id: existing.id, action: 'updated' };
  }
  const res = db.prepare(`
    INSERT INTO linkedin_hiring_posts (
      canonical_key, job_title, company, hiring_author, author_designation,
      author_url, location, experience_req, posted_date, post_url, apply_url,
      skills, eligibility, verification_status, company_type, relevance_score,
      search_query, notes, status, created_at, last_checked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    key,
    post.job_title || 'Software Role',
    post.company || 'Unknown Company',
    post.hiring_author || '',
    post.author_designation || '',
    post.author_url || '',
    post.location || 'Bengaluru',
    post.experience_req || 'Verify in post',
    post.posted_date || '',
    post.post_url || '',
    post.apply_url || '',
    post.skills || '',
    post.eligibility || '',
    post.verification_status || 'Partially Verified',
    post.company_type || 'Startup',
    Number(post.relevance_score || 70),
    post.search_query || '',
    post.notes || '',
    post.status || 'NEW',
    now,
    now,
  );
  return { id: Number(res.lastInsertRowid), action: 'inserted' };
}

export function upsertNetworkingContact(db, contact) {
  const now = new Date().toISOString();
  const key = canonicalKey(contact.linkedin_url, contact.category, contact.name, contact.company);
  const isCompany = isCompanyLinkedInUrl(contact.linkedin_url) || /hiring \/ founding team/i.test(contact.name || '');
  const entityType = contact.entity_type || (isCompany ? 'Company Page' : 'Individual');
  const verStatus = isCompany
    ? 'Verified company page'
    : (VERIFICATION_STATUSES.includes(contact.verification_status)
      ? contact.verification_status
      : (isValidIndividualLinkedInUrl(contact.linkedin_url) ? 'Verified individual' : 'Profile needs review'));

  const scored = computeContactRelevanceScore({ ...contact, verification_status: verStatus }, db);
  const existing = db.prepare('SELECT id FROM linkedin_networking_contacts WHERE canonical_key = ?').get(key);
  if (existing) {
    db.prepare(`
      UPDATE linkedin_networking_contacts SET
        last_checked_at = ?,
        entity_type = ?,
        designation = COALESCE(NULLIF(?, ''), designation),
        company = COALESCE(NULLIF(?, ''), company),
        verification_status = ?,
        relevance_score = ?,
        relevance_reasons = ?,
        company_type = COALESCE(NULLIF(?, ''), company_type),
        provider_source = COALESCE(NULLIF(?, ''), provider_source),
        search_query = COALESCE(NULLIF(?, ''), search_query)
      WHERE id = ?
    `).run(
      now,
      entityType,
      contact.designation || '',
      contact.company || '',
      verStatus,
      scored.relevance_score,
      scored.relevance_reasons,
      contact.company_type || '',
      contact.provider_source || '',
      contact.search_query || '',
      existing.id,
    );
    return { id: existing.id, action: 'updated' };
  }
  const normalizedStatus = CONTACT_STATUSES.includes(contact.outreach_status) ? contact.outreach_status : 'NEW';
  const res = db.prepare(`
    INSERT INTO linkedin_networking_contacts (
      canonical_key, category, entity_type, name, designation, company, linkedin_url,
      verified_email, email_verified, location, source, relevant_job_title, relevant_job_url,
      aims_verification, verification_status, outreach_status,
      relevance_score, relevance_reasons, company_type, provider_source,
      search_query, notes, created_at, last_checked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    key,
    contact.category || 'HR & Recruiter',
    entityType,
    contact.name || 'Unknown',
    contact.designation || '',
    contact.company || '',
    contact.linkedin_url || '',
    contact.verified_email || '',
    contact.email_verified ? 1 : 0,
    contact.location || 'Bengaluru',
    contact.source || 'CareerOS',
    contact.relevant_job_title || '',
    contact.relevant_job_url || '',
    contact.aims_verification || 'Unverified',
    verStatus,
    normalizedStatus,
    scored.relevance_score,
    scored.relevance_reasons,
    contact.company_type || 'Startup',
    contact.provider_source || contact.source || 'CareerOS',
    contact.search_query || '',
    contact.notes || '',
    now,
    now,
  );
  return { id: Number(res.lastInsertRowid), action: 'inserted' };
}

export async function importPilotExcelToCareerOs(db = getDatabase()) {
  if (!fs.existsSync(PILOT_XLSX)) {
    return { ok: false, imported: 0, message: 'Bengaluru_Networking_Pilot_2026.xlsx not found.' };
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(PILOT_XLSX);
  let newPosts = 0;
  let newContacts = 0;

  for (const r of readSheetRows(wb.getWorksheet('Hiring Posts'))) {
    const notes = r['Notes'] || '';
    const isSkipped = /skipped|6-10\+/i.test(r['Status'] || '');
    const res = upsertHiringPost(db, {
      job_title: r['Job title'],
      company: r['Company'],
      hiring_author: r['Name'],
      author_designation: r['Designation'],
      location: /bangalore|bengaluru/i.test(notes) ? 'Bengaluru' : 'Bengaluru / India',
      experience_req: isSkipped ? '6–10+ years' : 'Fresher / 0–2 years',
      posted_date: r['Date found'] || 'Recent (Last 30d)',
      post_url: r['Job link / LinkedIn URL'],
      apply_url: r['Job link / LinkedIn URL'],
      skills: notes,
      eligibility: r['Relevance'],
      verification_status: 'Profile needs review',
      company_type: /Accenture|HCLTech|American Express|State Street|NetApp|UST|DXC/i.test(r['Company'] || '') ? 'Established' : 'Startup',
      search_query: 'Pilot Excel Import',
      notes,
      status: r['Status'] || 'NEW',
    });
    if (res.action === 'inserted') newPosts++;
  }

  for (const r of readSheetRows(wb.getWorksheet('HR & Recruiters'))) {
    const res = upsertNetworkingContact(db, {
      category: 'HR & Recruiter',
      name: r['Name'],
      designation: r['Designation'],
      company: r['Company'],
      linkedin_url: r['Job link / LinkedIn URL'],
      location: 'Bengaluru',
      source: 'Pilot Excel',
      provider_source: 'Pilot Excel',
      relevant_job_title: r['Job title'],
      verification_status: 'Profile needs review',
      company_type: 'Established',
      search_query: 'Pilot Excel Import',
      notes: r['Notes'],
    });
    if (res.action === 'inserted') newContacts++;
  }

  for (const r of readSheetRows(wb.getWorksheet('AIMS Alumni'))) {
    const isUnverified = /unverified/i.test(`${r['Contact category'] || ''} ${r['Notes'] || ''}`);
    const res = upsertNetworkingContact(db, {
      category: 'AIMS Alumni',
      name: r['Name'],
      designation: r['Designation'],
      company: r['Company'],
      linkedin_url: r['Job link / LinkedIn URL'],
      location: 'Bengaluru',
      source: 'Pilot Excel',
      provider_source: 'Pilot Excel',
      relevant_job_title: r['Job title'],
      aims_verification: isUnverified ? 'Unverified (snippet only)' : 'Verified (AIMS Institutes)',
      verification_status: isUnverified ? 'Unverified' : 'Verified individual',
      company_type: 'Startup',
      search_query: 'Pilot Excel Import',
      notes: r['Notes'],
    });
    if (res.action === 'inserted') newContacts++;
  }

  for (const r of readSheetRows(wb.getWorksheet('Potential Referral Contacts'))) {
    const res = upsertNetworkingContact(db, {
      category: 'Potential Referrer',
      name: r['Name'],
      designation: r['Designation'],
      company: r['Company'],
      linkedin_url: r['Job link / LinkedIn URL'],
      location: 'Bengaluru',
      source: 'Pilot Excel',
      provider_source: 'Pilot Excel',
      relevant_job_title: r['Job title'],
      verification_status: 'Profile needs review',
      company_type: 'Established',
      search_query: 'Pilot Excel Import',
      notes: r['Notes'],
    });
    if (res.action === 'inserted') newContacts++;
  }

  normalizeExistingContacts(db);
  return { ok: true, newPosts, newContacts };
}

function pickRelevantContext(vacancyText = '', companyText = '') {
  const hay = `${vacancyText} ${companyText}`.toLowerCase();
  if (/\b(ai|ml|genai|llm|python|data|analytics|computer vision)\b/i.test(hay)) {
    return {
      skills: 'Python, AI/ML, GenAI fundamentals, MySQL and REST APIs',
      project: 'NEARVIA and Python AI/ML projects',
      focus: 'Python, AI/ML or Software Engineer',
    };
  }
  return {
    skills: 'Java, Core Java, Spring Boot, Hibernate/JPA, MySQL, React.js and REST APIs',
    project: 'NEARVIA and an Employee Leave Management System',
    focus: 'Java or Full Stack Software Development',
  };
}

export function defaultMessageTypeForContact(contact, post) {
  if (post && !contact) return 'Hiring post author';
  const cat = contact?.category || '';
  if (cat === 'AIMS Alumni') return 'Alumni';
  if (cat === 'Potential Referrer') return 'Potential employee referrer';
  if (cat === 'Hiring Manager') return 'Hiring Manager';
  if (cat === 'Startup Founder') return 'Startup Founder';
  return 'HR / Recruiter';
}

export function buildOutreachContent({
  contact = null,
  post = null,
  channel = 'linkedin',
  messageType = null,
  includeResumeAttachment = false,
}) {
  const resolvedType = messageType || defaultMessageTypeForContact(contact, post);
  const recipientName = contact?.name || post?.hiring_author || 'there';
  const firstName = recipientName === 'there' ? 'there' : (recipientName.split(/\s+/)[0] || 'there');
  const designation = contact?.designation || post?.author_designation || '';
  const company = contact?.company || post?.company || 'your company';
  const rawVacancy = post?.job_title || contact?.relevant_job_title || '';
  const cleanVacancy = rawVacancy.replace(/\s*\(verify[^)]*\)/gi, '').trim();
  const hasVerifiedVacancy = Boolean(cleanVacancy && !/verify|not confirmed|unknown/i.test(cleanVacancy));
  const isVerifiedAlumni = contact?.category === 'AIMS Alumni' && contact?.verification_status === 'Verified individual';
  const ctx = pickRelevantContext(cleanVacancy, company);

  let subject = '';
  let body = '';

  if (channel === 'email') {
    const roleLabel = hasVerifiedVacancy ? cleanVacancy : 'Fresher Java / Full Stack Software Development';
    subject = `Application Inquiry: ${roleLabel} at ${company} – ${PROFILE.name} (MCA, Bengaluru)`;
    const attachmentSentence = includeResumeAttachment ? " I've attached my resume for your consideration." : '';

    body = `Dear ${firstName},

I hope you're doing well.

I'm an ${PROFILE.education}, with a ${PROFILE.internship}. My technical skills include ${ctx.skills}.

I have also developed projects such as ${ctx.project}, where I gained practical experience in full-stack application development.

I'm currently exploring fresher and early-career software development opportunities at ${company}, particularly roles suitable for ${ctx.focus} candidates in Bengaluru.${hasVerifiedVacancy ? ` I noticed the opening related to ${cleanVacancy} and would love to be considered.` : ''} If there are any relevant openings, I would be grateful if you could guide me on the application process or direct me to the appropriate recruitment contact.${attachmentSentence}

LinkedIn: ${PROFILE.linkedin}
GitHub: ${PROFILE.github}

Thank you for your time and consideration.

Kind regards,
${PROFILE.name}`;
    return { recipientName, firstName, designation, company, vacancy: cleanVacancy || ctx.focus, messageType: resolvedType, subject, body };
  }

  // LinkedIn Message: 60–120 words, no email subject, no fake praise, no assumed referral
  switch (resolvedType) {
    case 'Hiring post author':
      body = `Hi ${firstName},\n\nI came across your post regarding ${cleanVacancy || 'software engineering openings'} at ${company} in Bengaluru.\n\nI'm an ${PROFILE.education}, and have completed a ${PROFILE.internship}. I've worked with ${ctx.skills}, and built projects including ${ctx.project}.\n\nI'm looking for fresher or entry-level opportunities (0–2 years) in Bengaluru. Could you please share whether freshers are eligible or guide me on the application process?\n\nLinkedIn: ${PROFILE.linkedin}\nGitHub: ${PROFILE.github}\nThank you for your time.`;
      break;
    case 'Alumni':
      body = isVerifiedAlumni
        ? `Hi ${firstName},\n\nI'm also an MCA graduate from AIMS Institute, Bengaluru, and came across your profile while exploring ${ctx.focus} roles at ${company}.\n\nI completed a ${PROFILE.internship} and built projects including ${ctx.project} using ${ctx.skills}.\n\nIf you have a brief moment, I'd really appreciate your career guidance or advice on navigating fresher software roles in Bengaluru.\n\nLinkedIn: ${PROFILE.linkedin}\nGitHub: ${PROFILE.github}\nThank you!`
        : `Hi ${firstName},\n\nI'm an ${PROFILE.education} with a ${PROFILE.internship}, exploring fresher ${ctx.focus} opportunities at ${company} in Bengaluru.\n\nI've worked with ${ctx.skills} and built ${ctx.project}. I'd appreciate connecting and learning from your engineering experience.\n\nLinkedIn: ${PROFILE.linkedin}\nThank you!`;
      break;
    case 'Potential employee referrer':
      body = `Hi ${firstName},\n\nI came across your profile as ${designation || 'an engineer'} at ${company} while exploring ${ctx.focus} roles in Bengaluru.\n\nI'm an ${PROFILE.education}, with a ${PROFILE.internship} and hands-on experience in ${ctx.skills} (${ctx.project}).\n\nIf you see a suitable fresher opening${hasVerifiedVacancy ? ` such as ${cleanVacancy}` : ''} that aligns with my background, I'd be grateful for any guidance on the application process.\n\nGitHub: ${PROFILE.github}\nThank you for your time.`;
      break;
    case 'Hiring Manager':
      body = `Hi ${firstName},\n\nI noticed your engineering leadership role at ${company} in Bengaluru.\n\nI'm an ${PROFILE.education} and completed a ${PROFILE.internship}. My work focuses on ${ctx.skills}, including building ${ctx.project}.\n\nI'm exploring entry-level ${ctx.focus} roles in Bengaluru and would appreciate knowing if your team considers fresher candidates or where I should apply.\n\nGitHub: ${PROFILE.github}\nThank you for your time.`;
      break;
    case 'Startup Founder':
      body = `Hi ${firstName},\n\nI came across ${company} while researching Bengaluru engineering teams.\n\nI'm an ${PROFILE.education} (${PROFILE.internship}) working with ${ctx.skills}, and built ${ctx.project}. I'm looking for a fresher or 0–2 year developer role where I can contribute quickly.\n\nIf ${company} has relevant junior engineering openings, I'd appreciate your guidance on how to apply.\n\nGitHub: ${PROFILE.github}\nThank you.`;
      break;
    case 'Follow-up':
      body = `Hi ${firstName},\n\nHope you're doing well. I wanted to follow up politely on my earlier message regarding fresher ${hasVerifiedVacancy ? cleanVacancy : ctx.focus} opportunities at ${company} in Bengaluru.\n\nI remain very interested in contributing with my ${ctx.skills} background. Completely understand if your schedule is busy — thank you for your time!`;
      break;
    case 'Thank-you':
      body = `Hi ${firstName},\n\nThank you very much for your time and guidance regarding ${hasVerifiedVacancy ? cleanVacancy : 'opportunities'} at ${company}. I truly appreciate your help and will keep you updated on my progress.\n\nBest regards,\n${PROFILE.name}`;
      break;
    case 'HR / Recruiter':
    default:
      body = `Hi ${firstName},\n\nI came across your profile${designation ? ` (${designation})` : ''} while exploring early-career technology opportunities at ${company}.\n\nI'm an ${PROFILE.education}, and have completed a ${PROFILE.internship}. I've worked with ${ctx.skills}, and built projects including ${ctx.project}.\n\nI'm currently looking for fresher or entry-level opportunities in Bengaluru. If there are any suitable openings, I'd really appreciate your guidance on how I could apply.\n\nLinkedIn: ${PROFILE.linkedin}\nGitHub: ${PROFILE.github}\nThank you for your time.`;
      break;
  }

  return { recipientName, firstName, designation, company, vacancy: cleanVacancy || ctx.focus, messageType: resolvedType, subject, body };
}

export function suggestImprovedDraft(db = getDatabase(), draftId) {
  const draft = db.prepare('SELECT * FROM linkedin_outreach_drafts WHERE id = ?').get(Number(draftId));
  if (!draft) throw new Error('Draft not found.');
  const contact = draft.contact_id ? db.prepare('SELECT * FROM linkedin_networking_contacts WHERE id = ?').get(draft.contact_id) : null;
  const post = draft.post_id ? db.prepare('SELECT * FROM linkedin_hiring_posts WHERE id = ?').get(draft.post_id) : null;
  const suggested = buildOutreachContent({
    contact: contact || {
      name: draft.recipient_name,
      designation: draft.recipient_designation,
      company: draft.recipient_company,
      relevant_job_title: draft.relevant_vacancy,
    },
    post,
    channel: draft.channel,
    messageType: draft.message_type,
    includeResumeAttachment: Boolean(draft.include_resume_attachment),
  });
  const quality = scoreOutreachDraft({ body: suggested.body, subject: suggested.subject, channel: draft.channel, contact });
  return { existing: draft, suggested: { ...suggested, quality } };
}

export function generateOutreachDraft(db = getDatabase(), {
  contactId = null,
  postId = null,
  channel = 'linkedin',
  messageType = null,
  includeResumeAttachment = false,
}) {
  const contact = contactId ? db.prepare('SELECT * FROM linkedin_networking_contacts WHERE id = ?').get(Number(contactId)) : null;
  const post = postId ? db.prepare('SELECT * FROM linkedin_hiring_posts WHERE id = ?').get(Number(postId)) : null;
  const built = buildOutreachContent({ contact, post, channel, messageType, includeResumeAttachment });
  const quality = scoreOutreachDraft({ body: built.body, subject: built.subject, channel, contact });
  const linkedinUrl = contact?.linkedin_url || post?.author_url || post?.post_url || '';

  const key = canonicalKey('', channel, built.recipientName, built.company, built.messageType);
  const now = new Date().toISOString();
  const existing = db.prepare('SELECT id FROM linkedin_outreach_drafts WHERE canonical_key = ?').get(key);
  let draftId;
  if (existing) {
    db.prepare(`
      UPDATE linkedin_outreach_drafts SET
        contact_id = COALESCE(?, contact_id),
        post_id = COALESCE(?, post_id),
        body = ?,
        subject = ?,
        quality_score = ?,
        quality_breakdown_json = ?,
        include_resume_attachment = ?,
        updated_at = ?
      WHERE id = ?
    `).run(
      contact?.id ?? null,
      post?.id ?? null,
      built.body,
      built.subject,
      quality.overall,
      JSON.stringify(quality),
      includeResumeAttachment ? 1 : 0,
      now,
      existing.id,
    );
    draftId = existing.id;
  } else {
    const ins = db.prepare(`
      INSERT INTO linkedin_outreach_drafts (
        canonical_key, contact_id, post_id, channel, message_type,
        recipient_name, recipient_designation, recipient_company,
        recipient_email, email_verified, linkedin_url, relevant_vacancy,
        subject, body, quality_score, quality_breakdown_json, include_resume_attachment,
        status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Draft', ?, ?)
    `).run(
      key,
      contact?.id ?? null,
      post?.id ?? null,
      channel,
      built.messageType,
      built.recipientName,
      built.designation,
      built.company,
      contact?.verified_email || '',
      contact?.email_verified ? 1 : 0,
      linkedinUrl,
      built.vacancy,
      built.subject,
      built.body,
      quality.overall,
      JSON.stringify(quality),
      includeResumeAttachment ? 1 : 0,
      now,
      now,
    );
    draftId = Number(ins.lastInsertRowid);
  }

  if (contact?.id && contact.outreach_status === 'NEW') {
    db.prepare("UPDATE linkedin_networking_contacts SET outreach_status = 'DRAFT READY', last_checked_at = ? WHERE id = ?")
      .run(now, contact.id);
  }

  const saved = db.prepare('SELECT * FROM linkedin_outreach_drafts WHERE id = ?').get(draftId);
  return { ...saved, quality };
}

export async function runBengaluruResearch(db = getDatabase(), {
  company = '',
  role = '',
  fresherOnly = true,
} = {}) {
  const startedAt = new Date().toISOString();
  const queryLabel = [company, role, 'Bengaluru'].filter(Boolean).join(' ').trim();
  const providers = [];
  const errors = [];
  let resultsFound = 0;
  let newRecords = 0;
  let updatedRecords = 0;
  let duplicatesSkipped = 0;

  // 1. CareerOS SQLite Bengaluru Fresher Jobs -> Hiring Posts
  try {
    const vaultJobs = db.prepare(`
      SELECT j.*, e.score, e.fresher_eligible
      FROM jobs j
      LEFT JOIN job_evaluations e ON e.job_id = j.id
      WHERE (lower(COALESCE(j.location,'')) LIKE '%bengaluru%' OR lower(COALESCE(j.location,'')) LIKE '%bangalore%')
        AND (e.fresher_eligible = 1 OR COALESCE(j.experience_min, 0) <= 2)
      ORDER BY COALESCE(e.score, 50) DESC LIMIT 40
    `).all();
    let pNew = 0;
    for (const j of vaultJobs) {
      if (company && !j.company.toLowerCase().includes(company.toLowerCase())) continue;
      if (role && !j.title.toLowerCase().includes(role.toLowerCase())) continue;
      const r = upsertHiringPost(db, {
        job_title: j.title,
        company: j.company,
        hiring_author: `${j.company} Talent Team`,
        location: j.location || 'Bengaluru',
        experience_req: j.experience_max != null ? `${j.experience_min ?? 0}–${j.experience_max} yrs` : 'Fresher / 0–2 yrs',
        posted_date: (j.posted_at || j.created_at || '').slice(0, 10),
        post_url: j.url,
        apply_url: j.url,
        skills: j.required_skills || '',
        eligibility: j.fresher_eligible ? 'Fresher Eligible' : 'Verify JD',
        verification_status: 'Verified',
        company_type: j.company_size === 'MNC / Enterprise' ? 'Established' : 'Startup',
        relevance_score: Math.round(j.score || 75),
        search_query: queryLabel,
      });
      resultsFound++;
      if (r.action === 'inserted') { newRecords++; pNew++; } else { updatedRecords++; duplicatesSkipped++; }
    }
    providers.push({ name: 'CareerOS Career Vault (SQLite)', status: 'ok', found: vaultJobs.length, added: pNew });
  } catch (err) {
    errors.push(`CareerOS Vault error: ${err.message}`);
    providers.push({ name: 'CareerOS Career Vault (SQLite)', status: 'error', error: err.message });
  }

  // 2. Bangalore Startup Map verified dataset
  if (fs.existsSync(BSM_JSON)) {
    try {
      const bsm = JSON.parse(fs.readFileSync(BSM_JSON, 'utf8'));
      let bNew = 0;
      for (const j of (bsm.jobs || []).slice(0, 30)) {
        if (company && !j.companyName.toLowerCase().includes(company.toLowerCase())) continue;
        if (role && !j.title.toLowerCase().includes(role.toLowerCase())) continue;
        if (fresherOnly && j.expMin != null && j.expMin > 2) continue;

        const rPost = upsertHiringPost(db, {
          job_title: j.title,
          company: j.companyName,
          hiring_author: `${j.companyName} Engineering / Hiring`,
          location: j.location || 'Bengaluru',
          experience_req: j.experienceText || '0–2 yrs',
          posted_date: j.postedOnAts || j.postedText || 'Recent',
          post_url: j.applyUrl,
          apply_url: j.applyUrl,
          skills: (j.score?.matchedSkills || []).join(', '),
          eligibility: j.score?.mcaEligible || 'Verify JD',
          verification_status: 'Verified',
          company_type: 'Startup',
          relevance_score: j.score?.totalScore || 75,
          search_query: queryLabel,
        });
        resultsFound++;
        if (rPost.action === 'inserted') { newRecords++; bNew++; } else { updatedRecords++; duplicatesSkipped++; }
      }

      for (const c of (bsm.companies || []).filter((x) => x.matchingRoleCount > 0).slice(0, 20)) {
        if (company && !c.name.toLowerCase().includes(company.toLowerCase())) continue;
        const rContact = upsertNetworkingContact(db, {
          category: 'Startup Founder',
          entity_type: 'Company Page',
          name: `${c.name} Hiring / Founding Team`,
          designation: `${c.sector || 'Tech'} Startup (${c.teamSize || 'Bengaluru'})`,
          company: c.name,
          linkedin_url: c.linkedin || c.website || c.bsmUrl,
          location: c.area || 'Bengaluru',
          source: 'Bangalore Startup Map',
          provider_source: 'Bangalore Startup Map',
          relevant_job_title: `${c.matchingRoleCount} fresher/entry tech role(s)`,
          relevant_job_url: c.website || c.bsmUrl,
          verification_status: 'Verified company page',
          company_type: 'Startup',
          search_query: queryLabel,
          notes: `Official website: ${c.website || 'N/A'} | Funding: ${c.funding || 'N/A'}`,
        });
        resultsFound++;
        if (rContact.action === 'inserted') { newRecords++; bNew++; } else { updatedRecords++; duplicatesSkipped++; }
      }
      providers.push({ name: 'Bangalore Startup Map Dataset', status: 'ok', added: bNew });
    } catch (err) {
      errors.push(`Bangalore Startup Map error: ${err.message}`);
      providers.push({ name: 'Bangalore Startup Map Dataset', status: 'error', error: err.message });
    }
  }

  // 3. CareerOS Public ATS Recruiter Contacts -> HR & Hiring Managers
  try {
    const atsContacts = db.prepare('SELECT * FROM recruiter_contacts WHERE archived = 0 LIMIT 40').all();
    let rNew = 0;
    for (const rc of atsContacts) {
      const roleStr = (rc.role_title || '').toLowerCase();
      const cat = /manager|lead|head|director|vp/i.test(roleStr) ? 'Hiring Manager' : 'HR & Recruiter';
      const r = upsertNetworkingContact(db, {
        category: cat,
        name: rc.recruiter_name || `${rc.company} Hiring Contact`,
        designation: rc.role_title || 'Talent Acquisition / Hiring',
        company: rc.company,
        linkedin_url: rc.linkedin_url || rc.profile_url || rc.source_url || '',
        verified_email: rc.email_verified ? (rc.email || '') : '',
        email_verified: rc.email_verified ? 1 : 0,
        location: rc.location || 'Bengaluru',
        source: rc.source || 'CareerOS Public ATS',
        provider_source: 'CareerOS Public ATS',
        relevant_job_title: rc.notes || '',
        verification_status: rc.email_verified ? 'Email verified' : 'Profile needs review',
        company_type: 'Established',
        search_query: queryLabel,
        notes: rc.notes || '',
      });
      resultsFound++;
      if (r.action === 'inserted') { newRecords++; rNew++; } else { updatedRecords++; duplicatesSkipped++; }
    }
    providers.push({ name: 'CareerOS Public ATS Contacts', status: 'ok', found: atsContacts.length, added: rNew });
  } catch (err) {
    errors.push(`ATS Contacts error: ${err.message}`);
    providers.push({ name: 'CareerOS Public ATS Contacts', status: 'error', error: err.message });
  }

  normalizeExistingContacts(db);
  providers.push({ name: 'Clay Public Contact Research', status: 'not_configured', reason: 'Clay MCP / API key not installed in Antigravity' });
  providers.push({ name: 'LinkedIn Automated Scraping/Messaging', status: 'disabled_by_policy', reason: 'Disabled for account safety; open individual profile URLs manually' });

  const needDrafts = db.prepare("SELECT * FROM linkedin_networking_contacts WHERE outreach_status = 'NEW' LIMIT 15").all();
  let draftsGenerated = 0;
  for (const c of needDrafts) {
    generateOutreachDraft(db, { contactId: c.id, channel: 'linkedin' });
    if (c.email_verified && c.verified_email) {
      generateOutreachDraft(db, { contactId: c.id, channel: 'email' });
    }
    draftsGenerated++;
  }

  const completedAt = new Date().toISOString();
  const status = errors.length === 0 ? 'completed' : 'partial';
  const insRun = db.prepare(`
    INSERT INTO linkedin_research_runs (
      category, search_query, results_found, new_records, updated_records,
      duplicates_skipped, errors_json, status, agent_mode, started_at, completed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'bengaluru_research',
    queryLabel,
    resultsFound,
    newRecords,
    updatedRecords,
    duplicatesSkipped,
    JSON.stringify(errors),
    status,
    'permitted_providers',
    startedAt,
    completedAt,
  );

  return {
    ok: true,
    status,
    run: db.prepare('SELECT * FROM linkedin_research_runs WHERE id = ?').get(Number(insRun.lastInsertRowid)),
    providers,
    resultsFound,
    newRecords,
    updatedRecords,
    duplicatesSkipped,
    draftsGenerated,
    errors,
    overview: getLinkedInNetworkingOverview(db),
  };
}

export function getLinkedInNetworkingOverview(db = getDatabase()) {
  const hiringPosts = db.prepare('SELECT * FROM linkedin_hiring_posts ORDER BY relevance_score DESC, id DESC').all();
  const allContacts = db.prepare('SELECT * FROM linkedin_networking_contacts ORDER BY relevance_score DESC, id DESC').all();
  const allDrafts = db.prepare('SELECT * FROM linkedin_outreach_drafts ORDER BY updated_at DESC, id DESC').all().map((d) => {
    const linkedContact = d.contact_id ? allContacts.find((c) => c.id === d.contact_id) : null;
    const contactCategory = linkedContact?.category || 'HR & Recruiter';
    const quality = d.quality_breakdown_json && d.quality_breakdown_json !== '{}'
      ? JSON.parse(d.quality_breakdown_json)
      : scoreOutreachDraft({ body: d.body, subject: d.subject, channel: d.channel, contact: linkedContact });
    return { ...d, contact_category: contactCategory, quality };
  });
  const researchRuns = db.prepare('SELECT * FROM linkedin_research_runs ORDER BY id DESC LIMIT 25').all();

  const hrContacts = allContacts.filter((c) => c.category === 'HR & Recruiter');
  const aimsAlumni = allContacts.filter((c) => c.category === 'AIMS Alumni');
  const referrers = allContacts.filter((c) => c.category === 'Potential Referrer');
  const hiringManagers = allContacts.filter((c) => c.category === 'Hiring Manager');
  const startupFounders = allContacts.filter((c) => c.category === 'Startup Founder');
  const followUps = allContacts.filter((c) => ['CONTACTED', 'FOLLOW_UP_DUE', 'REPLIED'].includes(c.outreach_status));

  const verifiedIndividuals = allContacts.filter((c) => c.entity_type === 'Individual' && ['Verified individual', 'Email verified'].includes(c.verification_status)).length;
  const companyPagesSeparated = allContacts.filter((c) => c.entity_type === 'Company Page').length;
  const verifiedEmails = allContacts.filter((c) => c.email_verified && c.verified_email).length;
  const linkedinOnly = allContacts.filter((c) => isValidIndividualLinkedInUrl(c.linkedin_url) && !(c.email_verified && c.verified_email)).length;
  const emailOnly = allContacts.filter((c) => !isValidIndividualLinkedInUrl(c.linkedin_url) && (c.email_verified && c.verified_email)).length;
  const bothChannels = allContacts.filter((c) => isValidIndividualLinkedInUrl(c.linkedin_url) && (c.email_verified && c.verified_email)).length;

  const today = new Date().toISOString().slice(0, 10);
  const followUpsDueCount = allContacts.filter((c) => c.follow_up_date && c.follow_up_date <= today && c.outreach_status === 'CONTACTED').length;

  return {
    candidateProfile: PROFILE,
    posts: hiringPosts,
    hiringPosts,
    hrContacts,
    aimsAlumni,
    referrers,
    hiringManagers,
    startupFounders,
    contacts: allContacts,
    allContacts,
    followUps,
    drafts: allDrafts,
    researchRuns: researchRuns.map((r) => ({ ...r, errors: JSON.parse(r.errors_json || '[]') })),
    counts: {
      hiringPosts: hiringPosts.length,
      hrContacts: hrContacts.length,
      aimsAlumni: aimsAlumni.length,
      referrers: referrers.length,
      hiringManagers: hiringManagers.length,
      startupFounders: startupFounders.length,
      totalContacts: allContacts.length,
      allContacts: allContacts.length,
      verifiedIndividuals,
      companyPagesSeparated,
      verifiedEmails,
      linkedinOnly,
      emailOnly,
      bothChannels,
      draftsReady: allContacts.filter((c) => c.outreach_status === 'DRAFT READY').length,
      messagesSent: allContacts.filter((c) => ['CONTACTED', 'REPLIED', 'INTERESTED', 'REFERRAL RECEIVED', 'INTERVIEW'].includes(c.outreach_status)).length,
      repliesReceived: allContacts.filter((c) => ['REPLIED', 'INTERESTED', 'REFERRAL RECEIVED', 'INTERVIEW'].includes(c.outreach_status)).length,
      referralsReceived: allContacts.filter((c) => c.outreach_status === 'REFERRAL RECEIVED').length,
      followUpsDue: followUpsDueCount,
      followUps: followUps.length,
      drafts: allDrafts.length,
      linkedinDrafts: allDrafts.filter((d) => d.channel === 'linkedin').length,
      emailDrafts: allDrafts.filter((d) => d.channel === 'email').length,
      linkedinSent: allContacts.filter((c) => c.channel_used === 'linkedin').length,
      emailSent: allContacts.filter((c) => c.channel_used === 'email').length,
      researchRuns: researchRuns.length,
    },
  };
}
