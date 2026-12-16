import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import ExcelJS from 'exceljs';
import { getDatabase } from '../db/schema.js';
import {
  createGmailDraft,
  getOAuthStatus,
  sendGmailMessage,
} from '../email/googleOAuthClient.js';
import { syncRecruiterEmails } from '../email/emailSyncService.js';
import { exportTailoredDocumentsForJob } from '../resumes/resumeGenerator.js';
import {
  addWorkingDaysIso,
  runBengaluruResearch,
} from '../networking/linkedinNetworkingService.js';
import { refreshStartupRadar } from '../startups/startupRadarService.js';
import { refreshMasterJobTracker } from '../tracker/masterTrackerService.js';
import { generateMyJobShortlist } from '../tracker/jobShortlistService.js';
import { runCareerOsDailyWorkflow } from '../scheduler/careerosDaily.js';
import { runRetentionCleanup } from '../utils/retentionManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const CARERPILOT_DB_PATH = path.join(ROOT_DIR, 'careerpilot-ai', 'data', 'careerpilot.db');
export const COMPLETE_TRACKER_FILENAME = 'CareerOS_Complete_Application_Tracker.xlsx';
export const COMPLETE_TRACKER_XLSX = path.join(ROOT_DIR, 'output', 'digests', COMPLETE_TRACKER_FILENAME);

export function migrateCareerPilotDbToCanonical(db = getDatabase(), sourcePath = CARERPILOT_DB_PATH) {
  if (!fs.existsSync(sourcePath)) {
    return { ok: true, skipped: true, reason: 'careerpilot.db not present', migratedContacts: 0, migratedJobs: 0 };
  }
  let cpDb;
  let migratedContacts = 0;
  let migratedJobs = 0;
  try {
    cpDb = new DatabaseSync(sourcePath, { readOnly: true });
    const tables = new Set(
      cpDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name)
    );

    if (tables.has('jobs')) {
      const cpJobs = cpDb.prepare('SELECT * FROM jobs').all();
      for (const j of cpJobs) {
        if (!j.apply_url && !j.source_url) continue;
        const url = j.apply_url || j.source_url;
        const exists = db.prepare('SELECT id FROM jobs WHERE canonical_url = ? OR url = ? LIMIT 1').get(url, url);
        if (!exists) {
          db.prepare(`
            INSERT INTO jobs (source, title, company, location, url, canonical_url, required_skills, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))
          `).run(
            j.source_type || 'careerpilot_import',
            j.title || 'Software Role',
            j.company || 'Unknown',
            j.location || 'Bengaluru',
            url,
            url,
            j.required_skills || '',
            String(j.status || 'new').toLowerCase(),
            j.created_at
          );
          migratedJobs++;
        }
      }
    }

    if (tables.has('contacts')) {
      const cpContacts = cpDb.prepare('SELECT * FROM contacts').all();
      for (const c of cpContacts) {
        if (!c.linkedin_url && !c.email) continue;
        const key = (c.linkedin_url || `${c.name}|${c.company}`).toLowerCase();
        const exists = db.prepare('SELECT id FROM linkedin_networking_contacts WHERE canonical_key = ? OR (linkedin_url != "" AND linkedin_url = ?) LIMIT 1')
          .get(key, c.linkedin_url || '');
        if (!exists) {
          db.prepare(`
            INSERT INTO linkedin_networking_contacts (
              canonical_key, category, name, designation, company, linkedin_url,
              location, source, verified_email, email_verified, verification_status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'CareerPilot Migration', ?, ?, ?)
          `).run(
            key,
            c.category || 'HR & Recruiter',
            c.name || 'Unknown',
            c.designation || '',
            c.company || '',
            c.linkedin_url || '',
            c.location || 'Bengaluru',
            c.email || '',
            c.email ? 1 : 0,
            c.email ? 'Email verified' : 'Profile needs review'
          );
          migratedContacts++;
        }
      }
    }
    return { ok: true, skipped: false, migratedJobs, migratedContacts };
  } catch (err) {
    return { ok: false, error: err.message, migratedJobs, migratedContacts };
  } finally {
    try { cpDb?.close(); } catch { /* ignore */ }
  }
}

