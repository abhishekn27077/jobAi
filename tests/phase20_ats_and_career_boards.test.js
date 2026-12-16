import test from 'node:test';
import assert from 'node:assert/strict';
import { detectAtsFromUrl, discoverCompanyCareerBoards } from '../src/discovery/careerBoardDiscovery.js';
import { getAtsPlatformAudit } from '../src/discovery/additionalAtsClients.js';
import { classifyJobFreshness, FRESHNESS_STATES } from '../src/matcher/qualityDetector.js';
import { runCareerOsDailyWorkflow } from '../src/scheduler/careerosDaily.js';

test('Phase 20 ATS Audit: detectAtsFromUrl identifies all 10 ATS platforms accurately', () => {
  assert.equal(detectAtsFromUrl('https://boards.greenhouse.io/groww/jobs/123')?.portal, 'greenhouse');
  assert.equal(detectAtsFromUrl('https://jobs.lever.co/zeta/abc-123')?.portal, 'lever');
  assert.equal(detectAtsFromUrl('https://jobs.ashbyhq.com/linear/xyz')?.portal, 'ashby');
  assert.equal(detectAtsFromUrl('https://apply.workable.com/mercari-india/j/123')?.portal, 'workable');
  assert.equal(detectAtsFromUrl('https://jobs.smartrecruiters.com/Gloify/999')?.portal, 'smartrecruiters');
  assert.equal(detectAtsFromUrl('https://bunq.recruitee.com/o/java-dev')?.portal, 'recruitee');
  assert.equal(detectAtsFromUrl('https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/123')?.portal, 'workday');
  assert.equal(detectAtsFromUrl('https://careers-acme.icims.com/jobs/1234/java/job')?.portal, 'icims');
  assert.equal(detectAtsFromUrl('https://jobs.jobvite.com/logitech/job/oXYZ')?.portal, 'jobvite');
  assert.equal(detectAtsFromUrl('https://acme.applytojob.com/apply/AbC123/Java-Dev')?.portal, 'jazzhr');
});

test('Phase 20 Freshness: unknown posting dates are never silently labeled fresh', () => {
  const now = new Date();
  const twoDaysAgo = new Date(now.getTime() - 2 * 86400000).toISOString();
  const fifteenDaysAgo = new Date(now.getTime() - 15 * 86400000).toISOString();
  const fortyDaysAgo = new Date(now.getTime() - 40 * 86400000).toISOString();

  assert.equal(classifyJobFreshness({ posted_at: twoDaysAgo }), FRESHNESS_STATES.RECENTLY_POSTED);
  assert.equal(classifyJobFreshness({ posted_at: fifteenDaysAgo }), FRESHNESS_STATES.OLDER_ACTIVE);
  assert.equal(classifyJobFreshness({ posted_at: fortyDaysAgo }), FRESHNESS_STATES.STALE);
  assert.equal(classifyJobFreshness({ posted_at: null }), FRESHNESS_STATES.UNKNOWN_DATE);
  assert.equal(classifyJobFreshness({ status: 'expired', posted_at: twoDaysAgo }), FRESHNESS_STATES.EXPIRED);
});

test('Phase 20 ATS Audit: getAtsPlatformAudit lists all 10 platforms with $0 cost', () => {
  const audit = getAtsPlatformAudit();
  assert.equal(audit.length, 10);
  assert.ok(audit.every(a => a.free === true));
});

test('Phase 20 Career-Board Discovery: caches discovered ATS boards safely', async () => {
  const report = await discoverCompanyCareerBoards({ limit: 3, fetchBoards: false });
  assert.ok(report.companiesChecked <= 3);
  assert.equal(Array.isArray(report.errors), true);
});

test('Phase 20 Daily Report: runCareerOsDailyWorkflow outputs all Section 13 metrics', async () => {
  const report = await runCareerOsDailyWorkflow({
    skipSweep: true,
    fetchBoards: false,
    fetchPublicDomain: false,
    contactLimit: 2
  });
  assert.equal(report.costIncurred, '$0');
  assert.equal(report.databaseIntegrity, true);
  assert.equal(typeof report.unknownPostingDates, 'number');
  assert.equal(typeof report.freshJobs, 'number');
  assert.equal(typeof report.highFitJobs, 'number');
  assert.equal(typeof report.jobsWithValidApplyLinks, 'number');
  assert.equal(report.atsBreakdown.length, 10);
});
