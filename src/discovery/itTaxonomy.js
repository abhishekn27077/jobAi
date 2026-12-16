/**
 * CareerOS Phase 24 — Comprehensive MCA-Eligible IT & CS Fresher Job Taxonomy
 * Covers all 10 technical tracks without favoring Java over other suitable CS/IT roles.
 */

export const IT_JOB_CATEGORIES = [
  {
    id: 'software_dev',
    label: 'Software Development',
    queries: [
      'Software Developer', 'Software Engineer', 'Junior Software Engineer',
      'Software Development Engineer', 'Associate Software Engineer', 'Graduate Software Engineer',
      'Software Engineer Trainee', 'Backend Developer', 'Backend Engineer',
      'Application Developer', 'API Developer', 'Junior Developer',
      'Programmer', 'Computer Programmer', 'Software Trainee', 'Product Developer'
    ],
    pattern: /\b(software\s*(developer|engineer|development|trainee)|backend\s*(developer|engineer)|application\s*developer|api\s*developer|programmer|product\s*developer|sde)\b/i
  },
  {
    id: 'java_fullstack',
    label: 'Java',
    queries: [
      'Java Developer', 'Junior Java Developer', 'Java Backend Developer',
      'Spring Boot Developer', 'Java Software Engineer', 'Java Full Stack Developer',
      'Full Stack Developer', 'Full Stack Engineer', 'Junior Full Stack Developer'
    ],
    pattern: /\b(java|spring\s*boot|hibernate|jpa|full\s*stack)\b/i
  },
  {
    id: 'python_dev',
    label: 'Python',
    queries: [
      'Python Developer', 'Junior Python Developer', 'Python Software Developer',
      'Python Backend Developer', 'Python Engineer', 'Django Developer',
      'Flask Developer', 'FastAPI Developer', 'Python Automation Developer', 'Python Programming Trainee'
    ],
    pattern: /\b(python|django|flask|fastapi)\b/i
  },
  {
    id: 'frontend_web',
    label: 'Frontend & Web',
    queries: [
      'Frontend Developer', 'Frontend Engineer', 'React Developer',
      'JavaScript Developer', 'Junior React Developer', 'Web Developer',
      'UI Developer', 'HTML CSS JavaScript Developer', 'Web Application Developer'
    ],
    pattern: /\b(frontend|front-end|react(\.js)?|javascript|ui\s*developer|web\s*(application\s*)?developer|html.*css)\b/i
  },
  {
    id: 'ai_ml',
    label: 'AI & ML',
    queries: [
      'AI Developer', 'Junior AI Developer', 'AI Application Developer',
      'AI Engineer', 'AI Engineer Trainee', 'Machine Learning Engineer',
      'Machine Learning Intern', 'Machine Learning Trainee', 'Python AI Developer',
      'Generative AI Developer', 'AI Software Engineer', 'AI Integration Developer', 'LLM Application Developer'
    ],
    pattern: /\b(ai\s*(developer|engineer|software|application|integration)|machine\s*learning|ml\s*(engineer|intern|trainee)|generative\s*ai|llm|computer\s*vision)\b/i
  },
  {
    id: 'data_sql',
    label: 'Data & SQL',
    queries: [
      'Data Analyst', 'Junior Data Analyst', 'Data Analyst Trainee',
      'SQL Developer', 'Junior SQL Developer', 'Database Developer',
      'Data Engineer Trainee', 'Junior Data Engineer', 'ETL Developer Trainee',
      'Reporting Analyst', 'Python Data Analyst', 'Business Intelligence Developer Trainee'
    ],
    pattern: /\b(data\s*(analyst|engineer)|sql\s*developer|database\s*developer|etl\s*developer|reporting\s*analyst|business\s*intelligence)\b/i
  },
  {
    id: 'testing_qa',
    label: 'Testing & QA',
    queries: [
      'Software Tester', 'Software Test Engineer', 'QA Engineer',
      'Quality Assurance Engineer', 'Junior QA Engineer', 'Manual Tester',
      'QA Tester', 'Automation Tester Trainee', 'Selenium Tester',
      'Test Engineer', 'Software Testing Trainee'
    ],
    pattern: /\b(qa\s*(engineer|tester|analyst)|quality\s*assurance|software\s*(tester|test\s*engineer|testing)|manual\s*tester|automation\s*tester|selenium|test\s*engineer)\b/i
  },
  {
    id: 'cloud_devops',
    label: 'Cloud & DevOps',
    queries: [
      'DevOps Engineer Trainee', 'Junior DevOps Engineer', 'Cloud Engineer Trainee',
      'Cloud Support Associate', 'AWS Trainee', 'Azure Trainee',
      'Cloud Engineer', 'Linux Support Engineer', 'Infrastructure Engineer Trainee',
      'Site Reliability Engineer Trainee'
    ],
    pattern: /\b(devops|cloud\s*(engineer|support)|aws\s*trainee|azure\s*trainee|linux\s*support|infrastructure\s*engineer|site\s*reliability|sre)\b/i
  },
  {
    id: 'it_support',
    label: 'IT & Application Support',
    queries: [
      'Technical Support Engineer', 'IT Support Engineer', 'Application Support Engineer',
      'Software Support Engineer', 'Product Support Engineer', 'Technical Support Analyst',
      'IT Analyst', 'System Support Engineer', 'Application Support Analyst',
      'Implementation Engineer', 'Software Implementation Engineer', 'Service Desk Analyst'
    ],
    pattern: /\b((technical|it|application|software|product|system)\s*support(\s*(engineer|analyst))?|implementation\s*engineer|service\s*desk\s*analyst|it\s*analyst)\b/i
  },
  {
    id: 'other_tech',
    label: 'Other Technical Roles',
    queries: [
      'Computer Science Graduate Trainee', 'IT Graduate Trainee', 'Technology Graduate Trainee',
      'Technical Graduate Trainee', 'IT Trainee', 'Systems Analyst Trainee',
      'Associate Technology Engineer', 'Technical Associate', 'Junior Technical Consultant',
      'Technology Analyst', 'Associate Application Engineer'
    ],
    pattern: /\b(graduate\s*(engineer\s*)?trainee|it\s*trainee|systems\s*analyst|associate\s*technology|technical\s*associate|technical\s*consultant|technology\s*analyst|associate\s*application\s*engineer)\b/i
  }
];

