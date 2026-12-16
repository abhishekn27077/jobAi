import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import {
  getProfile,
  upsertAlumni,
  upsertApplication,
  upsertContact,
  upsertHiringPost,
  upsertJob,
  upsertMessage,
  upsertReferral,
} from './db.js';
import { matchJobToProfile } from './matcher.js';

const PARENT_DIGESTS_DIR = path.resolve(process.cwd(), '..', 'output', 'digests');
export const DEFAULT_PILOT_XLSX = path.join(PARENT_DIGESTS_DIR, 'Bengaluru_Networking_Pilot_2026.xlsx');
export const DEFAULT_MATCHES_XLSX = path.join(PARENT_DIGESTS_DIR, 'Bengaluru_Fresher_Job_Matches_2026.xlsx');

function cellStr(cellValue) {
  if (cellValue == null) return '';
  if (typeof cellValue === 'object') {
    if (cellValue.hyperlink) return String(cellValue.hyperlink);
    if (cellValue.text) return String(cellValue.text);
    if (Array.isArray(cellValue.richText)) return cellValue.richText.map((r) => r.text).join('');
  }
  return String(cellValue).trim();
}

function sheetToRows(sheet) {
  if (!sheet || sheet.rowCount < 2) return [];
  const headers = [];
  sheet.getRow(1).eachCell((cell, col) => {
    headers[col] = cellStr(cell.value);
  });
  const rows = [];
  for (let r = 2; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const obj = {};
    let hasValue = false;
    headers.forEach((h, col) => {
      if (!h) return;
      const val = cellStr(row.getCell(col).value);
      if (val) hasValue = true;
      obj[h] = val;
    });
    if (hasValue) rows.push(obj);
  }
  return rows;
}

