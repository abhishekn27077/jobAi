import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDatabase } from '../db/schema.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const OUTPUT_DIR = path.join(ROOT_DIR, 'output');

const PROTECTED_DIGEST_FILES = new Set([
  'CareerOS_Master_Job_Tracker.xlsx',
  'CareerOS_My_Job_Shortlist.xlsx',
  'CareerOS_Startup_Opportunity_Radar.xlsx',
  'CareerOS_Complete_Application_Tracker.xlsx',
  'Bengaluru_Networking_Pilot_2026.xlsx',
]);

const PROTECTED_AUDIT_FILES = new Set([
  'bangalore_startup_map_results.json',
]);

function safeUnlink(filePath) {
  try {
    const stat = fs.statSync(filePath);
    fs.unlinkSync(filePath);
    return stat.size;
  } catch {
    return 0;
  }
}

export function runRetentionCleanup(db = getDatabase(), {
  retentionDays = 2,
  dryRun = false,
  vacuum = true,
} = {}) {
  const days = Math.max(1, Number(retentionDays) || 2);
  const cutoffMs = Date.now() - days * 86400 * 1000;
  const sqlCutoff = `-${days} days`;

  const filesRemoved = [];
  let bytesFreed = 0;

  // 0. Always clear leaked test DBs & old DB backups so data/ never bloats to GBs
  for (const sub of ['test_db', 'backups']) {
    const dir = path.join(ROOT_DIR, 'data', sub);
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      const fullPath = path.join(dir, name);
      try {
        const st = fs.statSync(fullPath);
        if (!st.isFile()) continue;
        if (sub === 'backups' && st.mtimeMs >= cutoffMs) continue;
        if (!dryRun) bytesFreed += safeUnlink(fullPath);
        else bytesFreed += st.size;
        filesRemoved.push(path.relative(ROOT_DIR, fullPath));
      } catch { /* ignore */ }
    }
  }

  // 1. Prune ALL old dated Excel digests (user downloads on-demand from dashboard)
  const digestsDir = path.join(OUTPUT_DIR, 'digests');
  if (fs.existsSync(digestsDir)) {
    for (const name of fs.readdirSync(digestsDir)) {
      if (PROTECTED_DIGEST_FILES.has(name)) continue;
      if (!name.endsWith('.xlsx')) continue;
      const fullPath = path.join(digestsDir, name);
      const st = fs.statSync(fullPath);
      if (st.isFile() && (/^CareerOS_New_Jobs_/.test(name) || st.mtimeMs < cutoffMs)) {
        if (!dryRun) bytesFreed += safeUnlink(fullPath);
        else bytesFreed += st.size;
        filesRemoved.push(path.relative(ROOT_DIR, fullPath));
      }
    }
  }

  // 2. Prune old run reports (> retentionDays)
  const reportsDir = path.join(OUTPUT_DIR, 'reports');
  if (fs.existsSync(reportsDir)) {
    for (const name of fs.readdirSync(reportsDir)) {
      const fullPath = path.join(reportsDir, name);
      const st = fs.statSync(fullPath);
      if (st.isFile() && st.mtimeMs < cutoffMs) {
        if (!dryRun) bytesFreed += safeUnlink(fullPath);
        else bytesFreed += st.size;
        filesRemoved.push(path.relative(ROOT_DIR, fullPath));
      }
    }
  }

  // 3. Prune old audit exports (keep bangalore_startup_map_results.json)
  const auditsDir = path.join(OUTPUT_DIR, 'audits');
  if (fs.existsSync(auditsDir)) {
    for (const name of fs.readdirSync(auditsDir)) {
      if (PROTECTED_AUDIT_FILES.has(name)) continue;
      const fullPath = path.join(auditsDir, name);
      const st = fs.statSync(fullPath);
      if (st.isFile() && st.mtimeMs < cutoffMs) {
        if (!dryRun) bytesFreed += safeUnlink(fullPath);
        else bytesFreed += st.size;
        filesRemoved.push(path.relative(ROOT_DIR, fullPath));
      }
    }
  }

  // 4. Prune stale giant pipeline dumps in output/ root
  for (const name of ['career_pipeline.json', 'career_pipeline.csv']) {
    const fullPath = path.join(OUTPUT_DIR, name);
    if (fs.existsSync(fullPath)) {
      const st = fs.statSync(fullPath);
      if (st.isFile() && st.mtimeMs < cutoffMs) {
        if (!dryRun) bytesFreed += safeUnlink(fullPath);
        else bytesFreed += st.size;
        filesRemoved.push(path.relative(ROOT_DIR, fullPath));
      }
    }
  }

  // 5. Prune old generated resumes/cover letters (> retentionDays) not linked to active applications
  const activeJobIds = new Set();
  try {
    const rows = db.prepare('SELECT job_id FROM applications WHERE job_id IS NOT NULL').all();
    for (const r of rows) activeJobIds.add(String(r.job_id));
  } catch { /* ignore if table missing */ }

  for (const sub of ['resumes', 'cover_letters']) {
    const dir = path.join(OUTPUT_DIR, sub);
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      const fullPath = path.join(dir, name);
      const st = fs.statSync(fullPath);
      if (!st.isFile()) continue;
      const prefix = name.split('_')[0];
      const isSyntheticTest = /Phase9AppTestCorp|Idempotent_Apps_Inc|Test_Intelligence_Co|Apex_Fintech_Solutions|WorkflowAuditCorp|TrueID|TestCorp|Apex_Labs/i.test(name);
      if (activeJobIds.has(prefix) && !isSyntheticTest) continue;
      if (st.mtimeMs < cutoffMs || isSyntheticTest) {
        if (!dryRun) bytesFreed += safeUnlink(fullPath);
        else bytesFreed += st.size;
        filesRemoved.push(path.relative(ROOT_DIR, fullPath));
      }
    }
  }

  // 6. Prune old non-essential database history rows (> retentionDays)
  const dbRemoved = {};
  const deleteByTime = (table, col) => {
    try {
      if (dryRun) {
        dbRemoved[table] = db.prepare(`SELECT COUNT(*) AS c FROM "${table}" WHERE datetime("${col}") < datetime('now', ?)`).get(sqlCutoff).c;
      } else {
        const res = db.prepare(`DELETE FROM "${table}" WHERE datetime("${col}") < datetime('now', ?)`).run(sqlCutoff);
        dbRemoved[table] = Number(res.changes || 0);
      }
    } catch {
      dbRemoved[table] = 0;
    }
  };

  deleteByTime('scan_history', 'scanned_at');
  deleteByTime('activity_audit_log', 'created_at');
  deleteByTime('automation_runs', 'started_at');
  deleteByTime('email_sync_history', 'synced_at');
  deleteByTime('digest_export_items', 'created_at');
  deleteByTime('digest_exports', 'created_at');

  // Keep latest 3 history rows even if older
  for (const [table, col] of [
    ['master_tracker_history', 'created_at'],
    ['linkedin_research_runs', 'started_at'],
  ]) {
    try {
      const keepIds = db.prepare(`SELECT id FROM "${table}" ORDER BY id DESC LIMIT 3`).all().map((r) => r.id);
      if (!keepIds.length) {
        dbRemoved[table] = 0;
        continue;
      }
      const placeholders = keepIds.map(() => '?').join(',');
      if (dryRun) {
        dbRemoved[table] = db.prepare(`SELECT COUNT(*) AS c FROM "${table}" WHERE id NOT IN (${placeholders}) AND datetime("${col}") < datetime('now', ?)`).get(...keepIds, sqlCutoff).c;
      } else {
        const res = db.prepare(`DELETE FROM "${table}" WHERE id NOT IN (${placeholders}) AND datetime("${col}") < datetime('now', ?)`).run(...keepIds, sqlCutoff);
        dbRemoved[table] = Number(res.changes || 0);
      }
    } catch {
      dbRemoved[table] = 0;
    }
  }

  // Prune old unapplied, unsaved jobs (> retentionDays) while strictly preserving applied/saved/shortlisted/interview/offer
  try {
    const jobWhere = `
      datetime(COALESCE(last_seen_at, updated_at, created_at)) < datetime('now', ?)
      AND id NOT IN (SELECT job_id FROM applications WHERE job_id IS NOT NULL)
      AND lower(COALESCE(status, 'new')) IN ('new', 'skipped', 'rejected', 'archived', '')
    `;
    if (dryRun) {
      dbRemoved.jobs = db.prepare(`SELECT COUNT(*) AS c FROM jobs WHERE ${jobWhere}`).get(sqlCutoff).c;
    } else {
      db.prepare(`DELETE FROM job_evaluations WHERE job_id IN (SELECT id FROM jobs WHERE ${jobWhere})`).run(sqlCutoff);
      const res = db.prepare(`DELETE FROM jobs WHERE ${jobWhere}`).run(sqlCutoff);
      dbRemoved.jobs = Number(res.changes || 0);
    }
  } catch {
    dbRemoved.jobs = 0;
  }

  const totalDbRowsRemoved = Object.values(dbRemoved).reduce((sum, n) => sum + Number(n || 0), 0);

  if (!dryRun && vacuum && totalDbRowsRemoved > 0) {
    try {
      db.exec('PRAGMA optimize; VACUUM;');
    } catch { /* ignore if another connection holds lock */ }
  }

  return {
    ok: true,
    retentionDays: days,
    dryRun,
    filesRemovedCount: filesRemoved.length,
    bytesFreed,
    mbFreed: Number((bytesFreed / (1024 * 1024)).toFixed(2)),
    dbRemoved,
    totalDbRowsRemoved,
    sampleFilesRemoved: filesRemoved.slice(0, 15),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const dryRun = process.argv.includes('--dry-run');
  const result = runRetentionCleanup(getDatabase(), { retentionDays: 2, dryRun });
  console.log(JSON.stringify(result, null, 2));
}