export function buildRoleSpecificApplicationEmail({ job, contact, resumePdfPath = '' }) {
  const title = job?.title || contact?.relevant_job_title || 'Software Developer';
  const company = job?.company || contact?.company || 'your team';
  const recipientFirst = (contact?.name || 'Hiring Team').split(/\s+/)[0];
  const jdBlob = `${title} ${job?.required_skills || ''} ${job?.description || ''}`.toLowerCase();

  let trackSummary = 'Core Java, Advanced Java, Spring Boot, Hibernate/JPA, MySQL, React.js and REST APIs';
  let projectLine = 'I have also developed NEARVIA (a hyperlocal on-demand work marketplace) and an Employee Leave Management System using Java, Spring Boot, Hibernate, MySQL and React.';

  if (/\b(ai|ml|machine learning|genai|generative ai|llm|computer vision)\b/.test(jdBlob)) {
    trackSummary = 'Python, AI/ML and Generative AI fundamentals, REST APIs, MySQL, Git and Java';
    projectLine = 'I have built AI/ML & Python projects including Drowsiness Detection (Computer Vision), NEARVIA, and FinSight (Smart Expense Tracking), and received the Best AI Innovation Award.';
  } else if (/\b(data analyst|bi analyst|sql|data engineer|analytics)\b/.test(jdBlob)) {
    trackSummary = 'Python, MySQL/SQL, data handling, REST APIs, Git and full-stack reporting fundamentals';
    projectLine = 'I have worked on FinSight (Smart Expense Tracking) and backend database design for NEARVIA and an Employee Leave Management System using MySQL and Python.';
  } else if (/\b(qa|test|sdet|automation tester|manual tester)\b/.test(jdBlob)) {
    trackSummary = 'API testing with Postman, Java, Python, MySQL, REST APIs, Git and full-stack application workflows';
    projectLine = 'During my Java Full Stack internship at Anudip Foundation and while building NEARVIA and an Employee Leave Management System, I tested REST APIs with Postman and validated end-to-end flows.';
  } else if (/\b(python)\b/.test(jdBlob) && !/\b(java|spring)\b/.test(jdBlob)) {
    trackSummary = 'Python, MySQL/SQL, REST APIs, JavaScript, Git, GitHub and AI/ML fundamentals';
    projectLine = 'I have built Python & AI/ML projects (including Drowsiness Detection) alongside NEARVIA and FinSight.';
  } else if (/\b(support|implementation|systems engineer|operations)\b/.test(jdBlob)) {
    trackSummary = 'Java, Python, MySQL/SQL, REST APIs, Postman, Git and troubleshooting web applications';
    projectLine = 'Through my Java Full Stack internship at Anudip Foundation and projects like NEARVIA and Employee Leave Management System, I gained hands-on experience debugging APIs and SQL databases.';
  }

  const attachmentLine = resumePdfPath && fs.existsSync(resumePdfPath)
    ? `I have attached my tailored resume (${path.basename(resumePdfPath)}) for your consideration.`
    : 'I would be glad to share my updated resume upon your confirmation.';

  const subject = `Application for ${title} – Abhishek N (MCA, AIMS Institute, Bengaluru)`;
  const body = [
    `Dear ${recipientFirst},`,
    '',
    `I came across the ${title} opening at ${company} and would like to express my interest.`,
    '',
    `I am an MCA graduate from AIMS Institute, Bengaluru, and completed a Java Full Stack internship through Anudip Foundation. My technical skills include ${trackSummary}.`,
    '',
    projectLine,
    '',
    attachmentLine,
    '',
    'LinkedIn: https://www.linkedin.com/in/abhishekn27077/',
    'GitHub: https://github.com/abhishekn27077/',
    '',
    'Thank you for your time and consideration.',
    '',
    'Regards,',
    'Abhishek N'
  ].join('\n');

  return { subject, body };
}

export function isSuppressedRecipient(db, emailOrUrl) {
  if (!emailOrUrl) return false;
  const row = db.prepare('SELECT id FROM contact_suppression_list WHERE lower(email_or_url) = lower(?)').get(String(emailOrUrl).trim());
  return Boolean(row);
}

export function suppressContact(db = getDatabase(), emailOrUrl, reason = 'user_opt_out') {
  const clean = String(emailOrUrl || '').trim().toLowerCase();
  if (!clean) throw new Error('Email or profile URL is required');
  db.prepare('INSERT OR IGNORE INTO contact_suppression_list (email_or_url, reason) VALUES (?, ?)').run(clean, reason);
  db.prepare("UPDATE gmail_application_queue SET status = 'opted_out', updated_at = datetime('now') WHERE lower(recipient_email) = ? AND status != 'sent'")
    .run(clean);
  return { ok: true, suppressed: clean };
}