export async function importPilotWorkbooks(db) {
  const profile = getProfile(db);
  const stats = {
    hiringPostsImported: 0,
    jobsImported: 0,
    contactsImported: 0,
    alumniImported: 0,
    referralsImported: 0,
    messagesImported: 0,
    applicationsImported: 0,
    sourcesRead: [],
  };

  if (fs.existsSync(DEFAULT_PILOT_XLSX)) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(DEFAULT_PILOT_XLSX);
    stats.sourcesRead.push(DEFAULT_PILOT_XLSX);

    // 1. Hiring Posts -> hiring_posts + jobs
    for (const r of sheetToRows(wb.getWorksheet('Hiring Posts'))) {
      const notes = r['Notes'] || '';
      const isSkipped = /skipped|6-10\+/i.test(r['Status'] || '');
      const isUnverified = /verify/i.test(r['Status'] || '') || /third-party/i.test(notes);
      const verification = isUnverified ? 'Partially Verified' : 'Verified';
      const exp = isSkipped ? '6–10+ years' : (/fresher|0–2|0–4|early career/i.test(r['Relevance'] || '') ? 'Fresher / 0–2 years' : 'Verify JD');

      const postRes = upsertHiringPost(db, {
        company: r['Company'],
        job_title: r['Job title'],
        author_name: r['Name'],
        author_designation: r['Designation'],
        post_date: r['Date found'] || 'Recent (Last 30d)',
        required_skills: notes,
        experience_req: exp,
        location: /bangalore|bengaluru/i.test(notes) ? 'Bengaluru' : 'Bengaluru / India',
        application_contact: r['Job link / LinkedIn URL'],
        source_url: r['Job link / LinkedIn URL'],
        relevance: r['Relevance'],
        verification_status: verification,
        status: r['Status'] || 'New',
        notes,
      });
      if (postRes.inserted) stats.hiringPostsImported++;

      const job = {
        title: r['Job title'],
        company: r['Company'],
        location: /bangalore|bengaluru/i.test(notes) ? 'Bengaluru' : 'Bengaluru / India',
        experience_req: exp,
        required_skills: notes,
        apply_url: r['Job link / LinkedIn URL'],
        source_url: r['Job link / LinkedIn URL'],
        source_type: 'LinkedIn Post',
        posted_date: r['Date found'] || 'Recent (Last 30d)',
        verification_status: verification,
        status: isSkipped ? 'Rejected' : 'New',
        notes,
      };
      const scored = matchJobToProfile(job, profile);
      job.match_score = scored.match_score;
      job.eligibility_assessment = scored.eligibility_assessment;
      const jobRes = upsertJob(db, job);
      if (jobRes.inserted) stats.jobsImported++;
    }

    // 2. HR & Recruiters -> contacts
    for (const r of sheetToRows(wb.getWorksheet('HR & Recruiters'))) {
      const res = upsertContact(db, {
        name: r['Name'],
        company: r['Company'],
        designation: r['Designation'],
        category: 'HR & Recruiter',
        source_url: r['Job link / LinkedIn URL'],
        relevant_post_or_job: r['Job title'],
        relevance_reason: r['Relevance'],
        verification_status: 'Verified',
        status: r['Status'] === 'Message Drafted' ? 'Message Drafted' : 'New',
        notes: r['Notes'],
      });
      if (res.inserted) stats.contactsImported++;
    }

    // 3. AIMS Alumni -> alumni
    for (const r of sheetToRows(wb.getWorksheet('AIMS Alumni'))) {
      const rawCat = r['Contact category'] || '';
      const isUnverified = /unverified/i.test(`${rawCat} ${r['Notes'] || ''}`);
      const res = upsertAlumni(db, {
        name: r['Name'],
        company: r['Company'],
        designation: r['Designation'],
        aims_education_verified: isUnverified ? 'Unverified' : 'Verified (AIMS Institutes)',
        source_url: r['Job link / LinkedIn URL'],
        relevance_reason: r['Relevance'],
        verification_status: isUnverified ? 'Unverified' : 'Verified',
        status: r['Status'] === 'Message Drafted' ? 'Message Drafted' : 'New',
        notes: r['Notes'],
      });
      if (res.inserted) stats.alumniImported++;
    }

    // 4. Potential Referral Contacts -> referrals
    for (const r of sheetToRows(wb.getWorksheet('Potential Referral Contacts'))) {
      const res = upsertReferral(db, {
        name: r['Name'],
        company: r['Company'],
        designation: r['Designation'],
        source_url: r['Job link / LinkedIn URL'],
        relevant_vacancy: r['Job title'],
        relevance_reason: r['Relevance'],
        verification_status: 'Verified',
        label: 'Potential Referral Contact',
        status: r['Status'] === 'Message Drafted' ? 'Message Drafted' : 'New',
        notes: r['Notes'],
      });
      if (res.inserted) stats.referralsImported++;
    }

    // 5. Job Applications -> applications
    for (const r of sheetToRows(wb.getWorksheet('Job Applications'))) {
      const res = upsertApplication(db, {
        company: r['Company'],
        job_title: r['Job title'],
        location: 'Bengaluru',
        source_url: r['Job link / LinkedIn URL'],
        match_score: 75,
        status: 'Shortlisted',
        notes: r['Notes'],
      });
      if (res.inserted) stats.applicationsImported++;
    }

    // 6. LinkedIn Messages & Emails -> messages
    for (const r of sheetToRows(wb.getWorksheet('LinkedIn Messages & Emails'))) {
      const channelLabel = r['Channel / Draft #'] || '';
      const isEmail = /email/i.test(channelLabel);
      const emailRaw = r['Verified Email Address'] || '';
      const emailVerified = Boolean(emailRaw && !/not publicly verified/i.test(emailRaw) && /@/.test(emailRaw));
      const msgType = isEmail
        ? 'Referral request'
        : (/alumni/i.test(r['Contact category'] || '')
          ? 'Alumni connection'
          : (/referrer/i.test(r['Contact category'] || '') ? 'Referral request' : 'HR job enquiry'));
      const res = upsertMessage(db, {
        channel: isEmail ? 'email' : 'linkedin',
        message_type: msgType,
        recipient_name: r['Name'] || 'Contact',
        recipient_company: r['Company'] || '',
        recipient_email: emailVerified ? emailRaw : '',
        email_verified: emailVerified,
        source_url: r['LinkedIn URL'] || '',
        subject: r['Email Subject Line'] || '',
        body: r['Drafted Message / Email Body'] || '',
        status: 'Draft',
      });
      if (res.inserted) stats.messagesImported++;
    }
  }

  // Also import verified Bengaluru fresher matches into jobs table
  if (fs.existsSync(DEFAULT_MATCHES_XLSX)) {
    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.readFile(DEFAULT_MATCHES_XLSX);
    stats.sourcesRead.push(DEFAULT_MATCHES_XLSX);
    const allSheet = wb2.getWorksheet('ALL MATCHING JOBS');
    for (const r of sheetToRows(allSheet).slice(0, 80)) {
      const job = {
        title: r['Job Title'],
        company: r['Company'],
        location: r['Location'] || 'Bengaluru',
        experience_req: r['Experience Req'] || 'Not specified',
        required_skills: [r['Matched Skills'], r['Missing Skills']].filter(Boolean).join(', '),
        apply_url: r['Direct Apply Link'],
        source_url: r['Direct Apply Link'],
        source_type: r['ATS / Source'] || 'ATS / Career Page',
        posted_date: r['Posted Date'] || '',
        verification_status: /verified/i.test(r['Link Status'] || '') ? 'Verified' : 'Partially Verified',
        status: 'New',
        notes: `Education: ${r['Education Req'] || 'Not specified'} | Salary: ${r['Salary / Stipend'] || 'Not disclosed'}`,
      };
      const scored = matchJobToProfile(job, profile);
      job.match_score = Number(r['Score']) || scored.match_score;
      job.eligibility_assessment = scored.eligibility_assessment;
      const res = upsertJob(db, job);
      if (res.inserted) stats.jobsImported++;
    }
  }

  return stats;
}

