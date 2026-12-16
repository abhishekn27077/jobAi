import React, { useEffect, useMemo, useState } from 'react';
import {
  Briefcase,
  Building2,
  CalendarClock,
  CheckCircle2,
  ClipboardCopy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  GraduationCap,
  LayoutDashboard,
  Linkedin,
  Mail,
  MessageSquare,
  Moon,
  Play,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  Sparkles,
  Sun,
  UserCheck,
  Users,
} from 'lucide-react';
import { api } from './api.js';

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'linkedin', label: 'LinkedIn Research', icon: Linkedin },
  { id: 'jobs', label: 'Job Finder', icon: Briefcase },
  { id: 'hr', label: 'HR & Recruiters', icon: UserCheck },
  { id: 'alumni', label: 'AIMS Alumni', icon: GraduationCap },
  { id: 'referrals', label: 'Referral Finder', icon: Users },
  { id: 'messages', label: 'Messages & Emails', icon: MessageSquare },
  { id: 'tracker', label: 'Applications Tracker', icon: CheckCircle2 },
  { id: 'followups', label: 'Follow-ups', icon: CalendarClock },
  { id: 'settings', label: 'Settings', icon: SettingsIcon },
];

const STATUS_OPTIONS = [
  'New',
  'Shortlisted',
  'Preparing Application',
  'Applied',
  'Assessment',
  'HR Screening',
  'Technical Interview',
  'Managerial Interview',
  'Final Round',
  'Selected',
  'Rejected',
  'On Hold',
];
const KANBAN_COLUMNS = [
  { key: 'New', label: 'New', statuses: ['New'] },
  { key: 'Shortlisted', label: 'Shortlisted', statuses: ['Shortlisted', 'Preparing Application'] },
  { key: 'Applied', label: 'Applied', statuses: ['Applied'] },
  { key: 'Assessment', label: 'Assessment', statuses: ['Assessment'] },
  { key: 'Interview', label: 'Interview', statuses: ['HR Screening', 'Technical Interview', 'Managerial Interview', 'Final Round'] },
  { key: 'Closed', label: 'Selected / Rejected', statuses: ['Selected', 'Rejected', 'On Hold'] },
];
const INTERVIEW_PREP_TEMPLATES = {
  Java: 'Core Java (OOP, Collections, HashMap internals, Streams, Exception Handling, Multithreading, Java 8/17 features)',
  'Spring Boot': 'Spring Boot Auto-Config, @RestController, Dependency Injection, Spring Data JPA, Hibernate N+1, REST API status codes',
  SQL: 'MySQL Joins (INNER/LEFT), GROUP BY + HAVING, Subqueries, Indexing, Normalization (1NF-3NF), ACID properties',
  React: 'React Hooks (useState, useEffect, useMemo), Component lifecycle, Props vs State, Fetch/REST integration, Virtual DOM',
  Python: 'Python data structures (list/dict/set), list comprehensions, OOP, FastAPI/Flask basics, file & exception handling',
  'AI/ML': 'Supervised vs Unsupervised ML, Overfitting/Cross-validation, Computer Vision (OpenCV/Drowsiness Detection), LLM & RAG basics',
};
const MESSAGE_TYPES = [
  'HR / Recruiter enquiry',
  'AIMS Alumni connection',
  'Employee referral request',
  'Hiring Manager introduction',
  'Follow-up after no reply',
  'Thank-you after referral',
  'Thank-you after interview',
];
const OUTREACH_STATUSES = [
  'Not Contacted',
  'Message Drafted',
  'Ready to Send',
  'Contacted',
  'Replied',
  'Referral Offered',
  'Not Interested',
  'Follow-up Due',
];
const LINKEDIN_SEARCH_PHRASES = [
  'Java Developer hiring Bengaluru',
  'Spring Boot Developer fresher',
  'Full Stack Developer fresher',
  'Software Engineer fresher Bangalore',
  'MCA fresher hiring',
  'Python Developer fresher',
  'AI/ML Engineer fresher',
  'GenAI Developer hiring',
  'Graduate Engineer Trainee',
  'Software Development Intern',
];
const LINKEDIN_DATE_FILTERS = ['Last 24 hours', 'Last 7 days', 'Last 30 days'];
const LINKEDIN_FILTERS = ['Last 24 hours', 'Last 7 days', 'Last 30 days', 'Bengaluru', 'Remote', 'Internship', 'Fresher', '0–2 years', 'Java', 'Full Stack', 'Backend', 'Python', 'AI/ML'];

function VerificationBadge({ status }) {
  if (status === 'Verified') return <span className="badge badge-green">Verified</span>;
  if (status === 'Partially Verified') return <span className="badge badge-amber">Partially Verified</span>;
  return <span className="badge badge-red">Unverified</span>;
}

