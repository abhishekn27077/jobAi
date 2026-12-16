import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'careeros-phase30-'));
process.env.CAREEROS_DB_PATH = path.join(tempDir, 'test_career_vault.db');
process.env.CAREEROS_DIGEST_DIR = path.join(tempDir, 'digests');

const { getDatabase } = await import('../src/db/schema.js');
const { saveOrUpdateJob } = await import('../src/tracker/jobTracker.js');
const {
  classifyTargetCityPriority,
  classifyShortlistExperienceBucket,
  generateMyJobShortlist,
  SHORTLIST_FILENAME
} = await import('../src/tracker/jobShortlistService.js');

test('Phase 30: Target city variants, multi-city Bengaluru priority, and remote/outside-city exclusion', () => {
  assert.equal(classifyTargetCityPriority('Bangalore Urban, Karnataka').rank, 1);
  assert.equal(classifyTargetCityPriority('Greater Bengaluru Area').city, 'Bengaluru');
  assert.equal(classifyTargetCityPriority('Greater Hyderabad Area').rank, 2);
  assert.equal(classifyTargetCityPriority('Navi Mumbai, Maharashtra').rank, 3);
  assert.equal(classifyTargetCityPriority('Mumbai City').city, 'Mumbai');
  assert.equal(classifyTargetCityPriority('Mumbai, Bengaluru, Pune').rank, 1); // Multi-city ranks under Bengaluru

  assert.equal(classifyTargetCityPriority('Pune, India'), null);
  assert.equal(classifyTargetCityPriority('Remote, India', 'remote'), null);
  assert.equal(classifyTargetCityPriority('San Francisco, USA'), null);
});

test('Phase 30: Experience bucketing separates Apply First, Verify Experience, Review 0-2 Years, and Excludes 1+/2+/Senior', () => {
  assert.equal(classifyShortlistExperienceBucket({ title: 'Graduate Engineer Trainee', description: 'Fresher 0-1 years Java' }).bucket, 'APPLY_FIRST');
  assert.equal(classifyShortlistExperienceBucket({ title: 'Python Intern', description: 'Technical internship in Python' }).bucket, 'APPLY_FIRST');
  assert.equal(classifyShortlistExperienceBucket({ title: 'Software Developer', description: 'Build backend APIs' }).bucket, 'VERIFY_EXPERIENCE');
  assert.equal(classifyShortlistExperienceBucket({ title: 'Junior Java Developer', description: 'Build Spring Boot services' }).bucket, 'VERIFY_EXPERIENCE');
  assert.equal(classifyShortlistExperienceBucket({ title: 'Associate Software Engineer', experience_min: 0, experience_max: 2, description: '0-2 years experience' }).bucket, 'REVIEW_0_2');
  assert.equal(classifyShortlistExperienceBucket({ title: 'Java Developer', experience_min: 1, description: '1+ years experience' }).bucket, 'EXCLUDE');
  assert.equal(classifyShortlistExperienceBucket({ title: 'Backend Engineer', description: 'Requires 2+ years experience' }).bucket, 'EXCLUDE');
  assert.equal(classifyShortlistExperienceBucket({ title: 'Senior Software Engineer', description: 'Lead team' }).bucket, 'EXCLUDE');
});