export async function prepareGmailApprovalQueue(db = getDatabase(), {
  limit = 15,
  generatePdf = true,
  syncToGmailDrafts = false,
} = {}) {
  const contacts = db.prepare(`
    SELECT * FROM linkedin_networking_contacts
    WHERE email_verified = 1 AND verified_email != ''
    ORDER BY relevance_score DESC, id DESC
    LIMIT ?
  `).all(limit);

  const oauth = getOAuthStatus();
  let prepared = 0;
  let skipped = 0;
  let gmailDraftsSynced = 0;
  const errors = [];

  for (const c of contacts) {
    const email = String(c.verified_email || '').trim().toLowerCase();
    if (!email || isSuppressedRecipient(db, email)) {
      skipped++;
      continue;
    }
    const alreadySent = db.prepare("SELECT id FROM gmail_application_queue WHERE lower(recipient_email) = ? AND status = 'sent' LIMIT 1").get(email);
    const alreadyContacted = ['CONTACTED', 'REPLIED', 'INTERESTED', 'REFERRAL RECEIVED', 'INTERVIEW', 'CLOSED'].includes(c.outreach_status);
    if (alreadySent || alreadyContacted) {
      skipped++;
      continue;
    }

    const job = db.prepare(`
      SELECT * FROM jobs
      WHERE lower(company) = lower(?)
      ORDER BY created_at DESC LIMIT 1
    `).get(c.company || '') || {
      id: null,
      title: c.relevant_job_title || 'Software Developer',
      company: c.company || 'Company',
      required_skills: '',
      description: '',
    };

    if (job.id) {
      const alreadyApplied = db.prepare("SELECT id FROM applications WHERE job_id = ? AND lower(status) IN ('applied','interview','assessment','offer') LIMIT 1").get(job.id);
      if (alreadyApplied) {
        skipped++;
        continue;
      }
    }

    const canonicalKey = `gmail:${email}|${(job.title || '').toLowerCase().slice(0, 60)}`;
    const existing = db.prepare('SELECT * FROM gmail_application_queue WHERE canonical_key = ?').get(canonicalKey);
    if (existing && existing.status === 'sent') {
      skipped++;
      continue;
    }

    let resumePdfPath = existing?.resume_pdf_path || '';
    let coverLetterPath = existing?.cover_letter_path || '';
    if (generatePdf && (!resumePdfPath || !fs.existsSync(resumePdfPath))) {
      try {
        const docs = await exportTailoredDocumentsForJob({
          id: job.id || `c_${c.id}`,
          title: job.title,
          company: job.company,
          required_skills: job.required_skills || '',
          description: job.description || '',
        });
        resumePdfPath = docs.resumePdfPath || '';
        coverLetterPath = docs.letterMdPath || '';
      } catch (pdfErr) {
        errors.push(`PDF generation fallback for ${c.company}: ${pdfErr.message}`);
      }
    }

    const { subject, body } = buildRoleSpecificApplicationEmail({ job, contact: c, resumePdfPath });
    let gmailDraftId = existing?.gmail_draft_id || '';
    if (syncToGmailDrafts && oauth.authenticated && !gmailDraftId) {
      try {
        const draft = await createGmailDraft({
          to: email,
          subject,
          body,
          attachmentPaths: resumePdfPath ? [resumePdfPath] : [],
        });
        gmailDraftId = draft.id || '';
        if (gmailDraftId) gmailDraftsSynced++;
      } catch (gErr) {
        errors.push(`Gmail draft sync for ${email}: ${gErr.message}`);
      }
    }

    if (existing) {
      db.prepare(`
        UPDATE gmail_application_queue SET
          subject = ?, body = ?, resume_pdf_path = ?, cover_letter_path = ?,
          gmail_draft_id = COALESCE(NULLIF(?, ''), gmail_draft_id),
          updated_at = datetime('now')
        WHERE id = ?
      `).run(subject, body, resumePdfPath, coverLetterPath, gmailDraftId, existing.id);
    } else {
      db.prepare(`
        INSERT INTO gmail_application_queue (
          canonical_key, job_id, contact_id, company, job_title,
          recipient_name, recipient_email, recipient_source, email_verified,
          subject, body, resume_pdf_path, cover_letter_path, gmail_draft_id,
          queue_type, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 'draft_ready')
      `).run(
        canonicalKey,
        job.id ?? null,
        c.id,
        job.company || c.company || 'Company',
        job.title,
        c.name || 'Hiring Team',
        email,
        c.provider_source || c.source || 'Verified',
        subject,
        body,
        resumePdfPath,
        coverLetterPath,
        gmailDraftId,
        c.category === 'Potential Referrer' ? 'referral' : 'application'
      );
      prepared++;
    }
  }

  return { ok: true, prepared, skipped, gmailDraftsSynced, errors };
}

