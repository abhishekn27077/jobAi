import { getAllCandidateSkills, loadCandidateProfile } from '../profile/profileManager.js';
import { classifyDegreeRequirement, DEGREE_CLASSIFICATIONS, ELIGIBILITY_STATUSES } from './degreeClassifier.js';
import { classifyJobCategory, isNonTechnicalExclusion } from '../discovery/itTaxonomy.js';
import {
  detectListingQuality,
  classifyJobEligibility,
  classifyJobFreshness,
  calculateJobPriority,
  generateExplainableMatch,
  calculateEvidenceBreakdown,
  ELIGIBILITY_TIERS,
  PRIORITY_TIERS,
  LOW_QUALITY_FLAGS
} from './qualityDetector.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PREFS_PATH = path.resolve(__dirname, '../../config/preferences.json');

/**
 * Evaluates strict fresher eligibility from structured experience fields and full JD text.
 * Returns one of: 'ELIGIBLE' | 'EXPERIENCED_EXCLUDED' | 'NEEDS_VERIFICATION' | 'DEGREE_EXCLUDED'
 */
export function evaluateStrictFresherEligibility(job = {}, degreeEvalInput = null) {
  const title = String(job.title || '');
  const titleLower = title.toLowerCase();
  const desc = String(job.description || '');
  const descLower = desc.toLowerCase();
  const combined = `${title} ${desc}`;

  const degreeEval = degreeEvalInput || classifyDegreeRequirement(desc || combined);
  if (degreeEval.isStrictlyIneligible) {
    return {
      status: 'DEGREE_EXCLUDED',
      fresherEligible: false,
      parsedExpMin: null,
      parsedExpMax: null,
      reason: `Degree restriction: ${degreeEval.reason}`
    };
  }

  const seniorTitleRegex = /\b(senior|sr\.?|lead|principal|staff|architect|director|head\s+of|vp|manager|experienced\s+consultant)\b/i;
  if (seniorTitleRegex.test(titleLower)) {
    return {
      status: 'EXPERIENCED_EXCLUDED',
      fresherEligible: false,
      parsedExpMin: null,
      parsedExpMax: null,
      reason: `Senior/Lead/Manager title detected (${title}).`
    };
  }

  const structMin = job.experienceMin !== undefined ? job.experienceMin : (job.experience_min !== undefined ? job.experience_min : null);
  const structMax = job.experienceMax !== undefined ? job.experienceMax : (job.experience_max !== undefined ? job.experience_max : null);

  let parsedMin = structMin !== null && structMin !== undefined && !Number.isNaN(Number(structMin)) ? Number(structMin) : null;
  let parsedMax = structMax !== null && structMax !== undefined && !Number.isNaN(Number(structMax)) ? Number(structMax) : null;

  // Parse explicit experience ranges from JD if structured fields are missing
  if (parsedMin === null) {
    const rangeMatch = combined.match(/\b(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*\+?\s*(?:years?|yrs?)\b/i);
    if (rangeMatch) {
      parsedMin = Number(rangeMatch[1]);
      parsedMax = Number(rangeMatch[2]);
    } else {
      const minMatch = combined.match(/(?:minimum|at\s+least|min\.?|requires?)\s*(\d{1,2})\s*\+?\s*(?:years?|yrs?)\b/i)
        || combined.match(/\b(\d{1,2})\s*\+\s*(?:years?|yrs?)\b/i);
      if (minMatch) {
        parsedMin = Number(minMatch[1]);
      }
    }
  }

  // Strict exclusion of 1+ / 2+ / 3+ / 5+ years of required experience
  if (parsedMin !== null && parsedMin >= 1) {
    return {
      status: 'EXPERIENCED_EXCLUDED',
      fresherEligible: false,
      parsedExpMin: parsedMin,
      parsedExpMax: parsedMax,
      reason: `Requires ${parsedMin}${parsedMax ? `-${parsedMax}` : '+'} years of prior experience.`
    };
  }

  const positiveFresherRegex = /\b(fresher|freshers|0\s*[-–to]+\s*[12]\s*(?:years?|yrs?)|0\s*(?:years?|yrs?)|0\+\s*(?:years?|yrs?)|graduate\s*(?:software\s*)?(?:engineer\s*)?trainee|entry[\s-]level|2025\s*batch|2026\s*batch|no\s+prior\s+experience)\b/i;
  const internOrTraineeTitle = /\b(intern|internship|trainee|graduate)\b/i;

  if ((parsedMin !== null && parsedMin === 0) || positiveFresherRegex.test(combined) || internOrTraineeTitle.test(titleLower)) {
    return {
      status: 'ELIGIBLE',
      fresherEligible: true,
      parsedExpMin: parsedMin ?? 0,
      parsedExpMax: parsedMax ?? 1,
      reason: 'Confirmed fresher / 0-2 yrs / entry-level / trainee / internship eligibility.'
    };
  }

  // Do NOT treat every "Junior" title as automatically eligible unless JD confirms no prior experience
  return {
    status: 'NEEDS_VERIFICATION',
    fresherEligible: false,
    parsedExpMin: parsedMin,
    parsedExpMax: parsedMax,
    reason: 'Experience requirement is unknown or unverified in job description (excluded in strict fresher mode).'
  };
}

export function evaluateJobFit(job, { strictFresher = true } = {}) {
  const profile = loadCandidateProfile();
  const preferences = JSON.parse(fs.readFileSync(PREFS_PATH, 'utf-8'));

  const textToScan = `${job.title} ${job.company} ${job.location} ${job.description} ${(job.skills || []).join(' ')}`.toLowerCase();
  const titleLower = (job.title || '').toLowerCase();
  const locationLower = (job.location || '').toLowerCase();

  // 1. Degree Eligibility Check (Conservative 5-tier classification)
  const degreeEval = classifyDegreeRequirement(job.description || textToScan);

  // 2. Seniority & Strict Fresher Eligibility Check (Weight: 30)
  const strictEval = evaluateStrictFresherEligibility(job, degreeEval);
  const expMin = strictEval.parsedExpMin;
  const expMax = strictEval.parsedExpMax;
  const hasSeniorTitle = strictEval.status === 'EXPERIENCED_EXCLUDED' && /\b(senior|sr\.?|lead|principal|staff|architect|director|head\s+of|vp|manager|experienced\s+consultant)\b/i.test(titleLower);
  const hasFresherKeyword = strictEval.status === 'ELIGIBLE';

  let seniorityScore = 0;
  let fresherEligible = false;

  if (strictEval.status === 'DEGREE_EXCLUDED' || strictEval.status === 'EXPERIENCED_EXCLUDED') {
    seniorityScore = 0;
    fresherEligible = false;
  } else if (strictEval.status === 'ELIGIBLE') {
    seniorityScore = 30;
    fresherEligible = true;
  } else if (!titleLower.trim()) {
    seniorityScore = 0;
    fresherEligible = false;
  } else if (!strictFresher) {
    // Non-strict mode allows unknown experience for manual review
    seniorityScore = 15;
    fresherEligible = true;
  } else {
    // Strict Fresher Mode: unknown experience is NOT automatically fresher-eligible
    seniorityScore = 10;
    fresherEligible = false;
  }

  // 2. Skills Match (Weight: 30)
  const candidateSkills = getAllCandidateSkills();
  const matchedSkills = [];
  const missingSkills = [];

  const keyTechTerms = [
    { name: 'Java', pattern: /\bjava\b/i, weight: 5 },
    { name: 'Spring Boot', pattern: /\bspring(\s*boot)?\b/i, weight: 5 },
    { name: 'React', pattern: /\breact(\.js)?\b/i, weight: 4 },
    { name: 'SQL', pattern: /\b(sql|mysql|postgresql)\b/i, weight: 4 },
    { name: 'REST APIs', pattern: /\brest(ful)?(\s*api)?\b/i, weight: 4 },
    { name: 'JavaScript', pattern: /\bjavascript|es6\b/i, weight: 3 },
    { name: 'TypeScript', pattern: /\btypescript\b/i, weight: 3 },
    { name: 'Python', pattern: /\bpython|django|flask|fastapi\b/i, weight: 4 },
    { name: 'Hibernate/JPA', pattern: /\bhibernate|jpa\b/i, weight: 3 },
    { name: 'HTML/CSS', pattern: /\b(html|css)\b/i, weight: 3 },
    { name: 'Git/GitHub', pattern: /\b(git|github)\b/i, weight: 2 },
    { name: 'Node.js', pattern: /\bnode(\.js)?\b/i, weight: 2 },
    { name: 'MongoDB', pattern: /\bmongodb\b/i, weight: 2 },
    { name: 'OpenCV / AI', pattern: /\bopencv|computer\s*vision|machine\s*learning|\bai\b|generative\s*ai|llm\b/i, weight: 3 },
    { name: 'QA / Testing', pattern: /\b(qa|quality\s*assurance|manual\s*testing|software\s*testing|selenium|postman|test\s*cases)\b/i, weight: 3 },
    { name: 'Cloud / Linux', pattern: /\b(aws|azure|cloud|linux|devops|docker)\b/i, weight: 2 }
  ];

  let rawSkillScore = 0;
  let totalPossibleWeight = 0;

  for (const tech of keyTechTerms) {
    const presentInJob = tech.pattern.test(textToScan);
    if (presentInJob) {
      totalPossibleWeight += tech.weight;
      // Does candidate have it?
      const candidateHasIt = candidateSkills.some(cs => tech.pattern.test(cs));
      if (candidateHasIt) {
        matchedSkills.push(tech.name);
        rawSkillScore += tech.weight;
      } else {
        missingSkills.push(tech.name);
      }
    }
  }

  let skillsScore = 0; // 0 points if no technical skills or software engineering terms exist
  if (totalPossibleWeight > 0) {
    skillsScore = Math.round((rawSkillScore / totalPossibleWeight) * 30);
  } else if (/\bsoftware\s*(development|engineering|developer)\b/i.test(textToScan)) {
    skillsScore = 20;
    matchedSkills.push('General Software Engineering');
  }

  // 3. Location Fit (Weight: 20)
  let locationScore = 0;
  const isBangalore = /\b(bengaluru|bangalore|karnataka)\b/i.test(locationLower);
  const isRemote = /\b(remote|work\s*from\s*home|wfh)\b/i.test(locationLower) || /\b(remote|work\s*from\s*home)\b/i.test(textToScan);
  const isOtherIndiaHub = /\b(hyderabad|pune|chennai|delhi|noida|gurugram|mumbai)\b/i.test(locationLower);

  if (isBangalore) {
    locationScore = 20; // Top location
  } else if (isRemote) {
    locationScore = 18;
  } else if (isOtherIndiaHub) {
    locationScore = 14;
  } else if (locationLower.includes('india')) {
    locationScore = 10;
  } else if (locationLower.length > 0) {
    locationScore = 5;
  }

  // 4. Balanced Role Relevance across all 10 MCA IT & CS tracks (Weight: 20)
  const nonTechExcluded = isNonTechnicalExclusion(job);
  const category = classifyJobCategory(job);
  let roleScore = 0;

  if (nonTechExcluded) {
    roleScore = 0;
    fresherEligible = false;
  } else if (/\b(software\s*(developer|engineer|trainee)|associate\s*software|graduate\s*(software\s*)?(engineer\s*)?trainee|full\s*stack|java\s*(developer|engineer|backend|full\s*stack)|spring\s*boot|backend\s*(developer|engineer)|application\s*developer)\b/i.test(titleLower)) {
    roleScore = 19;
  } else if (/\b(python|django|flask|fastapi|frontend|front-end|react|javascript|web\s*(application\s*)?developer|ui\s*developer|ai\s*(developer|engineer|trainee)|machine\s*learning|ml\s*(engineer|intern|trainee))\b/i.test(titleLower)) {
    roleScore = 18;
  } else if (/\b(data\s*(analyst|engineer)|sql\s*developer|database\s*developer|etl\s*developer|qa\s*(engineer|tester)|quality\s*assurance|software\s*(tester|test\s*engineer|testing)|manual\s*tester|automation\s*tester|selenium|test\s*engineer)\b/i.test(titleLower)) {
    roleScore = 18;
  } else if (/\b(devops|cloud\s*(engineer|support)|aws\s*trainee|azure\s*trainee|linux\s*support|sre|technical\s*support|it\s*support|application\s*support|software\s*support|product\s*support|implementation\s*engineer|service\s*desk|systems?\s*analyst|it\s*(trainee|analyst)|associate\s*technology|technical\s*associate|technology\s*analyst)\b/i.test(titleLower)) {
    roleScore = 17;
  } else if (/\b(developer|engineer|programmer|analyst)\b/i.test(titleLower)) {
    roleScore = 12;
  }

  // Calculate composite score
  const compositeScore = Math.min(100, Math.round(seniorityScore + skillsScore + locationScore + roleScore));

  // Determine star rating (1 to 5)
  let rating = 1;
  if (compositeScore >= 80) rating = 5;
  else if (compositeScore >= 65) rating = 4;
  else if (compositeScore >= 50) rating = 3;
  else if (compositeScore >= 35) rating = 2;

  const isExpired = job.status === 'expired' || job.verification_status === 'expired';

  // Determine Recommendation (Expired or Ineligible roles MUST never receive active recommendations)
  let recommendation = 'REJECTED';
  if (isExpired) {
    recommendation = 'EXPIRED';
  } else if (!fresherEligible) {
    recommendation = 'REJECTED';
  } else if (compositeScore >= 65) {
    recommendation = 'RECOMMENDED';
  } else if (compositeScore >= 45) {
    recommendation = 'CONSIDER';
  } else {
    recommendation = 'REJECTED';
  }

  // Generate plain English explanation covering all 6 dimensions
  const reasons = [];

  // Dimension 1: Expiry / Liveness
  if (isExpired) {
    reasons.push(`Posting is expired or closed (${job.verification_reason || 'Verified inactive'}). Active recommendation is suppressed.`);
  }

  // Dimension 2: Degree Restrictions & Qualification Alignment
  if (degreeEval.isStrictlyIneligible) {
    reasons.push(`Degree Restriction: Role strictly requires B.Tech/B.E. with exclusion against MCA/non-engineering candidates (${degreeEval.reason}).`);
  } else if (degreeEval.classification === DEGREE_CLASSIFICATIONS.MCA_EXPLICIT) {
    reasons.push('Education: MCA degree explicitly accepted (Confirmed Eligible).');
  } else if (degreeEval.classification === DEGREE_CLASSIFICATIONS.EQUIVALENT_ACCEPTED) {
    reasons.push('Education: Equivalent technical qualification explicitly accepted (Confirmed Eligible).');
  } else if (degreeEval.classification === DEGREE_CLASSIFICATIONS.BTECH_NON_EXCLUSIVE) {
    reasons.push('Education: B.Tech/B.E. mentioned non-exclusively; MCA candidate is potentially eligible.');
  }

  // Dimension 3: Experience & Seniority
  if (hasSeniorTitle) {
    reasons.push(`Seniority Mismatch (Excluded: Senior/Experienced role): Senior/Lead title detected in role (${job.title}). Abhishek is an MCA 2026 Fresher.`);
  } else if (expMin !== null && expMin > 2) {
    reasons.push(`Experience Mismatch (Excluded: Senior/Experienced role): Role requires ${expMin}+ years experience, exceeding candidate fresher profile (0-2 years).`);
  } else if (hasFresherKeyword) {
    reasons.push('Explicitly open to Freshers / Trainees / Entry-level.');
  }

  // Dimension 4: Location Fit
  if (isBangalore) {
    reasons.push('Location is Bengaluru (Candidate top priority).');
  } else if (isRemote) {
    reasons.push('Location is Remote friendly.');
  } else if (isOtherIndiaHub) {
    reasons.push(`Location is in India (${job.location || 'India Tech Hub'}).`);
  } else if (locationLower.length > 0 && !locationLower.includes('india')) {
    reasons.push(`Location Mismatch: Role location (${job.location}) is outside candidate preferred India tech hubs.`);
  }

  // Dimension 5: Skills Match & Stack Alignment
  if (matchedSkills.length > 0) {
    reasons.push(`Skills match Abhishek's verified profile: ${matchedSkills.join(', ')}.`);
  }
  if (missingSkills.length > 0) {
    reasons.push(`Unmatched requirements: ${missingSkills.join(', ')}.`);
  }
  if (matchedSkills.length === 0 && skillsScore === 0) {
    reasons.push('Tech Stack: Role requirements do not align with candidate core technical stack (Java, Spring Boot, React, SQL).');
  }

  // Dimension 6: Description Detail / Information Completeness
  if (!job.description || job.description.trim().length < 50) {
    reasons.push('Job description provides minimal details; evaluation is based primarily on available title and location metadata.');
  }

  // Mandatory Safety Fallback: Never silently produce an empty analysis string
  if (reasons.length === 0) {
    reasons.push(`Evaluation completed based on available role metadata. Match score: ${compositeScore}/100.`);
  }

  const summaryReason = reasons.join(' ');

  // Phase 12: Quality Assessment, Eligibility Classification, Priority Tier, and Grounded Explanations
  const qualityResult = detectListingQuality(job);
  const jobEligibilityResult = classifyJobEligibility(job, degreeEval);

  const partialEval = {
    score: (isExpired || degreeEval.isStrictlyIneligible) ? 0 : compositeScore,
    jobEligibility: jobEligibilityResult.tier,
    breakdown: { seniorityScore, skillsScore, locationScore, roleScore },
    matchedSkills,
    missingSkills
  };

  const priorityResult = calculateJobPriority(job, partialEval, qualityResult);
  const explainableResult = generateExplainableMatch(job, partialEval, qualityResult);
  const evidenceBreakdown = calculateEvidenceBreakdown(job, partialEval, qualityResult, degreeEval);

  const freshnessState = classifyJobFreshness(job);
  const skillMatchScore = Math.min(100, Math.round((skillsScore / 30) * 100));

  return {
    score: (isExpired || degreeEval.isStrictlyIneligible) ? 0 : compositeScore,
    skillMatchScore,
    rating: (isExpired || degreeEval.isStrictlyIneligible) ? 1 : rating,
    recommendation,
    category,
    fresherEligible: (fresherEligible && !degreeEval.isStrictlyIneligible && !isExpired) ? 1 : 0,
    fresherStatus: strictEval.status,
    fresherReason: strictEval.reason,
    freshnessState,
    degreeClassification: degreeEval.classification,
    degreeEligibilityStatus: degreeEval.eligibilityStatus,
    summaryReason,
    matchedSkills,
    missingSkills,
    breakdown: {
      seniorityScore,
      skillsScore,
      locationScore,
      roleScore
    },
    // Phase 12 Smart Prioritization & Job Quality Intelligence
    jobEligibility: jobEligibilityResult.tier,
    jobEligibilityReason: jobEligibilityResult.reason,
    isConfirmedEligible: jobEligibilityResult.isConfirmedEligible,
    priorityTier: priorityResult.tier,
    priorityCode: priorityResult.tierCode,
    priorityRank: priorityResult.priorityRank,
    priorityBadgeColor: priorityResult.badgeColor,
    priorityBadgeIcon: priorityResult.badgeIcon,
    priorityReasons: priorityResult.reasons,
    qualityScore: qualityResult.qualityScore,
    authenticityTier: qualityResult.authenticityTier,
    qualityFlags: qualityResult.flags,
    whyMatches: explainableResult.whyMatches,
    concerns: explainableResult.concerns,
    evidenceBreakdown: evidenceBreakdown.factors,
    jobQualityScore: evidenceBreakdown.totalScore
  };
}

export function evaluateJobs(jobs) {
  return (jobs || []).map(j => evaluateJobFit(j));
}