export async function exportWorkbookBuffer(db) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'CareerPilot AI';
  wb.created = new Date();

  const hiringPosts = db.prepare('SELECT * FROM hiring_posts ORDER BY id DESC').all();
  const contacts = db.prepare('SELECT * FROM contacts ORDER BY id DESC').all();
  const alumni = db.prepare('SELECT * FROM alumni ORDER BY id DESC').all();
  const referrals = db.prepare('SELECT * FROM referrals ORDER BY id DESC').all();
  const jobs = db.prepare('SELECT * FROM jobs ORDER BY match_score DESC, id DESC').all();
  const messages = db.prepare('SELECT * FROM messages ORDER BY id DESC').all();

  function addSheet(name, headers, rows) {
    const s = wb.addWorksheet(name);
    s.addRow(headers);
    const hdr = s.getRow(1);
    hdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    s.views = [{ state: 'frozen', ySplit: 1 }];
    for (const r of rows) s.addRow(r);
    s.columns.forEach((col) => { col.width = 24; });
  }

  addSheet(
    'Hiring Posts',
    ['ID', 'Company', 'Job Title', 'Author', 'Location', 'Experience', 'Verification', 'Status', 'Source URL', 'Last Checked'],
    hiringPosts.map((p) => [p.id, p.company, p.job_title, p.author_name, p.location, p.experience_req, p.verification_status, p.status, p.source_url, p.last_checked_at]),
  );
  addSheet(
    'HR & Recruiters',
    ['ID', 'Name', 'Company', 'Designation', 'Verification', 'Status', 'Source URL', 'Last Checked'],
    contacts.map((c) => [c.id, c.name, c.company, c.designation, c.verification_status, c.status, c.source_url, c.last_checked_at]),
  );
  addSheet(
    'AIMS Alumni',
    ['ID', 'Name', 'Company', 'Designation', 'AIMS Verified', 'Verification', 'Status', 'Source URL', 'Last Checked'],
    alumni.map((a) => [a.id, a.name, a.company, a.designation, a.aims_education_verified, a.verification_status, a.status, a.source_url, a.last_checked_at]),
  );
  addSheet(
    'Potential Referral Contacts',
    ['ID', 'Name', 'Company', 'Designation', 'Relevant Vacancy', 'Label', 'Status', 'Source URL', 'Last Checked'],
    referrals.map((r) => [r.id, r.name, r.company, r.designation, r.relevant_vacancy, r.label, r.status, r.source_url, r.last_checked_at]),
  );
  addSheet(
    'Job Applications',
    ['ID', 'Title', 'Company', 'Location', 'Experience', 'Match Score', 'Eligibility', 'Status', 'Verification', 'Apply URL', 'Last Checked'],
    jobs.map((j) => [j.id, j.title, j.company, j.location, j.experience_req, j.match_score, j.eligibility_assessment, j.status, j.verification_status, j.apply_url, j.last_checked_at]),
  );
  addSheet(
    'LinkedIn Messages & Emails',
    ['ID', 'Channel', 'Type', 'Recipient', 'Company', 'Email', 'Subject', 'Body', 'Status', 'Last Checked'],
    messages.map((m) => [m.id, m.channel, m.message_type, m.recipient_name, m.recipient_company, m.recipient_email, m.subject, m.body, m.status, m.last_checked_at]),
  );

  return wb.xlsx.writeBuffer();
}

export function exportCsvString(db, type = 'jobs') {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  if (type === 'contacts') {
    const rows = db.prepare('SELECT id, name, company, designation, category, source_url, verification_status, status, last_checked_at FROM contacts ORDER BY id DESC').all();
    const header = ['id', 'name', 'company', 'designation', 'category', 'source_url', 'verification_status', 'status', 'last_checked_at'];
    return [header.join(','), ...rows.map((r) => header.map((h) => esc(r[h])).join(','))].join('\n');
  }
  const rows = db.prepare('SELECT id, title, company, location, experience_req, match_score, eligibility_assessment, status, verification_status, apply_url, source_type, posted_date FROM jobs ORDER BY match_score DESC').all();
  const header = ['id', 'title', 'company', 'location', 'experience_req', 'match_score', 'eligibility_assessment', 'status', 'verification_status', 'apply_url', 'source_type', 'posted_date'];
  return [header.join(','), ...rows.map((r) => header.map((h) => esc(r[h])).join(','))].join('\n');
}
