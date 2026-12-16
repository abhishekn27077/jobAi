export const MESSAGE_TYPES = [
  'HR / Recruiter enquiry',
  'AIMS Alumni connection',
  'Employee referral request',
  'Hiring Manager introduction',
  'Follow-up after no reply',
  'Thank-you after referral',
  'Thank-you after interview',
];

function firstName(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/);
  return parts[0] || 'there';
}

export function generateLinkedInMessage({ contact, job, profile, messageType }) {
  const fname = firstName(contact?.name);
  const company = contact?.company || job?.company || 'your team';
  const rawRole = job?.title || contact?.relevant_post_or_job || contact?.relevant_vacancy || 'Software / Java Developer';
  const roleTitle = rawRole.replace(/\s*\(verify[^)]*\)/gi, '').replace(/^entry-level\s*\/\s*/i, '').trim() || 'Software / Java Developer';
  const isVerifiedAlumni = Boolean(
    contact?.aims_education_verified
    && /verified/i.test(contact.aims_education_verified)
    && !/unverified/i.test(contact.aims_education_verified),
  );

  const edu = profile?.education || 'MCA Graduate, AIMS Institute, Bengaluru';
  const award = profile?.achievement || 'Best AI Innovation Award';
  const linkedin = profile?.linkedin_url || 'https://www.linkedin.com/in/abhishekn27077/';
  const github = profile?.github_url || 'https://github.com/abhishekn27077/';

  switch (messageType) {
    case 'AIMS Alumni connection':
    case 'Alumni connection':
      if (isVerifiedAlumni) {
        return `Hi ${fname}, great connecting with a fellow AIMS Institutes alumnus! I'm Abhishek N, an ${edu} (${award}). I work with Java, Spring Boot, Hibernate, MySQL, React, and Python (built NEARVIA and an Employee Leave Management System). Seeing your journey at ${company} is inspiring—if you have a moment, I'd love your guidance on fresher opportunities in Bengaluru.`;
      }
      return `Hi ${fname}, I'm Abhishek N, an ${edu} (${award}) skilled in Java, Spring Boot, React, MySQL, and Python. I noticed your software engineering work at ${company} and would appreciate connecting and learning from your experience in Bengaluru.`;

    case 'Employee referral request':
    case 'Referral request':
      return `Hi ${fname}, I saw ${company} is hiring around ${roleTitle} in Bengaluru. I'm Abhishek N, an ${edu} (${award}) with hands-on projects in Java, Spring Boot, Hibernate, MySQL, React, and Python (Employee Leave Management System & NEARVIA). If you feel my profile is suitable, would you consider referring me? Happy to share my resume and GitHub (${github}).`;

    case 'Hiring Manager introduction':
    case 'Hiring manager introduction':
      return `Hi ${fname}, I'm Abhishek N, an ${edu} and recipient of the ${award}. I build full-stack and AI-assisted applications with Java, Spring Boot, MySQL, React, and Python (NEARVIA, Employee Leave Management System, Smart Expense Tracking). I'm very interested in ${company}'s engineering work in Bengaluru and would be grateful to know if you have fresher/junior openings. GitHub: ${github}`;

    case 'Follow-up after no reply':
    case 'Follow-up message':
      return `Hi ${fname}, hope you're doing well! Following up briefly on my earlier note regarding fresher Software / Java Developer opportunities at ${company}. I'd still love to contribute with my Java, Spring Boot, React, and Python skills (${github}). Completely understand if you're busy—thank you for your time!`;

    case 'Thank-you after referral':
      return `Hi ${fname}, thank you so much for referring me for ${roleTitle} at ${company}! I truly appreciate your time and support, and I'll keep you posted on how the process progresses.`;

    case 'Thank-you after interview':
      return `Hi ${fname}, thank you for speaking with me about the ${roleTitle} role at ${company}. I really enjoyed learning more about the team and discussing my Java, Spring Boot, and React work. Looking forward to the next steps!`;

    case 'HR / Recruiter enquiry':
    case 'HR job enquiry':
    default:
      return `Hi ${fname}, I'm Abhishek N, an ${edu} (${award}) with skills in Java, Spring Boot, Hibernate, MySQL, React, and Python. I've built NEARVIA and an Employee Leave Management System. Are there any suitable fresher or entry-level ${roleTitle} opportunities at ${company} in Bengaluru? LinkedIn: ${linkedin}`;
  }
}

export function generateReferralEmail({ contact, job, profile }) {
  const fname = firstName(contact?.name);
  const company = contact?.company || job?.company || 'your company';
  const roleTitle = job?.title || contact?.relevant_post_or_job || contact?.relevant_vacancy || 'Software Engineer / Java Full Stack Developer (Fresher)';
  const recipientEmail = contact?.email_verified && contact?.email ? contact.email : '';
  const edu = profile?.education || 'MCA Graduate, AIMS Institute, Bengaluru';
  const award = profile?.achievement || 'Best AI Innovation Award';
  const linkedin = profile?.linkedin_url || 'https://www.linkedin.com/in/abhishekn27077/';
  const github = profile?.github_url || 'https://github.com/abhishekn27077/';
  const isVerifiedAlumni = Boolean(
    contact?.aims_education_verified
    && /verified/i.test(contact.aims_education_verified)
    && !/unverified/i.test(contact.aims_education_verified),
  );

  const subject = isVerifiedAlumni
    ? `AIMS Institutes Alumnus | Referral Request for ${roleTitle} – Abhishek N (MCA)`
    : `Application / Referral Request: ${roleTitle} at ${company} – Abhishek N (MCA, Bengaluru)`;

  const introLine = isVerifiedAlumni
    ? `I hope you are doing well. I am Abhishek N, a fellow ${edu} (${award}).`
    : `I hope you are doing well. I am Abhishek N, an ${edu} and recipient of the ${award}.`;

  const body = `Dear ${fname},

${introLine}

I am reaching out regarding the ${roleTitle} opportunity at ${company} in Bengaluru. My core technical skills include Java, Spring Boot, Hibernate, JPA, MySQL, React, JavaScript, Python, REST APIs, and AI/ML & Generative AI fundamentals.

Relevant projects:
- NEARVIA: Hyperlocal on-demand work marketplace.
- Employee Leave Management System: Built with Java, Spring Boot, Hibernate, MySQL, and React.
- Smart Expense Tracking & AI/ML Python projects.

I have attached my resume for your review. You can also explore my profile and code here:
- LinkedIn: ${linkedin}
- GitHub: ${github}

If you feel my profile is a fit, I would be very grateful for a referral or guidance on the next steps.

Best regards,
Abhishek N
Bengaluru, Karnataka`;

  return {
    recipient_email: recipientEmail,
    email_verified: Boolean(contact?.email_verified && recipientEmail),
    subject,
    body,
  };
}
