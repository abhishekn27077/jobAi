import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../../data');
const DB_PATH = path.join(DATA_DIR, 'career_vault.db');

export function getDbPath() {
  if (process.env.CAREEROS_DB_PATH) {
    return process.env.CAREEROS_DB_PATH;
  }

  // Automatic test environment isolation
  const isTest = process.env.NODE_ENV === 'test' ||
    process.execArgv.some(a => a.includes('--test')) ||
    process.argv.some(a => a.includes('--test') || a.endsWith('.test.js') || a.includes('node:test') || a.includes('runPhase8Verification') || a.includes('verify'));

  if (isTest) {
    const testDir = path.resolve(__dirname, '../../data/test_db');
    if (!fs.existsSync(testDir)) {
      fs.mkdirSync(testDir, { recursive: true });
    }
    const testDbPath = path.join(testDir, `test_vault_${process.pid}.db`);
    if (!fs.existsSync(testDbPath) && fs.existsSync(DB_PATH)) {
      try {
        fs.copyFileSync(DB_PATH, testDbPath);
      } catch (err) {
        // Fallback to empty schema initialization if copy fails
      }
    }
    return testDbPath;
  }

  return DB_PATH;
}

export function getDatabase(customPath = null) {
  const targetPath = customPath || getDbPath();
  const dir = path.dirname(targetPath);
  if (dir && dir !== '.' && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(targetPath);
  initSchema(db);
  return db;
}

function initSchema(db) {
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      external_slug TEXT UNIQUE,
      source TEXT NOT NULL,
      title TEXT NOT NULL,
      company TEXT NOT NULL,
      location TEXT,
      url TEXT NOT NULL,
      canonical_url TEXT,
      description TEXT,
      salary TEXT,
      posted_at TEXT,
      experience_min INTEGER,
      experience_max INTEGER,
      status TEXT DEFAULT 'discovered',
      last_verified_at TEXT,
      verification_status TEXT DEFAULT 'unverified',
      verification_reason TEXT,
      work_mode TEXT DEFAULT 'onsite',
      employment_type TEXT DEFAULT 'full_time',
      required_skills TEXT,
      preferred_skills TEXT,
      source_confidence REAL DEFAULT 1.0,
      completeness_score REAL DEFAULT 1.0,
      company_size TEXT DEFAULT 'Unknown',
      last_seen_at TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS job_evaluations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL UNIQUE,
      score REAL NOT NULL,
      rating INTEGER NOT NULL,
      recommendation TEXT NOT NULL,
      fresher_eligible INTEGER NOT NULL,
      summary_reason TEXT NOT NULL,
      skills_matched TEXT,
      skills_missing TEXT,
      seniority_score REAL,
      skills_score REAL,
      location_score REAL,
      role_score REAL,
      evaluated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS scan_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL,
      target_name TEXT,
      query TEXT,
      jobs_found INTEGER DEFAULT 0,
      new_jobs_added INTEGER DEFAULT 0,
      jobs_updated INTEGER DEFAULT 0,
      duration_ms INTEGER DEFAULT 0,
      status TEXT DEFAULT 'success',
      error_message TEXT,
      scanned_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL UNIQUE,
      portal_type TEXT,
      resume_version TEXT,
      cover_letter_path TEXT,
      applied_date TEXT,
      user_approved INTEGER DEFAULT 0,
      confirmation_number TEXT,
      notes TEXT,
      status TEXT DEFAULT 'preparing',
      job_url TEXT,
      job_source TEXT,
      checklist_json TEXT,
      screening_answers_json TEXT,
      status_history_json TEXT,
      jd_snapshot TEXT,
      jd_saved_at TEXT,
      follow_up_date TEXT,
      next_action TEXT,
      next_action_date TEXT,
      contact_name TEXT,
      interview_date TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS communications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER,
      message_id TEXT UNIQUE,
      thread_id TEXT,
      sender TEXT,
      recipient TEXT,
      subject TEXT,
      body TEXT,
      direction TEXT,
      category TEXT,
      urgency TEXT DEFAULT 'LOW',
      extracted_data_json TEXT,
      confidence TEXT DEFAULT 'high',
      requires_manual_review INTEGER DEFAULT 0,
      received_at TEXT,
      approval_status TEXT DEFAULT 'pending_approval',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS calendar_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER,
      communication_id INTEGER,
      external_event_id TEXT UNIQUE,
      title TEXT NOT NULL,
      company TEXT,
      role TEXT,
      recruiter_name TEXT,
      recruiter_email TEXT,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      timezone TEXT DEFAULT 'Asia/Kolkata',
      meeting_link TEXT,
      location TEXT,
      description TEXT,
      status TEXT DEFAULT 'proposed',
      conflict_detected INTEGER DEFAULT 0,
      conflict_details TEXT,
      user_approved INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
      FOREIGN KEY (communication_id) REFERENCES communications(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS follow_up_reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER,
      application_id INTEGER,
      communication_id INTEGER,
      reminder_type TEXT NOT NULL,
      title TEXT NOT NULL,
      due_date TEXT NOT NULL,
      status TEXT DEFAULT 'pending',
      priority TEXT DEFAULT 'medium',
      notes TEXT,
      suggested_action TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
      FOREIGN KEY (application_id) REFERENCES applications(id) ON DELETE CASCADE,
      FOREIGN KEY (communication_id) REFERENCES communications(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS email_sync_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      synced_at TEXT DEFAULT (datetime('now')),
      messages_found INTEGER DEFAULT 0,
      messages_imported INTEGER DEFAULT 0,
      messages_skipped_duplicate INTEGER DEFAULT 0,
      interviews_detected INTEGER DEFAULT 0,
      assessments_detected INTEGER DEFAULT 0,
      status TEXT DEFAULT 'success',
      error_message TEXT
    );

    CREATE TABLE IF NOT EXISTS interviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL,
      round_name TEXT,
      scheduled_at TEXT,
      confirmed_by_user INTEGER DEFAULT 0,
      meeting_link TEXT,
      status TEXT DEFAULT 'scheduled',
      stage TEXT DEFAULT 'recruiter_screening',
      interview_mode TEXT DEFAULT 'video',
      interviewer_info TEXT,
      prep_status TEXT DEFAULT 'pending',
      outcome TEXT DEFAULT 'pending',
      next_action TEXT,
      follow_up_date TEXT,
      timezone TEXT DEFAULT 'Asia/Kolkata',
      questions_json TEXT,
      prep_notes TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS activity_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      details TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS resume_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL,
      company TEXT NOT NULL,
      job_title TEXT NOT NULL,
      jd_snapshot TEXT,
      template TEXT DEFAULT 'ats_professional',
      generation_mode TEXT DEFAULT 'deterministic',
      resume_content_json TEXT NOT NULL,
      resume_markdown TEXT NOT NULL,
      ats_score REAL NOT NULL,
      ats_breakdown_json TEXT NOT NULL,
      missing_keywords_json TEXT,
      matched_keywords_json TEXT,
      version_number INTEGER NOT NULL DEFAULT 1,
      is_approved INTEGER DEFAULT 0,
      pdf_path TEXT,
      docx_path TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS skill_roadmap (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      skill_name TEXT NOT NULL UNIQUE,
      category TEXT DEFAULT 'general',
      status TEXT DEFAULT 'missing',
      priority TEXT DEFAULT 'medium',
      market_frequency INTEGER DEFAULT 0,
      is_mandatory_demand INTEGER DEFAULT 0,
      target_completion_date TEXT,
      verified_evidence TEXT,
      learning_resources_json TEXT,
      recommended_project_idea TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS interview_stories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      context_source TEXT NOT NULL,
      situation TEXT NOT NULL,
      task TEXT NOT NULL,
      action TEXT NOT NULL,
      result TEXT NOT NULL,
      technologies TEXT,
      applicable_questions_json TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS mock_interviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER,
      interview_type TEXT DEFAULT 'technical',
      target_role TEXT,
      target_company TEXT,
      total_questions INTEGER DEFAULT 0,
      completed_questions INTEGER DEFAULT 0,
      overall_score REAL DEFAULT 0.0,
      feedback_summary TEXT,
      qa_log_json TEXT,
      status TEXT DEFAULT 'completed',
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS interview_question_bank (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      topic TEXT NOT NULL,
      question TEXT NOT NULL,
      sample_answer TEXT NOT NULL,
      key_concepts_json TEXT DEFAULT '[]',
      difficulty TEXT DEFAULT 'junior',
      tags_json TEXT DEFAULT '[]',
      is_saved INTEGER DEFAULT 0,
      reviewed_status TEXT DEFAULT 'unreviewed',
      user_notes TEXT,
      revision_count INTEGER DEFAULT 0,
      job_id INTEGER,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS salary_comparisons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      offer_name TEXT NOT NULL,
      company TEXT NOT NULL,
      role TEXT NOT NULL,
      location TEXT,
      work_mode TEXT DEFAULT 'onsite',
      ctc_annual REAL NOT NULL,
      fixed_base_annual REAL NOT NULL,
      variable_annual REAL DEFAULT 0,
      joining_bonus REAL DEFAULT 0,
      tax_regime TEXT DEFAULT 'new_2024',
      monthly_in_hand_est REAL NOT NULL,
      annual_in_hand_est REAL NOT NULL,
      monthly_deductions_json TEXT,
      cost_of_living_est REAL DEFAULT 0,
      net_monthly_savings_est REAL NOT NULL,
      learning_score INTEGER DEFAULT 3,
      notes TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS company_research (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_name TEXT NOT NULL UNIQUE,
      overview TEXT,
      products_services TEXT,
      tech_stack_json TEXT,
      interview_experience_notes TEXT,
      career_page_url TEXT,
      recruiter_info_json TEXT,
      verified_status TEXT DEFAULT 'unverified',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS automation_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT,
      is_enabled INTEGER DEFAULT 1,
      interval_minutes INTEGER NOT NULL,
      last_run_at TEXT,
      next_run_at TEXT,
      last_status TEXT DEFAULT 'idle',
      last_error TEXT,
      consecutive_failures INTEGER DEFAULT 0,
      retry_count INTEGER DEFAULT 0,
      max_retries INTEGER DEFAULT 3,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS automation_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_key TEXT NOT NULL,
      task_name TEXT NOT NULL,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      duration_ms INTEGER,
      status TEXT NOT NULL,
      items_processed INTEGER DEFAULT 0,
      summary TEXT,
      error_message TEXT,
      retry_attempt INTEGER DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
    CREATE INDEX IF NOT EXISTS idx_jobs_company ON jobs(company);
    CREATE INDEX IF NOT EXISTS idx_eval_score ON job_evaluations(score);
    CREATE INDEX IF NOT EXISTS idx_eval_recommendation ON job_evaluations(recommendation);
    CREATE INDEX IF NOT EXISTS idx_resume_versions_job ON resume_versions(job_id);
    CREATE INDEX IF NOT EXISTS idx_resume_versions_version ON resume_versions(job_id, version_number);
    CREATE INDEX IF NOT EXISTS idx_skill_roadmap_status ON skill_roadmap(status);
    CREATE INDEX IF NOT EXISTS idx_skill_roadmap_priority ON skill_roadmap(priority);
    CREATE INDEX IF NOT EXISTS idx_mock_interviews_job ON mock_interviews(job_id);
    CREATE INDEX IF NOT EXISTS idx_stories_category ON interview_stories(category);
    CREATE INDEX IF NOT EXISTS idx_salary_comp ON salary_comparisons(company);
    CREATE INDEX IF NOT EXISTS idx_auto_runs_key ON automation_runs(task_key);
    CREATE INDEX IF NOT EXISTS idx_auto_runs_started ON automation_runs(started_at);
  `);

  // Safe migration for existing databases
  const migrations = [
    'ALTER TABLE jobs ADD COLUMN canonical_url TEXT',
    'ALTER TABLE jobs ADD COLUMN last_verified_at TEXT',
    "ALTER TABLE jobs ADD COLUMN verification_status TEXT DEFAULT 'unverified'",
    'ALTER TABLE jobs ADD COLUMN verification_reason TEXT',
    "ALTER TABLE jobs ADD COLUMN work_mode TEXT DEFAULT 'onsite'",
    "ALTER TABLE jobs ADD COLUMN employment_type TEXT DEFAULT 'full_time'",
    'ALTER TABLE jobs ADD COLUMN required_skills TEXT',
    'ALTER TABLE jobs ADD COLUMN preferred_skills TEXT',
    'ALTER TABLE jobs ADD COLUMN source_confidence REAL DEFAULT 1.0',
    'ALTER TABLE jobs ADD COLUMN completeness_score REAL DEFAULT 1.0',
    "ALTER TABLE jobs ADD COLUMN company_size TEXT DEFAULT 'Unknown'",
    "ALTER TABLE jobs ADD COLUMN last_seen_at TEXT",
    "ALTER TABLE applications ADD COLUMN status TEXT DEFAULT 'preparing'",
    "ALTER TABLE applications ADD COLUMN job_url TEXT",
    "ALTER TABLE applications ADD COLUMN job_source TEXT",
    "ALTER TABLE applications ADD COLUMN checklist_json TEXT",
    "ALTER TABLE applications ADD COLUMN screening_answers_json TEXT",
    "ALTER TABLE applications ADD COLUMN status_history_json TEXT",
    "ALTER TABLE applications ADD COLUMN jd_snapshot TEXT",
    "ALTER TABLE applications ADD COLUMN jd_saved_at TEXT",
    "ALTER TABLE applications ADD COLUMN follow_up_date TEXT",
    "ALTER TABLE applications ADD COLUMN next_action TEXT",
    "ALTER TABLE applications ADD COLUMN next_action_date TEXT",
    "ALTER TABLE applications ADD COLUMN contact_name TEXT",
    "ALTER TABLE applications ADD COLUMN interview_date TEXT",
    "ALTER TABLE applications ADD COLUMN rejection_reason TEXT",
    "ALTER TABLE applications ADD COLUMN rejection_reason_type TEXT DEFAULT 'unknown'",
    "ALTER TABLE applications ADD COLUMN response_date TEXT",
    "ALTER TABLE applications ADD COLUMN updated_at TEXT DEFAULT (datetime('now'))",
    "ALTER TABLE communications ADD COLUMN message_id TEXT",
    "ALTER TABLE communications ADD COLUMN thread_id TEXT",
    "ALTER TABLE communications ADD COLUMN category TEXT",
    "ALTER TABLE communications ADD COLUMN urgency TEXT DEFAULT 'LOW'",
    "ALTER TABLE communications ADD COLUMN extracted_data_json TEXT",
    "ALTER TABLE communications ADD COLUMN confidence TEXT DEFAULT 'high'",
    "ALTER TABLE communications ADD COLUMN requires_manual_review INTEGER DEFAULT 0",
    "ALTER TABLE communications ADD COLUMN received_at TEXT",
    "ALTER TABLE communications ADD COLUMN updated_at TEXT DEFAULT (datetime('now'))",
    "ALTER TABLE interviews ADD COLUMN stage TEXT DEFAULT 'recruiter_screening'",
    "ALTER TABLE interviews ADD COLUMN interview_mode TEXT DEFAULT 'video'",
    "ALTER TABLE interviews ADD COLUMN interviewer_info TEXT",
    "ALTER TABLE interviews ADD COLUMN prep_status TEXT DEFAULT 'pending'",
    "ALTER TABLE interviews ADD COLUMN outcome TEXT DEFAULT 'pending'",
    "ALTER TABLE interviews ADD COLUMN next_action TEXT",
    "ALTER TABLE interviews ADD COLUMN follow_up_date TEXT",
    "ALTER TABLE interviews ADD COLUMN timezone TEXT DEFAULT 'Asia/Kolkata'",
    "ALTER TABLE interviews ADD COLUMN questions_json TEXT",
    "ALTER TABLE interviews ADD COLUMN updated_at TEXT"
  ];
  for (const sql of migrations) {
    try {
      db.exec(sql);
    } catch {
      // Column already exists or already migrated
    }
  }

  // Create indexes on migrated and scan_history columns
  try {
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_jobs_canonical ON jobs(canonical_url);
      CREATE INDEX IF NOT EXISTS idx_jobs_verification ON jobs(verification_status);
      CREATE INDEX IF NOT EXISTS idx_jobs_source ON jobs(source);
      CREATE INDEX IF NOT EXISTS idx_jobs_work_mode ON jobs(work_mode);
      CREATE INDEX IF NOT EXISTS idx_scan_history_source ON scan_history(source);
      CREATE INDEX IF NOT EXISTS idx_scan_history_scanned ON scan_history(scanned_at);
      CREATE INDEX IF NOT EXISTS idx_applications_status ON applications(status);
      CREATE INDEX IF NOT EXISTS idx_applications_job ON applications(job_id);
      CREATE INDEX IF NOT EXISTS idx_communications_msg_id ON communications(message_id);
      CREATE INDEX IF NOT EXISTS idx_communications_category ON communications(category);
      CREATE INDEX IF NOT EXISTS idx_cal_start ON calendar_events(start_time);
      CREATE INDEX IF NOT EXISTS idx_cal_job ON calendar_events(job_id);
      CREATE INDEX IF NOT EXISTS idx_cal_status ON calendar_events(status);
      CREATE INDEX IF NOT EXISTS idx_reminders_due ON follow_up_reminders(due_date);
      CREATE INDEX IF NOT EXISTS idx_reminders_status ON follow_up_reminders(status);
      CREATE INDEX IF NOT EXISTS idx_reminders_job ON follow_up_reminders(job_id);
      CREATE INDEX IF NOT EXISTS idx_interviews_job ON interviews(job_id);
      CREATE INDEX IF NOT EXISTS idx_interviews_stage ON interviews(stage);
      CREATE INDEX IF NOT EXISTS idx_interviews_sched ON interviews(scheduled_at);
      CREATE INDEX IF NOT EXISTS idx_qbank_category ON interview_question_bank(category);
      CREATE INDEX IF NOT EXISTS idx_qbank_saved ON interview_question_bank(is_saved);
      CREATE INDEX IF NOT EXISTS idx_qbank_reviewed ON interview_question_bank(reviewed_status);
    `);

    db.exec(`
      CREATE TABLE IF NOT EXISTS batch_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT,
        status TEXT DEFAULT 'idle',
        selection_mode TEXT DEFAULT 'selected',
        total_count INTEGER DEFAULT 0,
        current_index INTEGER DEFAULT 0,
        summary_json TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS batch_session_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER NOT NULL,
        job_id INTEGER NOT NULL,
        priority_rank INTEGER DEFAULT 0,
        status TEXT DEFAULT 'queued',
        pause_reason TEXT,
        resume_version TEXT,
        notes TEXT,
        updated_at TEXT DEFAULT (datetime('now')),
        FOREIGN KEY (session_id) REFERENCES batch_sessions(id) ON DELETE CASCADE,
        FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS saved_searches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        query TEXT,
        filters_json TEXT,
        created_at TEXT DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS recruiter_contacts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id INTEGER,
        company TEXT NOT NULL,
        name TEXT,
        role TEXT,
        email TEXT,
        verification_status TEXT DEFAULT 'Unverified',
        discovery_source TEXT,
        source_url TEXT,
        confidence TEXT DEFAULT 'low',
        outreach_status TEXT DEFAULT 'Not Contacted',
        contact_history_json TEXT DEFAULT '[]',
        date_discovered TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now')),
        FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_batch_items_session ON batch_session_items(session_id);
      CREATE INDEX IF NOT EXISTS idx_batch_items_job ON batch_session_items(job_id);
      CREATE INDEX IF NOT EXISTS idx_recruiter_contacts_company ON recruiter_contacts(company);
      CREATE INDEX IF NOT EXISTS idx_recruiter_contacts_job ON recruiter_contacts(job_id);

      CREATE TABLE IF NOT EXISTS agent_tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_uid TEXT NOT NULL UNIQUE,
        job_id INTEGER NOT NULL,
        canonical_url TEXT,
        company TEXT NOT NULL,
        title TEXT NOT NULL,
        task_type TEXT NOT NULL DEFAULT 'apply_with_ai',
        instructions TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        agent_session_ref TEXT,
        progress_events_json TEXT DEFAULT '[]',
        error_details TEXT,
        manual_action_required TEXT,
        approval_required INTEGER DEFAULT 0,
        result_summary TEXT,
        artifacts_json TEXT DEFAULT '[]',
        created_at TEXT DEFAULT (datetime('now')),
        started_at TEXT,
        updated_at TEXT DEFAULT (datetime('now')),
        completed_at TEXT,
        FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS outreach_drafts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id INTEGER,
        contact_id INTEGER,
        task_id INTEGER,
        channel TEXT NOT NULL DEFAULT 'email',
        recipient_name TEXT,
        recipient_email TEXT,
        subject TEXT,
        body TEXT NOT NULL,
        evidence_json TEXT DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'draft',
        gmail_draft_id TEXT,
        approved_at TEXT,
        sent_at TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now')),
        FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE SET NULL,
        FOREIGN KEY (contact_id) REFERENCES recruiter_contacts(id) ON DELETE SET NULL,
        FOREIGN KEY (task_id) REFERENCES agent_tasks(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS approval_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        action_type TEXT NOT NULL,
        job_id INTEGER,
        task_id INTEGER,
        contact_id INTEGER,
        draft_id INTEGER,
        recipient_or_destination TEXT,
        subject_or_title TEXT,
        exact_content TEXT,
        attached_documents_json TEXT DEFAULT '[]',
        risk_warning TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        decision_note TEXT,
        decided_at TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now')),
        FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE SET NULL,
        FOREIGN KEY (task_id) REFERENCES agent_tasks(id) ON DELETE SET NULL,
        FOREIGN KEY (contact_id) REFERENCES recruiter_contacts(id) ON DELETE SET NULL,
        FOREIGN KEY (draft_id) REFERENCES outreach_drafts(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS application_timeline_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id INTEGER NOT NULL,
        application_id INTEGER,
        contact_id INTEGER,
        task_id INTEGER,
        thread_id TEXT,
        event_type TEXT NOT NULL,
        title TEXT NOT NULL,
        details TEXT,
        metadata_json TEXT DEFAULT '{}',
        occurred_at TEXT DEFAULT (datetime('now')),
        created_at TEXT DEFAULT (datetime('now')),
        FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS drive_links (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id INTEGER,
        application_id INTEGER,
        drive_file_id TEXT NOT NULL,
        file_name TEXT NOT NULL,
        doc_type TEXT NOT NULL,
        folder_id TEXT,
        web_view_link TEXT,
        local_path TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE SET NULL,
        FOREIGN KEY (application_id) REFERENCES applications(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_agent_tasks_job ON agent_tasks(job_id);
      CREATE INDEX IF NOT EXISTS idx_agent_tasks_status ON agent_tasks(status);
      CREATE INDEX IF NOT EXISTS idx_outreach_drafts_job ON outreach_drafts(job_id);
      CREATE INDEX IF NOT EXISTS idx_outreach_drafts_contact ON outreach_drafts(contact_id);
      CREATE INDEX IF NOT EXISTS idx_approval_requests_status ON approval_requests(status);
      CREATE INDEX IF NOT EXISTS idx_timeline_job ON application_timeline_events(job_id);
      CREATE INDEX IF NOT EXISTS idx_drive_links_job ON drive_links(job_id);

      CREATE TABLE IF NOT EXISTS digest_exports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        export_type TEXT NOT NULL DEFAULT 'since_last_digest',
        period_start TEXT NOT NULL,
        period_end TEXT NOT NULL,
        job_count INTEGER DEFAULT 0,
        strong_match_count INTEGER DEFAULT 0,
        excluded_count INTEGER DEFAULT 0,
        file_name TEXT,
        file_path TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        summary_json TEXT DEFAULT '{}',
        error_message TEXT,
        created_at TEXT DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS digest_export_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        export_id INTEGER NOT NULL,
        job_id INTEGER NOT NULL,
        canonical_url TEXT,
        sheet_name TEXT DEFAULT 'New Jobs',
        created_at TEXT DEFAULT (datetime('now')),
        UNIQUE(export_id, job_id),
        FOREIGN KEY (export_id) REFERENCES digest_exports(id) ON DELETE CASCADE,
        FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_digest_exports_status ON digest_exports(status);
      CREATE INDEX IF NOT EXISTS idx_digest_items_job ON digest_export_items(job_id);

      CREATE TABLE IF NOT EXISTS master_tracker_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        action_type TEXT NOT NULL,
        file_name TEXT,
        file_version INTEGER DEFAULT 1,
        jobs_included INTEGER DEFAULT 0,
        newly_added_jobs INTEGER DEFAULT 0,
        updated_jobs INTEGER DEFAULT 0,
        preserved_tracking_fields INTEGER DEFAULT 0,
        synced_records INTEGER DEFAULT 0,
        status TEXT DEFAULT 'success',
        details_json TEXT,
        error_message TEXT,
        created_at TEXT DEFAULT (datetime('now'))
      );
    `);

    const phase15Migrations = [
      "ALTER TABLE recruiter_contacts ADD COLUMN profile_url TEXT",
      "ALTER TABLE recruiter_contacts ADD COLUMN public_source_urls_json TEXT DEFAULT '[]'",
      "ALTER TABLE recruiter_contacts ADD COLUMN research_timestamp TEXT",
      "ALTER TABLE recruiter_contacts ADD COLUMN evidence_notes TEXT",
      "ALTER TABLE recruiter_contacts ADD COLUMN notes TEXT",
      "ALTER TABLE recruiter_contacts ADD COLUMN relevance_score REAL DEFAULT 0",
      "ALTER TABLE recruiter_contacts ADD COLUMN email_evidence TEXT DEFAULT 'Not found'",
      "ALTER TABLE recruiter_contacts ADD COLUMN last_contact_date TEXT",
      "ALTER TABLE recruiter_contacts ADD COLUMN associated_job_ids_json TEXT DEFAULT '[]'",
      "ALTER TABLE recruiter_contacts ADD COLUMN contact_type TEXT DEFAULT 'Recruiter'",
      "ALTER TABLE recruiter_contacts ADD COLUMN company_domain TEXT",
      "ALTER TABLE recruiter_contacts ADD COLUMN location TEXT",
      "ALTER TABLE recruiter_contacts ADD COLUMN skills_json TEXT DEFAULT '[]'",
      "ALTER TABLE recruiter_contacts ADD COLUMN profile_evidence TEXT",
      "ALTER TABLE recruiter_contacts ADD COLUMN follow_up_date TEXT",
      "ALTER TABLE recruiter_contacts ADD COLUMN contact_method TEXT",
      "ALTER TABLE recruiter_contacts ADD COLUMN archived INTEGER DEFAULT 0",
      "ALTER TABLE recruiter_contacts ADD COLUMN last_verified_at TEXT",
      "ALTER TABLE approval_requests ADD COLUMN context_hash TEXT",
      "ALTER TABLE approval_requests ADD COLUMN expires_at TEXT",
      "ALTER TABLE agent_tasks ADD COLUMN browser_status TEXT",
      "ALTER TABLE agent_tasks ADD COLUMN current_step TEXT"
    ];
    for (const sql of phase15Migrations) {
      try {
        db.exec(sql);
      } catch {
        // Column already exists
      }
    }

    // LinkedIn Networking Workspace tables
    db.exec(`
      CREATE TABLE IF NOT EXISTS linkedin_hiring_posts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        canonical_key TEXT NOT NULL UNIQUE,
        job_title TEXT NOT NULL,
        company TEXT NOT NULL,
        hiring_author TEXT DEFAULT '',
        author_designation TEXT DEFAULT '',
        author_url TEXT DEFAULT '',
        location TEXT DEFAULT 'Bengaluru',
        experience_req TEXT DEFAULT '',
        posted_date TEXT DEFAULT '',
        post_url TEXT DEFAULT '',
        apply_url TEXT DEFAULT '',
        skills TEXT DEFAULT '',
        eligibility TEXT DEFAULT '',
        verification_status TEXT DEFAULT 'Partially Verified',
        search_query TEXT DEFAULT '',
        notes TEXT DEFAULT '',
        status TEXT DEFAULT 'New',
        created_at TEXT DEFAULT (datetime('now')),
        last_checked_at TEXT DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS linkedin_networking_contacts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        canonical_key TEXT NOT NULL UNIQUE,
        category TEXT NOT NULL,
        name TEXT NOT NULL,
        designation TEXT DEFAULT '',
        company TEXT DEFAULT '',
        linkedin_url TEXT DEFAULT '',
        location TEXT DEFAULT 'Bengaluru',
        source TEXT DEFAULT 'LinkedIn',
        relevant_job_title TEXT DEFAULT '',
        relevant_job_url TEXT DEFAULT '',
        aims_verification TEXT DEFAULT 'Unverified',
        verification_status TEXT DEFAULT 'Partially Verified',
        outreach_status TEXT DEFAULT 'Not Contacted',
        contacted_at TEXT DEFAULT '',
        follow_up_date TEXT DEFAULT '',
        search_query TEXT DEFAULT '',
        notes TEXT DEFAULT '',
        created_at TEXT DEFAULT (datetime('now')),
        last_checked_at TEXT DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS linkedin_outreach_drafts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        canonical_key TEXT NOT NULL UNIQUE,
        contact_id INTEGER,
        post_id INTEGER,
        channel TEXT DEFAULT 'linkedin',
        message_type TEXT NOT NULL,
        recipient_name TEXT NOT NULL,
        recipient_designation TEXT DEFAULT '',
        recipient_company TEXT DEFAULT '',
        recipient_email TEXT DEFAULT '',
        email_verified INTEGER DEFAULT 0,
        linkedin_url TEXT DEFAULT '',
        relevant_vacancy TEXT DEFAULT '',
        subject TEXT DEFAULT '',
        body TEXT NOT NULL,
        status TEXT DEFAULT 'Draft',
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS linkedin_research_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category TEXT NOT NULL,
        search_query TEXT DEFAULT '',
        results_found INTEGER DEFAULT 0,
        new_records INTEGER DEFAULT 0,
        updated_records INTEGER DEFAULT 0,
        duplicates_skipped INTEGER DEFAULT 0,
        errors_json TEXT DEFAULT '[]',
        status TEXT DEFAULT 'completed',
        agent_mode TEXT DEFAULT 'playwright_cdp_bridge',
        started_at TEXT DEFAULT (datetime('now')),
        completed_at TEXT DEFAULT (datetime('now'))
      );
    `);

    const linkedinNetMigrations = [
      "ALTER TABLE linkedin_networking_contacts ADD COLUMN relevance_score INTEGER DEFAULT 0",
      "ALTER TABLE linkedin_networking_contacts ADD COLUMN relevance_reasons TEXT DEFAULT ''",
      "ALTER TABLE linkedin_networking_contacts ADD COLUMN last_contact_date TEXT DEFAULT ''",
      "ALTER TABLE linkedin_networking_contacts ADD COLUMN reply_status TEXT DEFAULT 'No Reply'",
      "ALTER TABLE linkedin_networking_contacts ADD COLUMN company_type TEXT DEFAULT 'Startup'",
      "ALTER TABLE linkedin_networking_contacts ADD COLUMN provider_source TEXT DEFAULT 'CareerOS'",
      "ALTER TABLE linkedin_hiring_posts ADD COLUMN company_type TEXT DEFAULT 'Startup'",
      "ALTER TABLE linkedin_hiring_posts ADD COLUMN relevance_score INTEGER DEFAULT 0",
      "ALTER TABLE linkedin_networking_contacts ADD COLUMN entity_type TEXT DEFAULT 'Individual'",
      "ALTER TABLE linkedin_networking_contacts ADD COLUMN verified_email TEXT DEFAULT ''",
      "ALTER TABLE linkedin_networking_contacts ADD COLUMN email_verified INTEGER DEFAULT 0",
      "ALTER TABLE linkedin_networking_contacts ADD COLUMN channel_used TEXT DEFAULT ''",
      "ALTER TABLE linkedin_networking_contacts ADD COLUMN message_version_sent TEXT DEFAULT ''",
      "ALTER TABLE linkedin_networking_contacts ADD COLUMN last_response_date TEXT DEFAULT ''",
      "ALTER TABLE linkedin_outreach_drafts ADD COLUMN quality_score REAL DEFAULT 0",
      "ALTER TABLE linkedin_outreach_drafts ADD COLUMN quality_breakdown_json TEXT DEFAULT '{}'",
      "ALTER TABLE linkedin_outreach_drafts ADD COLUMN include_resume_attachment INTEGER DEFAULT 0"
    ];
    for (const sql of linkedinNetMigrations) {
      try { db.exec(sql); } catch { /* already exists */ }
    }

    // Startup Opportunity Radar tables (Phase 32)
    db.exec(`
      CREATE TABLE IF NOT EXISTS startup_radar_sources (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        priority_rank INTEGER DEFAULT 99,
        enabled INTEGER DEFAULT 1,
        integration_method TEXT NOT NULL,
        base_url TEXT DEFAULT '',
        status_note TEXT DEFAULT '',
        last_successful_sync TEXT DEFAULT '',
        last_error TEXT DEFAULT '',
        discovered_count INTEGER DEFAULT 0,
        verified_count INTEGER DEFAULT 0,
        updated_at TEXT DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS startup_directory (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        canonical_key TEXT NOT NULL UNIQUE,
        company_name TEXT NOT NULL,
        website_url TEXT DEFAULT '',
        career_url TEXT DEFAULT '',
        location TEXT DEFAULT 'Bengaluru',
        industry TEXT DEFAULT 'Technology',
        startup_stage TEXT DEFAULT 'Unknown',
        founder_profile TEXT DEFAULT '',
        hr_profile TEXT DEFAULT '',
        source TEXT DEFAULT '',
        open_job_count INTEGER DEFAULT 0,
        last_checked_at TEXT DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS startup_radar_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        canonical_key TEXT NOT NULL UNIQUE,
        job_id INTEGER,
        company TEXT NOT NULL,
        job_title TEXT NOT NULL,
        description TEXT DEFAULT '',
        skills TEXT DEFAULT '',
        location TEXT DEFAULT '',
        remote_status TEXT DEFAULT 'Unknown',
        experience_req TEXT DEFAULT 'Unknown',
        salary TEXT DEFAULT '',
        job_type TEXT DEFAULT 'Full-time',
        startup_stage TEXT DEFAULT 'Unknown',
        industry TEXT DEFAULT 'Technology',
        primary_source TEXT NOT NULL,
        sources_json TEXT DEFAULT '[]',
        original_url TEXT DEFAULT '',
        apply_url TEXT DEFAULT '',
        posted_date TEXT DEFAULT '',
        first_discovered_at TEXT DEFAULT (datetime('now')),
        last_verified_at TEXT DEFAULT '',
        verification_status TEXT DEFAULT 'UNSUPPORTED',
        verification_reason TEXT DEFAULT '',
        eligibility_score INTEGER DEFAULT 0,
        eligibility_status TEXT DEFAULT 'Manual review',
        eligibility_reasons TEXT DEFAULT '',
        technical_score INTEGER DEFAULT 0,
        technical_reasons TEXT DEFAULT '',
        priority_score INTEGER DEFAULT 0,
        priority_tier TEXT DEFAULT 'Manual review',
        saved INTEGER DEFAULT 0,
        application_status TEXT DEFAULT 'Not Applied',
        notes TEXT DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS startup_radar_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        trigger_type TEXT DEFAULT 'manual',
        sources_attempted INTEGER DEFAULT 0,
        sources_succeeded INTEGER DEFAULT 0,
        sources_failed INTEGER DEFAULT 0,
        jobs_discovered INTEGER DEFAULT 0,
        jobs_new INTEGER DEFAULT 0,
        jobs_updated INTEGER DEFAULT 0,
        duplicates_merged INTEGER DEFAULT 0,
        errors_json TEXT DEFAULT '[]',
        status TEXT DEFAULT 'completed',
        started_at TEXT DEFAULT (datetime('now')),
        completed_at TEXT DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_startup_radar_jobs_loc ON startup_radar_jobs(location);
      CREATE INDEX IF NOT EXISTS idx_startup_radar_jobs_tier ON startup_radar_jobs(priority_tier);
      CREATE INDEX IF NOT EXISTS idx_startup_radar_jobs_saved ON startup_radar_jobs(saved);

      -- Phase 33: Gmail Application Centre, Suppression List, and Daily 10 AM Scheduler
      CREATE TABLE IF NOT EXISTS gmail_application_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        canonical_key TEXT NOT NULL UNIQUE,
        job_id INTEGER,
        application_id INTEGER,
        contact_id INTEGER,
        company TEXT NOT NULL,
        job_title TEXT NOT NULL,
        recipient_name TEXT DEFAULT '',
        recipient_email TEXT DEFAULT '',
        recipient_source TEXT DEFAULT '',
        email_verified INTEGER DEFAULT 0,
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        resume_pdf_path TEXT DEFAULT '',
        cover_letter_path TEXT DEFAULT '',
        resume_version_id INTEGER,
        gmail_draft_id TEXT DEFAULT '',
        gmail_message_id TEXT DEFAULT '',
        gmail_thread_id TEXT DEFAULT '',
        queue_type TEXT DEFAULT 'application',
        status TEXT DEFAULT 'draft_ready',
        approved_at TEXT DEFAULT '',
        sent_at TEXT DEFAULT '',
        reply_detected_at TEXT DEFAULT '',
        reply_classification TEXT DEFAULT '',
        error_message TEXT DEFAULT '',
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS contact_suppression_list (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email_or_url TEXT NOT NULL UNIQUE,
        reason TEXT DEFAULT 'user_opt_out',
        created_at TEXT DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS daily_automation_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        schedule_time_ist TEXT DEFAULT '10:00',
        daily_send_limit INTEGER DEFAULT 15,
        scheduler_installed INTEGER DEFAULT 0,
        last_run_at TEXT DEFAULT '',
        last_run_status TEXT DEFAULT '',
        next_run_ist TEXT DEFAULT '',
        updated_at TEXT DEFAULT (datetime('now'))
      );

      INSERT OR IGNORE INTO daily_automation_config (id, schedule_time_ist, daily_send_limit) VALUES (1, '10:00', 15);
      CREATE INDEX IF NOT EXISTS idx_gmail_queue_status ON gmail_application_queue(status);
      CREATE INDEX IF NOT EXISTS idx_gmail_queue_email ON gmail_application_queue(recipient_email);
    `);
  } catch {
    // Safe fallback
  }
}