export default function App() {
  const [theme, setTheme] = useState(() => localStorage.getItem('careerpilot_theme') || 'dark');
  const [activeTab, setActiveTab] = useState('dashboard');
  const [loading, setLoading] = useState(true);
  const [dashboard, setDashboard] = useState(null);
  const [profile, setProfile] = useState(null);
  const [hiringPosts, setHiringPosts] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [alumni, setAlumni] = useState([]);
  const [referrals, setReferrals] = useState([]);
  const [drafts, setDrafts] = useState([]);
  const [applications, setApplications] = useState([]);
  const [interviews, setInterviews] = useState([]);
  const [followups, setFollowups] = useState({ today: '', items: [] });
  const [trackerView, setTrackerView] = useState('kanban');
  const [trackerSubTab, setTrackerSubTab] = useState('applications');
  const [appModalOpen, setAppModalOpen] = useState(false);
  const [appForm, setAppForm] = useState({ id: null, company: '', job_title: '', external_job_id: '', source_url: '', resume_version: 'MCA_Java_FullStack_2026.pdf', recruiter_contact: '', referral_contact: '', status: 'New', applied_date: '', next_action: '', notes: '', job_description: '' });
  const [interviewForm, setInterviewForm] = useState({ company: '', role: '', interview_date: '', interview_round: 'Technical Round 1', interview_format: 'Virtual / Video', recruiter_details: '', topics_to_prepare: INTERVIEW_PREP_TEMPLATES.Java, questions_asked: '', feedback: '', next_round_date: '' });
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);

  const [jobQuery, setJobQuery] = useState('');
  const [jobStatusFilter, setJobStatusFilter] = useState('');
  const [jobScoreTier, setJobScoreTier] = useState('all');
  const [selectedJob, setSelectedJob] = useState(null);
  const [selectedMatchJob, setSelectedMatchJob] = useState(null);
  const [msgCompanyFilter, setMsgCompanyFilter] = useState('');
  const [msgTypeFilter, setMsgTypeFilter] = useState('');
  const [msgStatusFilter, setMsgStatusFilter] = useState('');
  const [contactSearch, setContactSearch] = useState('');
  const [alumniSearch, setAlumniSearch] = useState('');
  const [referralSearch, setReferralSearch] = useState('');

  const [liPhrase, setLiPhrase] = useState(LINKEDIN_SEARCH_PHRASES[0]);
  const [liDateRange, setLiDateRange] = useState('Last 30 days');
  const [liCompany, setLiCompany] = useState('');
  const [liRole, setLiRole] = useState('');
  const [liFilters, setLiFilters] = useState(['Last 30 days', 'Bengaluru']);
  const [liReport, setLiReport] = useState(null);
  const [liSubTab, setLiSubTab] = useState('hiring_posts');
  const [liRunning, setLiRunning] = useState(false);
  const [researchRuns, setResearchRuns] = useState([]);
  const [selectedDetail, setSelectedDetail] = useState(null);

  const [activeDraftId, setActiveDraftId] = useState(null);
  const [draftMessageType, setDraftMessageType] = useState(MESSAGE_TYPES[0]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('careerpilot_theme', theme);
  }, [theme]);

  function notify(msg) {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  }

  async function refreshAll() {
    setLoading(true);
    try {
      const [d, p, hp, j, c, al, rf, dr, f, rr, appsRes, ivRes] = await Promise.all([
        api.getDashboard(),
        api.getProfile(),
        api.getHiringPosts(),
        api.getJobs(),
        api.getContacts(),
        api.getAlumni(),
        api.getReferrals(),
        api.getDrafts(),
        api.getFollowups(),
        api.getResearchRuns(),
        api.getApplications(),
        api.getInterviews(),
      ]);
      setDashboard(d);
      setProfile(p);
      setHiringPosts(hp.items || []);
      setJobs(j.items || []);
      setContacts(c.items || []);
      setAlumni(al.items || []);
      setReferrals(rf.items || []);
      setDrafts(dr.items || []);
      setFollowups(f);
      setResearchRuns(rr.items || []);
      setApplications(appsRes.items || []);
      setInterviews(ivRes.items || []);
      if (!activeDraftId && dr.items?.length) setActiveDraftId(dr.items[0].id);
    } catch (err) {
      notify(`Load error: ${err.message}`);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { refreshAll(); }, []);

  const filteredJobs = useMemo(() => jobs.filter((j) => {
    if (jobQuery && !`${j.title} ${j.company} ${j.required_skills} ${j.location}`.toLowerCase().includes(jobQuery.toLowerCase())) return false;
    if (jobStatusFilter && j.status !== jobStatusFilter) return false;
    if (jobScoreTier === 'strong' && j.match_score < 80) return false;
    if (jobScoreTier === 'good' && (j.match_score < 60 || j.match_score > 79)) return false;
    if (jobScoreTier === 'partial' && (j.match_score < 40 || j.match_score > 59)) return false;
    if (jobScoreTier === 'low' && j.match_score >= 40) return false;
    return true;
  }), [jobs, jobQuery, jobStatusFilter, jobScoreTier]);

  const filteredDrafts = useMemo(() => drafts.filter((d) => {
    if (msgCompanyFilter && !(d.recipient_company || '').toLowerCase().includes(msgCompanyFilter.toLowerCase())) return false;
    if (msgTypeFilter && d.message_type !== msgTypeFilter) return false;
    if (msgStatusFilter && (d.outreach_status || 'Message Drafted') !== msgStatusFilter) return false;
    return true;
  }), [drafts, msgCompanyFilter, msgTypeFilter, msgStatusFilter]);

  const filteredLinkedInPosts = useMemo(() => hiringPosts.filter((p) => {
    const hay = `${p.job_title} ${p.company} ${p.location} ${p.experience_req} ${p.required_skills} ${p.notes}`.toLowerCase();
    for (const f of liFilters) {
      if (f === 'Last 24 hours' && !/1d|today|hour|2026-12-07/i.test(`${p.post_date} ${p.notes}`)) return false;
      if (f === 'Last 7 days' && !/1d|2d|3d|4d|5d|6d|1w|today|2026-12/i.test(`${p.post_date} ${p.notes}`)) return false;
      if (f === 'Bengaluru' && !/bengaluru|bangalore/i.test(hay)) return false;
      if (f === 'Remote' && !/remote/i.test(hay)) return false;
      if (f === 'Internship' && !/intern/i.test(hay)) return false;
      if (f === 'Fresher' && !/fresher|0-1|0–1|0-2|0–2|early career/i.test(hay)) return false;
      if (f === '0–2 years' && !/0-2|0–2|0-1|0–1|fresher/i.test(hay)) return false;
      if (['Java', 'Full Stack', 'Backend', 'Python', 'AI/ML'].includes(f) && !hay.includes(f.toLowerCase())) return false;
    }
    return true;
  }), [hiringPosts, liFilters]);

  const activeDraft = useMemo(() => drafts.find((d) => d.id === activeDraftId) || drafts[0] || null, [drafts, activeDraftId]);

  async function handleRunDaily() {
    setBusy(true);
    try {
      const res = await api.runDaily();
      await refreshAll();
      notify(`Daily Run Complete: +${res.summary.newJobsAdded} new jobs, ${res.summary.highMatchJobsTotal} high-match jobs.`);
    } catch (err) {
      notify(`Daily run failed: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleLinkedInAction(action) {
    setBusy(true);
    setLiRunning(true);
    try {
      const res = await api.runLinkedIn({
        action,
        query: liPhrase,
        company: liCompany,
        role: liRole,
        dateRange: liDateRange,
      });
      setLiReport(res);
      await refreshAll();
      notify(res.message);
    } catch (err) {
      setLiReport({ ok: false, status: 'error', message: err.message, resultsCount: 0 });
      notify(`LinkedIn error: ${err.message}`);
    } finally {
      setBusy(false);
      setLiRunning(false);
    }
  }

  async function handleGenerateMessage(contactTable, contact, channel = 'linkedin', messageType = 'HR job enquiry') {
    setBusy(true);
    try {
      const res = await api.generateDraft({ contactTable, contactId: contact.id, channel, messageType });
      await refreshAll();
      setActiveDraftId(res.item.id);
      setActiveTab('messages');
      notify(`Generated ${channel.toUpperCase()} draft for ${contact.name}.`);
    } catch (err) {
      notify(`Draft failed: ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function copyToClipboard(text, label) {
    try {
      await navigator.clipboard.writeText(text || '');
      notify(`${label} copied to clipboard!`);
    } catch {
      notify('Unable to access clipboard — please copy manually.');
    }
  }

  const m = dashboard?.metrics || {};

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <h1>CareerPilot AI</h1>
          <span>Abhishek N · MCA Bengaluru</span>
        </div>
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <button key={item.id} className={`nav-btn ${activeTab === item.id ? 'active' : ''}`} onClick={() => setActiveTab(item.id)}>
              <Icon size={17} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div>
            <strong>{NAV_ITEMS.find((n) => n.id === activeTab)?.label}</strong>
            <span style={{ marginLeft: 10, fontSize: '0.78rem', color: 'var(--muted)' }}>
              SQLite 9-Table Store · Local-First · Safety Mode Active
            </span>
          </div>
          <div className="actions-row">
            <button className="btn" aria-label="Toggle theme" onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}>
              {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
              {theme === 'dark' ? 'Light Theme' : 'Dark Theme'}
            </button>
            <button className="btn btn-primary" onClick={handleRunDaily} disabled={busy}>
              <Play size={15} /> Run Daily Job Search
            </button>
            <a className="btn" href="/api/export/excel"><Download size={15} /> Export Excel</a>
          </div>
        </header>

        <main className="content">
          {loading ? (
            <div className="card"><div className="empty-state">Loading CareerPilot AI workspace from SQLite...</div></div>
          ) : (
            <>
              {activeTab === 'dashboard' && (
                <>
                  <div className="kpi-grid">
                    <div className="kpi-card"><div className="kpi-label">Total Applications</div><div className="kpi-value">{m.totalApplications ?? 0}</div></div>
                    <div className="kpi-card"><div className="kpi-label">Applications This Week</div><div className="kpi-value">{m.applicationsThisWeek ?? 0}</div></div>
                    <div className="kpi-card"><div className="kpi-label">Pending Responses</div><div className="kpi-value">{m.pendingResponses ?? 0}</div></div>
                    <div className="kpi-card"><div className="kpi-label">Interviews Scheduled</div><div className="kpi-value">{m.interviewsScheduled ?? 0}</div></div>
                    <div className="kpi-card"><div className="kpi-label">Referrals Received</div><div className="kpi-value">{m.referralsReceived ?? 0}</div></div>
                    <div className="kpi-card"><div className="kpi-label">Follow-ups Due</div><div className="kpi-value" style={{ color: (m.followUpsDue || 0) > 0 ? '#d97706' : '#10b981' }}>{m.followUpsDue ?? 0}</div></div>
                    <div className="kpi-card"><div className="kpi-label">Selected</div><div className="kpi-value">{m.selectedCount ?? 0}</div></div>
                    <div className="kpi-card"><div className="kpi-label">Rejected</div><div className="kpi-value">{m.rejectedCount ?? 0}</div></div>
                  </div>

                  {dashboard?.notifications?.length > 0 && (
                    <div className="card">
                      <h3 style={{ marginTop: 0 }}>Local Reminders &amp; Notifications</h3>
                      <div className="actions-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                        {dashboard.notifications.map((n, idx) => (
                          <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderRadius: 8, background: 'var(--input-bg)', border: '1px solid var(--border)' }}>
                            <span className={`badge badge-${n.severity || 'blue'}`}>{n.type.toUpperCase()}</span>
                            <span style={{ fontSize: '0.86rem' }}>{n.text}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="card">
                    <h3 style={{ marginTop: 0 }}>Pipeline &amp; Research Totals</h3>
                    <div className="actions-row" style={{ marginBottom: 8 }}>
                      <span className="badge badge-slate">Jobs in DB: {m.totalJobs ?? 0}</span>
                      <span className="badge badge-slate">HR Contacts: {m.hrContacts ?? 0}</span>
                      <span className="badge badge-slate">AIMS Alumni: {m.alumniContacts ?? 0}</span>
                      <span className="badge badge-slate">Potential Referrers: {m.potentialReferrers ?? 0}</span>
                      <span className="badge badge-slate">Messages Drafted: {m.messagesPrepared ?? 0}</span>
                    </div>
                    <div className="actions-row">
                      {(dashboard?.statusCounts || []).map((s) => (
                        <span key={s.status} className="badge badge-blue" style={{ fontSize: '0.82rem', padding: '5px 11px' }}>
                          {s.status}: {s.count}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="card">
                    <h3 style={{ marginTop: 0 }}>Recent Research Runs</h3>
                    {(!dashboard?.recentRuns || dashboard.recentRuns.length === 0) ? (
                      <div className="empty-state">No research runs yet. Click <strong>Run Daily Job Search</strong> to scan ATS boards and update SQLite.</div>
                    ) : (
                      <div className="table-wrap">
                        <table>
                          <thead><tr><th>Run Time</th><th>ATS Scanned</th><th>New Jobs</th><th>Updated</th><th>High Match</th></tr></thead>
                          <tbody>
                            {dashboard.recentRuns.map((r) => (
                              <tr key={r.id}>
                                <td>{r.created_at.slice(0, 19).replace('T', ' ')}</td>
                                <td>{r.summary.atsScanned}</td>
                                <td>{r.summary.newJobsAdded}</td>
                                <td>{r.summary.existingJobsUpdated}</td>
                                <td>{r.summary.highMatchJobsTotal}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              )}

              {activeTab === 'linkedin' && (
                <>
                  <div className="card">
                    <h3 style={{ marginTop: 0 }}>Authorised Visible Chrome LinkedIn Research</h3>
                    <div className="kpi-grid" style={{ marginBottom: 12 }}>
                      <div className="kpi-card">
                        <div className="kpi-label">Research Status</div>
                        <div className="kpi-value" style={{ fontSize: '1.05rem' }}>
                          {liRunning ? 'Running Visible Browser...' : (liReport?.status || researchRuns[0]?.status || 'Ready')}
                        </div>
                      </div>
                      <div className="kpi-card">
                        <div className="kpi-label">Results (Last Run)</div>
                        <div className="kpi-value" style={{ fontSize: '1.2rem' }}>
                          {liReport?.resultsCount ?? researchRuns[0]?.summary?.resultsCount ?? hiringPosts.length}
                        </div>
                      </div>
                      <div className="kpi-card">
                        <div className="kpi-label">Last Research Date</div>
                        <div className="kpi-value" style={{ fontSize: '0.95rem' }}>
                          {(researchRuns[0]?.last_checked_at || hiringPosts[0]?.last_checked_at || 'Not run yet').slice(0, 19).replace('T', ' ')}
                        </div>
                      </div>
                    </div>

                    <div className="toolbar">
                      <select value={liPhrase} onChange={(e) => setLiPhrase(e.target.value)}>
                        {LINKEDIN_SEARCH_PHRASES.map((p) => <option key={p} value={p}>{p}</option>)}
                      </select>
                      <select value={liDateRange} onChange={(e) => setLiDateRange(e.target.value)}>
                        {LINKEDIN_DATE_FILTERS.map((df) => <option key={df} value={df}>{df}</option>)}
                      </select>
                      <input type="text" placeholder="Search by Company (e.g. Razorpay)" value={liCompany} onChange={(e) => setLiCompany(e.target.value)} />
                      <input type="text" placeholder="Search by Job Role (e.g. Java Developer)" value={liRole} onChange={(e) => setLiRole(e.target.value)} />
                    </div>

                    <div className="actions-row" style={{ marginBottom: 12 }}>
                      <button className="btn btn-primary" disabled={busy} onClick={() => handleLinkedInAction('refresh_hiring_posts')}><RefreshCw size={14} /> Refresh Hiring Posts</button>
                      <button className="btn" disabled={busy} onClick={() => handleLinkedInAction('find_hr')}><UserCheck size={14} /> Find HR &amp; Recruiters</button>
                      <button className="btn" disabled={busy} onClick={() => handleLinkedInAction('find_alumni')}><GraduationCap size={14} /> Find AIMS Alumni</button>
                      <button className="btn" disabled={busy} onClick={() => handleLinkedInAction('find_referrers')}><Users size={14} /> Find Potential Referrers</button>
                      <button className="btn" disabled={busy} onClick={() => handleLinkedInAction('search_company')}><Building2 size={14} /> Search by Company</button>
                      <button className="btn" disabled={busy} onClick={() => handleLinkedInAction('search_role')}><Search size={14} /> Search by Job Role</button>
                    </div>

                    {liRunning && (
                      <div className="empty-state" style={{ padding: 12, marginBottom: 8 }}>
                        Running visible Chrome browser research... Do not close the browser window until the scan finishes.
                      </div>
                    )}
                    {liReport && (
                      <div className="empty-state" style={{ textAlign: 'left', padding: 12 }}>
                        <strong>{liReport.ok ? 'Completed' : 'Notice / Access Limitation'} ({liReport.status}):</strong> {liReport.message}
                      </div>
                    )}
                  </div>

                  <div className="card">
                    <div className="actions-row" style={{ marginBottom: 12 }}>
                      <button className={`chip ${liSubTab === 'hiring_posts' ? 'active' : ''}`} onClick={() => setLiSubTab('hiring_posts')}>Hiring Posts ({hiringPosts.length})</button>
                      <button className={`chip ${liSubTab === 'hr' ? 'active' : ''}`} onClick={() => setLiSubTab('hr')}>HR &amp; Recruiters ({contacts.length})</button>
                      <button className={`chip ${liSubTab === 'alumni' ? 'active' : ''}`} onClick={() => setLiSubTab('alumni')}>AIMS Alumni ({alumni.length})</button>
                      <button className={`chip ${liSubTab === 'referrers' ? 'active' : ''}`} onClick={() => setLiSubTab('referrers')}>Potential Referrers ({referrals.length})</button>
                    </div>

                    {liSubTab === 'hiring_posts' && (
                      <>
                        <div className="toolbar">
                          <strong>Filters:</strong>
                          {LINKEDIN_FILTERS.map((f) => (
                            <button key={f} className={`chip ${liFilters.includes(f) ? 'active' : ''}`} onClick={() => setLiFilters((prev) => (prev.includes(f) ? prev.filter((x) => x !== f) : [...prev, f]))}>{f}</button>
                          ))}
                        </div>
                        {filteredLinkedInPosts.length === 0 ? (
                          <div className="empty-state">No hiring posts match your selected filters.</div>
                        ) : (
                          <div className="table-wrap">
                            <table>
                              <thead><tr><th>Company &amp; Role</th><th>Author</th><th>Date &amp; Exp</th><th>Verification</th><th>Actions</th></tr></thead>
                              <tbody>
                                {filteredLinkedInPosts.map((p) => (
                                  <tr key={p.id}>
                                    <td><strong>{p.company}</strong><br />{p.job_title}</td>
                                    <td>{p.author_name || 'N/A'}<br /><span style={{ color: 'var(--muted)', fontSize: '0.76rem' }}>{p.author_designation}</span></td>
                                    <td>{p.post_date || 'N/A'}<br /><span style={{ color: 'var(--muted)', fontSize: '0.76rem' }}>{p.experience_req}</span></td>
                                    <td><VerificationBadge status={p.verification_status} /></td>
                                    <td>
                                      <div className="actions-row">
                                        {(p.author_url || p.source_url) && <a className="btn btn-sm" href={p.author_url || p.source_url} target="_blank" rel="noreferrer">View Profile <ExternalLink size={12} /></a>}
                                        {p.source_url && <a className="btn btn-sm" href={p.source_url} target="_blank" rel="noreferrer">Open Source <ExternalLink size={12} /></a>}
                                        <button className="btn btn-sm" onClick={() => setSelectedDetail({ title: `${p.company} — ${p.job_title}`, record: p })}>View Details</button>
                                        <button className="btn btn-sm btn-primary" onClick={() => handleGenerateMessage('contacts', { id: null, name: p.author_name || 'Hiring Team', company: p.company, source_url: p.author_url || p.source_url }, 'linkedin', 'HR job enquiry')}>Generate Message</button>
                                      </div>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </>
                    )}

                    {liSubTab === 'hr' && (
                      <div className="table-wrap">
                        <table>
                          <thead><tr><th>Name</th><th>Company</th><th>Designation</th><th>Verification</th><th>Actions</th></tr></thead>
                          <tbody>
                            {contacts.map((c) => (
                              <tr key={c.id}>
                                <td><strong>{c.name}</strong></td>
                                <td>{c.company}</td>
                                <td>{c.designation}</td>
                                <td><VerificationBadge status={c.verification_status} /></td>
                                <td>
                                  <div className="actions-row">
                                    {c.source_url && <a className="btn btn-sm" href={c.source_url} target="_blank" rel="noreferrer">View Profile <ExternalLink size={12} /></a>}
                                    {c.source_url && <a className="btn btn-sm" href={c.source_url} target="_blank" rel="noreferrer">Open Source <ExternalLink size={12} /></a>}
                                    <button className="btn btn-sm" onClick={() => setSelectedDetail({ title: `${c.name} (${c.company})`, record: c })}>View Details</button>
                                    <button className="btn btn-sm btn-primary" onClick={() => handleGenerateMessage('contacts', c, 'linkedin', 'HR job enquiry')}>Generate Message</button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {liSubTab === 'alumni' && (
                      <div className="table-wrap">
                        <table>
                          <thead><tr><th>Name</th><th>Company &amp; Title</th><th>AIMS Verification</th><th>Actions</th></tr></thead>
                          <tbody>
                            {alumni.map((a) => (
                              <tr key={a.id}>
                                <td><strong>{a.name}</strong></td>
                                <td>{a.company}<br /><span style={{ color: 'var(--muted)', fontSize: '0.76rem' }}>{a.designation}</span></td>
                                <td><VerificationBadge status={a.verification_status} /><br /><span style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>{a.aims_education_verified}</span></td>
                                <td>
                                  <div className="actions-row">
                                    {a.source_url && <a className="btn btn-sm" href={a.source_url} target="_blank" rel="noreferrer">View Profile <ExternalLink size={12} /></a>}
                                    {a.source_url && <a className="btn btn-sm" href={a.source_url} target="_blank" rel="noreferrer">Open Source <ExternalLink size={12} /></a>}
                                    <button className="btn btn-sm" onClick={() => setSelectedDetail({ title: `${a.name} (AIMS Alumni)`, record: a })}>View Details</button>
                                    <button className="btn btn-sm btn-primary" onClick={() => handleGenerateMessage('alumni', a, 'linkedin', 'Alumni connection')}>Generate Message</button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {liSubTab === 'referrers' && (
                      <div className="table-wrap">
                        <table>
                          <thead><tr><th>Name</th><th>Company &amp; Role</th><th>Relevant Vacancy</th><th>Label</th><th>Actions</th></tr></thead>
                          <tbody>
                            {referrals.map((r) => (
                              <tr key={r.id}>
                                <td><strong>{r.name}</strong></td>
                                <td>{r.company}<br /><span style={{ color: 'var(--muted)', fontSize: '0.76rem' }}>{r.designation}</span></td>
                                <td>{r.relevant_vacancy}</td>
                                <td><span className="badge badge-amber">{r.label}</span></td>
                                <td>
                                  <div className="actions-row">
                                    {r.source_url && <a className="btn btn-sm" href={r.source_url} target="_blank" rel="noreferrer">View Profile <ExternalLink size={12} /></a>}
                                    {r.source_url && <a className="btn btn-sm" href={r.source_url} target="_blank" rel="noreferrer">Open Source <ExternalLink size={12} /></a>}
                                    <button className="btn btn-sm" onClick={() => setSelectedDetail({ title: `${r.name} (${r.company})`, record: r })}>View Details</button>
                                    <button className="btn btn-sm btn-primary" onClick={() => handleGenerateMessage('referrals', r, 'linkedin', 'Referral request')}>Generate Message</button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div className="card">
                    <h3 style={{ marginTop: 0 }}>LinkedIn Research History</h3>
                    {researchRuns.length === 0 ? (
                      <div className="empty-state">No browser research runs recorded yet. Click any action button above to run a visible Chrome search.</div>
                    ) : (
                      <div className="table-wrap">
                        <table>
                          <thead><tr><th>Action</th><th>Search Query</th><th>Status</th><th>Results</th><th>Timestamp</th></tr></thead>
                          <tbody>
                            {researchRuns.map((rr) => (
                              <tr key={rr.id}>
                                <td>{rr.run_type}</td>
                                <td>{rr.search_query || '—'}</td>
                                <td><span className={`badge ${rr.status === 'completed' ? 'badge-green' : 'badge-amber'}`}>{rr.status}</span></td>
                                <td>{rr.summary?.resultsCount ?? rr.summary?.atsScanned ?? 0}</td>
                                <td>{(rr.last_checked_at || rr.created_at).slice(0, 19).replace('T', ' ')}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              )}

              {activeTab === 'jobs' && (
                <div className="card">
                  <div className="toolbar">
                    <input type="search" placeholder="Search title, company, skills, location..." value={jobQuery} onChange={(e) => setJobQuery(e.target.value)} style={{ minWidth: 260 }} />
                    <select value={jobStatusFilter} onChange={(e) => setJobStatusFilter(e.target.value)}>
                      <option value="">All Statuses</option>
                      {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                    <select value={jobScoreTier} onChange={(e) => setJobScoreTier(e.target.value)}>
                      <option value="all">All Match Tiers</option>
                      <option value="strong">80–100: Strong match</option>
                      <option value="good">60–79: Good match</option>
                      <option value="partial">40–59: Partial match</option>
                      <option value="low">Below 40: Low match</option>
                    </select>
                    <button className="btn btn-primary" disabled={busy} onClick={async () => { const r = await api.searchLiveJobs({ query: jobQuery, location: 'Bengaluru' }); await refreshAll(); notify(`Scanned ${r.scannedCount} ATS roles (+${r.insertedCount} new).`); }}>
                      <RefreshCw size={14} /> Search Live ATS Boards
                    </button>
                  </div>
                  {filteredJobs.length === 0 ? (
                    <div className="empty-state">No jobs match your search/filters. Clear filters or click <strong>Search Live ATS Boards</strong>.</div>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead><tr><th>Score</th><th>Job Title</th><th>Company</th><th>Location &amp; Exp</th><th>Eligibility</th><th>Status</th><th>Actions</th></tr></thead>
                        <tbody>
                          {filteredJobs.map((j) => (
                            <tr key={j.id}>
                              <td><span className={`badge ${j.match_score >= 85 ? 'badge-green' : j.match_score >= 70 ? 'badge-blue' : 'badge-slate'}`}>{j.match_score}%</span></td>
                              <td><strong>{j.title}</strong><br /><span style={{ color: 'var(--muted)', fontSize: '0.75rem' }}>{j.source_type}</span></td>
                              <td>{j.company}</td>
                              <td>{j.location}<br /><span style={{ color: 'var(--muted)', fontSize: '0.75rem' }}>{j.experience_req}</span></td>
                              <td style={{ maxWidth: 230 }}>{j.eligibility_assessment}</td>
                              <td><span className="badge badge-slate">{j.status}</span></td>
                              <td>
                                <div className="actions-row">
                                  <button className="btn btn-sm" onClick={() => setSelectedJob(j)}>View Job</button>
                                  <button className="btn btn-sm" onClick={async () => { const res = await api.matchJob(j.id); await refreshAll(); setSelectedMatchJob(res.item || j); }}>View Match Details</button>
                                  <button className="btn btn-sm" onClick={async () => { await api.updateJob(j.id, { is_saved: !j.is_saved }); await refreshAll(); }}>{j.is_saved ? 'Saved ★' : 'Save Job'}</button>
                                  <button className="btn btn-sm" onClick={async () => { const res = await api.generateJobNotes(j.id); await refreshAll(); setSelectedMatchJob(res.item); notify('Application notes generated & saved.'); }}>Generate Application Notes</button>
                                  <button className="btn btn-sm btn-primary" onClick={async () => { await api.updateJob(j.id, { status: 'Applied' }); await refreshAll(); notify('Marked as Applied.'); }}>Mark Applied</button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'hr' && (
                <div className="card">
                  <div className="toolbar" style={{ justifyContent: 'space-between' }}>
                    <h3 style={{ margin: 0 }}>HR &amp; Recruiters ({contacts.length})</h3>
                    <div className="actions-row">
                      <input type="search" placeholder="Search HR or company..." value={contactSearch} onChange={(e) => setContactSearch(e.target.value)} />
                      <button className="btn btn-primary" disabled={busy} onClick={() => handleLinkedInAction('find_hr')}>Find More HR</button>
                    </div>
                  </div>
                  {contacts.filter((c) => `${c.name} ${c.company} ${c.designation}`.toLowerCase().includes(contactSearch.toLowerCase())).length === 0 ? (
                    <div className="empty-state">No HR contacts match your search.</div>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead><tr><th>Name</th><th>Company</th><th>Designation</th><th>Relevance</th><th>Verification</th><th>Actions</th></tr></thead>
                        <tbody>
                          {contacts.filter((c) => `${c.name} ${c.company} ${c.designation}`.toLowerCase().includes(contactSearch.toLowerCase())).map((c) => (
                            <tr key={c.id}>
                              <td><strong>{c.name}</strong></td>
                              <td>{c.company}</td>
                              <td>{c.designation}</td>
                              <td style={{ maxWidth: 260 }}>{c.relevant_post_or_job || c.relevance_reason}</td>
                              <td><VerificationBadge status={c.verification_status} /></td>
                              <td>
                                <div className="actions-row">
                                  <button className="btn btn-sm btn-primary" onClick={() => handleGenerateMessage('contacts', c, 'linkedin', 'HR job enquiry')}><Sparkles size={13} /> Generate Message</button>
                                  {c.source_url && <a className="btn btn-sm" href={c.source_url} target="_blank" rel="noreferrer">Profile <ExternalLink size={12} /></a>}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'alumni' && (
                <div className="card">
                  <div className="toolbar" style={{ justifyContent: 'space-between' }}>
                    <h3 style={{ margin: 0 }}>AIMS Institutes Alumni ({alumni.length})</h3>
                    <div className="actions-row">
                      <input type="search" placeholder="Search alumni..." value={alumniSearch} onChange={(e) => setAlumniSearch(e.target.value)} />
                      <button className="btn btn-primary" disabled={busy} onClick={() => handleLinkedInAction('find_alumni')}>Find More AIMS Alumni</button>
                    </div>
                  </div>
                  {alumni.filter((a) => `${a.name} ${a.company} ${a.designation}`.toLowerCase().includes(alumniSearch.toLowerCase())).length === 0 ? (
                    <div className="empty-state">No alumni match your search.</div>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead><tr><th>Name</th><th>Company &amp; Title</th><th>AIMS Verification</th><th>Relevance</th><th>Actions</th></tr></thead>
                        <tbody>
                          {alumni.filter((a) => `${a.name} ${a.company} ${a.designation}`.toLowerCase().includes(alumniSearch.toLowerCase())).map((a) => (
                            <tr key={a.id}>
                              <td><strong>{a.name}</strong></td>
                              <td>{a.company}<br /><span style={{ color: 'var(--muted)', fontSize: '0.76rem' }}>{a.designation}</span></td>
                              <td><VerificationBadge status={a.verification_status} /><br /><span style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>{a.aims_education_verified}</span></td>
                              <td style={{ maxWidth: 240 }}>{a.relevance_reason}</td>
                              <td>
                                <div className="actions-row">
                                  <button className="btn btn-sm btn-primary" onClick={() => handleGenerateMessage('alumni', a, 'linkedin', 'Alumni connection')}><Sparkles size={13} /> Generate Message</button>
                                  <button className="btn btn-sm" onClick={() => handleGenerateMessage('alumni', a, 'email', 'Alumni connection')}><Mail size={13} /> Draft Email</button>
                                  {a.source_url && <a className="btn btn-sm" href={a.source_url} target="_blank" rel="noreferrer">Profile <ExternalLink size={12} /></a>}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'referrals' && (
                <div className="card">
                  <div className="toolbar" style={{ justifyContent: 'space-between' }}>
                    <h3 style={{ margin: 0 }}>Referral Finder ({referrals.length})</h3>
                    <div className="actions-row">
                      <input type="search" placeholder="Search referrers..." value={referralSearch} onChange={(e) => setReferralSearch(e.target.value)} />
                      <button className="btn btn-primary" disabled={busy} onClick={() => handleLinkedInAction('find_referrers')}>Find Potential Referrers</button>
                    </div>
                  </div>
                  {referrals.filter((r) => `${r.name} ${r.company} ${r.designation}`.toLowerCase().includes(referralSearch.toLowerCase())).length === 0 ? (
                    <div className="empty-state">No potential referral contacts match your search.</div>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead><tr><th>Employee Name</th><th>Company</th><th>Designation</th><th>Relevant Vacancy</th><th>Label</th><th>Actions</th></tr></thead>
                        <tbody>
                          {referrals.filter((r) => `${r.name} ${r.company} ${r.designation}`.toLowerCase().includes(referralSearch.toLowerCase())).map((r) => (
                            <tr key={r.id}>
                              <td><strong>{r.name}</strong></td>
                              <td>{r.company}</td>
                              <td>{r.designation}</td>
                              <td style={{ maxWidth: 240 }}>{r.relevant_vacancy}</td>
                              <td><span className="badge badge-amber">{r.label}</span></td>
                              <td>
                                <div className="actions-row">
                                  <button className="btn btn-sm btn-primary" onClick={() => handleGenerateMessage('referrals', r, 'linkedin', 'Referral request')}><Sparkles size={13} /> Generate Message</button>
                                  <button className="btn btn-sm" onClick={() => handleGenerateMessage('referrals', r, 'email', 'Referral request')}><Mail size={13} /> Draft Email</button>
                                  {r.source_url && <a className="btn btn-sm" href={r.source_url} target="_blank" rel="noreferrer">Profile <ExternalLink size={12} /></a>}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'messages' && (
                <div style={{ display: 'grid', gridTemplateColumns: '340px 1fr', gap: 16 }}>
                  <div className="card" style={{ maxHeight: '78vh', overflowY: 'auto' }}>
                    <h3 style={{ marginTop: 0 }}>Messages &amp; Emails ({filteredDrafts.length})</h3>
                    <div className="toolbar" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
                      <input type="search" placeholder="Filter by company..." value={msgCompanyFilter} onChange={(e) => setMsgCompanyFilter(e.target.value)} />
                      <select value={msgTypeFilter} onChange={(e) => setMsgTypeFilter(e.target.value)}>
                        <option value="">All Message Types</option>
                        {MESSAGE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                      </select>
                      <select value={msgStatusFilter} onChange={(e) => setMsgStatusFilter(e.target.value)}>
                        <option value="">All Outreach Statuses</option>
                        {OUTREACH_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </div>
                    {filteredDrafts.length === 0 ? (
                      <div className="empty-state">No outreach drafts match filters.</div>
                    ) : filteredDrafts.map((d) => (
                      <div
                        key={d.id}
                        onClick={() => setActiveDraftId(d.id)}
                        style={{
                          padding: 10,
                          borderRadius: 8,
                          marginBottom: 8,
                          cursor: 'pointer',
                          border: `1px solid ${activeDraft?.id === d.id ? 'var(--primary)' : 'var(--border)'}`,
                          background: activeDraft?.id === d.id ? 'rgba(59,130,246,0.12)' : 'var(--input-bg)',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                          <strong>{d.recipient_name}</strong>
                          <span className="badge badge-blue">{d.channel}</span>
                        </div>
                        <div style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>{d.recipient_company} · {d.message_type}</div>
                        <div style={{ marginTop: 4 }}><span className="badge badge-slate">{d.outreach_status || 'Message Drafted'}</span></div>
                      </div>
                    ))}
                  </div>

                  <div className="card">
                    {!activeDraft ? (
                      <div className="empty-state">Select a draft or click <strong>Generate Message</strong> on any contact.</div>
                    ) : (
                      <>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
                          <div>
                            <h3 style={{ margin: 0 }}>{activeDraft.recipient_name} — {activeDraft.recipient_company}</h3>
                            <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>Channel: {activeDraft.channel.toUpperCase()}</span>
                          </div>
                          <div className="actions-row">
                            <select value={draftMessageType} onChange={(e) => setDraftMessageType(e.target.value)}>
                              {MESSAGE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                            </select>
                            <select
                              value={activeDraft.outreach_status || 'Message Drafted'}
                              onChange={async (e) => {
                                await api.updateDraft(activeDraft.id, { outreach_status: e.target.value });
                                await refreshAll();
                                notify(`Outreach status updated to ${e.target.value}`);
                              }}
                            >
                              {OUTREACH_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                            </select>
                          </div>
                        </div>

                        {activeDraft.channel === 'email' && (
                          <>
                            <div style={{ marginBottom: 10 }}>
                              <label style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>Verified Email Address</label>
                              <input type="text" readOnly value={activeDraft.recipient_email || '[Email not publicly verified — ask via LinkedIn DM first]'} style={{ width: '100%', marginTop: 4 }} />
                            </div>
                            <div style={{ marginBottom: 10 }}>
                              <label style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>Subject</label>
                              <input type="text" value={activeDraft.subject} onChange={(e) => setDrafts((prev) => prev.map((x) => (x.id === activeDraft.id ? { ...x, subject: e.target.value } : x)))} style={{ width: '100%', marginTop: 4 }} />
                            </div>
                          </>
                        )}

                        <textarea value={activeDraft.body} onChange={(e) => setDrafts((prev) => prev.map((x) => (x.id === activeDraft.id ? { ...x, body: e.target.value } : x)))} style={{ minHeight: 200 }} />

                        <div className="actions-row" style={{ marginTop: 12 }}>
                          <button className="btn" disabled={busy || !activeDraft.contact_id} onClick={async () => {
                            const r = await api.generateDraft({ contactTable: activeDraft.contact_table, contactId: activeDraft.contact_id, channel: activeDraft.channel, messageType: draftMessageType });
                            await refreshAll();
                            setActiveDraftId(r.item.id);
                            notify('Regenerated fresh draft.');
                          }}><RefreshCw size={14} /> Generate Again</button>

                          <button className="btn btn-primary" onClick={() => copyToClipboard(activeDraft.body, 'Message')}><ClipboardCopy size={14} /> Copy Message</button>

                          <button className="btn" onClick={async () => {
                            await api.updateDraft(activeDraft.id, { subject: activeDraft.subject, body: activeDraft.body, message_type: draftMessageType, outreach_status: 'Ready to Send' });
                            await refreshAll();
                            notify('Draft saved to SQLite.');
                          }}>Save Draft</button>

                          {activeDraft.channel === 'email' && (
                            <>
                              <button className="btn" onClick={() => copyToClipboard(activeDraft.subject, 'Subject')}><ClipboardCopy size={14} /> Copy Subject</button>
                              <button className="btn" onClick={() => copyToClipboard(activeDraft.body, 'Email Body')}><ClipboardCopy size={14} /> Copy Email</button>
                              <a className="btn" href={`mailto:${activeDraft.email_verified ? activeDraft.recipient_email : ''}?subject=${encodeURIComponent(activeDraft.subject || '')}&body=${encodeURIComponent(activeDraft.body || '')}`}><Mail size={14} /> Open Email Client</a>
                            </>
                          )}

                          {activeDraft.source_url && (
                            <a className="btn" href={activeDraft.source_url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open LinkedIn Profile</a>
                          )}

                          <button className="btn" onClick={async () => {
                            if (!window.confirm(`Mark ${activeDraft.recipient_name} as Contacted and schedule a 5-day follow-up?`)) return;
                            await api.updateDraft(activeDraft.id, { subject: activeDraft.subject, body: activeDraft.body, status: 'Sent Manually', outreach_status: 'Contacted' });
                            if (activeDraft.contact_id) await api.markContacted(activeDraft.contact_table, activeDraft.contact_id);
                            await refreshAll();
                            notify('Marked as Contacted & scheduled 5-day follow-up.');
                          }}><CheckCircle2 size={14} /> Mark as Contacted</button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'tracker' && (
                <>
                  <div className="card">
                    <div className="toolbar" style={{ justifyContent: 'space-between', marginBottom: 0 }}>
                      <div className="actions-row">
                        <button className={`chip ${trackerSubTab === 'applications' ? 'active' : ''}`} onClick={() => setTrackerSubTab('applications')}>Applications ({applications.length})</button>
                        <button className={`chip ${trackerSubTab === 'interviews' ? 'active' : ''}`} onClick={() => setTrackerSubTab('interviews')}>Interview Tracker ({interviews.length})</button>
                      </div>
                      {trackerSubTab === 'applications' && (
                        <div className="actions-row">
                          <input type="search" placeholder="Search applications..." value={jobQuery} onChange={(e) => setJobQuery(e.target.value)} />
                          <select value={jobStatusFilter} onChange={(e) => setJobStatusFilter(e.target.value)}>
                            <option value="">All 12 Statuses</option>
                            {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
                          </select>
                          <button className={`btn btn-sm ${trackerView === 'kanban' ? 'btn-primary' : ''}`} onClick={() => setTrackerView('kanban')}>Kanban Board</button>
                          <button className={`btn btn-sm ${trackerView === 'table' ? 'btn-primary' : ''}`} onClick={() => setTrackerView('table')}>Table View</button>
                          <button className="btn btn-sm btn-primary" onClick={() => { setAppForm({ id: null, company: '', job_title: '', external_job_id: '', source_url: '', resume_version: 'MCA_Java_FullStack_2026.pdf', recruiter_contact: '', referral_contact: '', status: 'New', applied_date: '', next_action: '', notes: '', job_description: '' }); setAppModalOpen(true); }}>+ Add Application</button>
                        </div>
                      )}
                    </div>
                  </div>

                  {trackerSubTab === 'applications' && trackerView === 'kanban' && (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
                      {KANBAN_COLUMNS.map((col) => {
                        const colApps = applications.filter((a) => col.statuses.includes(a.status) && (!jobQuery || `${a.company} ${a.job_title}`.toLowerCase().includes(jobQuery.toLowerCase())));
                        return (
                          <div key={col.key} className="card" style={{ padding: 12 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}>
                              <strong>{col.label}</strong>
                              <span className="badge badge-blue">{colApps.length}</span>
                            </div>
                            {colApps.length === 0 ? (
                              <div className="empty-state" style={{ padding: 14, fontSize: '0.78rem' }}>No applications</div>
                            ) : colApps.map((a) => (
                              <div key={a.id} style={{ padding: 10, borderRadius: 8, background: 'var(--input-bg)', border: '1px solid var(--border)', marginBottom: 8 }}>
                                <div style={{ fontWeight: 600, fontSize: '0.84rem' }}>{a.job_title}</div>
                                <div style={{ fontSize: '0.76rem', color: 'var(--muted)', marginBottom: 6 }}>{a.company} · {a.match_score}%</div>
                                <select
                                  style={{ width: '100%', fontSize: '0.76rem', padding: '4px 6px', marginBottom: 6 }}
                                  value={a.status}
                                  onChange={async (e) => {
                                    await api.updateApplication(a.id, { status: e.target.value });
                                    await refreshAll();
                                    notify(`Moved to ${e.target.value}`);
                                  }}
                                >
                                  {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
                                </select>
                                <div className="actions-row">
                                  <button className="btn btn-sm" onClick={() => { setAppForm(a); setAppModalOpen(true); }}>Edit</button>
                                  <button className="btn btn-sm" onClick={async () => { if (!window.confirm(`Delete application for ${a.job_title} @ ${a.company}?`)) return; await api.deleteApplication(a.id); await refreshAll(); notify('Application deleted.'); }}>Delete</button>
                                </div>
                              </div>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {trackerSubTab === 'applications' && trackerView === 'table' && (
                    <div className="card">
                      <div className="table-wrap">
                        <table>
                          <thead><tr><th>Company &amp; Role</th><th>Status</th><th>Applied Date</th><th>Resume</th><th>Next Action</th><th>Actions</th></tr></thead>
                          <tbody>
                            {applications.filter((a) => (!jobStatusFilter || a.status === jobStatusFilter) && (!jobQuery || `${a.company} ${a.job_title} ${a.notes}`.toLowerCase().includes(jobQuery.toLowerCase()))).map((a) => (
                              <tr key={a.id}>
                                <td><strong>{a.company}</strong><br />{a.job_title}</td>
                                <td>
                                  <select value={a.status} onChange={async (e) => { await api.updateApplication(a.id, { status: e.target.value }); await refreshAll(); }}>
                                    {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
                                  </select>
                                </td>
                                <td>{a.applied_date || '—'}</td>
                                <td>{a.resume_version || '—'}</td>
                                <td>{a.next_action || '—'}</td>
                                <td>
                                  <div className="actions-row">
                                    <button className="btn btn-sm" onClick={() => { setAppForm(a); setAppModalOpen(true); }}>Edit</button>
                                    <button className="btn btn-sm" onClick={async () => { if (!window.confirm(`Delete ${a.job_title} @ ${a.company}?`)) return; await api.deleteApplication(a.id); await refreshAll(); }}>Delete</button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {trackerSubTab === 'interviews' && (
                    <>
                      <div className="card">
                        <h3 style={{ marginTop: 0 }}>Schedule / Log Interview &amp; Prep Notes</h3>
                        <div className="toolbar">
                          <input type="text" placeholder="Company" value={interviewForm.company} onChange={(e) => setInterviewForm((p) => ({ ...p, company: e.target.value }))} />
                          <input type="text" placeholder="Role" value={interviewForm.role} onChange={(e) => setInterviewForm((p) => ({ ...p, role: e.target.value }))} />
                          <input type="text" placeholder="Date (YYYY-MM-DD)" value={interviewForm.interview_date} onChange={(e) => setInterviewForm((p) => ({ ...p, interview_date: e.target.value }))} />
                          <input type="text" placeholder="Round (e.g. Technical Round 1)" value={interviewForm.interview_round} onChange={(e) => setInterviewForm((p) => ({ ...p, interview_round: e.target.value }))} />
                          <input type="text" placeholder="Recruiter details" value={interviewForm.recruiter_details} onChange={(e) => setInterviewForm((p) => ({ ...p, recruiter_details: e.target.value }))} />
                        </div>
                        <div className="actions-row" style={{ marginBottom: 8 }}>
                          <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>Quick Prep Topics:</span>
                          {Object.entries(INTERVIEW_PREP_TEMPLATES).map(([topic, notes]) => (
                            <button key={topic} className="chip" onClick={() => setInterviewForm((p) => ({ ...p, topics_to_prepare: `${p.topics_to_prepare ? `${p.topics_to_prepare}\n` : ''}[${topic}] ${notes}` }))}>+ {topic}</button>
                          ))}
                        </div>
                        <textarea placeholder="Topics to prepare..." value={interviewForm.topics_to_prepare} onChange={(e) => setInterviewForm((p) => ({ ...p, topics_to_prepare: e.target.value }))} style={{ minHeight: 90, marginBottom: 8 }} />
                        <button className="btn btn-primary" onClick={async () => {
                          if (!interviewForm.company || !interviewForm.role) return notify('Enter Company and Role.');
                          await api.createInterview(interviewForm);
                          await refreshAll();
                          notify('Interview saved.');
                        }}>Save Interview</button>
                      </div>
                      <div className="card">
                        <h3 style={{ marginTop: 0 }}>Scheduled &amp; Completed Interviews ({interviews.length})</h3>
                        {interviews.length === 0 ? (
                          <div className="empty-state">No interviews logged yet.</div>
                        ) : (
                          <div className="table-wrap">
                            <table>
                              <thead><tr><th>Company &amp; Role</th><th>Date &amp; Round</th><th>Topics to Prepare</th><th>Actions</th></tr></thead>
                              <tbody>
                                {interviews.map((iv) => (
                                  <tr key={iv.id}>
                                    <td><strong>{iv.company}</strong><br />{iv.role}</td>
                                    <td>{iv.interview_date || 'TBD'}<br /><span style={{ color: 'var(--muted)', fontSize: '0.76rem' }}>{iv.interview_round} · {iv.interview_format}</span></td>
                                    <td style={{ maxWidth: 360, whiteSpace: 'pre-wrap' }}>{iv.topics_to_prepare}</td>
                                    <td><button className="btn btn-sm" onClick={async () => { if (!window.confirm('Delete this interview record?')) return; await api.deleteInterview(iv.id); await refreshAll(); }}>Delete</button></td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </>
              )}

              {activeTab === 'followups' && (
                <div className="card">
                  <h3 style={{ marginTop: 0 }}>Follow-up Assistant ({followups.items?.length || 0})</h3>
                  <p style={{ color: 'var(--muted)', fontSize: '0.84rem' }}>
                    Rules: 1st follow-up <strong>5–7 days</strong> after outreach with no reply; 2nd follow-up <strong>7 days</strong> later. Never sends automatically.
                  </p>
                  {(!followups.items || followups.items.length === 0) ? (
                    <div className="empty-state">No follow-ups scheduled yet. Mark any outreach draft as <strong>Contacted</strong> to auto-schedule a 5-day follow-up reminder.</div>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead><tr><th>Contact &amp; Company</th><th>Last Contacted &amp; Days</th><th>Recommended Action</th><th>Follow-up Draft</th><th>Actions</th></tr></thead>
                        <tbody>
                          {followups.items.map((f) => (
                            <tr key={f.id}>
                              <td><strong>{f.recipient_name}</strong><br />{f.company}</td>
                              <td>{f.contacted_at}<br /><span className="badge badge-amber">{f.days_since_contact ?? 0}d ago · Due {f.follow_up_date || 'Done'}</span></td>
                              <td style={{ maxWidth: 210 }}>{f.recommended_action}</td>
                              <td style={{ maxWidth: 280, fontSize: '0.78rem' }}>{f.draft_message || f.previous_message || 'Click Generate Follow-up'}</td>
                              <td>
                                <div className="actions-row">
                                  <button className="btn btn-sm btn-primary" onClick={async () => { const r = await api.generateFollowup(f.id); await refreshAll(); notify('Follow-up draft generated.'); }}>Generate Follow-up</button>
                                  <button className="btn btn-sm" onClick={() => copyToClipboard(f.draft_message || f.previous_message || '', 'Follow-up message')}>Copy Message</button>
                                  {f.source_url && <a className="btn btn-sm" href={f.source_url} target="_blank" rel="noreferrer">Open LinkedIn <ExternalLink size={12} /></a>}
                                  <button className="btn btn-sm" onClick={async () => { await api.advanceFollowup(f.id); await refreshAll(); notify('Marked follow-up sent (+7 days).'); }}>Mark Follow-up Sent</button>
                                  <button className="btn btn-sm" onClick={async () => { await api.snoozeFollowup(f.id); await refreshAll(); notify('Snoozed reminder by 3 days.'); }}>Snooze Reminder</button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'settings' && profile && (
                <>
                  <div className="card">
                    <h3 style={{ marginTop: 0 }}>Candidate Profile</h3>
                    <p><strong>{profile.name}</strong> · {profile.education} · <span className="badge badge-green">{profile.achievement}</span></p>
                    <p style={{ fontSize: '0.86rem', color: 'var(--muted)' }}><strong>Skills:</strong> {profile.skills.join(', ')}</p>
                    <p style={{ fontSize: '0.86rem', color: 'var(--muted)' }}><strong>Target Roles:</strong> {profile.target_positions.join(', ')}</p>
                  </div>
                  <div className="card">
                    <h3 style={{ marginTop: 0 }}>Excel &amp; CSV Import / Export</h3>
                    <div className="actions-row">
                      <button className="btn btn-primary" disabled={busy} onClick={async () => { const r = await api.importExcel(); await refreshAll(); notify(`Imported +${r.jobsImported} jobs, +${r.contactsImported} HR, +${r.alumniImported} alumni, +${r.referralsImported} referrals.`); }}>
                        <FileSpreadsheet size={15} /> Import Pilot Excel Workbooks
                      </button>
                      <a className="btn" href="/api/export/excel"><Download size={15} /> Export Full 6-Tab Excel</a>
                      <a className="btn" href="/api/export/csv?type=jobs"><Download size={15} /> Export Jobs CSV</a>
                      <a className="btn" href="/api/export/csv?type=contacts"><Download size={15} /> Export Contacts CSV</a>
                      <button className="btn" onClick={async () => { const r = await api.backupDb(); notify(`Backup saved: ${r.backupFile}`); }}>Backup SQLite Database</button>
                    </div>
                  </div>
                  <div className="card">
                    <h3 style={{ marginTop: 0 }}><ShieldCheck size={17} style={{ verticalAlign: 'text-bottom' }} /> Safety &amp; Account Protection</h3>
                    <p style={{ color: 'var(--muted)', fontSize: '0.86rem', margin: 0 }}>
                      Zero passwords/cookies stored. No automatic LinkedIn sending, connection requests, or job applications.
                    </p>
                  </div>
                </>
              )}
            </>
          )}
        </main>
      </div>

      {selectedJob && (
        <div className="modal-backdrop" onClick={() => setSelectedJob(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>{selectedJob.title} — {selectedJob.company}</h3>
            <p><strong>Location:</strong> {selectedJob.location} · <strong>Experience:</strong> {selectedJob.experience_req}</p>
            <p><strong>Match Score:</strong> {selectedJob.match_score}% · <strong>Eligibility:</strong> {selectedJob.eligibility_assessment}</p>
            <p style={{ fontSize: '0.84rem', color: 'var(--muted)' }}>{selectedJob.required_skills || selectedJob.notes}</p>
            <div className="actions-row">
              {selectedJob.apply_url && <a className="btn btn-primary" href={selectedJob.apply_url} target="_blank" rel="noreferrer">Open Official Application <ExternalLink size={14} /></a>}
              <button className="btn" onClick={() => setSelectedJob(null)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {appModalOpen && (
        <div className="modal-backdrop" onClick={() => setAppModalOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>{appForm.id ? 'Edit Application' : 'Add Job Application'}</h3>
            <div className="toolbar">
              <input type="text" placeholder="Company *" value={appForm.company} onChange={(e) => setAppForm((p) => ({ ...p, company: e.target.value }))} />
              <input type="text" placeholder="Job Title *" value={appForm.job_title} onChange={(e) => setAppForm((p) => ({ ...p, job_title: e.target.value }))} />
              <input type="text" placeholder="Job ID" value={appForm.external_job_id} onChange={(e) => setAppForm((p) => ({ ...p, external_job_id: e.target.value }))} />
              <input type="text" placeholder="Application URL" value={appForm.source_url} onChange={(e) => setAppForm((p) => ({ ...p, source_url: e.target.value }))} />
              <input type="text" placeholder="Resume Version" value={appForm.resume_version} onChange={(e) => setAppForm((p) => ({ ...p, resume_version: e.target.value }))} />
              <input type="text" placeholder="Recruiter Contact" value={appForm.recruiter_contact} onChange={(e) => setAppForm((p) => ({ ...p, recruiter_contact: e.target.value }))} />
              <input type="text" placeholder="Referral Contact" value={appForm.referral_contact} onChange={(e) => setAppForm((p) => ({ ...p, referral_contact: e.target.value }))} />
              <select value={appForm.status} onChange={(e) => setAppForm((p) => ({ ...p, status: e.target.value }))}>
                {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <input type="text" placeholder="Next Action" value={appForm.next_action} onChange={(e) => setAppForm((p) => ({ ...p, next_action: e.target.value }))} />
            </div>
            <textarea placeholder="Notes / Job description summary..." value={appForm.notes} onChange={(e) => setAppForm((p) => ({ ...p, notes: e.target.value }))} style={{ minHeight: 90, marginBottom: 10 }} />
            <div className="actions-row">
              <button className="btn btn-primary" onClick={async () => {
                if (!appForm.company || !appForm.job_title) return notify('Company and Job Title are required.');
                if (appForm.id) await api.updateApplication(appForm.id, appForm);
                else await api.createApplication(appForm);
                await refreshAll();
                setAppModalOpen(false);
                notify('Application saved.');
              }}>Save Application</button>
              <button className="btn" onClick={() => setAppModalOpen(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {selectedMatchJob && (
        <div className="modal-backdrop" onClick={() => setSelectedMatchJob(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>Match Details: {selectedMatchJob.title} — {selectedMatchJob.company}</h3>
            <p><strong>Match Score:</strong> <span className="badge badge-blue">{selectedMatchJob.match_score}/100</span></p>
            <p><strong>Eligibility Status:</strong> {selectedMatchJob.eligibility_assessment}</p>
            <p><strong>Matching Skills:</strong> {selectedMatchJob.matching_skills || 'Click View Match Details to compute'}</p>
            <p><strong>Missing Skills:</strong> {selectedMatchJob.missing_skills || 'None flagged'}</p>
            <p style={{ fontSize: '0.84rem', color: 'var(--muted)' }}><strong>Reasons for Score:</strong> {selectedMatchJob.score_reasons || 'Based on skills, role, experience & location'}</p>
            {selectedMatchJob.application_notes && (
              <pre style={{ background: 'var(--input-bg)', padding: 10, borderRadius: 8, whiteSpace: 'pre-wrap', fontSize: '0.82rem' }}>
                {selectedMatchJob.application_notes}
              </pre>
            )}
            <div className="actions-row">
              {selectedMatchJob.apply_url && <a className="btn btn-primary" href={selectedMatchJob.apply_url} target="_blank" rel="noreferrer">Open Official URL <ExternalLink size={14} /></a>}
              <button className="btn" onClick={() => setSelectedMatchJob(null)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {selectedDetail && (
        <div className="modal-backdrop" onClick={() => setSelectedDetail(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>{selectedDetail.title}</h3>
            <pre style={{ whiteSpace: 'pre-wrap', fontSize: '0.82rem', color: 'var(--muted)', fontFamily: 'inherit' }}>
              {JSON.stringify(selectedDetail.record, null, 2)}
            </pre>
            <div className="actions-row">
              {selectedDetail.record?.source_url && <a className="btn btn-primary" href={selectedDetail.record.source_url} target="_blank" rel="noreferrer">Open Source URL <ExternalLink size={14} /></a>}
              <button className="btn" onClick={() => setSelectedDetail(null)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
