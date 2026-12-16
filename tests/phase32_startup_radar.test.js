import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { getDatabase } from '../src/db/schema.js';
import {
  buildCanonicalKey,
  computeCombinedPriority,
  evaluateStartupEligibility,
  evaluateTechnicalMatch,
  generateStartupRadarExcel,
  getStartupRadarOverview,
  isSafeExternalUrl,
  refreshStartupRadar,
  seedStartupSourceRegistry,
  STARTUP_SOURCE_REGISTRY,
  upsertStartupRadarJob,
  verifyStartupJob,
} from '../src/startups/startupRadarService.js';

test('Phase 32 Startup Opportunity Radar: registry, SSRF guard, scoring separation, dedup, verification, Excel export', async () => {
  const db = getDatabase();
  seedStartupSourceRegistry(db);

  assert.equal(STARTUP_SOURCE_REGISTRY.length, 17);

  // SSRF guard
  assert.equal(isSafeExternalUrl('https://jobs.lever.co/example/123'), true);
  assert.equal(isSafeExternalUrl('http://127.0.0.1:3000/secret'), false);
  assert.equal(isSafeExternalUrl('http://192.168.1.5/admin'), false);
  assert.equal(isSafeExternalUrl('javascript:alert(1)'), false);

  // Disqualification overrides high technical score
  const seniorJava = {
    job_title: 'Senior Java Spring Boot Architect',
    description: 'Java, Spring Boot, Hibernate, JPA, MySQL, React.js, REST APIs, Python, 5+ years experience required.',
    location: 'Bengaluru',
    experience_req: '5+ yrs',
  };
  const eligSr = evaluateStartupEligibility(seniorJava);
  const techSr = evaluateTechnicalMatch(seniorJava);
  const priSr = computeCombinedPriority(eligSr, techSr);
  assert.equal(eligSr.disqualified, true);
  assert.ok(techSr.technical_score >= 60);
  assert.equal(priSr.priority_tier, 'Low priority');

  // Bengaluru fresher Java Full Stack qualifies as Apply first
  const fresherBlr = {
    job_title: 'Junior Java Full Stack Developer',
    description: 'Fresher 0-1 years. Java, Spring Boot, Hibernate, JPA, MySQL, React.js, REST APIs in Bengaluru. MCA/B.Tech eligible.',
    location: 'Bengaluru',
    experience_req: 'Fresher / 0-1 yrs',
    apply_url: 'https://example.com/jobs/junior-java-blr',
    company: 'TestStartup Pvt Ltd',
  };
  const eligFr = evaluateStartupEligibility(fresherBlr);
  const techFr = evaluateTechnicalMatch(fresherBlr);
  const priFr = computeCombinedPriority(eligFr, techFr);
  assert.equal(eligFr.disqualified, false);
  assert.equal(priFr.priority_tier, 'Apply first');

  // Verification checks
  assert.equal(verifyStartupJob(fresherBlr).verification_status, 'VERIFIED');
  assert.equal(
    verifyStartupJob({ ...fresherBlr, description: 'Please pay registration fee Rs 500 to apply.' }).verification_status,
    'MISMATCH'
  );
  assert.equal(
    verifyStartupJob({ ...fresherBlr, description: 'This position has been filled and is closed.' }).verification_status,
    'MISMATCH'
  );
  assert.equal(
    verifyStartupJob({ ...fresherBlr, apply_url: 'http://127.0.0.1:9999/bad' }).verification_status,
    'UNSUPPORTED'
  );

  // Canonical deduplication merges multi-source references
  const keyA = buildCanonicalKey({ original_url: 'https://example.com/job/42?utm_source=linkedin', company: 'Acme', job_title: 'SDE', location: 'Bengaluru' });
  const keyB = buildCanonicalKey({ original_url: 'https://example.com/job/42?utm_source=hasjob', company: 'Acme', job_title: 'SDE', location: 'Bengaluru' });
  assert.equal(keyA, keyB);

  const testUrl = 'https://example.com/phase32-dedup-test-job';
  const ins1 = upsertStartupRadarJob(db, {
    company: 'Phase32TestStartup',
    job_title: 'Junior Java Developer',
    description: 'Fresher Java Spring Boot MySQL React role in Bengaluru with hands-on REST APIs.',
    location: 'Bengaluru',
    primary_source: 'hasjob',
    original_url: testUrl,
    apply_url: testUrl,
  });
  const ins2 = upsertStartupRadarJob(db, {
    company: 'Phase32TestStartup',
    job_title: 'Junior Java Developer',
    description: 'Fresher Java Spring Boot MySQL React role in Bengaluru with hands-on REST APIs.',
    location: 'Bengaluru',
    primary_source: 'greenhouse',
    original_url: testUrl,
    apply_url: testUrl,
  });
  assert.equal(ins2.action, 'merged');
  const mergedRow = db.prepare('SELECT sources_json FROM startup_radar_jobs WHERE id = ?').get(ins1.id);
  const srcs = JSON.parse(mergedRow.sources_json);
  assert.ok(srcs.includes('hasjob') && srcs.includes('greenhouse'));

  // Cleanup synthetic test row
  db.prepare('DELETE FROM startup_radar_jobs WHERE id = ?').run(ins1.id);

  // Full refresh + Excel generation
  const refresh = await refreshStartupRadar(db, { triggerType: 'test' });
  assert.equal(refresh.ok, true);
  assert.ok(refresh.overview.counts.totalJobs > 0);
  assert.ok(fs.existsSync(refresh.excel.filePath));

  // Ensure regression overview works
  const ov = getStartupRadarOverview(db);
  assert.equal(ov.sources.length, 17);
  const excel = await generateStartupRadarExcel(db);
  assert.ok(fs.existsSync(excel.filePath));
});
