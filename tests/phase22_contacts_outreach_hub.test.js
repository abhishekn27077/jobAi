import test from 'node:test';
import assert from 'node:assert/strict';
import { getDatabase } from '../src/db/schema.js';
import {
  saveRecruiterContact,
  markContactContacted,
  updateContactDetails,
  getCentralContactsDashboard
} from '../src/intelligence/recruiterDiscoveryService.js';
import { executeAgentTool, AGENT_WRITE_TOOLS } from '../src/agent/agentBridge.js';

test('Phase 22: Global contact deduplication merges job associations and preserves outreach status', () => {
  const db = getDatabase();
  const ts = Date.now();
  const j1 = Number(db.prepare(`INSERT INTO jobs (external_slug, source, title, company, url, status) VALUES (?, 'direct', 'Java Developer', 'Phase22Co', 'https://p22.example/1', 'saved')`).run(`p22-j1-${ts}`).lastInsertRowid);
  const j2 = Number(db.prepare(`INSERT INTO jobs (external_slug, source, title, company, url, status) VALUES (?, 'direct', 'Backend Developer', 'Phase22Co', 'https://p22.example/2', 'saved')`).run(`p22-j2-${ts}`).lastInsertRowid);

  const c1 = saveRecruiterContact({
    jobId: j1,
    company: 'Phase22Co',
    name: 'Aarav Rao',
    role: 'Java Developer',
    profileUrl: 'https://www.linkedin.com/in/aarav-rao-p22/?trk=search',
    verificationStatus: 'Unavailable'
  });

  // Mark as contacted
  const contacted = markContactContacted(c1.id, {
    method: 'linkedin_message',
    jobId: j1,
    notes: 'Sent Stage 1 intro',
    followUpDate: '2026-12-05'
  });
  assert.equal(contacted.updated, true);
  assert.equal(contacted.contact.outreach_status, 'Message Sent');

  // Rediscover same person via normalized LinkedIn URL for job 2
  const c2 = saveRecruiterContact({
    jobId: j2,
    company: 'Phase22Co',
    name: 'Aarav Rao',
    role: 'Java Developer',
    profileUrl: 'https://www.linkedin.com/in/aarav-rao-p22',
    email: 'aarav@p22.example',
    verificationStatus: 'Publicly Listed'
  });

  assert.equal(c2.id, c1.id); // Deduplicated!
  assert.equal(c2.outreach_status, 'Message Sent'); // Status preserved!
  assert.ok(c2.associatedJobIds.includes(j1));
  assert.ok(c2.associatedJobIds.includes(j2));
  assert.equal(c2.email, 'aarav@p22.example');

  // Already-contacted warning triggers if trying again without force
  const repeat = markContactContacted(c1.id, { method: 'email', jobId: j2 });
  assert.equal(repeat.updated, false);
  assert.equal(repeat.alreadyContactedWarning, true);
});

test('Phase 22: Centralized dashboard stats, search, filters, company grouping, follow-up & archive', () => {
  const dash = getCentralContactsDashboard({ search: 'Aarav', statusTab: 'contacted' });
  assert.ok(dash.stats.totalContacts >= 1);
  assert.ok(dash.stats.contacted >= 1);
  assert.ok(dash.contacts.some(c => c.name === 'Aarav Rao' && c.alreadyContacted === true));
  assert.ok(dash.companies.some(co => co.company === 'Phase22Co'));

  const target = dash.contacts.find(c => c.name === 'Aarav Rao');
  const archived = updateContactDetails(target.id, { archived: true });
  assert.equal(archived.outreach_status, 'Archived');

  const archivedTab = getCentralContactsDashboard({ statusTab: 'archived' });
  assert.ok(archivedTab.contacts.some(c => c.id === target.id));
});

test('Phase 22: MCP tool run_careeros_contact_discovery_sweep is registered and executes at $0 cost', async () => {
  assert.ok(AGENT_WRITE_TOOLS.includes('run_careeros_contact_discovery_sweep'));
  const report = await executeAgentTool('run_careeros_contact_discovery_sweep', {
    maxCompanies: 2,
    cooldownDays: 0,
    generateDrafts: false
  });
  assert.equal(report.costIncurred, '$0');
  assert.ok(report.companiesSelected <= 2);
});
