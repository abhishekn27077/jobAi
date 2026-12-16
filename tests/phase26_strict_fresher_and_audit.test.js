import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'careeros-phase26-'));
process.env.CAREEROS_DB_PATH = path.join(tempDir, 'test_career_vault.db');

const { getDatabase } = await import('../src/db/schema.js');
const { evaluateStrictFresherEligibility, evaluateJobFit } = await import('../src/matcher/scoringEngine.js');
const { classifyJobFreshness, FRESHNESS_STATES } = await import('../src/matcher/qualityDetector.js');
const { classifyCompanySize, COMPANY_SIZES } = await import('../src/intelligence/companyClassifier.js');
const { saveOrUpdateJob } = await import('../src/tracker/jobTracker.js');
const { executeUnifiedSearch } = await import('../src/discovery/unifiedSearchService.js');

test('Strict fresher mode excludes 1+/2+/5+ years, Senior/Lead, and flags unknown experience as NEEDS_VERIFICATION', () => {
  const fresher = evaluateStrictFresherEligibility({
    title: 'Software Engineer Trainee',
    description: 'Open to 2026 MCA freshers with 0-1 years experience in Java and SQL.'
  });
  assert.equal(fresher.status, 'ELIGIBLE');
  assert.equal(fresher.fresherEligible, true);

  const exp2Plus = evaluateStrictFresherEligibility({
    title: 'Java Developer',
    description: 'Requires 2+ years of experience building Spring Boot microservices.'
  });
  assert.equal(exp2Plus.status, 'EXPERIENCED_EXCLUDED');
  assert.equal(exp2Plus.fresherEligible, false);

  const exp1Plus = evaluateStrictFresherEligibility({
    title: 'Junior Frontend Developer',
    experience_min: 1,
    description: 'React developer with 1+ years experience.'
  });
  assert.equal(exp1Plus.status, 'EXPERIENCED_EXCLUDED');
  assert.equal(exp1Plus.fresherEligible, false);

  const unknownExp = evaluateStrictFresherEligibility({
    title: 'Junior Software Developer',
    description: 'Build web applications using Java and React.'
  });
  assert.equal(unknownExp.status, 'NEEDS_VERIFICATION');
  assert.equal(unknownExp.fresherEligible, false);

  const fitUnknown = evaluateJobFit({
    title: 'Junior Software Developer',
    company: 'UnknownCo',
    location: 'Bengaluru',
    description: 'Build web applications using Java and React.'
  });
  assert.equal(fitUnknown.fresherEligible, 0);
  assert.equal(fitUnknown.fresherStatus, 'NEEDS_VERIFICATION');
  assert.ok(typeof fitUnknown.skillMatchScore === 'number');
});

test('Freshness classification never treats created_at as posted_at and flags >30d as STALE', () => {
  const unknownDate = classifyJobFreshness({
    title: 'Java Developer',
    posted_at: null,
    created_at: new Date().toISOString()
  });
  assert.equal(unknownDate, FRESHNESS_STATES.UNKNOWN_DATE);

  const oldDate = new Date(Date.now() - 45 * 86400000).toISOString();
  assert.equal(classifyJobFreshness({ posted_at: oldDate }), FRESHNESS_STATES.STALE);

  const recentDate = new Date(Date.now() - 2 * 86400000).toISOString();
  assert.equal(classifyJobFreshness({ posted_at: recentDate }), FRESHNESS_STATES.RECENTLY_POSTED);
});

test('Company classifier assigns MNC, Mid-size, Startup, or Unknown without fabrication', () => {
  assert.equal(classifyCompanySize('Infosys Limited'), COMPANY_SIZES.MNC);
  assert.equal(classifyCompanySize('Thoughtworks'), COMPANY_SIZES.MID_SIZE);
  assert.equal(classifyCompanySize('Stealth AI Labs', 'Seed-stage Series A early-stage startup building agents'), COMPANY_SIZES.STARTUP);
  assert.equal(classifyCompanySize('Unrecognized Local Firm Pvt Ltd', 'Standard software role'), COMPANY_SIZES.UNKNOWN);
});

test('executeUnifiedSearch supports strictFresher, companySize, and strict posted_at datePosted filters', () => {
  const db = getDatabase();
  const todayIso = new Date().toISOString();
  const staleIso = new Date(Date.now() - 40 * 86400000).toISOString();

  saveOrUpdateJob({
    title: 'Graduate Java Trainee',
    company: 'Infosys',
    location: 'Bengaluru, India',
    url: 'https://careers.infosys.com/jobs/grad-java-1',
    source: 'greenhouse',
    postedAt: todayIso,
    experienceMin: 0,
    experienceMax: 1,
    description: 'MCA fresher 0-1 years Java Spring Boot SQL role.'
  });

  saveOrUpdateJob({
    title: 'Java Developer',
    company: 'Thoughtworks',
    location: 'Bengaluru, India',
    url: 'https://boards.greenhouse.io/thoughtworks/jobs/2',
    source: 'greenhouse',
    postedAt: staleIso,
    experienceMin: 2,
    experienceMax: 4,
    description: 'Requires 2+ years Java experience.'
  });

  const strictMnc = executeUnifiedSearch({
    strictFresher: true,
    companySize: 'MNC / Enterprise',
    datePosted: '7d',
    excludeNonMatching: false
  });
  assert.equal(strictMnc.results.length, 1);
  assert.equal(strictMnc.results[0].company, 'Infosys');
  assert.equal(strictMnc.results[0].company_size, 'MNC / Enterprise');

  const staleSearch = executeUnifiedSearch({
    strictFresher: true,
    datePosted: '7d',
    excludeNonMatching: false
  });
  assert.ok(!staleSearch.results.some(r => r.company === 'Thoughtworks'));
});
