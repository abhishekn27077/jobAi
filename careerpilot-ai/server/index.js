import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  createDb,
  getProfile,
  updateProfile,
  upsertAlumni,
  upsertApplication,
  upsertContact,
  upsertFollowup,
  upsertJob,
  upsertMessage,
  upsertReferral,
} from './db.js';
import { exportCsvString, exportWorkbookBuffer, importPilotWorkbooks } from './excelService.js';
import { runLiveAtsJobSearch } from './jobSearchRunner.js';
import { runLinkedInResearch } from './linkedinRunner.js';
import { matchJobToProfile } from './matcher.js';
import { generateLinkedInMessage, generateReferralEmail } from './messageGenerator.js';

const PORT = Number(process.env.PORT || 3045);
const DIST_DIR = path.resolve(process.cwd(), 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

function addDaysIso(isoDate, days) {
  const d = isoDate ? new Date(isoDate) : new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export function createCareerPilotServer(db) {
  return http.createServer(async (req, res) => {
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        });
        res.end();
        return;
      }

      const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const pathname = urlObj.pathname;

      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, service: 'CareerPilot AI', time: new Date().toISOString() });
      }

      // Dashboard Summary across all tables + Phase 4 KPIs & Local Notifications
      if (req.method === 'GET' && pathname === '/api/dashboard') {
        const today = new Date().toISOString().slice(0, 10);
        const weekAgo = addDaysIso(today, -7);
        const totalJobs = db.prepare('SELECT COUNT(*) AS c FROM jobs').get().c;
        const newJobsToday = db.prepare('SELECT COUNT(*) AS c FROM jobs WHERE created_at LIKE ?').get(`${today}%`).c;
        const matchingJobs = db.prepare('SELECT COUNT(*) AS c FROM jobs WHERE match_score >= 65').get().c;
        const hiringPosts = db.prepare('SELECT COUNT(*) AS c FROM hiring_posts').get().c;
        const hrContacts = db.prepare('SELECT COUNT(*) AS c FROM contacts').get().c;
        const alumniContacts = db.prepare('SELECT COUNT(*) AS c FROM alumni').get().c;
        const potentialReferrers = db.prepare('SELECT COUNT(*) AS c FROM referrals').get().c;
        const messagesPrepared = db.prepare('SELECT COUNT(*) AS c FROM messages').get().c;

        const totalApplications = db.prepare('SELECT COUNT(*) AS c FROM applications').get().c;
        const applicationsThisWeek = db.prepare("SELECT COUNT(*) AS c FROM applications WHERE applied_date >= ? AND applied_date != ''").get(weekAgo).c;
        const applicationsSubmitted = db.prepare("SELECT COUNT(*) AS c FROM applications WHERE status NOT IN ('New', 'Shortlisted', 'Preparing Application')").get().c;
        const pendingResponses = db.prepare("SELECT COUNT(*) AS c FROM contacts WHERE status = 'Contacted'").get().c
          + db.prepare("SELECT COUNT(*) AS c FROM alumni WHERE status = 'Contacted'").get().c
          + db.prepare("SELECT COUNT(*) AS c FROM referrals WHERE status = 'Contacted'").get().c;
        const interviewsScheduled = db.prepare('SELECT COUNT(*) AS c FROM interviews').get().c;
        const referralsReceived = db.prepare("SELECT COUNT(*) AS c FROM referrals WHERE status = 'Referral Offered' OR referral_status = 'Referral Offered'").get().c
          + db.prepare("SELECT COUNT(*) AS c FROM alumni WHERE status = 'Referral Offered' OR referral_status = 'Referral Offered'").get().c;
        const followUpsDue = db.prepare("SELECT COUNT(*) AS c FROM followups WHERE status = 'Pending' AND follow_up_date != '' AND follow_up_date <= ?").get(today).c;
        const selectedCount = db.prepare("SELECT COUNT(*) AS c FROM applications WHERE status = 'Selected'").get().c;
        const rejectedCount = db.prepare("SELECT COUNT(*) AS c FROM applications WHERE status = 'Rejected'").get().c;

        const notifications = [];
        if (followUpsDue > 0) {
          notifications.push({ type: 'followup', severity: 'amber', text: `${followUpsDue} follow-up(s) due today or overdue.` });
        }
        const upcomingInterviews = db.prepare("SELECT company, role, interview_date FROM interviews WHERE interview_date >= ? ORDER BY interview_date ASC LIMIT 3").all(today);
        for (const iv of upcomingInterviews) {
          notifications.push({ type: 'interview', severity: 'blue', text: `Upcoming interview: ${iv.role} @ ${iv.company} on ${iv.interview_date}` });
        }
        const deadlines = db.prepare("SELECT company, title, deadline FROM jobs WHERE deadline != '' AND deadline >= ? ORDER BY deadline ASC LIMIT 3").all(today);
        for (const dl of deadlines) {
          notifications.push({ type: 'deadline', severity: 'amber', text: `Application deadline: ${dl.title} @ ${dl.company} (${dl.deadline})` });
        }
        if (pendingResponses > 0) {
          notifications.push({ type: 'pending', severity: 'slate', text: `${pendingResponses} recruiter/contact outreach awaiting reply.` });
        }

        const recentRuns = db.prepare('SELECT * FROM research_runs ORDER BY id DESC LIMIT 5').all();
        const statusCounts = db.prepare('SELECT status, COUNT(*) AS count FROM applications GROUP BY status').all();

        return sendJson(res, 200, {
          metrics: {
            totalJobs,
            newJobsToday,
            matchingJobs,
            hiringPosts,
            hrContacts,
            alumniContacts,
            potentialReferrers,
            messagesPrepared,
            totalApplications,
            applicationsThisWeek,
            applicationsSubmitted,
            pendingResponses,
            interviewsScheduled,
            interviews: interviewsScheduled,
            referralsReceived,
            followUpsDue,
            selectedCount,
            rejectedCount,
          },
          notifications,
          statusCounts,
          recentRuns: recentRuns.map((r) => ({ ...r, summary: JSON.parse(r.summary_json || '{}') })),
        });
      }

      // Profile
      if (req.method === 'GET' && pathname === '/api/profile') {
        return sendJson(res, 200, getProfile(db));
      }
      if (req.method === 'PATCH' && pathname === '/api/profile') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, updateProfile(db, body));
      }

      // Hiring Posts & Research Runs
      if (req.method === 'GET' && pathname === '/api/hiring-posts') {
        return sendJson(res, 200, { items: db.prepare('SELECT * FROM hiring_posts ORDER BY id DESC').all() });
      }
      if (req.method === 'GET' && pathname === '/api/research-runs') {
        const rows = db.prepare('SELECT * FROM research_runs ORDER BY id DESC LIMIT 20').all();
        return sendJson(res, 200, { items: rows.map((r) => ({ ...r, summary: JSON.parse(r.summary_json || '{}') })) });
      }

      // Jobs
      if (req.method === 'GET' && pathname === '/api/jobs') {
        const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
        const status = urlObj.searchParams.get('status') || '';
        const minScore = Number(urlObj.searchParams.get('minScore') || 0);
        let rows = db.prepare('SELECT * FROM jobs ORDER BY match_score DESC, id DESC').all();
        if (q) rows = rows.filter((r) => `${r.title} ${r.company} ${r.required_skills} ${r.location}`.toLowerCase().includes(q));
        if (status) rows = rows.filter((r) => r.status === status);
        if (minScore > 0) rows = rows.filter((r) => r.match_score >= minScore);
        return sendJson(res, 200, { items: rows });
      }

      if (req.method === 'POST' && pathname === '/api/jobs') {
        const body = await readJsonBody(req);
        const profile = getProfile(db);
        const scored = matchJobToProfile(body, profile);
        const resUpsert = upsertJob(db, {
          ...body,
          match_score: body.match_score || scored.match_score,
          eligibility_assessment: body.eligibility_assessment || scored.eligibility_assessment,
        });
        return sendJson(res, resUpsert.inserted ? 201 : 200, {
          ...resUpsert,
          item: db.prepare('SELECT * FROM jobs WHERE id = ?').get(resUpsert.id),
        });
      }

      const jobMatchRoute = pathname.match(/^\/api\/jobs\/(\d+)\/match$/);
      if (req.method === 'POST' && jobMatchRoute) {
        const id = Number(jobMatchRoute[1]);
        const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
        if (!job) return sendJson(res, 404, { error: 'Job not found' });
        const profile = getProfile(db);
        const match = matchJobToProfile(job, profile);
        db.prepare(`
          UPDATE jobs SET
            match_score = ?, matching_skills = ?, missing_skills = ?,
            eligibility_assessment = ?, score_reasons = ?, last_checked_at = ?
          WHERE id = ?
        `).run(
          match.match_score,
          match.matching_skills.join(', '),
          match.missing_skills.join(', '),
          match.eligibility_assessment,
          match.score_reasons,
          new Date().toISOString(),
          id,
        );
        return sendJson(res, 200, { id, ...match, item: db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) });
      }

      const jobNotesRoute = pathname.match(/^\/api\/jobs\/(\d+)\/notes$/);
      if (req.method === 'POST' && jobNotesRoute) {
        const id = Number(jobNotesRoute[1]);
        const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
        if (!job) return sendJson(res, 404, { error: 'Job not found' });
        const profile = getProfile(db);
        const match = matchJobToProfile(job, profile);
        db.prepare(`
          UPDATE jobs SET
            match_score = ?, matching_skills = ?, missing_skills = ?,
            eligibility_assessment = ?, score_reasons = ?, application_notes = ?, last_checked_at = ?
          WHERE id = ?
        `).run(
          match.match_score,
          match.matching_skills.join(', '),
          match.missing_skills.join(', '),
          match.eligibility_assessment,
          match.score_reasons,
          match.application_notes,
          new Date().toISOString(),
          id,
        );
        return sendJson(res, 200, { id, application_notes: match.application_notes, item: db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) });
      }

      const jobIdRoute = pathname.match(/^\/api\/jobs\/(\d+)$/);
      if (req.method === 'PATCH' && jobIdRoute) {
        const id = Number(jobIdRoute[1]);
        const existing = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
        if (!existing) return sendJson(res, 404, { error: 'Job not found' });
        const body = await readJsonBody(req);
        const now = new Date().toISOString();
        db.prepare(`
          UPDATE jobs SET
            status = COALESCE(?, status),
            is_saved = COALESCE(?, is_saved),
            notes = COALESCE(?, notes),
            last_checked_at = ?
          WHERE id = ?
        `).run(
          body.status ?? null,
          typeof body.is_saved === 'boolean' || typeof body.is_saved === 'number' ? (body.is_saved ? 1 : 0) : null,
          body.notes ?? null,
          now,
          id,
        );
        if (body.status === 'Shortlisted' || body.status === 'Applied') {
          upsertApplication(db, {
            job_id: existing.id,
            company: existing.company,
            job_title: existing.title,
            location: existing.location,
            source_url: existing.apply_url || existing.source_url,
            match_score: existing.match_score,
            status: body.status,
            applied_date: body.status === 'Applied' ? now.slice(0, 10) : '',
          });
        }
        return sendJson(res, 200, { item: db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) });
      }

      if (req.method === 'POST' && pathname === '/api/jobs/search-live') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, await runLiveAtsJobSearch(db, body));
      }

      // HR Contacts, Alumni, Referrals
      if (req.method === 'GET' && pathname === '/api/contacts') {
        return sendJson(res, 200, { items: db.prepare('SELECT * FROM contacts ORDER BY id DESC').all() });
      }
      if (req.method === 'POST' && pathname === '/api/contacts') {
        const resUpsert = upsertContact(db, await readJsonBody(req));
        return sendJson(res, resUpsert.inserted ? 201 : 200, { ...resUpsert, item: db.prepare('SELECT * FROM contacts WHERE id = ?').get(resUpsert.id) });
      }
      if (req.method === 'GET' && pathname === '/api/alumni') {
        return sendJson(res, 200, { items: db.prepare('SELECT * FROM alumni ORDER BY id DESC').all() });
      }
      if (req.method === 'POST' && pathname === '/api/alumni') {
        const resUpsert = upsertAlumni(db, await readJsonBody(req));
        return sendJson(res, resUpsert.inserted ? 201 : 200, { ...resUpsert, item: db.prepare('SELECT * FROM alumni WHERE id = ?').get(resUpsert.id) });
      }
      if (req.method === 'GET' && pathname === '/api/referrals') {
        return sendJson(res, 200, { items: db.prepare('SELECT * FROM referrals ORDER BY id DESC').all() });
      }
      if (req.method === 'POST' && pathname === '/api/referrals') {
        const resUpsert = upsertReferral(db, await readJsonBody(req));
        return sendJson(res, resUpsert.inserted ? 201 : 200, { ...resUpsert, item: db.prepare('SELECT * FROM referrals WHERE id = ?').get(resUpsert.id) });
      }

      // Mark contacted & schedule follow-up across contacts/alumni/referrals
      if (req.method === 'POST' && pathname === '/api/outreach/mark-contacted') {
        const body = await readJsonBody(req);
        const table = ['contacts', 'alumni', 'referrals'].includes(body.contactTable) ? body.contactTable : 'contacts';
        const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(Number(body.contactId));
        if (!row) return sendJson(res, 404, { error: 'Contact not found' });
        const today = new Date().toISOString().slice(0, 10);
        const followDate = addDaysIso(today, 5);
        db.prepare(`UPDATE ${table} SET status = 'Contacted', last_checked_at = ? WHERE id = ?`).run(new Date().toISOString(), row.id);
        const fu = upsertFollowup(db, {
          contact_table: table,
          contact_id: row.id,
          recipient_name: row.name,
          company: row.company,
          source_url: row.source_url || '',
          contacted_at: today,
          follow_up_date: followDate,
          stage: 1,
          status: 'Pending',
        });
        return sendJson(res, 200, { ok: true, followupId: fu.id, follow_up_date: followDate });
      }

      // Messages & Emails
      if (req.method === 'GET' && pathname === '/api/drafts') {
        return sendJson(res, 200, { items: db.prepare('SELECT * FROM messages ORDER BY last_checked_at DESC, id DESC').all() });
      }

      if (req.method === 'POST' && pathname === '/api/drafts/generate') {
        const body = await readJsonBody(req);
        const profile = getProfile(db);
        const table = ['contacts', 'alumni', 'referrals'].includes(body.contactTable) ? body.contactTable : 'contacts';
        const contact = body.contactId ? db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(Number(body.contactId)) : body.contact;
        const job = body.jobId ? db.prepare('SELECT * FROM jobs WHERE id = ?').get(Number(body.jobId)) : null;
        const channel = body.channel === 'email' ? 'email' : 'linkedin';
        const messageType = body.messageType || (table === 'alumni' ? 'Alumni connection' : table === 'referrals' ? 'Referral request' : 'HR job enquiry');

        let subject = '';
        let generatedBody = '';
        let recipientEmail = '';
        let emailVerified = 0;

        if (channel === 'email') {
          const emailRes = generateReferralEmail({ contact, job, profile });
          subject = emailRes.subject;
          generatedBody = emailRes.body;
          recipientEmail = emailRes.recipient_email;
          emailVerified = emailRes.email_verified ? 1 : 0;
        } else {
          generatedBody = generateLinkedInMessage({ contact, job, profile, messageType });
        }

        const resMsg = upsertMessage(db, {
          contact_table: table,
          contact_id: contact?.id ?? null,
          channel,
          message_type: messageType,
          recipient_name: contact?.name || 'Contact',
          recipient_company: contact?.company || job?.company || '',
          recipient_email: recipientEmail,
          email_verified: emailVerified,
          source_url: contact?.source_url || '',
          subject,
          body: generatedBody,
          status: 'Draft',
        });

        if (contact?.id && contact.status === 'New') {
          db.prepare(`UPDATE ${table} SET status = 'Message Drafted', last_checked_at = ? WHERE id = ?`)
            .run(new Date().toISOString(), contact.id);
        }

        return sendJson(res, 201, { item: db.prepare('SELECT * FROM messages WHERE id = ?').get(resMsg.id) });
      }

      const draftIdRoute = pathname.match(/^\/api\/drafts\/(\d+)$/);
      if (req.method === 'PATCH' && draftIdRoute) {
        const id = Number(draftIdRoute[1]);
        const existing = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
        if (!existing) return sendJson(res, 404, { error: 'Draft not found' });
        const body = await readJsonBody(req);
        db.prepare('UPDATE messages SET subject = COALESCE(?, subject), body = COALESCE(?, body), status = COALESCE(?, status), outreach_status = COALESCE(?, outreach_status), message_type = COALESCE(?, message_type), last_checked_at = ? WHERE id = ?')
          .run(body.subject ?? null, body.body ?? null, body.status ?? null, body.outreach_status ?? null, body.message_type ?? null, new Date().toISOString(), id);
        return sendJson(res, 200, { item: db.prepare('SELECT * FROM messages WHERE id = ?').get(id) });
      }

      // Applications CRUD & Kanban
      if (req.method === 'GET' && pathname === '/api/applications') {
        const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
        const status = urlObj.searchParams.get('status') || '';
        let rows = db.prepare('SELECT * FROM applications ORDER BY last_checked_at DESC, id DESC').all();
        if (q) rows = rows.filter((r) => `${r.company} ${r.job_title} ${r.notes} ${r.recruiter_contact}`.toLowerCase().includes(q));
        if (status) rows = rows.filter((r) => r.status === status);
        return sendJson(res, 200, { items: rows });
      }
      if (req.method === 'POST' && pathname === '/api/applications') {
        const body = await readJsonBody(req);
        const resUpsert = upsertApplication(db, body);
        return sendJson(res, resUpsert.inserted ? 201 : 200, {
          ...resUpsert,
          item: db.prepare('SELECT * FROM applications WHERE id = ?').get(resUpsert.id),
        });
      }
      const appIdRoute = pathname.match(/^\/api\/applications\/(\d+)$/);
      if (req.method === 'PATCH' && appIdRoute) {
        const id = Number(appIdRoute[1]);
        const existing = db.prepare('SELECT * FROM applications WHERE id = ?').get(id);
        if (!existing) return sendJson(res, 404, { error: 'Application not found' });
        const body = await readJsonBody(req);
        const now = new Date().toISOString();
        const appliedDate = body.applied_date ?? (body.status === 'Applied' && !existing.applied_date ? now.slice(0, 10) : existing.applied_date);
        db.prepare(`
          UPDATE applications SET
            company = COALESCE(?, company),
            job_title = COALESCE(?, job_title),
            external_job_id = COALESCE(?, external_job_id),
            job_description = COALESCE(?, job_description),
            source_url = COALESCE(?, source_url),
            resume_version = COALESCE(?, resume_version),
            recruiter_contact = COALESCE(?, recruiter_contact),
            referral_contact = COALESCE(?, referral_contact),
            status = COALESCE(?, status),
            applied_date = ?,
            next_action = COALESCE(?, next_action),
            notes = COALESCE(?, notes),
            last_checked_at = ?
          WHERE id = ?
        `).run(
          body.company ?? null,
          body.job_title ?? null,
          body.external_job_id ?? null,
          body.job_description ?? null,
          body.source_url ?? null,
          body.resume_version ?? null,
          body.recruiter_contact ?? null,
          body.referral_contact ?? null,
          body.status ?? null,
          appliedDate,
          body.next_action ?? null,
          body.notes ?? null,
          now,
          id,
        );
        return sendJson(res, 200, { item: db.prepare('SELECT * FROM applications WHERE id = ?').get(id) });
      }
      if (req.method === 'DELETE' && appIdRoute) {
        const id = Number(appIdRoute[1]);
        db.prepare('DELETE FROM applications WHERE id = ?').run(id);
        return sendJson(res, 200, { ok: true, deletedId: id });
      }

      // Unified Contact & Referral Tracker
      if (req.method === 'GET' && pathname === '/api/contact-tracker') {
        const cRows = db.prepare("SELECT *, 'contacts' AS contact_table FROM contacts").all();
        const aRows = db.prepare("SELECT *, 'alumni' AS contact_table, 'AIMS Alumni' AS category FROM alumni").all();
        const rRows = db.prepare("SELECT *, 'referrals' AS contact_table, 'Potential Referrer' AS category FROM referrals").all();
        return sendJson(res, 200, { items: [...cRows, ...aRows, ...rRows] });
      }
      const contactTrackerRoute = pathname.match(/^\/api\/contact-tracker\/(contacts|alumni|referrals)\/(\d+)$/);
      if (req.method === 'PATCH' && contactTrackerRoute) {
        const table = contactTrackerRoute[1];
        const id = Number(contactTrackerRoute[2]);
        const body = await readJsonBody(req);
        const now = new Date().toISOString();
        db.prepare(`
          UPDATE ${table} SET
            status = COALESCE(?, status),
            contact_date = COALESCE(?, contact_date),
            message_sent = COALESCE(?, message_sent),
            reply_received = COALESCE(?, reply_received),
            referral_status = COALESCE(?, referral_status),
            next_followup_date = COALESCE(?, next_followup_date),
            notes = COALESCE(?, notes),
            last_checked_at = ?
          WHERE id = ?
        `).run(
          body.status ?? null,
          body.contact_date ?? null,
          body.message_sent ?? null,
          body.reply_received ?? null,
          body.referral_status ?? null,
          body.next_followup_date ?? null,
          body.notes ?? null,
          now,
          id,
        );
        return sendJson(res, 200, { item: db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) });
      }

      // Interviews CRUD
      if (req.method === 'GET' && pathname === '/api/interviews') {
        return sendJson(res, 200, { items: db.prepare('SELECT * FROM interviews ORDER BY interview_date ASC, id DESC').all() });
      }
      if (req.method === 'POST' && pathname === '/api/interviews') {
        const b = await readJsonBody(req);
        const now = new Date().toISOString();
        const resIns = db.prepare(`
          INSERT INTO interviews (
            application_id, company, role, interview_date, interview_round,
            interview_format, recruiter_details, topics_to_prepare, questions_asked,
            feedback, next_round_date, notes, created_at, last_checked_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          b.application_id ?? null,
          b.company || '',
          b.role || '',
          b.interview_date || '',
          b.interview_round || 'Technical Round 1',
          b.interview_format || 'Virtual / Video',
          b.recruiter_details || '',
          b.topics_to_prepare || '',
          b.questions_asked || '',
          b.feedback || '',
          b.next_round_date || '',
          b.notes || '',
          now,
          now,
        );
        return sendJson(res, 201, { item: db.prepare('SELECT * FROM interviews WHERE id = ?').get(Number(resIns.lastInsertRowid)) });
      }
      const interviewIdRoute = pathname.match(/^\/api\/interviews\/(\d+)$/);
      if (req.method === 'PATCH' && interviewIdRoute) {
        const id = Number(interviewIdRoute[1]);
        const b = await readJsonBody(req);
        db.prepare(`
          UPDATE interviews SET
            interview_date = COALESCE(?, interview_date),
            interview_round = COALESCE(?, interview_round),
            topics_to_prepare = COALESCE(?, topics_to_prepare),
            questions_asked = COALESCE(?, questions_asked),
            feedback = COALESCE(?, feedback),
            next_round_date = COALESCE(?, next_round_date),
            notes = COALESCE(?, notes),
            last_checked_at = ?
          WHERE id = ?
        `).run(b.interview_date ?? null, b.interview_round ?? null, b.topics_to_prepare ?? null, b.questions_asked ?? null, b.feedback ?? null, b.next_round_date ?? null, b.notes ?? null, new Date().toISOString(), id);
        return sendJson(res, 200, { item: db.prepare('SELECT * FROM interviews WHERE id = ?').get(id) });
      }
      if (req.method === 'DELETE' && interviewIdRoute) {
        db.prepare('DELETE FROM interviews WHERE id = ?').run(Number(interviewIdRoute[1]));
        return sendJson(res, 200, { ok: true });
      }

      // Followups with automated date calculations & recommendations
      if (req.method === 'GET' && pathname === '/api/followups') {
        const today = new Date().toISOString().slice(0, 10);
        const todayMs = new Date(today).getTime();
        const items = db.prepare('SELECT * FROM followups ORDER BY follow_up_date ASC, id DESC').all().map((f) => {
          const baseDate = f.contacted_at || f.created_at.slice(0, 10);
          const daysSince = Math.max(0, Math.round((todayMs - new Date(baseDate).getTime()) / 86400000));
          const latestMsg = f.contact_id
            ? db.prepare('SELECT body FROM messages WHERE contact_id = ? AND contact_table = ? ORDER BY id DESC LIMIT 1').get(f.contact_id, f.contact_table)
            : null;
          const recommended = f.stage === 1
            ? (daysSince >= 5 ? '1st Follow-up Due (5–7 days since outreach)' : `Scheduled for ${f.follow_up_date}`)
            : (f.stage === 2 ? '2nd Follow-up Due (7 days after 1st follow-up)' : 'Completed');
          return {
            ...f,
            days_since_contact: daysSince,
            previous_message: f.previous_message || latestMsg?.body || '',
            recommended_action: f.recommended_action || recommended,
          };
        });
        return sendJson(res, 200, { today, items });
      }

      const followupGenerateRoute = pathname.match(/^\/api\/followups\/(\d+)\/generate$/);
      if (req.method === 'POST' && followupGenerateRoute) {
        const id = Number(followupGenerateRoute[1]);
        const f = db.prepare('SELECT * FROM followups WHERE id = ?').get(id);
        if (!f) return sendJson(res, 404, { error: 'Follow-up not found' });
        const profile = getProfile(db);
        const draft = generateLinkedInMessage({
          contact: { name: f.recipient_name, company: f.company },
          job: null,
          profile,
          messageType: 'Follow-up after no reply',
        });
        db.prepare('UPDATE followups SET draft_message = ?, last_checked_at = ? WHERE id = ?').run(draft, new Date().toISOString(), id);
        return sendJson(res, 200, { id, draft_message: draft });
      }

      const followupIdRoute = pathname.match(/^\/api\/followups\/(\d+)$/);
      if (req.method === 'PATCH' && followupIdRoute) {
        const id = Number(followupIdRoute[1]);
        const existing = db.prepare('SELECT * FROM followups WHERE id = ?').get(id);
        if (!existing) return sendJson(res, 404, { error: 'Follow-up not found' });
        const body = await readJsonBody(req);
        const now = new Date().toISOString();
        if (body.action === 'snooze') {
          const snoozed = addDaysIso(now.slice(0, 10), 3);
          db.prepare('UPDATE followups SET follow_up_date = ?, snoozed_until = ?, last_checked_at = ? WHERE id = ?')
            .run(snoozed, snoozed, now, id);
          return sendJson(res, 200, { item: db.prepare('SELECT * FROM followups WHERE id = ?').get(id) });
        }
        const nextStage = (existing.stage || 1) + 1;
        const nextDate = nextStage <= 2 ? addDaysIso(now.slice(0, 10), 7) : '';
        const nextStatus = nextStage <= 2 ? 'Pending' : 'Completed';
        db.prepare('UPDATE followups SET stage = ?, follow_up_date = ?, status = ?, last_checked_at = ? WHERE id = ?')
          .run(nextStage, nextDate, nextStatus, now, id);
        return sendJson(res, 200, { item: db.prepare('SELECT * FROM followups WHERE id = ?').get(id) });
      }

      // SQLite Backup
      if (req.method === 'POST' && pathname === '/api/backup') {
        const backupDir = path.resolve(process.cwd(), 'data', 'backups');
        fs.mkdirSync(backupDir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const backupFile = path.join(backupDir, `careerpilot_backup_${stamp}.db`);
        db.exec(`VACUUM INTO '${backupFile.replace(/'/g, "''")}'`);
        return sendJson(res, 200, { ok: true, backupFile });
      }

      // LinkedIn Research Trigger
      if (req.method === 'POST' && pathname === '/api/linkedin/run') {
        return sendJson(res, 200, await runLinkedInResearch(db, await readJsonBody(req)));
      }

      // Daily Research Workflow -> research_runs
      if (req.method === 'POST' && pathname === '/api/daily-run') {
        const startedAt = new Date().toISOString();
        const profile = getProfile(db);
        const atsRes = await runLiveAtsJobSearch(db, { location: 'Bengaluru' });
        const allJobs = db.prepare('SELECT * FROM jobs').all();
        let highMatches = 0;
        for (const j of allJobs) {
          const scored = matchJobToProfile(j, profile);
          if (scored.match_score >= 70) highMatches++;
        }

        const completedAt = new Date().toISOString();
        const summary = {
          atsScanned: atsRes.scannedCount,
          newJobsAdded: atsRes.insertedCount,
          existingJobsUpdated: atsRes.updatedCount,
          highMatchJobsTotal: highMatches,
          atsErrors: atsRes.errors,
        };
        db.prepare('INSERT INTO research_runs (run_type, source_url, status, summary_json, created_at, last_checked_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run('daily_search', 'https://www.linkedin.com/feed/', 'completed', JSON.stringify(summary), startedAt, completedAt);
        return sendJson(res, 200, { ok: true, startedAt, completedAt, summary });
      }

      // Excel Import & Exports
      if (req.method === 'POST' && pathname === '/api/import/excel') {
        return sendJson(res, 200, { ok: true, ...(await importPilotWorkbooks(db)) });
      }

      if (req.method === 'GET' && pathname === '/api/export/excel') {
        const buf = await exportWorkbookBuffer(db);
        const filename = `CareerPilot_Export_${new Date().toISOString().slice(0, 10)}.xlsx`;
        res.writeHead(200, {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Access-Control-Allow-Origin': '*',
        });
        res.end(Buffer.from(buf));
        return;
      }

      if (req.method === 'GET' && pathname === '/api/export/csv') {
        const type = urlObj.searchParams.get('type') === 'contacts' ? 'contacts' : 'jobs';
        const csv = exportCsvString(db, type);
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="careerpilot_${type}_${new Date().toISOString().slice(0, 10)}.csv"`,
          'Access-Control-Allow-Origin': '*',
        });
        res.end(csv);
        return;
      }

      // Static frontend serving (production build in dist/)
      if (req.method === 'GET' && fs.existsSync(DIST_DIR)) {
        const cleanPath = pathname === '/' ? '/index.html' : pathname;
        const candidate = path.join(DIST_DIR, cleanPath);
        const filePath = fs.existsSync(candidate) && fs.statSync(candidate).isFile()
          ? candidate
          : path.join(DIST_DIR, 'index.html');
        if (fs.existsSync(filePath)) {
          const ext = path.extname(filePath);
          res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
          fs.createReadStream(filePath).pipe(res);
          return;
        }
      }

      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      console.error('API Error:', err);
      return sendJson(res, 500, { error: err?.message || 'Internal server error' });
    }
  });
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isDirectRun) {
  const db = createDb();
  const jobCount = db.prepare('SELECT COUNT(*) AS c FROM jobs').get().c;
  if (jobCount === 0) {
    importPilotWorkbooks(db)
      .then((stats) => console.log('[CareerPilot] Auto-imported pilot workbooks:', stats))
      .catch((err) => console.warn('[CareerPilot] Pilot import warning:', err?.message));
  }
  const server = createCareerPilotServer(db);
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`CareerPilot AI server running at http://127.0.0.1:${PORT}`);
  });
}