test('Phase 30: Generates 4-sheet CareerOS_My_Job_Shortlist.xlsx sorted Bengaluru -> Hyderabad -> Mumbai and preserves edits', async () => {
  const todayIso = new Date().toISOString();

  // Mumbai (rank 3) fresher
  saveOrUpdateJob({
    title: 'Java Trainee Mumbai',
    company: 'TCS',
    location: 'Navi Mumbai, Maharashtra',
    url: 'https://careers.tcs.com/jobs/mum-1',
    source: 'greenhouse',
    postedAt: todayIso,
    experienceMin: 0,
    experienceMax: 1,
    description: 'Fresher 0-1 years Java SQL.'
  });

  // Hyderabad (rank 2) fresher
  saveOrUpdateJob({
    title: 'Python Trainee Hyd',
    company: 'Infosys',
    location: 'Greater Hyderabad Area',
    url: 'https://careers.infosys.com/jobs/hyd-2',
    source: 'greenhouse',
    postedAt: todayIso,
    experienceMin: 0,
    experienceMax: 1,
    description: 'Graduate Trainee Python SQL.'
  });

  // Bengaluru (rank 1) multi-city fresher
  saveOrUpdateJob({
    title: 'Software Engineer Trainee Blr',
    company: 'Wipro',
    location: 'Mumbai, Bangalore Urban',
    url: 'https://careers.wipro.com/jobs/blr-3',
    source: 'lever',
    postedAt: todayIso,
    experienceMin: 0,
    experienceMax: 1,
    description: 'Entry level 0-1 years Java.'
  });

  // Unknown experience in Bengaluru -> Verify Experience
  saveOrUpdateJob({
    title: 'Software Developer Unknown Exp',
    company: 'AcmeTech',
    location: 'Bengaluru',
    url: 'https://example.com/jobs/unk-4',
    source: 'naukri',
    description: 'Java backend role.'
  });

  // 0-2 years in Hyderabad -> Review 0-2 Years
  saveOrUpdateJob({
    title: 'Associate Developer 0-2',
    company: 'BetaTech',
    location: 'Hyderabad',
    url: 'https://example.com/jobs/02-5',
    source: 'naukri',
    experienceMin: 0,
    experienceMax: 2,
    description: '0-2 years Java Spring Boot.'
  });

  // Excluded: 2+ years, Pune, Remote India
  saveOrUpdateJob({
    title: 'Experienced Java Dev',
    company: 'GammaTech',
    location: 'Bengaluru',
    url: 'https://example.com/jobs/exp-6',
    source: 'naukri',
    experienceMin: 2,
    description: 'Requires 2+ years Java.'
  });
  saveOrUpdateJob({
    title: 'Fresher Pune',
    company: 'DeltaTech',
    location: 'Pune, India',
    url: 'https://example.com/jobs/pune-7',
    source: 'naukri',
    experienceMin: 0,
    description: 'Fresher 0-1 years Java.'
  });
  saveOrUpdateJob({
    title: 'Remote India Fresher',
    company: 'EpsilonTech',
    location: 'Remote, India',
    url: 'https://example.com/jobs/rem-8',
    source: 'remotive',
    workMode: 'remote',
    experienceMin: 0,
    description: 'Fresher 0-1 years Java.'
  });

  const res = await generateMyJobShortlist();
  assert.equal(res.success, true);
  assert.equal(res.fileName, SHORTLIST_FILENAME);
  assert.equal(res.counts.applyFirst, 3);
  assert.equal(res.counts.verifyExperience, 1);
  assert.equal(res.counts.review02, 1);
  assert.equal(res.counts.bengaluru, 2);
  assert.equal(res.counts.hyderabad, 2);
  assert.equal(res.counts.mumbai, 1);

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(res.filePath);
  const visible = wb.worksheets.filter(w => w.state !== 'veryHidden').map(w => w.name);
  assert.deepEqual(visible, ['Apply First', 'Verify Experience', 'Review 0–2 Years', 'Application Log']);

  const s1 = wb.getWorksheet('Apply First');
  assert.equal(s1.getRow(2).getCell(2).value, '1 - Bengaluru');
  assert.equal(s1.getRow(3).getCell(2).value, '2 - Hyderabad');
  assert.equal(s1.getRow(4).getCell(2).value, '3 - Mumbai');
  assert.ok(s1.getRow(2).getCell(11).value.hyperlink.startsWith('https://'));

  // Edit status on Apply First and refresh -> verify status preserved
  s1.getRow(2).getCell(1).value = 'Applied';
  await wb.xlsx.writeFile(res.filePath);

  const res2 = await generateMyJobShortlist();
  const wb2 = new ExcelJS.Workbook();
  await wb2.xlsx.readFile(res2.filePath);
  assert.equal(wb2.getWorksheet('Apply First').getRow(2).getCell(1).value, 'Applied');
});
