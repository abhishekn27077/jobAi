const SKILL_WEIGHTS = [
  { label: 'Java', aliases: ['java', 'core java', 'j2ee'], weight: 10 },
  { label: 'Spring Boot', aliases: ['spring boot', 'springboot', 'spring framework', 'spring mvc'], weight: 10 },
  { label: 'Hibernate / JPA', aliases: ['hibernate', 'jpa', 'object-relational'], weight: 6 },
  { label: 'React', aliases: ['react', 'reactjs', 'react.js'], weight: 8 },
  { label: 'JavaScript', aliases: ['javascript', 'es6', 'typescript'], weight: 6 },
  { label: 'MySQL / SQL', aliases: ['mysql', 'sql', 'postgres', 'postgresql', 'rdbms'], weight: 7 },
  { label: 'Python', aliases: ['python', 'fastapi', 'flask', 'django'], weight: 7 },
  { label: 'REST APIs', aliases: ['rest api', 'restful', 'rest apis', 'microservices'], weight: 6 },
  { label: 'AI/ML & GenAI', aliases: ['ai/ml', 'machine learning', 'generative ai', 'genai', 'llm', 'rag', 'langchain', 'computer vision'], weight: 7 },
  { label: 'HTML / CSS', aliases: ['html', 'css', 'tailwind'], weight: 3 },
];

const WATCH_MISSING_SKILLS = [
  { label: 'Docker / Kubernetes', aliases: ['docker', 'kubernetes', 'k8s'] },
  { label: 'AWS / Cloud', aliases: ['aws', 'azure', 'gcp', 'cloud'] },
  { label: 'TypeScript', aliases: ['typescript'] },
  { label: 'Kafka / Redis', aliases: ['kafka', 'redis', 'rabbitmq'] },
  { label: 'Microservices / CI-CD', aliases: ['microservices', 'jenkins', 'ci/cd'] },
  { label: 'DSA', aliases: ['data structures', 'algorithms', 'dsa'] },
];

