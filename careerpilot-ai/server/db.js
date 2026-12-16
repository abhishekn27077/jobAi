import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(process.cwd(), 'data');

export const DEFAULT_PROFILE = {
  id: 1,
  name: 'Abhishek N',
  education: 'MCA Graduate, AIMS Institute, Bengaluru',
  achievement: 'Best AI Innovation Award',
  experience_level: 'Fresher / Entry-level',
  skills: [
    'Java',
    'Spring Boot',
    'Hibernate',
    'JPA',
    'MySQL',
    'React',
    'JavaScript',
    'Python',
    'REST APIs',
    'AI/ML',
    'Generative AI',
  ],
  projects: [
    { name: 'NEARVIA', description: 'Hyperlocal on-demand work marketplace' },
    { name: 'Employee Leave Management System', description: 'Java, Spring Boot, Hibernate, MySQL, React' },
    { name: 'Smart Expense Tracking', description: 'FinSight expense analytics and tracking' },
    { name: 'AI/ML & Python Projects', description: 'Drowsiness Detection (Computer Vision) and Generative AI fundamentals' },
  ],
  target_positions: [
    'Java Developer',
    'Java Full Stack Developer',
    'Backend Developer',
    'Software Engineer',
    'Python Developer',
    'AI/ML Engineer',
    'GenAI Developer',
    'Graduate Engineer Trainee',
    'Software Development Intern',
  ],
  preferred_location: 'Bengaluru, Karnataka',
  linkedin_url: 'https://www.linkedin.com/in/abhishekn27077/',
  github_url: 'https://github.com/abhishekn27077/',
};

