import assert from 'node:assert/strict';
import test from 'node:test';
import { getDatabase } from '../src/db/schema.js';
import {
  addWorkingDaysIso,
  CONTACT_STATUSES,
  generateOutreachDraft,
  getLinkedInNetworkingOverview,
  importPilotExcelToCareerOs,
  isCompanyLinkedInUrl,
  isValidIndividualLinkedInUrl,
  normalizeExistingContacts,
  OUTREACH_MESSAGE_TYPES,
  runBengaluruResearch,
  scoreOutreachDraft,
  suggestImprovedDraft,
  upsertHiringPost,
  upsertNetworkingContact,
  VERIFICATION_STATUSES,
} from '../src/networking/linkedinNetworkingService.js';

test('CareerOS Professional LinkedIn & Email Outreach Upgrade: channel separation, verification, quality score, mailto/URL guards, and follow-up scheduling', async () => {
  const db = getDatabase();
  const imp = await importPilotExcelToCareerOs(db);
  assert.equal(imp.ok, true);

  normalizeExistingContacts(db);

  const research = await runBengaluruResearch(db, { fresherOnly: true });
  assert.equal(research.ok, true);
  assert.ok(research.providers.some((p) => p.name.includes('Clay') && p.status === 'not_configured'));
  assert.ok(research.providers.some((p) => p.name.includes('LinkedIn') && p.status === 'disabled_by_policy'));

  assert.equal(CONTACT_STATUSES.length, 9);
  assert.ok(CONTACT_STATUSES.includes('DRAFT READY'));
  assert.ok(CONTACT_STATUSES.includes('REFERRAL RECEIVED'));
  assert.equal(VERIFICATION_STATUSES.length, 7);

  // URL & company page guards
  assert.equal(isValidIndividualLinkedInUrl('https://www.linkedin.com/in/rashi-sharma/'), true);
  assert.equal(isValidIndividualLinkedInUrl('https://www.linkedin.com/company/lenskart/'), false);
  assert.equal(isCompanyLinkedInUrl('https://www.linkedin.com/company/lenskart/'), true);
  assert.equal(isValidIndividualLinkedInUrl('not-a-url'), false);

  // 5 working days calculation (Fri 2026-12-11 -> Fri 2026-12-18)
  assert.equal(addWorkingDaysIso('2026-12-11', 5), '2026-12-18');

  const ov = getLinkedInNetworkingOverview(db);
  assert.ok(ov.counts.totalContacts >= 10);
  assert.ok(ov.counts.hiringPosts >= 10);
  assert.ok(ov.counts.hrContacts >= 10);
  assert.ok(ov.counts.aimsAlumni >= 10);
  assert.ok(ov.counts.referrers >= 10);
  assert.equal(typeof ov.counts.hiringManagers, 'number');

  // Duplicate prevention
  const dupPost = upsertHiringPost(db, {
    job_title: ov.hiringPosts[0].job_title,
    company: ov.hiringPosts[0].company,
    post_url: ov.hiringPosts[0].post_url,
  });
  assert.equal(dupPost.action, 'updated');

  const dupContact = upsertNetworkingContact(db, {
    category: 'HR & Recruiters',
    name: ov.hrContacts[0].name,
    company: ov.hrContacts[0].company,
    linkedin_url: ov.hrContacts[0].linkedin_url,
  });
  assert.equal(dupContact.action, 'updated');

  const hr = ov.hrContacts[0];
  assert.ok(hr.relevance_score > 0);

  // Separate LinkedIn vs Email generation
  const liDraft = generateOutreachDraft(db, { contactId: hr.id, channel: 'linkedin', messageType: 'HR / Recruiter' });
  assert.equal(liDraft.channel, 'linkedin');
  assert.equal(liDraft.subject, '');
  assert.ok(liDraft.body.includes(hr.name.split(/\s+/)[0]));
  assert.ok(liDraft.quality_score >= 6 && liDraft.quality_score <= 10);

  const emNoResume = generateOutreachDraft(db, {
    contactId: hr.id,
    channel: 'email',
    messageType: 'HR / Recruiter',
    includeResumeAttachment: false,
  });
  assert.equal(emNoResume.channel, 'email');
  assert.ok(emNoResume.subject.length > 5);
  assert.equal(/attached my resume/i.test(emNoResume.body), false);

  const emWithResume = generateOutreachDraft(db, {
    contactId: hr.id,
    channel: 'email',
    messageType: 'HR / Recruiter',
    includeResumeAttachment: true,
  });
  assert.equal(/attached my resume/i.test(emWithResume.body), true);

  // Quality scoring rubric 0..10
  const q = scoreOutreachDraft({ body: emWithResume.body, subject: emWithResume.subject, channel: 'email', contact: hr });
  assert.ok(q.overall >= 7 && q.overall <= 10);
  assert.equal(typeof q.personalization, 'number');
  assert.equal(typeof q.relevance, 'number');

  // All 8 message types
  for (const mType of OUTREACH_MESSAGE_TYPES) {
    const d = generateOutreachDraft(db, { contactId: hr.id, channel: 'linkedin', messageType: mType });
    assert.ok(d.body.includes(hr.name.split(/\s+/)[0]));
  }

  // Compare improved version
  const cmp = suggestImprovedDraft(db, liDraft.id);
  assert.ok(cmp.suggested.body.length > 40);
  assert.ok(cmp.suggested.quality.overall >= 1);
});