export async function approveAndSendGmailItem(db = getDatabase(), id, {
  userApproved = false,
  subject = null,
  body = null,
} = {}) {
  if (userApproved !== true) {
    throw new Error('Explicit one-click user approval (userApproved: true) is required before sending.');
  }
  const item = db.prepare('SELECT * FROM gmail_application_queue WHERE id = ?').get(Number(id));
  if (!item) throw new Error('Gmail queue item not found.');
  if (item.status === 'sent') throw new Error('Duplicate send blocked: this application email was already sent.');
  if (isSuppressedRecipient(db, item.recipient_email)) {
    throw new Error(`Recipient ${item.recipient_email} is on your suppression/opt-out list.`);
  }

  const cfg = db.prepare('SELECT daily_send_limit FROM daily_automation_config WHERE id = 1').get();
  const limit = cfg?.daily_send_limit || 15;
  const sentToday = db.prepare("SELECT COUNT(*) AS c FROM gmail_application_queue WHERE status = 'sent' AND date(sent_at) = date('now')").get().c;
  if (sentToday >= limit) {
    throw new Error(`Daily sending limit (${limit}/day) reached. Adjust in Settings if needed.`);
  }

  const finalSubject = subject ?? item.subject;
  const finalBody = body ?? item.body;
  const attachments = item.resume_pdf_path && fs.existsSync(item.resume_pdf_path) ? [item.resume_pdf_path] : [];

  const sent = await sendGmailMessage({
    to: item.recipient_email,
    subject: finalSubject,
    body: finalBody,
    draftId: item.gmail_draft_id || null,
    attachmentPaths: attachments,
    userApproved: true,
  });

  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const followDate = addWorkingDaysIso(today, 5);

  db.prepare(`
    UPDATE gmail_application_queue SET
      subject = ?, body = ?, status = 'sent',
      gmail_message_id = ?, gmail_thread_id = ?,
      approved_at = ?, sent_at = ?, updated_at = ?
    WHERE id = ?
  `).run(finalSubject, finalBody, sent.id || '', sent.threadId || '', now, now, now, item.id);

  if (item.contact_id) {
    db.prepare(`
      UPDATE linkedin_networking_contacts SET
        outreach_status = 'CONTACTED',
        channel_used = 'Email',
        last_contact_date = ?,
        contacted_at = ?,
        follow_up_date = ?,
        last_checked_at = ?
      WHERE id = ?
    `).run(today, today, followDate, now, item.contact_id);
  }

  if (item.job_id) {
    const existingApp = db.prepare('SELECT id FROM applications WHERE job_id = ?').get(item.job_id);
    if (!existingApp) {
      db.prepare("INSERT INTO applications (job_id, status, applied_date, notes, created_at) VALUES (?, 'applied', ?, ?, ?)")
        .run(item.job_id, today, `Sent via Gmail Application Centre to ${item.recipient_email}`, now);
    } else {
      db.prepare("UPDATE applications SET status = 'applied', applied_date = COALESCE(applied_date, ?) WHERE id = ?")
        .run(today, existingApp.id);
    }
  }

  db.prepare('INSERT INTO activity_audit_log (action, details) VALUES (?, ?)')
    .run('GMAIL_APPROVED_SEND', `Sent ${item.queue_type} email to ${item.recipient_email} for ${item.job_title} @ ${item.company}`);

  return { ok: true, id: item.id, gmailMessageId: sent.id || '', sentAt: now };
}

