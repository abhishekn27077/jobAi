import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildJobSpecificSearchShortcuts,
  computeContactRelevanceScore,
  generateJobOutreachDraft,
  extractJobSkillTerms
} from '../src/intelligence/recruiterDiscoveryService.js';

test('Phase 21: buildJobSpecificSearchShortcuts encodes company & skills across all 3 priority tiers', () => {
  const job = {
    id: 42,
    title: 'Junior Java Developer',
    company: 'Acme & Co',
    description: 'Looking for Core Java, Spring Boot, MySQL, React skills.'
  };
  const skills = extractJobSkillTerms(job);
  assert.ok(skills.includes('Java'));
  assert.ok(skills.includes('Spring Boot'));

  const sc = buildJobSpecificSearchShortcuts(job, 'acme.com', skills);
  assert.ok(sc.priority1Employees.length >= 3);
  assert.ok(sc.priority2Recruiters.length >= 2);
  assert.ok(sc.priority3Managers.length >= 2);
  assert.ok(sc.companyDomainSearch.length >= 1);
  assert.ok(sc.priority1Employees[0].url.includes(encodeURIComponent('Acme & Co')));
  assert.ok(sc.priority1Employees[2].url.includes('site%3Alinkedin.com%2Fin'));
});

test('Phase 21: computeContactRelevanceScore prioritizes relevant employees/recruiters over senior executives', () => {
  const javaDev = computeContactRelevanceScore({ role: 'Java Spring Boot Developer', profile_url: 'https://linkedin.com/in/dev', jobSkills: ['Java', 'Spring Boot'] });
  const recruiter = computeContactRelevanceScore({ role: 'Technical Recruiter', profile_url: 'https://linkedin.com/in/rec' });
  const vp = computeContactRelevanceScore({ role: 'VP of Engineering', profile_url: 'https://linkedin.com/in/vp' });

  assert.ok(javaDev > recruiter);
  assert.ok(recruiter > vp);
  assert.ok(javaDev >= 80);
});

test('Phase 21: generateJobOutreachDraft supports Stage 1, Stage 2, Stage 3, and Email without exaggeration', () => {
  const job = { id: 99, title: 'Associate Software Engineer', company: 'Groww', url: 'https://boards.greenhouse.io/groww/jobs/99', description: 'Java Spring Boot' };

  const s1 = generateJobOutreachDraft({ job, recipientName: 'Rohan', stage: 'stage_1_connect', channel: 'linkedin' });
  assert.ok(s1.body.includes('Rohan'));
  assert.ok(s1.body.includes('Groww'));
  assert.ok(!/refer/i.test(s1.body)); // Stage 1 does not force referral ask

  const s2 = generateJobOutreachDraft({ job, recipientName: 'Rohan', stage: 'stage_2_conversation', channel: 'linkedin' });
  assert.ok(s2.body.includes('Rohan'));
  assert.ok(s2.body.includes('NEARVIA'));

  const s3 = generateJobOutreachDraft({ job, recipientName: 'Rohan', stage: 'stage_3_referral', channel: 'linkedin' });
  assert.ok(s3.body.includes('https://boards.greenhouse.io/groww/jobs/99'));
  assert.ok(s3.body.includes('referring me'));
  assert.ok(s3.body.includes('MCA 2026'));

  const email = generateJobOutreachDraft({ job, recipientName: 'Priya', stage: 'stage_3_referral', channel: 'email' });
  assert.ok(email.subject.includes('Groww'));
  assert.ok(email.body.includes('Priya'));
  assert.ok(email.body.includes('Associate Software Engineer'));
});