export function createDb(dbPath = path.join(DATA_DIR, 'careerpilot.db')) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS profile (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      name TEXT NOT NULL,
      education TEXT NOT NULL,
      achievement TEXT NOT NULL,
      experience_level TEXT NOT NULL,
      skills_json TEXT NOT NULL,
      projects_json TEXT NOT NULL,
      target_positions_json TEXT NOT NULL,
      preferred_location TEXT NOT NULL,
      linkedin_url TEXT NOT NULL,
      github_url TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      canonical_key TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      company TEXT NOT NULL,
      location TEXT NOT NULL DEFAULT 'Bengaluru',
      experience_req TEXT NOT NULL DEFAULT 'Not specified',
      required_skills TEXT NOT NULL DEFAULT '',
      apply_url TEXT NOT NULL DEFAULT '',
      source_url TEXT NOT NULL DEFAULT '',
      source_type TEXT NOT NULL DEFAULT 'Excel Import',
      posted_date TEXT NOT NULL DEFAULT '',
      deadline TEXT NOT NULL DEFAULT '',
      match_score INTEGER NOT NULL DEFAULT 0,
      eligibility_assessment TEXT NOT NULL DEFAULT '',
      verification_status TEXT NOT NULL DEFAULT 'Verified',
      status TEXT NOT NULL DEFAULT 'New',
      is_saved INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      last_checked_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hiring_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      canonical_key TEXT NOT NULL UNIQUE,
      company TEXT NOT NULL,
      job_title TEXT NOT NULL,
      author_name TEXT NOT NULL DEFAULT '',
      author_designation TEXT NOT NULL DEFAULT '',
      post_date TEXT NOT NULL DEFAULT '',
      required_skills TEXT NOT NULL DEFAULT '',
      experience_req TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT 'Bengaluru',
      application_contact TEXT NOT NULL DEFAULT '',
      source_url TEXT NOT NULL DEFAULT '',
      relevance TEXT NOT NULL DEFAULT '',
      verification_status TEXT NOT NULL DEFAULT 'Partially Verified',
      status TEXT NOT NULL DEFAULT 'New',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      last_checked_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      canonical_key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      company TEXT NOT NULL DEFAULT '',
      designation TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'HR & Recruiter',
      source_url TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      email_verified INTEGER NOT NULL DEFAULT 0,
      relevant_post_or_job TEXT NOT NULL DEFAULT '',
      relevance_reason TEXT NOT NULL DEFAULT '',
      verification_status TEXT NOT NULL DEFAULT 'Verified',
      status TEXT NOT NULL DEFAULT 'New',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      last_checked_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS alumni (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      canonical_key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      company TEXT NOT NULL DEFAULT '',
      designation TEXT NOT NULL DEFAULT '',
      aims_education_verified TEXT NOT NULL DEFAULT 'Unverified',
      source_url TEXT NOT NULL DEFAULT '',
      relevance_reason TEXT NOT NULL DEFAULT '',
      verification_status TEXT NOT NULL DEFAULT 'Unverified',
      status TEXT NOT NULL DEFAULT 'New',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      last_checked_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS referrals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      canonical_key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      company TEXT NOT NULL DEFAULT '',
      designation TEXT NOT NULL DEFAULT '',
      source_url TEXT NOT NULL DEFAULT '',
      relevant_vacancy TEXT NOT NULL DEFAULT '',
      relevance_reason TEXT NOT NULL DEFAULT '',
      verification_status TEXT NOT NULL DEFAULT 'Verified',
      label TEXT NOT NULL DEFAULT 'Potential Referral Contact',
      status TEXT NOT NULL DEFAULT 'New',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      last_checked_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      canonical_key TEXT NOT NULL UNIQUE,
      contact_table TEXT NOT NULL DEFAULT 'contacts',
      contact_id INTEGER,
      channel TEXT NOT NULL DEFAULT 'linkedin',
      message_type TEXT NOT NULL,
      recipient_name TEXT NOT NULL,
      recipient_company TEXT NOT NULL DEFAULT '',
      recipient_email TEXT NOT NULL DEFAULT '',
      email_verified INTEGER NOT NULL DEFAULT 0,
      source_url TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Draft',
      created_at TEXT NOT NULL,
      last_checked_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      canonical_key TEXT NOT NULL UNIQUE,
      job_id INTEGER,
      company TEXT NOT NULL,
      job_title TEXT NOT NULL,
      location TEXT NOT NULL DEFAULT 'Bengaluru',
      source_url TEXT NOT NULL DEFAULT '',
      match_score INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'To Apply',
      applied_date TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      last_checked_at TEXT NOT NULL,
      FOREIGN KEY(job_id) REFERENCES jobs(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS followups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      canonical_key TEXT NOT NULL UNIQUE,
      contact_table TEXT NOT NULL DEFAULT 'contacts',
      contact_id INTEGER,
      recipient_name TEXT NOT NULL,
      company TEXT NOT NULL DEFAULT '',
      source_url TEXT NOT NULL DEFAULT '',
      contacted_at TEXT NOT NULL DEFAULT '',
      follow_up_date TEXT NOT NULL DEFAULT '',
      stage INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'Pending',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      last_checked_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS research_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_type TEXT NOT NULL DEFAULT 'daily_search',
      search_query TEXT NOT NULL DEFAULT '',
      source_url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      summary_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_checked_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS interviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      application_id INTEGER,
      company TEXT NOT NULL,
      role TEXT NOT NULL,
      interview_date TEXT NOT NULL DEFAULT '',
      interview_round TEXT NOT NULL DEFAULT 'Technical Round 1',
      interview_format TEXT NOT NULL DEFAULT 'Virtual / Video',
      recruiter_details TEXT NOT NULL DEFAULT '',
      topics_to_prepare TEXT NOT NULL DEFAULT '',
      questions_asked TEXT NOT NULL DEFAULT '',
      feedback TEXT NOT NULL DEFAULT '',
      next_round_date TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      last_checked_at TEXT NOT NULL,
      FOREIGN KEY(application_id) REFERENCES applications(id) ON DELETE SET NULL
    );
  `);

  // Non-destructive Phase 2/3/4 schema migrations (preserves existing SQLite data)
  const alterStatements = [
    "ALTER TABLE hiring_posts ADD COLUMN search_query TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE hiring_posts ADD COLUMN author_url TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE contacts ADD COLUMN search_query TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE contacts ADD COLUMN contact_date TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE contacts ADD COLUMN message_sent TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE contacts ADD COLUMN reply_received TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE contacts ADD COLUMN referral_status TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE contacts ADD COLUMN next_followup_date TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE alumni ADD COLUMN search_query TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE alumni ADD COLUMN contact_date TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE alumni ADD COLUMN message_sent TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE alumni ADD COLUMN reply_received TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE alumni ADD COLUMN referral_status TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE alumni ADD COLUMN next_followup_date TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE referrals ADD COLUMN search_query TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE referrals ADD COLUMN contact_date TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE referrals ADD COLUMN message_sent TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE referrals ADD COLUMN reply_received TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE referrals ADD COLUMN referral_status TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE referrals ADD COLUMN next_followup_date TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE research_runs ADD COLUMN search_query TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE jobs ADD COLUMN matching_skills TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE jobs ADD COLUMN missing_skills TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE jobs ADD COLUMN score_reasons TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE jobs ADD COLUMN application_notes TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE messages ADD COLUMN outreach_status TEXT NOT NULL DEFAULT 'Message Drafted'",
    "ALTER TABLE applications ADD COLUMN external_job_id TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE applications ADD COLUMN job_description TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE applications ADD COLUMN date_discovered TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE applications ADD COLUMN resume_version TEXT NOT NULL DEFAULT 'MCA_Java_FullStack_2026.pdf'",
    "ALTER TABLE applications ADD COLUMN recruiter_contact TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE applications ADD COLUMN referral_contact TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE applications ADD COLUMN next_action TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE followups ADD COLUMN previous_message TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE followups ADD COLUMN recommended_action TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE followups ADD COLUMN draft_message TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE followups ADD COLUMN snoozed_until TEXT NOT NULL DEFAULT ''",
  ];
  for (const sql of alterStatements) {
    try { db.exec(sql); } catch { /* column already exists */ }
  }

  const existingProfile = db.prepare('SELECT id FROM profile WHERE id = 1').get();
  if (!existingProfile) {
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO profile (
        id, name, education, achievement, experience_level,
        skills_json, projects_json, target_positions_json,
        preferred_location, linkedin_url, github_url, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      1,
      DEFAULT_PROFILE.name,
      DEFAULT_PROFILE.education,
      DEFAULT_PROFILE.achievement,
      DEFAULT_PROFILE.experience_level,
      JSON.stringify(DEFAULT_PROFILE.skills),
      JSON.stringify(DEFAULT_PROFILE.projects),
      JSON.stringify(DEFAULT_PROFILE.target_positions),
      DEFAULT_PROFILE.preferred_location,
      DEFAULT_PROFILE.linkedin_url,
      DEFAULT_PROFILE.github_url,
      now,
    );
  }

  return db;
}

export function getProfile(db) {
  const row = db.prepare('SELECT * FROM profile WHERE id = 1').get();
  if (!row) return DEFAULT_PROFILE;
  return {
    id: row.id,
    name: row.name,
    education: row.education,
    achievement: row.achievement,
    experience_level: row.experience_level,
    skills: JSON.parse(row.skills_json),
    projects: JSON.parse(row.projects_json),
    target_positions: JSON.parse(row.target_positions_json),
    preferred_location: row.preferred_location,
    linkedin_url: row.linkedin_url,
    github_url: row.github_url,
    updated_at: row.updated_at,
  };
}

export function updateProfile(db, input) {
  const cur = getProfile(db);
  const next = {
    name: input.name ?? cur.name,
    education: input.education ?? cur.education,
    achievement: input.achievement ?? cur.achievement,
    experience_level: input.experience_level ?? cur.experience_level,
    skills: Array.isArray(input.skills) ? input.skills : cur.skills,
    projects: Array.isArray(input.projects) ? input.projects : cur.projects,
    target_positions: Array.isArray(input.target_positions) ? input.target_positions : cur.target_positions,
    preferred_location: input.preferred_location ?? cur.preferred_location,
    linkedin_url: input.linkedin_url ?? cur.linkedin_url,
    github_url: input.github_url ?? cur.github_url,
  };
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE profile SET
      name = ?, education = ?, achievement = ?, experience_level = ?,
      skills_json = ?, projects_json = ?, target_positions_json = ?,
      preferred_location = ?, linkedin_url = ?, github_url = ?, updated_at = ?
    WHERE id = 1
  `).run(
    next.name,
    next.education,
    next.achievement,
    next.experience_level,
    JSON.stringify(next.skills),
    JSON.stringify(next.projects),
    JSON.stringify(next.target_positions),
    next.preferred_location,
    next.linkedin_url,
    next.github_url,
    now,
  );
  return getProfile(db);
}

