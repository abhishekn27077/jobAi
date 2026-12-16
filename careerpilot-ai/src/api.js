const BASE = '/api';

async function request(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export const api = {
  getDashboard: () => request('/dashboard'),
  getProfile: () => request('/profile'),
  getHiringPosts: () => request('/hiring-posts'),
  getResearchRuns: () => request('/research-runs'),
  getJobs: (params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null)).toString();
    return request(`/jobs${qs ? `?${qs}` : ''}`);
  },
  updateJob: (id, body) => request(`/jobs/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  matchJob: (id) => request(`/jobs/${id}/match`, { method: 'POST' }),
  generateJobNotes: (id) => request(`/jobs/${id}/notes`, { method: 'POST' }),
  searchLiveJobs: (body) => request('/jobs/search-live', { method: 'POST', body: JSON.stringify(body) }),
  getContacts: () => request('/contacts'),
  getAlumni: () => request('/alumni'),
  getReferrals: () => request('/referrals'),
  markContacted: (contactTable, contactId) => request('/outreach/mark-contacted', { method: 'POST', body: JSON.stringify({ contactTable, contactId }) }),
  getDrafts: () => request('/drafts'),
  generateDraft: (body) => request('/drafts/generate', { method: 'POST', body: JSON.stringify(body) }),
  updateDraft: (id, body) => request(`/drafts/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  getFollowups: () => request('/followups'),
  generateFollowup: (id) => request(`/followups/${id}/generate`, { method: 'POST' }),
  advanceFollowup: (id) => request(`/followups/${id}`, { method: 'PATCH', body: JSON.stringify({ action: 'sent' }) }),
  snoozeFollowup: (id) => request(`/followups/${id}`, { method: 'PATCH', body: JSON.stringify({ action: 'snooze' }) }),
  getApplications: (params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null)).toString();
    return request(`/applications${qs ? `?${qs}` : ''}`);
  },
  createApplication: (body) => request('/applications', { method: 'POST', body: JSON.stringify(body) }),
  updateApplication: (id, body) => request(`/applications/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteApplication: (id) => request(`/applications/${id}`, { method: 'DELETE' }),
  getInterviews: () => request('/interviews'),
  createInterview: (body) => request('/interviews', { method: 'POST', body: JSON.stringify(body) }),
  updateInterview: (id, body) => request(`/interviews/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteInterview: (id) => request(`/interviews/${id}`, { method: 'DELETE' }),
  backupDb: () => request('/backup', { method: 'POST' }),
  runLinkedIn: (body) => request('/linkedin/run', { method: 'POST', body: JSON.stringify(body) }),
  runDaily: () => request('/daily-run', { method: 'POST' }),
  importExcel: () => request('/import/excel', { method: 'POST' }),
};