function hasAlias(text, alias) {
  const lower = text.toLowerCase();
  if (/^[a-z0-9.+/-]{1,6}$/i.test(alias)) {
    const esc = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[^a-z0-9])${esc}(?:$|[^a-z0-9])`, 'i').test(lower);
  }
  return lower.includes(alias);
}

export function matchJobToProfile(job, profile) {
  const text = `${job.title || ''}\n${job.required_skills || ''}\n${job.notes || ''}\n${job.experience_req || ''}`;
  const titleLower = String(job.title || '').toLowerCase();
  const expLower = String(job.experience_req || '').toLowerCase();
  const locLower = String(job.location || '').toLowerCase();

  const matchingSkills = [];
  let skillPts = 0;
  for (const s of SKILL_WEIGHTS) {
    if (s.aliases.some((a) => hasAlias(text, a))) {
      matchingSkills.push(s.label);
      skillPts += s.weight;
    }
  }
  const missingSkills = WATCH_MISSING_SKILLS
    .filter((m) => m.aliases.some((a) => hasAlias(text, a)))
    .map((m) => m.label);

  const normalizedSkillPts = Math.min(40, Math.round((skillPts / 30) * 40));

  // Role alignment (20 pts)
  let rolePts = 8;
  if (/\b(java|spring boot|full\s*stack|backend|software engineer|software developer|sde)\b/i.test(titleLower)) {
    rolePts = 20;
  } else if (/\b(python|ai|ml|genai|generative ai|intern|trainee|graduate)\b/i.test(titleLower)) {
    rolePts = 18;
  } else if (/\b(react|frontend|web developer|data)\b/i.test(titleLower)) {
    rolePts = 15;
  }

  // Mandatory eligibility checks (Experience, Education, Batch)
  let expPts = 12;
  let eligibility = 'Verify eligibility on official posting';
  let restricted = false;
  const reasons = [];

  if (/\b(senior|sr\.?|staff|principal|lead|manager|architect|director)\b/i.test(titleLower)) {
    restricted = true;
    expPts = 0;
    rolePts = 4;
    eligibility = 'Restricted — Senior/Lead title not suitable for fresher';
    reasons.push('Senior/Lead title restriction');
  } else if (/\b([3-9]|10)\+?\s*(?:-|to|–)?\s*\d*\s*years?\b/i.test(expLower) || /\b6-10\b/.test(expLower)) {
    restricted = true;
    expPts = 0;
    eligibility = `Restricted — Requires ${job.experience_req} experience`;
    reasons.push(`Mandatory experience restriction (${job.experience_req})`);
  } else if (/\bb\.?tech\s*only\b|\bonly\s*b\.?e\b/i.test(text) && !/\bmca\b/i.test(text)) {
    restricted = true;
    expPts = 6;
    eligibility = 'Restricted — Mentions B.E/B.Tech only (MCA not listed)';
    reasons.push('Education restriction (B.Tech only)');
  } else if (/\b2021,\s*2022,\s*2023,\s*2024\b/i.test(text) && !/\b2025|2026\b/i.test(text)) {
    restricted = true;
    expPts = 6;
    eligibility = 'Restricted — Targets 2021–2024 batches (verify 2026 MCA)';
    reasons.push('Batch year restriction (2021–2024)');
  } else if (/\b(fresher|0\s*year|0-1|0–1|intern|trainee|graduate)\b/i.test(`${titleLower} ${expLower}`)) {
    expPts = 20;
    eligibility = 'Eligible — Fresher / Entry-level (MCA Bengaluru)';
    reasons.push('Fresher / entry-level experience fit');
  } else if (/\b(0-2|0–2|0-3|0–3|0-4|0–4|junior|associate)\b/i.test(`${titleLower} ${expLower}`)) {
    expPts = 16;
    eligibility = 'Eligible — 0–2 yrs / Early Career';
    reasons.push('0–2 yrs early career fit');
  }

  // Education & Project fit (10 pts)
  let eduProjectPts = 6;
  if (/\b(mca|graduate|computer science|spring boot|react|python|ai|ml)\b/i.test(text)) {
    eduProjectPts = 10;
    reasons.push('Aligns with MCA + NEARVIA / Leave Management / AI projects');
  }

  // Location fit (10 pts)
  let locPts = 4;
  if (/bengaluru|bangalore/i.test(locLower)) {
    locPts = 10;
    reasons.push('Preferred location: Bengaluru');
  } else if (/india|remote/i.test(locLower)) {
    locPts = 7;
    reasons.push('India / Remote location');
  }

  if (matchingSkills.length > 0) {
    reasons.unshift(`Matched skills: ${matchingSkills.join(', ')}`);
  }

  let score = Math.max(0, Math.min(100, normalizedSkillPts + rolePts + expPts + eduProjectPts + locPts));
  // Never hide mandatory eligibility restrictions behind a high score
  if (restricted && score > 55) {
    score = 55;
  }

  const applicationNotes = [
    `Target Role: ${job.title} @ ${job.company}`,
    `Match Score: ${score}/100 (${eligibility})`,
    matchingSkills.length ? `Highlight Skills: ${matchingSkills.join(', ')}` : 'Highlight: Java, Spring Boot, MySQL, React, Python',
    `Suggested Projects to Emphasize: ${/ai|ml|python|genai/i.test(text) ? 'AI/ML & Python Projects (Best AI Innovation Award) + NEARVIA' : 'Employee Leave Management System (Java, Spring Boot, Hibernate, MySQL, React) + NEARVIA'}`,
    missingSkills.length ? `Prep Before Applying: Review ${missingSkills.join(', ')}` : 'No major skill gaps flagged',
  ].join('\n');

  return {
    match_score: score,
    matching_skills: matchingSkills,
    missing_skills: missingSkills,
    eligibility_assessment: eligibility,
    score_reasons: reasons.join(' | '),
    application_notes: applicationNotes,
    profile_name: profile?.name || 'Abhishek N',
  };
}