export function canonicalFromUrlOrParts(url, ...parts) {
  const cleanUrl = String(url || '').trim().toLowerCase().replace(/\/+$/, '');
  if (cleanUrl && /^https?:\/\//.test(cleanUrl)) {
    return `url::${cleanUrl}`;
  }
  return `key::${parts.map((p) => String(p || '').trim().toLowerCase().replace(/\s+/g, ' ')).join('::')}`;
}

export function upsertJob(db, job) {
  const now = new Date().toISOString();
  const canonical_key = canonicalFromUrlOrParts(job.apply_url || job.source_url, job.company, job.title);
  const existing = db.prepare('SELECT id FROM jobs WHERE canonical_key = ?').get(canonical_key);
  if (existing) {
    db.prepare(`
      UPDATE jobs SET
        title = COALESCE(NULLIF(?, ''), title),
        company = COALESCE(NULLIF(?, ''), company),
        location = COALESCE(NULLIF(?, ''), location),
        experience_req = COALESCE(NULLIF(?, ''), experience_req),
        required_skills = COALESCE(NULLIF(?, ''), required_skills),
        match_score = CASE WHEN ? > 0 THEN ? ELSE match_score END,
        eligibility_assessment = COALESCE(NULLIF(?, ''), eligibility_assessment),
        verification_status = COALESCE(NULLIF(?, ''), verification_status),
        last_checked_at = ?
      WHERE id = ?
    `).run(
      job.title || '',
      job.company || '',
      job.location || '',
      job.experience_req || '',
      job.required_skills || '',
      job.match_score || 0,
      job.match_score || 0,
      job.eligibility_assessment || '',
      job.verification_status || '',
      now,
      existing.id,
    );
    return { id: existing.id, inserted: false };
  }
  const res = db.prepare(`
    INSERT INTO jobs (
      canonical_key, title, company, location, experience_req, required_skills,
      apply_url, source_url, source_type, posted_date, deadline, match_score,
      eligibility_assessment, verification_status, status, is_saved, notes,
      created_at, last_checked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    canonical_key,
    job.title || 'Untitled Role',
    job.company || 'Unknown Company',
    job.location || 'Bengaluru',
    job.experience_req || 'Not specified',
    job.required_skills || '',
    job.apply_url || '',
    job.source_url || '',
    job.source_type || 'Excel Import',
    job.posted_date || '',
    job.deadline || '',
    Number(job.match_score || 0),
    job.eligibility_assessment || '',
    job.verification_status || 'Verified',
    job.status || 'New',
    job.is_saved ? 1 : 0,
    job.notes || '',
    now,
    now,
  );
  return { id: Number(res.lastInsertRowid), inserted: true };
}

export function upsertHiringPost(db, post) {
  const now = new Date().toISOString();
  const canonical_key = canonicalFromUrlOrParts(post.source_url, post.company, post.job_title, post.author_name);
  const existing = db.prepare('SELECT id FROM hiring_posts WHERE canonical_key = ?').get(canonical_key);
  if (existing) {
    db.prepare("UPDATE hiring_posts SET last_checked_at = ?, search_query = COALESCE(NULLIF(?, ''), search_query), verification_status = COALESCE(NULLIF(?, ''), verification_status) WHERE id = ?")
      .run(now, post.search_query || '', post.verification_status || '', existing.id);
    return { id: existing.id, inserted: false };
  }
  const res = db.prepare(`
    INSERT INTO hiring_posts (
      canonical_key, company, job_title, author_name, author_designation, author_url,
      post_date, required_skills, experience_req, location, application_contact,
      source_url, relevance, verification_status, status, search_query, notes, created_at, last_checked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    canonical_key,
    post.company || '',
    post.job_title || '',
    post.author_name || '',
    post.author_designation || '',
    post.author_url || '',
    post.post_date || '',
    post.required_skills || '',
    post.experience_req || '',
    post.location || 'Bengaluru',
    post.application_contact || '',
    post.source_url || '',
    post.relevance || '',
    post.verification_status || 'Partially Verified',
    post.status || 'New',
    post.search_query || '',
    post.notes || '',
    now,
    now,
  );
  return { id: Number(res.lastInsertRowid), inserted: true };
}

export function upsertContact(db, c) {
  const now = new Date().toISOString();
  const canonical_key = canonicalFromUrlOrParts(c.source_url || c.linkedin_url, c.name, c.company);
  const existing = db.prepare('SELECT id FROM contacts WHERE canonical_key = ?').get(canonical_key);
  if (existing) {
    db.prepare("UPDATE contacts SET last_checked_at = ?, search_query = COALESCE(NULLIF(?, ''), search_query) WHERE id = ?")
      .run(now, c.search_query || '', existing.id);
    return { id: existing.id, inserted: false };
  }
  const res = db.prepare(`
    INSERT INTO contacts (
      canonical_key, name, company, designation, category, source_url,
      email, email_verified, relevant_post_or_job, relevance_reason,
      verification_status, status, search_query, notes, created_at, last_checked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    canonical_key,
    c.name || '',
    c.company || '',
    c.designation || '',
    c.category || 'HR & Recruiter',
    c.source_url || c.linkedin_url || '',
    c.email || '',
    c.email_verified ? 1 : 0,
    c.relevant_post_or_job || '',
    c.relevance_reason || '',
    c.verification_status || 'Verified',
    c.status || 'New',
    c.search_query || '',
    c.notes || '',
    now,
    now,
  );
  return { id: Number(res.lastInsertRowid), inserted: true };
}

export function upsertAlumni(db, a) {
  const now = new Date().toISOString();
  const canonical_key = canonicalFromUrlOrParts(a.source_url || a.linkedin_url, a.name, a.company);
  const existing = db.prepare('SELECT id FROM alumni WHERE canonical_key = ?').get(canonical_key);
  if (existing) {
    db.prepare("UPDATE alumni SET last_checked_at = ?, search_query = COALESCE(NULLIF(?, ''), search_query) WHERE id = ?")
      .run(now, a.search_query || '', existing.id);
    return { id: existing.id, inserted: false };
  }
  const res = db.prepare(`
    INSERT INTO alumni (
      canonical_key, name, company, designation, aims_education_verified,
      source_url, relevance_reason, verification_status, status, search_query, notes,
      created_at, last_checked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    canonical_key,
    a.name || '',
    a.company || '',
    a.designation || '',
    a.aims_education_verified || 'Unverified',
    a.source_url || a.linkedin_url || '',
    a.relevance_reason || '',
    a.verification_status || 'Unverified',
    a.status || 'New',
    a.search_query || '',
    a.notes || '',
    now,
    now,
  );
  return { id: Number(res.lastInsertRowid), inserted: true };
}

export function upsertReferral(db, r) {
  const now = new Date().toISOString();
  const canonical_key = canonicalFromUrlOrParts(r.source_url || r.linkedin_url, r.name, r.company);
  const existing = db.prepare('SELECT id FROM referrals WHERE canonical_key = ?').get(canonical_key);
  if (existing) {
    db.prepare("UPDATE referrals SET last_checked_at = ?, search_query = COALESCE(NULLIF(?, ''), search_query) WHERE id = ?")
      .run(now, r.search_query || '', existing.id);
    return { id: existing.id, inserted: false };
  }
  const res = db.prepare(`
    INSERT INTO referrals (
      canonical_key, name, company, designation, source_url,
      relevant_vacancy, relevance_reason, verification_status, label,
      status, search_query, notes, created_at, last_checked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    canonical_key,
    r.name || '',
    r.company || '',
    r.designation || '',
    r.source_url || r.linkedin_url || '',
    r.relevant_vacancy || '',
    r.relevance_reason || '',
    r.verification_status || 'Verified',
    r.label || 'Potential Referral Contact',
    r.status || 'New',
    r.search_query || '',
    r.notes || '',
    now,
    now,
  );
  return { id: Number(res.lastInsertRowid), inserted: true };
}

export function upsertApplication(db, app) {
  const now = new Date().toISOString();
  const canonical_key = canonicalFromUrlOrParts(app.source_url, app.company, app.job_title);
  const existing = db.prepare('SELECT id FROM applications WHERE canonical_key = ?').get(canonical_key);
  if (existing) {
    db.prepare(`
      UPDATE applications SET
        status = COALESCE(NULLIF(?, ''), status),
        applied_date = COALESCE(NULLIF(?, ''), applied_date),
        resume_version = COALESCE(NULLIF(?, ''), resume_version),
        recruiter_contact = COALESCE(NULLIF(?, ''), recruiter_contact),
        referral_contact = COALESCE(NULLIF(?, ''), referral_contact),
        next_action = COALESCE(NULLIF(?, ''), next_action),
        notes = COALESCE(NULLIF(?, ''), notes),
        last_checked_at = ?
      WHERE id = ?
    `).run(
      app.status || '',
      app.applied_date || '',
      app.resume_version || '',
      app.recruiter_contact || '',
      app.referral_contact || '',
      app.next_action || '',
      app.notes || '',
      now,
      existing.id,
    );
    return { id: existing.id, inserted: false };
  }
  const res = db.prepare(`
    INSERT INTO applications (
      canonical_key, job_id, company, job_title, external_job_id, job_description,
      location, source_url, date_discovered, match_score, resume_version,
      recruiter_contact, referral_contact, status, applied_date, next_action,
      notes, created_at, last_checked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    canonical_key,
    app.job_id ?? null,
    app.company || '',
    app.job_title || '',
    app.external_job_id || '',
    app.job_description || '',
    app.location || 'Bengaluru',
    app.source_url || '',
    app.date_discovered || now.slice(0, 10),
    Number(app.match_score || 0),
    app.resume_version || 'MCA_Java_FullStack_2026.pdf',
    app.recruiter_contact || '',
    app.referral_contact || '',
    app.status || 'New',
    app.applied_date || '',
    app.next_action || '',
    app.notes || '',
    now,
    now,
  );
  return { id: Number(res.lastInsertRowid), inserted: true };
}

export function upsertMessage(db, m) {
  const now = new Date().toISOString();
  const canonical_key = canonicalFromUrlOrParts('', m.channel, m.recipient_name, m.recipient_company, m.message_type);
  const existing = db.prepare('SELECT id FROM messages WHERE canonical_key = ?').get(canonical_key);
  if (existing) {
    db.prepare('UPDATE messages SET body = ?, subject = ?, last_checked_at = ? WHERE id = ?')
      .run(m.body || '', m.subject || '', now, existing.id);
    return { id: existing.id, inserted: false };
  }
  const res = db.prepare(`
    INSERT INTO messages (
      canonical_key, contact_table, contact_id, channel, message_type,
      recipient_name, recipient_company, recipient_email, email_verified,
      source_url, subject, body, status, created_at, last_checked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    canonical_key,
    m.contact_table || 'contacts',
    m.contact_id ?? null,
    m.channel || 'linkedin',
    m.message_type || 'HR job enquiry',
    m.recipient_name || '',
    m.recipient_company || '',
    m.recipient_email || '',
    m.email_verified ? 1 : 0,
    m.source_url || '',
    m.subject || '',
    m.body || '',
    m.status || 'Draft',
    now,
    now,
  );
  return { id: Number(res.lastInsertRowid), inserted: true };
}

export function upsertFollowup(db, f) {
  const now = new Date().toISOString();
  const canonical_key = canonicalFromUrlOrParts(f.source_url, f.recipient_name, f.company, f.stage || 1);
  const existing = db.prepare('SELECT id FROM followups WHERE canonical_key = ?').get(canonical_key);
  if (existing) {
    db.prepare('UPDATE followups SET follow_up_date = ?, stage = ?, status = ?, last_checked_at = ? WHERE id = ?')
      .run(f.follow_up_date || '', Number(f.stage || 1), f.status || 'Pending', now, existing.id);
    return { id: existing.id, inserted: false };
  }
  const res = db.prepare(`
    INSERT INTO followups (
      canonical_key, contact_table, contact_id, recipient_name, company,
      source_url, contacted_at, follow_up_date, stage, status, notes,
      created_at, last_checked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    canonical_key,
    f.contact_table || 'contacts',
    f.contact_id ?? null,
    f.recipient_name || '',
    f.company || '',
    f.source_url || '',
    f.contacted_at || '',
    f.follow_up_date || '',
    Number(f.stage || 1),
    f.status || 'Pending',
    f.notes || '',
    now,
    now,
  );
  return { id: Number(res.lastInsertRowid), inserted: true };
}
