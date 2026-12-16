import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'careeros-phase28-'));
process.env.CAREEROS_DB_PATH = path.join(tempDir, 'test_career_vault.db');

const { resolveOriginSourceFromUrl, normalizeFreehireJob } = await import('../src/discovery/freehireClient.js');
const { resolveSource } = await import('../src/discovery/sourceRegistry.js');
const { parseRelativePostedDate, parseExperienceText } = await import('../src/discovery/browserPortalCollector.js');
const { formatSourceSearchSummary } = await import('../src/discovery/discoveryService.js');
const { AGENT_TOOL_DEFINITIONS } = await import('../src/agent/agentBridge.js');

test('Phase 28: FreeHire attributes direct origin portals and never substitutes created_at for posted_at', () => {
  assert.equal(resolveOriginSourceFromUrl('https://www.linkedin.com/jobs/view/123456/'), 'linkedin');
  assert.equal(resolveOriginSourceFromUrl('https://www.naukri.com/job-listings-java-123'), 'naukri');
  assert.equal(resolveOriginSourceFromUrl('https://www.hirist.tech/j/java-dev-123'), 'hirist');
  assert.equal(resolveOriginSourceFromUrl('https://cutshort.io/job/123'), 'cutshort');
  assert.equal(resolveOriginSourceFromUrl('https://www.instahyre.com/job-123/'), 'instahyre');
  assert.equal(resolveOriginSourceFromUrl('https://jobs.smartrecruiters.com/Acme/123'), 'smartrecruiters');
  assert.equal(resolveOriginSourceFromUrl('https://citi.wd5.myworkdayjobs.com/en-US/2/job/123'), 'workday');
  assert.equal(resolveOriginSourceFromUrl('https://freehire.me/jobs/abc'), 'freehire');

  const normalized = normalizeFreehireJob({
    id: 'fh-1',
    public_slug: 'fh-1',
    title: 'Java Developer',
    company: 'Acme',
    location: 'Bengaluru',
    url: 'https://www.naukri.com/job-listings-java-123',
    description: '0-1 years Java Spring Boot',
    posted_at: null,
    created_at: '2026-12-01T10:00:00Z'
  });
  assert.equal(normalized.source, 'naukri');
  assert.equal(normalized.discoveryProvider, 'freehire');
  assert.equal(normalized.postedAt, null);
  assert.equal(normalized.experienceMin, 0);
  assert.equal(normalized.experienceMax, 1);

  assert.equal(resolveSource('instahyre').id, 'instahyre');
});

test('Phase 28: Browser portal date and experience parsers handle real formats and reject ambiguous strings', () => {
  const now = new Date('2026-12-01T12:00:00Z').getTime();
  assert.equal(parseRelativePostedDate('Today', now), '2026-12-01T12:00:00.000Z');
  assert.equal(parseRelativePostedDate('Yesterday', now), '2026-11-30T12:00:00.000Z');
  assert.equal(parseRelativePostedDate('2 days ago', now), '2026-11-29T12:00:00.000Z');
  assert.equal(parseRelativePostedDate('30+ days ago', now), null);
  assert.equal(parseRelativePostedDate('Active recently', now), null);
  assert.equal(parseRelativePostedDate('', now), null);

  const fresherExp = parseExperienceText('0-1 Yrs');
  assert.equal(fresherExp.experienceMin, 0);
  assert.equal(fresherExp.experienceMax, 1);
  assert.equal(fresherExp.confidence, 'extracted');

  const exp2 = parseExperienceText('2+ years');
  assert.equal(exp2.experienceMin, 2);
  assert.equal(exp2.experienceMax, null);

  const unkExp = parseExperienceText('');
  assert.equal(unkExp.experienceMin, null);
  assert.equal(unkExp.confidence, 'unavailable');
});

test('Phase 28: Unified sweep MCP tool supports browser portal flag and search summary formats telemetry', () => {
  const sweepTool = AGENT_TOOL_DEFINITIONS.find(t => t.name === 'run_job_sweep');
  assert.ok(sweepTool);
  assert.ok(sweepTool.inputSchema.properties.includeBrowserPortals);
  assert.ok(sweepTool.inputSchema.properties.includeCareerBoards);

  const summaryText = formatSourceSearchSummary({
    sources: {
      greenhouse: { scanned: 10, new: 2, experiencedExcluded: 3, unknownExpExcluded: 4, oldJobsExcluded: 1, duplicates: 5, irrelevantExcluded: 0, errors: 0 },
      foundit: { scanned: 0, new: 0, errors: 0, status: 'blocked_or_gated', reason: 'authentication required' }
    }
  });
  assert.match(summaryText, /greenhouse: 10 fetched, 2 new/);
  assert.match(summaryText, /foundit: authentication required/);
  assert.match(summaryText, /Experienced: 3/);
});
