import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createDb, getProfile, upsertAlumni, upsertContact, upsertHiringPost, upsertJob, upsertReferral } from '../server/db.js';
import { exportCsvString, exportWorkbookBuffer, importPilotWorkbooks } from '../server/excelService.js';
import { createCareerPilotServer } from '../server/index.js';
import { matchJobToProfile } from '../server/matcher.js';
import { generateLinkedInMessage, generateReferralEmail, MESSAGE_TYPES } from '../server/messageGenerator.js';

function makeTempDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'careerpilot-test-'));
  const dbPath = path.join(dir, 'test.db');
  return { db: createDb(dbPath), dir };
}

test('SQLite creates all 9 Phase-1 tables and prevents duplicates', () => {
  const { db, dir } = makeTempDb();
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
    for (const required of ['jobs', 'hiring_posts', 'contacts', 'alumni', 'referrals', 'messages', 'applications', 'followups', 'research_runs']) {
      assert.ok(tables.includes(required), `Missing SQLite table: ${required}`);
    }

    const j1 = upsertJob(db, { title: 'Java Developer', company: 'Acme', apply_url: 'https://jobs.example.com/1' });
    const j2 = upsertJob(db, { title: 'Java Developer', company: 'Acme', apply_url: 'https://jobs.example.com/1/' });
    assert.equal(j1.inserted, true);
    assert.equal(j2.inserted, false);

    const hp1 = upsertHiringPost(db, { company: 'InspironLabs', job_title: 'AI Engineer', source_url: 'https://linkedin.com/in/mohan' });
    const hp2 = upsertHiringPost(db, { company: 'InspironLabs', job_title: 'AI Engineer', source_url: 'https://linkedin.com/in/mohan/' });
    assert.equal(hp1.inserted, true);
    assert.equal(hp2.inserted, false);

    const a1 = upsertAlumni(db, { name: 'Rakshith', company: 'Imaginovation', source_url: 'https://linkedin.com/in/rakshak1344' });
    const a2 = upsertAlumni(db, { name: 'Rakshith', company: 'Imaginovation', source_url: 'https://linkedin.com/in/rakshak1344/' });
    assert.equal(a1.inserted, true);
    assert.equal(a2.inserted, false);

    const r1 = upsertReferral(db, { name: 'Himali', company: 'Bosch', source_url: 'https://linkedin.com/in/himali' });
    const r2 = upsertReferral(db, { name: 'Himali', company: 'Bosch', source_url: 'https://linkedin.com/in/himali/' });
    assert.equal(r1.inserted, true);
    assert.equal(r2.inserted, false);

    const c1 = upsertContact(db, { name: 'Aditi', company: 'SAP', source_url: 'https://linkedin.com/in/aditi' });
    const c2 = upsertContact(db, { name: 'Aditi', company: 'SAP', source_url: 'https://linkedin.com/in/aditi/' });
    assert.equal(c1.inserted, true);
    assert.equal(c2.inserted, false);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Resume matching, all 5 LinkedIn message types, and verified-only email generator', () => {
  const { db, dir } = makeTempDb();
  try {
    const profile = getProfile(db);
    const match = matchJobToProfile({
      title: 'Java Spring Boot Developer (Fresher)',
      company: 'Hevo Data',
      location: 'Bengaluru',
      experience_req: '0-1 years',
      required_skills: 'Java, Spring Boot, Hibernate, MySQL, React, REST APIs',
    }, profile);
    assert.ok(match.match_score >= 85);

    const contact = {
      name: 'Rakshith Gajendra',
      company: 'Imaginovation',
      designation: 'Software Engineer',
      aims_education_verified: 'Verified (AIMS Institutes)',
      email: '',
      email_verified: 0,
    };

    for (const messageType of MESSAGE_TYPES) {
      const msg = generateLinkedInMessage({ contact, job: null, profile, messageType });
      assert.ok(msg.includes('Rakshith'));
      assert.ok(msg.includes('Imaginovation'));
    }

    const emailUnverified = generateReferralEmail({ contact, job: null, profile });
    assert.equal(emailUnverified.email_verified, false);
    assert.equal(emailUnverified.recipient_email, '');

    const emailVerified = generateReferralEmail({
      contact: { ...contact, email: 'Sheetal.k@inspironlabs.com', email_verified: 1 },
      job: null,
      profile,
    });
    assert.equal(emailVerified.email_verified, true);
    assert.equal(emailVerified.recipient_email, 'Sheetal.k@inspironlabs.com');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Excel pilot import into 9 tables, export, and REST API roundtrip', async () => {
  const { db, dir } = makeTempDb();
  const server = createCareerPilotServer(db);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const stats = await importPilotWorkbooks(db);
    assert.equal(stats.hiringPostsImported, 10);
    assert.equal(stats.contactsImported, 10);
    assert.equal(stats.alumniImported, 10);
    assert.equal(stats.referralsImported, 10);
    assert.equal(stats.messagesImported, 15);
    assert.ok(stats.jobsImported >= 80);

    const dash = await fetch(`${baseUrl}/api/dashboard`).then((r) => r.json());
    assert.equal(dash.metrics.hrContacts, 10);
    assert.equal(dash.metrics.alumniContacts, 10);
    assert.equal(dash.metrics.potentialReferrers, 10);
    assert.equal(dash.metrics.messagesPrepared, 15);

    const contactsRes = await fetch(`${baseUrl}/api/contacts`).then((r) => r.json());
    const hr = contactsRes.items[0];
    const draftRes = await fetch(`${baseUrl}/api/drafts/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contactTable: 'contacts', contactId: hr.id, channel: 'linkedin', messageType: 'HR job enquiry' }),
    }).then((r) => r.json());
    assert.ok(draftRes.item.body.includes(hr.name.split(' ')[0]));

    await fetch(`${baseUrl}/api/outreach/mark-contacted`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contactTable: 'contacts', contactId: hr.id }),
    });
    const followups = await fetch(`${baseUrl}/api/followups`).then((r) => r.json());
    assert.ok(followups.items.some((f) => f.contact_id === hr.id && f.follow_up_date));

    const xlsxBuf = await exportWorkbookBuffer(db);
    assert.ok(xlsxBuf.byteLength > 2000);
    const csv = exportCsvString(db, 'jobs');
    assert.ok(csv.includes('title,company,location'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
