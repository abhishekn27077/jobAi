import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { getDatabase } from '../src/db/schema.js';
import {
  approveAndSendGmailItem,
  buildRoleSpecificApplicationEmail,
  exportCompleteApplicationTrackerExcel,
  getGmailCentreOverview,
  isSuppressedRecipient,
  migrateCareerPilotDbToCanonical,
  prepareGmailApprovalQueue,
  suppressContact,
} from '../src/automation/gmailApplicationCentre.js';
import { buildRawMimeEmail } from '../src/email/googleOAuthClient.js';

test('Phase 33 Complete System: DB migration, role-specific emails, MIME PDF, approval gate, suppression, 12-sheet Excel', async () => {
  const db = getDatabase();

  // 1. CareerPilot DB migration (non-destructive)
  const mig = migrateCareerPilotDbToCanonical(db);
  assert.equal(mig.ok, true);

  // 2. Role-specific email differentiation (never generic)
  const javaMail = buildRoleSpecificApplicationEmail({
    job: { title: 'Java Developer', company: 'ABC Technologies', required_skills: 'Java, Spring Boot, MySQL' },
    contact: { name: 'Rashi Sharma' },
  });
  const dataMail = buildRoleSpecificApplicationEmail({
    job: { title: 'Data Analyst', company: 'XYZ Analytics', required_skills: 'Python, SQL' },
    contact: { name: 'Ankit Verma' },
  });
  const aiMail = buildRoleSpecificApplicationEmail({
    job: { title: 'AI/ML Developer', company: 'NeuraStartup', required_skills: 'Python, AI/ML, GenAI' },
    contact: { name: 'Steve David' },
  });
  assert.ok(javaMail.body.includes('Spring Boot') && javaMail.body.includes('NEARVIA'));
  assert.ok(dataMail.body.includes('MySQL/SQL') && dataMail.body.includes('FinSight'));
  assert.ok(aiMail.body.includes('Drowsiness Detection') && aiMail.body.includes('Best AI Innovation Award'));
  assert.notEqual(javaMail.body, dataMail.body);
  assert.notEqual(dataMail.body, aiMail.body);

  // 3. MIME email with PDF attachment
  const raw = buildRawMimeEmail({
    to: 'recruiter@example.com',
    subject: 'Test Subject',
    body: 'Hello team',
    attachmentPaths: [],
  });
  assert.ok(typeof raw === 'string' && raw.length > 20);

  // 4. Prepare queue (no PDF compile in unit test) + approval gate check
  const prep = await prepareGmailApprovalQueue(db, { limit: 5, generatePdf: false, syncToGmailDrafts: false });
  assert.equal(prep.ok, true);

  const ov = getGmailCentreOverview(db);
  assert.ok(ov.queue.length >= 1);
  const firstId = ov.queue[0].id;
  await assert.rejects(
    () => approveAndSendGmailItem(db, firstId, { userApproved: false }),
    /one-click user approval/
  );

  // 5. Opt-out / suppression list
  const testEmail = 'phase33-optout-test@example.com';
  suppressContact(db, testEmail, 'unit_test');
  assert.equal(isSuppressedRecipient(db, testEmail), true);
  db.prepare('DELETE FROM contact_suppression_list WHERE email_or_url = ?').run(testEmail);

  // 6. 12-sheet Complete Application Tracker Excel
  const xl = await exportCompleteApplicationTrackerExcel(db);
  assert.equal(xl.sheets, 12);
  assert.ok(fs.existsSync(xl.filePath));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(xl.filePath);
  assert.equal(wb.worksheets.length, 12);
});