export async function exportCompleteApplicationTrackerExcel(db = getDatabase(), outputPath = COMPLETE_TRACKER_XLSX) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const wb = new ExcelJS.Workbook();
  wb.creator = 'CareerOS Complete Application System';
  wb.created = new Date();

  const allJobs = db.prepare(`
    SELECT j.*, e.score, e.fresher_eligible, a.status AS app_status, a.applied_date, a.notes AS app_notes
    FROM jobs j
    LEFT JOIN job_evaluations e ON e.job_id = j.id
    LEFT JOIN applications a ON a.job_id = j.id
    ORDER BY COALESCE(NULLIF(j.posted_at, ''), j.created_at) DESC, j.id DESC
    LIMIT 3000
  `).all();

  const eligibleJobs = allJobs.filter((j) => j.fresher_eligible === 1);
  const readyToApply = eligibleJobs.filter((j) => !j.app_status || j.app_status === 'shortlisted' || j.app_status === 'new');
  const appliedJobs = allJobs.filter((j) => j.app_status && ['applied', 'interview', 'assessment', 'offer'].includes(j.app_status));
  const gmailQueue = db.prepare('SELECT * FROM gmail_application_queue ORDER BY id DESC').all();
  const hrContacts = db.prepare("SELECT * FROM linkedin_networking_contacts WHERE category IN ('HR & Recruiter', 'Hiring Manager', 'Startup Founder') ORDER BY relevance_score DESC").all();
  const referrals = db.prepare("SELECT * FROM linkedin_networking_contacts WHERE category IN ('Potential Referrer', 'AIMS Alumni') ORDER BY relevance_score DESC").all();
  const referralDrafts = db.prepare("SELECT * FROM linkedin_outreach_drafts WHERE message_type LIKE '%referral%' OR message_type LIKE '%Alumni%' ORDER BY id DESC").all();
  const interviews = db.prepare('SELECT * FROM interviews ORDER BY id DESC').all();
  const today = new Date().toISOString().slice(0, 10);
  const followUps = db.prepare("SELECT * FROM linkedin_networking_contacts WHERE follow_up_date != '' AND follow_up_date <= ? ORDER BY follow_up_date ASC").all(today);
  const offersRejections = allJobs.filter((j) => ['offer', 'rejected'].includes(String(j.app_status || '').toLowerCase()));
  const startups = db.prepare('SELECT * FROM startup_radar_jobs ORDER BY priority_score DESC LIMIT 1000').all();

  const addSheet = (name, cols, rows) => {
    const ws = wb.addWorksheet(name.slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = cols;
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    if (cols.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
    for (const r of rows) ws.addRow(r);
  };

  const jobCols = [
    { header: 'ID', key: 'id', width: 10 },
    { header: 'Title', key: 'title', width: 34 },
    { header: 'Company', key: 'company', width: 22 },
    { header: 'Location', key: 'location', width: 22 },
    { header: 'Posted', key: 'posted_at', width: 14 },
    { header: 'Score', key: 'score', width: 10 },
    { header: 'App Status', key: 'app_status', width: 16 },
    { header: 'Source', key: 'source', width: 16 },
    { header: 'URL', key: 'url', width: 40 },
  ];

  addSheet('1 All Discovered Jobs', jobCols, allJobs);
  addSheet('2 Eligible Jobs', jobCols, eligibleJobs);
  addSheet('3 Ready to Apply - Not Applied', jobCols, readyToApply);
  addSheet('4 Applied Jobs', jobCols, appliedJobs);
  addSheet('5 Gmail Drafts and Sent', [
    { header: 'ID', key: 'id', width: 8 },
    { header: 'Status', key: 'status', width: 14 },
    { header: 'Recipient', key: 'recipient_email', width: 28 },
    { header: 'Company', key: 'company', width: 22 },
    { header: 'Job Title', key: 'job_title', width: 30 },
    { header: 'Subject', key: 'subject', width: 38 },
    { header: 'PDF Attachment', key: 'resume_pdf_path', width: 36 },
    { header: 'Sent At', key: 'sent_at', width: 20 },
  ], gmailQueue);
  addSheet('6 HR and Recruiter Contacts', [
    { header: 'Name', key: 'name', width: 24 },
    { header: 'Designation', key: 'designation', width: 28 },
    { header: 'Company', key: 'company', width: 22 },
    { header: 'Verified Email', key: 'verified_email', width: 28 },
    { header: 'LinkedIn URL', key: 'linkedin_url', width: 38 },
    { header: 'Status', key: 'outreach_status', width: 16 },
  ], hrContacts);
  addSheet('7 Referral Opportunities', [
    { header: 'Name', key: 'name', width: 24 },
    { header: 'Category', key: 'category', width: 18 },
    { header: 'Company', key: 'company', width: 22 },
    { header: 'LinkedIn URL', key: 'linkedin_url', width: 38 },
    { header: 'Relevance', key: 'relevance_score', width: 12 },
  ], referrals);
  addSheet('8 Referral Outreach', [
    { header: 'Recipient', key: 'recipient_name', width: 24 },
    { header: 'Company', key: 'recipient_company', width: 22 },
    { header: 'Channel', key: 'channel', width: 12 },
    { header: 'Status', key: 'status', width: 14 },
    { header: 'Message', key: 'body', width: 55 },
  ], referralDrafts);
  addSheet('9 Interviews and Assessments', [
    { header: 'ID', key: 'id', width: 8 },
    { header: 'Company', key: 'company', width: 24 },
    { header: 'Role', key: 'role', width: 28 },
    { header: 'Round', key: 'round', width: 18 },
    { header: 'Scheduled', key: 'scheduled_at', width: 20 },
    { header: 'Status', key: 'status', width: 14 },
  ], interviews);
  addSheet('10 Follow-ups Due', [
    { header: 'Name', key: 'name', width: 24 },
    { header: 'Company', key: 'company', width: 22 },
    { header: 'Channel', key: 'channel_used', width: 14 },
    { header: 'Follow-up Date', key: 'follow_up_date', width: 16 },
    { header: 'Status', key: 'outreach_status', width: 16 },
  ], followUps);
  addSheet('11 Offers and Rejections', jobCols, offersRejections);
  addSheet('12 Startup Opportunities', [
    { header: 'Priority', key: 'priority_tier', width: 16 },
    { header: 'Score', key: 'priority_score', width: 10 },
    { header: 'Title', key: 'job_title', width: 32 },
    { header: 'Company', key: 'company', width: 22 },
    { header: 'Location', key: 'location', width: 22 },
    { header: 'Verification', key: 'verification_status', width: 14 },
    { header: 'URL', key: 'apply_url', width: 38 },
  ], startups);

  await wb.xlsx.writeFile(outputPath);
  return { fileName: COMPLETE_TRACKER_FILENAME, filePath: outputPath, downloadUrl: '/api/complete-tracker/download', sheets: 12 };
}

export function getGmailCentreOverview(db = getDatabase()) {
  const oauth = getOAuthStatus();
  const queue = db.prepare('SELECT * FROM gmail_application_queue ORDER BY id DESC LIMIT 200').all();
  const suppressed = db.prepare('SELECT * FROM contact_suppression_list ORDER BY id DESC').all();
  const config = db.prepare('SELECT * FROM daily_automation_config WHERE id = 1').get();
  const sentToday = db.prepare("SELECT COUNT(*) AS c FROM gmail_application_queue WHERE status = 'sent' AND date(sent_at) = date('now')").get().c;
  return {
    oauth,
    queue,
    suppressed,
    config,
    counts: {
      totalDrafts: queue.length,
      draftReady: queue.filter((q) => q.status === 'draft_ready').length,
      sent: queue.filter((q) => q.status === 'sent').length,
      replies: queue.filter((q) => q.reply_classification !== '').length,
      sentToday,
      dailyLimit: config?.daily_send_limit || 15,
    },
  };
}

export async function runFullApplySync(db = getDatabase(), {
  generatePdf = true,
  syncToGmailDrafts = true,
  runDailySweep = true,
} = {}) {
  const migration = migrateCareerPilotDbToCanonical(db);
  const dailyReport = runDailySweep ? await runCareerOsDailyWorkflow({ skipSweep: false, fetchPublicDomain: true }) : null;
  const linkedin = await runBengaluruResearch(db, { fresherOnly: true });
  const startups = await refreshStartupRadar(db, { triggerType: 'careeros_apply' });
  const gmailQueue = await prepareGmailApprovalQueue(db, { limit: 25, generatePdf, syncToGmailDrafts });

  let replySync = { skipped: true, reason: 'Gmail not authenticated' };
  if (getOAuthStatus().authenticated) {
    try {
      replySync = await syncRecruiterEmails();
    } catch (err) {
      replySync = { skipped: true, error: err.message };
    }
  }

  const master = await refreshMasterJobTracker(db);
  const shortlist = await generateMyJobShortlist(db);
  const completeExcel = await exportCompleteApplicationTrackerExcel(db);
  const retention = runRetentionCleanup(db, { retentionDays: 2, vacuum: false });

  db.prepare("UPDATE daily_automation_config SET last_run_at = datetime('now'), last_run_status = 'completed', updated_at = datetime('now') WHERE id = 1").run();

  return {
    ok: true,
    migration,
    dailyJobsTotal: dailyReport?.database?.totalJobs ?? null,
    linkedinCounts: linkedin.counts,
    startupCounts: startups.overview?.counts,
    gmailQueue,
    replySync,
    masterTracker: { fileName: master.fileName, jobsIncluded: master.jobsIncluded },
    shortlist: { fileName: shortlist.fileName, counts: shortlist.counts },
    completeExcel,
    retention,
    approvalQueueUrl: 'http://127.0.0.1:3000/#comms',
  };
}