const NON_TECHNICAL_EXCLUSION_REGEX = /\b(call\s*cent(re|er)|voice\s*process|bpo|telecaller|telesales|business\s*development\s*(executive|associate|intern)|sales\s*(executive|representative|manager)|inside\s*sales|cold\s*calling|accounts\s*payable|chartered\s*accountant|hr\s*(generalist|intern|executive)|recruitment\s*consultant|content\s*writer|digital\s*marketing)\b/i;

export function isNonTechnicalExclusion(job = {}) {
  const title = String(job.title || '').toLowerCase();
  const desc = String(job.description || '').toLowerCase();
  if (NON_TECHNICAL_EXCLUSION_REGEX.test(title)) return true;
  // If generic "Analyst" or "Support", ensure it isn't purely voice-process/sales/accounting
  if (/\b(voice\s*process|bpo|telecaller|cold\s*calling|sales\s*quota|accounting\s*entries)\b/i.test(desc)) {
    return true;
  }
  return false;
}

export function classifyJobCategory(job = {}) {
  const title = String(job.title || '');
  const desc = String(job.description || '');
  const titleFirst = title;

  // Match title first for high precision across specific tracks
  const orderedIds = [
    'java_fullstack', 'python_dev', 'ai_ml', 'data_sql',
    'testing_qa', 'cloud_devops', 'it_support', 'frontend_web',
    'other_tech', 'software_dev'
  ];
  for (const id of orderedIds) {
    const cat = IT_JOB_CATEGORIES.find(c => c.id === id);
    if (cat && cat.pattern.test(titleFirst)) return cat.label;
  }
  // Fallback to combined title + description
  const combined = `${title} ${desc}`;
  for (const id of orderedIds) {
    const cat = IT_JOB_CATEGORIES.find(c => c.id === id);
    if (cat && cat.pattern.test(combined)) return cat.label;
  }
  return 'Other Technical Roles';
}

export function getMultiTrackSweepQueries({ queriesPerCategory = 1 } = {}) {
  const queries = [];
  const seen = new Set();
  for (const cat of IT_JOB_CATEGORIES) {
    for (const q of cat.queries.slice(0, Math.max(1, queriesPerCategory))) {
      const k = q.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        queries.push(q);
      }
    }
  }
  return queries;
}
