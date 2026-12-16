import test from 'node:test';
import assert from 'node:assert/strict';
import {
  IT_JOB_CATEGORIES,
  classifyJobCategory,
  getMultiTrackSweepQueries,
  isNonTechnicalExclusion
} from '../src/discovery/itTaxonomy.js';
import { evaluateJobFit } from '../src/matcher/scoringEngine.js';
import { executeUnifiedSearch } from '../src/discovery/unifiedSearchService.js';

test('Phase 24: Taxonomy covers all 10 MCA-eligible IT categories and multi-track queries', () => {
  assert.equal(IT_JOB_CATEGORIES.length, 10);
  const queries = getMultiTrackSweepQueries({ queriesPerCategory: 1 });
  assert.equal(queries.length, 10);
  assert.ok(queries.includes('Software Developer'));
  assert.ok(queries.includes('Python Developer'));
  assert.ok(queries.includes('Software Tester'));
  assert.ok(queries.includes('Data Analyst'));
  assert.ok(queries.includes('Technical Support Engineer'));
});

test('Phase 24: Balanced scoring recommends Python, React, AI, Data/SQL, QA, Cloud & Support fresher roles', () => {
  const sampleRoles = [
    { title: 'Junior Python Developer', location: 'Bengaluru', description: 'MCA / CS fresher with Python, FastAPI, SQL, Git skills. 0-1 years.' },
    { title: 'Frontend React Developer', location: 'Bengaluru', description: 'Entry level React.js, JavaScript, HTML, CSS developer. Freshers welcome.' },
    { title: 'AI Engineer Trainee', location: 'Bengaluru', description: 'Python, OpenCV, AI application development. MCA 2026 graduates eligible.' },
    { title: 'Junior Data Analyst', location: 'Bengaluru', description: 'SQL, MySQL, Python data analysis and reporting. 0-1 years.' },
    { title: 'Software Test Engineer (QA)', location: 'Bengaluru', description: 'Manual testing, Postman, REST APIs, Java. Fresher 0-1 year.' },
    { title: 'Cloud Support Associate', location: 'Bengaluru', description: 'Linux, AWS, networking, SQL troubleshooting for entry level.' },
    { title: 'Application Support Engineer', location: 'Bengaluru', description: 'SQL, Java debugging, REST APIs, technical support. MCA/BCA fresher.' }
  ];

  for (const job of sampleRoles) {
    const fit = evaluateJobFit({ ...job, company: 'TestCorp' });
    assert.equal(fit.fresherEligible, 1, `Expected fresherEligible=1 for ${job.title}`);
    assert.ok(fit.score >= 65, `Expected score >= 65 for ${job.title}, got ${fit.score}`);
    assert.equal(fit.recommendation, 'RECOMMENDED', `Expected RECOMMENDED for ${job.title}`);
  }
});

test('Phase 24: Non-technical BPO/voice/sales roles and senior roles are strictly rejected', () => {
  const bpo = evaluateJobFit({ title: 'Voice Process Customer Support', company: 'BpoCo', location: 'Bengaluru', description: 'Inbound call centre voice process and telecalling.' });
  assert.equal(isNonTechnicalExclusion({ title: 'Voice Process Customer Support', description: 'call centre voice process' }), true);
  assert.equal(bpo.fresherEligible, 0);
  assert.equal(bpo.recommendation, 'REJECTED');

  const senior = evaluateJobFit({ title: 'Senior Python Architect', company: 'TechCo', location: 'Bengaluru', description: 'Requires 8+ years experience.' });
  assert.equal(senior.fresherEligible, 0);
  assert.equal(senior.recommendation, 'REJECTED');
});

test('Phase 24: classifyJobCategory and unifiedSearchService category filter work cleanly', () => {
  assert.equal(classifyJobCategory({ title: 'Python Backend Developer' }), 'Python');
  assert.equal(classifyJobCategory({ title: 'Manual QA Tester' }), 'Testing & QA');
  assert.equal(classifyJobCategory({ title: 'SQL Database Developer' }), 'Data & SQL');
  assert.equal(classifyJobCategory({ title: 'Application Support Engineer' }), 'IT & Application Support');

  const res = executeUnifiedSearch({ category: 'Python', limit: 20 });
  assert.ok(Array.isArray(res.results));
  for (const r of res.results) {
    assert.equal(classifyJobCategory(r), 'Python');
  }
});
