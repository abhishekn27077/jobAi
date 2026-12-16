(function () {
  let state = {
    tab: 'research-dashboard',
    overview: null,
    selectedContactId: null,
    selectedDraftId: null,
    outreachChannel: 'linkedin',
    includeResumeAttachment: false,
    comparison: null,
    lastRunProviders: null,
    busy: false,
    lastNotice: '',
    filters: {
      company: '',
      role: '',
      designation: '',
      fresherOnly: false,
      bengaluruOnly: false,
      freshnessDays: 0,
      companyType: '',
      minScore: 0,
      dirPreset: 'all',
      dirSort: 'relevance',
    },
  };

  const MESSAGE_TYPES = [
    'HR / Recruiter',
    'Hiring Manager',
    'Potential employee referrer',
    'Hiring post author',
    'Alumni',
    'Startup Founder',
    'Follow-up',
    'Thank-you',
  ];

  const CONTACT_STATUSES = [
    'NEW',
    'DRAFT READY',
    'CONTACTED',
    'REPLIED',
    'INTERESTED',
    'REFERRAL RECEIVED',
    'INTERVIEW',
    'CLOSED',
    'NOT RELEVANT',
  ];

  const VERIFICATION_STATUSES = [
    'Verified individual',
    'Verified company page',
    'Email verified',
    'Profile needs review',
    'Unverified',
    'Duplicate',
    'Inactive or outdated',
  ];

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function isValidIndividualLinkedInUrl(url) {
    const raw = String(url || '').trim();
    if (!raw) return false;
    try {
      const u = new URL(raw);
      return u.hostname.toLowerCase().includes('linkedin.com') && /^\/in\/[a-zA-Z0-9._%-]+/i.test(u.pathname);
    } catch {
      return false;
    }
  }

  function isCompanyLinkedInUrl(url) {
    const raw = String(url || '').trim();
    if (!raw) return false;
    try {
      const u = new URL(raw);
      return u.hostname.toLowerCase().includes('linkedin.com') && /^\/company\/[a-zA-Z0-9._%-]+/i.test(u.pathname);
    } catch {
      return false;
    }
  }

  function buildMailtoHref(email, subject, body) {
    const cleanEmail = String(email || '').trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) return '';
    return `mailto:${encodeURIComponent(cleanEmail)}?subject=${encodeURIComponent(String(subject || ''))}&body=${encodeURIComponent(String(body || ''))}`;
  }

  function verBadge(status) {
    if (status === 'Verified individual' || status === 'Email verified' || status === 'Verified') {
      return `<span class="badge" style="background:rgba(16,185,129,0.16);color:#10b981;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;">${esc(status)}</span>`;
    }
    if (status === 'Verified company page') {
      return `<span class="badge" style="background:rgba(59,130,246,0.16);color:#3b82f6;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;">Verified company page</span>`;
    }
    if (status === 'Profile needs review' || status === 'Partially Verified') {
      return `<span class="badge" style="background:rgba(245,158,11,0.16);color:#d97706;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;">${esc(status)}</span>`;
    }
    return `<span class="badge" style="background:rgba(239,68,68,0.16);color:#ef4444;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;">${esc(status || 'Unverified')}</span>`;
  }

  function parseQuality(draft) {
    if (!draft) return null;
    try {
      const parsed = JSON.parse(draft.quality_breakdown_json || '{}');
      if (typeof parsed.overall === 'number') return parsed;
    } catch {}
    return {
      overall: Number(draft.quality_score || 0),
      personalization: 0,
      relevance: 0,
      skillsExperience: 0,
      clarity: 0,
      callToAction: 0,
      toneChannel: 0,
      missingInfo: [],
      suggestions: [],
    };
  }

  async function apiJson(url, opts = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts,
    });
    const data = await res.json();
    if (!res.ok || data.success === false) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  window.loadAndRenderLinkedInNetworkingView = async function () {
    const container = document.getElementById('viewLinkedInNetworkingBody');
    if (!container) return;
    if (!state.overview) {
      container.innerHTML = '<div class="card" style="padding:20px;">Loading Professional LinkedIn &amp; Email Outreach Workspace...</div>';
    }
    try {
      const data = await apiJson('/api/linkedin-networking/overview');
      state.overview = data;
      if (!state.selectedContactId && data.contacts?.length) {
        const firstIndiv = data.contacts.find((c) => c.entity_type !== 'Company Page') || data.contacts[0];
        state.selectedContactId = firstIndiv.id;
      }
      if (!state.selectedDraftId && data.drafts?.length) {
        state.selectedDraftId = data.drafts[0].id;
      }
      render();
    } catch (err) {
      container.innerHTML = `<div class="card" style="padding:20px;color:#ef4444;">Failed to load LinkedIn Networking: ${esc(err.message)}</div>`;
    }
  };

  window.liNetSwitchTab = function (tab) {
    state.tab = tab;
    state.comparison = null;
    render();
  };

  window.liNetSetFilter = function (key, val) {
    state.filters[key] = val;
    render();
  };

  window.liNetSelectContact = function (contactId, channel) {
    state.selectedContactId = Number(contactId);
    if (channel) state.outreachChannel = channel;
    state.comparison = null;
    const drafts = state.overview?.drafts || [];
    const match = drafts.find((d) => d.contact_id === state.selectedContactId && (d.channel || 'linkedin') === state.outreachChannel);
    state.selectedDraftId = match ? match.id : null;
    state.includeResumeAttachment = Boolean(match?.include_resume_attachment);
    render();
  };

  window.liNetSwitchChannel = function (channel) {
    state.outreachChannel = channel === 'email' ? 'email' : 'linkedin';
    state.comparison = null;
    const drafts = state.overview?.drafts || [];
    const match = drafts.find((d) => d.contact_id === state.selectedContactId && (d.channel || 'linkedin') === state.outreachChannel);
    state.selectedDraftId = match ? match.id : null;
    state.includeResumeAttachment = Boolean(match?.include_resume_attachment);
    render();
  };

  window.liNetStartBengaluruResearch = async function () {
    const company = document.getElementById('liNetCompanyInput')?.value?.trim() || state.filters.company;
    const role = document.getElementById('liNetRoleInput')?.value?.trim() || state.filters.role;
    state.busy = true;
    state.lastNotice = 'Running START BENGALURU RESEARCH across verified local & public sources...';
    render();
    try {
      const res = await apiJson('/api/linkedin-networking/bengaluru-research', {
        method: 'POST',
        body: JSON.stringify({ company, role, source: 'dashboard-command' }),
      });
      state.overview = res;
      state.lastRunProviders = res.providers || null;
      state.lastNotice = `Research complete: ${res.run?.results_found ?? 0} found, ${res.run?.new_records ?? 0} new, ${res.run?.duplicates_skipped ?? 0} duplicates skipped.`;
    } catch (err) {
      state.lastNotice = `Research error: ${err.message}`;
    } finally {
      state.busy = false;
      render();
    }
  };

  window.liNetImportPilot = async function () {
    state.busy = true;
    state.lastNotice = 'Importing pilot Excel records (marked Profile needs review until verified)...';
    render();
    try {
      const res = await apiJson('/api/linkedin-networking/import-pilot', { method: 'POST' });
      state.overview = res;
      state.lastNotice = `Pilot Excel synced: ${res.stats?.contacts || 0} contacts, ${res.stats?.posts || 0} posts.`;
    } catch (err) {
      state.lastNotice = `Import failed: ${err.message}`;
    } finally {
      state.busy = false;
      render();
    }
  };

  window.liNetWriteMessage = async function ({ contactId = null, postId = null, channel = 'linkedin', messageType = '' }) {
    state.busy = true;
    if (contactId) state.selectedContactId = Number(contactId);
    state.outreachChannel = channel === 'email' ? 'email' : 'linkedin';
    state.comparison = null;
    render();
    try {
      const res = await apiJson('/api/linkedin-networking/outreach/generate', {
        method: 'POST',
        body: JSON.stringify({
          contactId,
          postId,
          channel: state.outreachChannel,
          messageType: messageType || undefined,
          includeResumeAttachment: state.includeResumeAttachment,
        }),
      });
      state.overview = res;
      state.selectedDraftId = res.draft?.id || null;
      if (res.draft?.contact_id) state.selectedContactId = res.draft.contact_id;
      state.tab = 'outreach';
      state.lastNotice = `Generated ${state.outreachChannel === 'email' ? 'Email' : 'LinkedIn'} draft (Quality ${res.draft?.quality_score ?? 0}/10).`;
    } catch (err) {
      state.lastNotice = `Draft generation failed: ${err.message}`;
    } finally {
      state.busy = false;
      render();
    }
  };

  window.liNetGenerateForActive = async function (channel) {
    if (!state.selectedContactId && !state.selectedDraftId) return;
    const msgType = document.getElementById('liNetDraftType')?.value || '';
    await window.liNetWriteMessage({
      contactId: state.selectedContactId,
      channel: channel || state.outreachChannel,
      messageType: msgType,
    });
  };

  window.liNetSaveDraft = async function () {
    const id = state.selectedDraftId;
    if (!id) return;
    const subject = document.getElementById('liNetDraftSubject')?.value || '';
    const body = document.getElementById('liNetDraftTextarea')?.value || '';
    const messageType = document.getElementById('liNetDraftType')?.value || '';
    try {
      const res = await apiJson(`/api/linkedin-networking/outreach/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          subject,
          body,
          message_type: messageType,
          include_resume_attachment: state.includeResumeAttachment,
          status: 'SAVED',
        }),
      });
      const ov = await apiJson('/api/linkedin-networking/overview');
      state.overview = ov;
      state.lastNotice = `Saved draft (Quality Score: ${res.quality?.overall ?? res.draft?.quality_score ?? 0}/10).`;
      render();
    } catch (err) {
      state.lastNotice = `Save failed: ${err.message}`;
    }
  };

  window.liNetCopyDraft = async function () {
    const subj = document.getElementById('liNetDraftSubject')?.value || '';
    const text = document.getElementById('liNetDraftTextarea')?.value || '';
    const payload = state.outreachChannel === 'email' && subj ? `Subject: ${subj}\n\n${text}` : text;
    try {
      await navigator.clipboard.writeText(payload);
    } catch {}
    state.lastNotice = 'Copied to clipboard. Status was NOT changed — click "Mark as Contacted" only after you actually send it.';
    render();
  };

  window.liNetSuggestComparison = async function (draftId) {
    try {
      const res = await apiJson(`/api/linkedin-networking/outreach/${draftId}/suggest`);
      state.comparison = res;
      render();
    } catch (err) {
      state.lastNotice = `Suggestion error: ${err.message}`;
      render();
    }
  };

  window.liNetApplyComparison = async function () {
    if (!state.comparison) return;
    const subjEl = document.getElementById('liNetDraftSubject');
    const bodyEl = document.getElementById('liNetDraftTextarea');
    if (subjEl && state.comparison.suggested?.subject) subjEl.value = state.comparison.suggested.subject;
    if (bodyEl && state.comparison.suggested?.body) bodyEl.value = state.comparison.suggested.body;
    state.comparison = null;
    await window.liNetSaveDraft();
  };

  window.liNetUpdateContactStatus = async function (id, outreachStatus) {
    if (outreachStatus === 'CONTACTED') {
      return window.liNetMarkContacted(id);
    }
    try {
      const res = await apiJson(`/api/linkedin-networking/contacts/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ outreach_status: outreachStatus }),
      });
      state.overview = res;
      state.lastNotice = `Updated contact #${id} status to ${outreachStatus}.`;
      render();
    } catch (err) {
      state.lastNotice = `Status update failed: ${err.message}`;
      render();
    }
  };

  window.liNetMarkContacted = async function (id) {
    if (!id) return;
    const contact = (state.overview?.contacts || []).find((c) => c.id === Number(id));
    const channelLabel = state.outreachChannel === 'email' ? 'Email' : 'LinkedIn';
    const ok = window.confirm(
      `Confirm you have manually sent the ${channelLabel} message to ${contact?.name || 'this contact'}?\n\nThis will mark the contact as CONTACTED and schedule a follow-up reminder in 5 working days.`
    );
    if (!ok) return;
    try {
      const res = await apiJson(`/api/linkedin-networking/contacts/${id}/mark-contacted`, {
        method: 'POST',
        body: JSON.stringify({
          confirmed: true,
          channelUsed: channelLabel,
          messageVersionSent: state.selectedDraftId ? `Draft #${state.selectedDraftId}` : channelLabel,
        }),
      });
      state.overview = res;
      state.lastNotice = `Marked ${contact?.name || 'contact'} as CONTACTED via ${channelLabel}. Follow-up scheduled in 5 working days.`;
      render();
    } catch (err) {
      state.lastNotice = `Mark contacted failed: ${err.message}`;
      render();
    }
  };

  window.liNetEditFollowupDate = async function (id, currentDate) {
    const nextDate = window.prompt('Enter follow-up date (YYYY-MM-DD):', currentDate || '');
    if (nextDate === null) return;
    try {
      const res = await apiJson(`/api/linkedin-networking/contacts/${id}/followup`, {
        method: 'PATCH',
        body: JSON.stringify({ follow_up_date: nextDate.trim() }),
      });
      state.overview = res;
      state.lastNotice = `Updated follow-up reminder date to ${nextDate.trim() || 'cleared'}.`;
      render();
    } catch (err) {
      state.lastNotice = `Follow-up update failed: ${err.message}`;
      render();
    }
  };

  window.liNetDismissFollowup = async function (id) {
    try {
      const res = await apiJson(`/api/linkedin-networking/contacts/${id}/followup`, {
        method: 'PATCH',
        body: JSON.stringify({ dismiss: true }),
      });
      state.overview = res;
      state.lastNotice = 'Follow-up reminder dismissed.';
      render();
    } catch (err) {
      state.lastNotice = `Dismiss failed: ${err.message}`;
      render();
    }
  };

  function filterContacts(list) {
    const f = state.filters;
    const today = new Date().toISOString().slice(0, 10);
    const filtered = (list || []).filter((c) => {
      if (f.company && !`${c.company} ${c.name}`.toLowerCase().includes(f.company.toLowerCase())) return false;
      if (f.role && !`${c.relevant_job_title} ${c.designation} ${c.category}`.toLowerCase().includes(f.role.toLowerCase())) return false;
      if (f.designation && !`${c.designation}`.toLowerCase().includes(f.designation.toLowerCase())) return false;
      if (f.bengaluruOnly && !`${c.location || ''} ${c.relevance_reasons || ''}`.toLowerCase().includes('bengaluru') && !`${c.location || ''}`.toLowerCase().includes('bangalore')) return false;
      if (f.companyType && String(c.company_type || '').toLowerCase() !== f.companyType.toLowerCase()) return false;
      if (f.minScore && Number(c.relevance_score || 0) < Number(f.minScore)) return false;

      switch (f.dirPreset) {
        case 'bengaluru':
          if (!/bengaluru|bangalore/i.test(`${c.location || ''} ${c.relevance_reasons || ''}`)) return false;
          break;
        case 'verified':
          if (!['Verified individual', 'Email verified'].includes(c.verification_status)) return false;
          break;
        case 'hr':
          if (c.category !== 'HR & Recruiter') return false;
          break;
        case 'managers':
          if (c.category !== 'Hiring Manager') return false;
          break;
        case 'employees':
          if (c.category !== 'Potential Referrer') return false;
          break;
        case 'alumni':
          if (c.category !== 'AIMS Alumni') return false;
          break;
        case 'founders':
          if (c.category !== 'Startup Founder') return false;
          break;
        case 'has_linkedin':
          if (!isValidIndividualLinkedInUrl(c.linkedin_url)) return false;
          break;
        case 'has_email':
          if (!c.email_verified || !c.verified_email) return false;
          break;
        case 'has_job':
          if (!c.relevant_job_title && !c.relevant_job_url) return false;
          break;
        case 'not_contacted':
          if (!['NEW', 'DRAFT READY'].includes(c.outreach_status)) return false;
          break;
        case 'followup_due':
          if (!(c.follow_up_date && c.follow_up_date <= today && ['CONTACTED', 'REPLIED', 'INTERESTED'].includes(c.outreach_status))) return false;
          break;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (f.dirSort === 'recently_verified') {
        return String(b.last_checked_at || '').localeCompare(String(a.last_checked_at || ''));
      }
      if (f.dirSort === 'recently_discovered') {
        return String(b.created_at || '').localeCompare(String(a.created_at || ''));
      }
      if (f.dirSort === 'matching_jobs') {
        const aJob = (a.relevant_job_title || a.relevant_job_url) ? 1 : 0;
        const bJob = (b.relevant_job_title || b.relevant_job_url) ? 1 : 0;
        if (bJob !== aJob) return bJob - aJob;
        return Number(b.relevance_score || 0) - Number(a.relevance_score || 0);
      }
      if (f.dirSort === 'not_contacted') {
        const aNew = ['NEW', 'DRAFT READY'].includes(a.outreach_status) ? 1 : 0;
        const bNew = ['NEW', 'DRAFT READY'].includes(b.outreach_status) ? 1 : 0;
        if (bNew !== aNew) return bNew - aNew;
        return Number(b.relevance_score || 0) - Number(a.relevance_score || 0);
      }
      return Number(b.relevance_score || 0) - Number(a.relevance_score || 0);
    });

    return filtered;
  }

  function filterPosts(list) {
    const f = state.filters;
    return (list || []).filter((p) => {
      if (f.company && !`${p.company} ${p.author_name}`.toLowerCase().includes(f.company.toLowerCase())) return false;
      if (f.role && !`${p.job_title} ${p.skills} ${p.post_summary}`.toLowerCase().includes(f.role.toLowerCase())) return false;
      if (f.fresherOnly && !/fresher|0|intern|trainee|graduate/i.test(`${p.experience_requirement} ${p.job_title}`)) return false;
      if (f.bengaluruOnly && !/bengaluru|bangalore/i.test(p.location || '')) return false;
      return true;
    });
  }

  function render() {
    const container = document.getElementById('viewLinkedInNetworkingBody');
    if (!container || !state.overview) return;

    const { contacts = [], posts = [], drafts = [], researchRuns = [], counts = {}, candidateProfile = {} } = state.overview;
    const filteredContacts = filterContacts(contacts);
    const filteredPosts = filterPosts(posts);

    const hrList = filteredContacts.filter((c) => c.category === 'HR & Recruiter');
    const referrerList = filteredContacts.filter((c) => c.category === 'Potential Referrer');
    const managerList = filteredContacts.filter((c) => c.category === 'Hiring Manager');
    const alumniList = filteredContacts.filter((c) => c.category === 'AIMS Alumni');
    const founderList = filteredContacts.filter((c) => c.category === 'Startup Founder');
    const today = new Date().toISOString().slice(0, 10);
    const followUps = contacts.filter((c) =>
      ['CONTACTED', 'REPLIED', 'INTERESTED'].includes(c.outreach_status) ||
      (c.follow_up_date && c.follow_up_date <= today)
    );
    const contactToJobRows = contacts
      .filter((c) => c.relevant_job_title || c.relevant_job_url)
      .slice(0, 12);

    const activeContact = contacts.find((c) => c.id === state.selectedContactId) || contacts[0] || null;
    const contactDrafts = drafts.filter((d) => d.contact_id === activeContact?.id);
    const activeDraft = drafts.find((d) => d.id === state.selectedDraftId && (d.channel || 'linkedin') === state.outreachChannel)
      || contactDrafts.find((d) => (d.channel || 'linkedin') === state.outreachChannel)
      || null;
    const quality = parseQuality(activeDraft);

    const tabs = [
      { id: 'research-dashboard', label: 'Research Dashboard' },
      { id: 'directory', label: `Contact Directory (${filteredContacts.length})` },
      { id: 'hiring-posts', label: `Hiring Posts (${filteredPosts.length})` },
      { id: 'hr', label: `HR & Recruiters (${hrList.length})` },
      { id: 'managers', label: `Hiring Managers (${managerList.length})` },
      { id: 'referrals', label: `Employee Referrals (${referrerList.length})` },
      { id: 'alumni', label: `AIMS Alumni (${alumniList.length})` },
      { id: 'founders', label: `Startup Founders (${founderList.length})` },
      { id: 'outreach', label: `Personalized Outreach (${drafts.length})` },
      { id: 'followups', label: `Follow-up Centre (${followUps.length})` },
      { id: 'history', label: `Research History (${researchRuns.length})` },
    ];

    const mailHref = activeContact && activeContact.email_verified && activeContact.verified_email
      ? buildMailtoHref(activeContact.verified_email, activeDraft?.subject || '', activeDraft?.body || '')
      : '';
    const canOpenLinkedIn = activeContact && isValidIndividualLinkedInUrl(activeContact.linkedin_url);

    container.innerHTML = `
      <div class="card" style="padding:16px;margin-bottom:16px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:12px;">
          <div>
            <h3 style="margin:0 0 4px 0;">CareerOS — Professional LinkedIn &amp; Email Outreach</h3>
            <p style="margin:0;font-size:13px;color:var(--text-muted);">
              Candidate: <strong>${esc(candidateProfile.name || 'Abhishek N')}</strong> (${esc(candidateProfile.education || 'MCA, AIMS Institute')}) · Target: Bengaluru Fresher / 0–2 yrs · Manual review &amp; sending only
            </p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <input id="liNetCompanyInput" type="text" placeholder="Filter company (e.g. Lenskart)" value="${esc(state.filters.company)}" class="unified-search-input" style="max-width:190px;" />
            <input id="liNetRoleInput" type="text" placeholder="Filter role (e.g. Java, AI/ML)" value="${esc(state.filters.role)}" class="unified-search-input" style="max-width:190px;" />
            <button class="btn btn-primary btn-sm" ${state.busy ? 'disabled' : ''} onclick="liNetStartBengaluruResearch()">
              ${state.busy ? 'Running...' : 'START BENGALURU RESEARCH'}
            </button>
            <button class="btn btn-outline btn-sm" ${state.busy ? 'disabled' : ''} onclick="liNetImportPilot()">Sync Pilot Excel</button>
          </div>
        </div>
        ${state.lastNotice ? `<div style="margin-top:10px;padding:8px 12px;border-radius:8px;background:var(--surface-alt,rgba(59,130,246,0.08));font-size:13px;">${esc(state.lastNotice)}</div>` : ''}
      </div>

      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:16px;">
        ${tabs.map((t) => `
          <button class="btn btn-sm ${state.tab === t.id ? 'btn-primary' : 'btn-outline'}" onclick="liNetSwitchTab('${t.id}')">${esc(t.label)}</button>
        `).join('')}
      </div>

      ${state.tab === 'research-dashboard' ? `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-bottom:16px;">
          <div class="card" style="padding:12px;"><div style="font-size:11px;color:var(--text-muted);">Total Contacts</div><div style="font-size:22px;font-weight:700;">${counts.totalContacts ?? 0}</div></div>
          <div class="card" style="padding:12px;"><div style="font-size:11px;color:var(--text-muted);">Verified Individuals</div><div style="font-size:22px;font-weight:700;color:#10b981;">${counts.verifiedIndividuals ?? 0}</div></div>
          <div class="card" style="padding:12px;"><div style="font-size:11px;color:var(--text-muted);">Verified Emails</div><div style="font-size:22px;font-weight:700;color:#3b82f6;">${counts.verifiedEmails ?? 0}</div></div>
          <div class="card" style="padding:12px;"><div style="font-size:11px;color:var(--text-muted);">LinkedIn Only</div><div style="font-size:22px;font-weight:700;">${counts.linkedinOnly ?? 0}</div></div>
          <div class="card" style="padding:12px;"><div style="font-size:11px;color:var(--text-muted);">Email Only</div><div style="font-size:22px;font-weight:700;">${counts.emailOnly ?? 0}</div></div>
          <div class="card" style="padding:12px;"><div style="font-size:11px;color:var(--text-muted);">Both Channels</div><div style="font-size:22px;font-weight:700;">${counts.bothChannels ?? 0}</div></div>
          <div class="card" style="padding:12px;"><div style="font-size:11px;color:var(--text-muted);">Drafts Ready</div><div style="font-size:22px;font-weight:700;">${counts.draftsReady ?? 0}</div></div>
          <div class="card" style="padding:12px;"><div style="font-size:11px;color:var(--text-muted);">Messages Actually Sent</div><div style="font-size:22px;font-weight:700;">${counts.messagesSent ?? 0}</div></div>
          <div class="card" style="padding:12px;"><div style="font-size:11px;color:var(--text-muted);">Replies Received</div><div style="font-size:22px;font-weight:700;">${counts.repliesReceived ?? 0}</div></div>
          <div class="card" style="padding:12px;"><div style="font-size:11px;color:var(--text-muted);">Referrals Received</div><div style="font-size:22px;font-weight:700;">${counts.referralsReceived ?? 0}</div></div>
          <div class="card" style="padding:12px;"><div style="font-size:11px;color:var(--text-muted);">Follow-ups Due</div><div style="font-size:22px;font-weight:700;color:#f59e0b;">${counts.followUpsDue ?? 0}</div></div>
          <div class="card" style="padding:12px;"><div style="font-size:11px;color:var(--text-muted);">Hiring Managers</div><div style="font-size:22px;font-weight:700;">${counts.hiringManagers ?? 0}</div></div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;margin-bottom:16px;">
          <div class="card" style="padding:14px;">
            <h4 style="margin:0 0 8px 0;">LinkedIn Outreach Channel</h4>
            <div style="font-size:13px;line-height:1.8;">
              <div>Drafts Generated: <strong>${counts.linkedinDrafts ?? 0}</strong></div>
              <div>Actually Sent (User Confirmed): <strong>${counts.linkedinSent ?? 0}</strong></div>
              <div>Company Pages Separated: <strong>${counts.companyPagesSeparated ?? 0}</strong> (not shown as individuals)</div>
            </div>
          </div>
          <div class="card" style="padding:14px;">
            <h4 style="margin:0 0 8px 0;">Email Outreach Channel</h4>
            <div style="font-size:13px;line-height:1.8;">
              <div>Drafts Generated: <strong>${counts.emailDrafts ?? 0}</strong></div>
              <div>Actually Sent (User Confirmed): <strong>${counts.emailSent ?? 0}</strong></div>
              <div>Verified Emails Available: <strong>${counts.verifiedEmails ?? 0}</strong></div>
            </div>
          </div>
        </div>

        <div class="card" style="padding:16px;overflow-x:auto;">
          <h4 style="margin:0 0 8px 0;">Contact-to-Job Relevance View</h4>
          <p style="margin:0 0 10px 0;font-size:12px;color:var(--text-muted);">Professionals matched to active CareerOS jobs. Relevance reflects role/location fit, never reply probability.</p>
          <table style="width:100%;border-collapse:collapse;font-size:13px;">
            <thead><tr style="border-bottom:1px solid var(--border);text-align:left;">
              <th style="padding:8px;">Person</th><th style="padding:8px;">Role &amp; Company</th><th style="padding:8px;">Associated Vacancy</th><th style="padding:8px;">Verification</th><th style="padding:8px;">Outreach</th>
            </tr></thead>
            <tbody>
              ${contactToJobRows.length === 0 ? '<tr><td colspan="5" style="padding:12px;color:var(--text-muted);">No contact-to-job associations found yet. Run START BENGALURU RESEARCH.</td></tr>' : contactToJobRows.map((c) => `
                <tr style="border-bottom:1px solid var(--border);">
                  <td style="padding:8px;"><strong>${esc(c.name)}</strong><br/><small>${esc(c.entity_type || 'Individual')}</small></td>
                  <td style="padding:8px;">${esc(c.designation)}<br/><small>${esc(c.company)}</small></td>
                  <td style="padding:8px;">${esc(c.relevant_job_title || 'Open Role')}${c.relevant_job_url ? `<br/><a href="${esc(c.relevant_job_url)}" target="_blank" rel="noreferrer">Open Job</a>` : ''}</td>
                  <td style="padding:8px;">${verBadge(c.verification_status)}</td>
                  <td style="padding:8px;">
                    <button class="btn btn-primary btn-sm" onclick="liNetWriteMessage({contactId:${c.id},channel:'linkedin'})">LinkedIn</button>
                    <button class="btn btn-outline btn-sm" onclick="liNetWriteMessage({contactId:${c.id},channel:'email'})">Email</button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      ` : ''}

      ${state.tab === 'directory' ? `
        <div class="card" style="padding:14px;margin-bottom:14px;">
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px;">
            <strong style="font-size:12px;">Directory Filter:</strong>
            <select class="unified-search-input" style="max-width:210px;" onchange="liNetSetFilter('dirPreset', this.value)">
              <option value="all" ${state.filters.dirPreset === 'all' ? 'selected' : ''}>All Contacts</option>
              <option value="bengaluru" ${state.filters.dirPreset === 'bengaluru' ? 'selected' : ''}>Bengaluru</option>
              <option value="verified" ${state.filters.dirPreset === 'verified' ? 'selected' : ''}>Verified contacts</option>
              <option value="hr" ${state.filters.dirPreset === 'hr' ? 'selected' : ''}>HR and recruiters</option>
              <option value="managers" ${state.filters.dirPreset === 'managers' ? 'selected' : ''}>Hiring managers</option>
              <option value="employees" ${state.filters.dirPreset === 'employees' ? 'selected' : ''}>Employees</option>
              <option value="alumni" ${state.filters.dirPreset === 'alumni' ? 'selected' : ''}>AIMS alumni</option>
              <option value="founders" ${state.filters.dirPreset === 'founders' ? 'selected' : ''}>Startup founders</option>
              <option value="has_linkedin" ${state.filters.dirPreset === 'has_linkedin' ? 'selected' : ''}>Has LinkedIn</option>
              <option value="has_email" ${state.filters.dirPreset === 'has_email' ? 'selected' : ''}>Has verified email</option>
              <option value="has_job" ${state.filters.dirPreset === 'has_job' ? 'selected' : ''}>Has matching open job</option>
              <option value="not_contacted" ${state.filters.dirPreset === 'not_contacted' ? 'selected' : ''}>Not contacted</option>
              <option value="followup_due" ${state.filters.dirPreset === 'followup_due' ? 'selected' : ''}>Follow-up due</option>
            </select>
            <strong style="font-size:12px;">Sort By:</strong>
            <select class="unified-search-input" style="max-width:200px;" onchange="liNetSetFilter('dirSort', this.value)">
              <option value="relevance" ${state.filters.dirSort === 'relevance' ? 'selected' : ''}>Highest relevance</option>
              <option value="recently_verified" ${state.filters.dirSort === 'recently_verified' ? 'selected' : ''}>Recently verified</option>
              <option value="recently_discovered" ${state.filters.dirSort === 'recently_discovered' ? 'selected' : ''}>Recently discovered</option>
              <option value="matching_jobs" ${state.filters.dirSort === 'matching_jobs' ? 'selected' : ''}>Matching open jobs</option>
              <option value="not_contacted" ${state.filters.dirSort === 'not_contacted' ? 'selected' : ''}>Not contacted</option>
            </select>
          </div>
          ${renderContactTable(filteredContacts, '')}
        </div>
      ` : ''}

      ${state.tab === 'hiring-posts' ? `
        <div class="card" style="padding:16px;overflow-x:auto;">
          <h4 style="margin-top:0;">Hiring Posts (${filteredPosts.length})</h4>
          <table style="width:100%;border-collapse:collapse;font-size:13px;">
            <thead><tr style="border-bottom:1px solid var(--border);text-align:left;">
              <th style="padding:8px;">Role &amp; Company</th><th style="padding:8px;">Author &amp; Source</th><th style="padding:8px;">Location / Exp</th><th style="padding:8px;">Actions</th>
            </tr></thead>
            <tbody>
              ${filteredPosts.map((p) => `
                <tr style="border-bottom:1px solid var(--border);">
                  <td style="padding:8px;"><strong>${esc(p.job_title)}</strong><br/><span style="color:var(--text-muted);">${esc(p.company)}</span></td>
                  <td style="padding:8px;">${esc(p.author_name || 'Public Listing')}<br/>${verBadge(p.verification_status)}</td>
                  <td style="padding:8px;">${esc(p.location)}<br/><small>${esc(p.experience_requirement || 'Not specified')}</small></td>
                  <td style="padding:8px;">
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                      ${p.post_url ? `<a class="btn btn-outline btn-sm" href="${esc(p.post_url)}" target="_blank" rel="noreferrer">Open Post</a>` : ''}
                      <button class="btn btn-primary btn-sm" onclick="liNetWriteMessage({postId:${p.id},channel:'linkedin',messageType:'Hiring post author'})">Write LinkedIn</button>
                      <button class="btn btn-outline btn-sm" onclick="liNetWriteMessage({postId:${p.id},channel:'email',messageType:'Hiring post author'})">Write Email</button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      ` : ''}

      ${state.tab === 'hr' ? renderContactTable(hrList, 'HR / Recruiter') : ''}
      ${state.tab === 'managers' ? renderContactTable(managerList, 'Hiring Manager') : ''}
      ${state.tab === 'referrals' ? renderContactTable(referrerList, 'Potential employee referrer') : ''}
      ${state.tab === 'alumni' ? renderContactTable(alumniList, 'Alumni', true) : ''}
      ${state.tab === 'founders' ? renderContactTable(founderList, 'Startup Founder') : ''}

      ${state.tab === 'outreach' ? `
        <div style="display:grid;grid-template-columns:280px 1fr;gap:16px;">
          <div class="card" style="padding:12px;max-height:660px;overflow-y:auto;">
            <h4 style="margin:0 0 8px 0;">Contacts (${contacts.length})</h4>
            ${contacts.map((c) => `
              <div onclick="liNetSelectContact(${c.id})" style="padding:8px;border-radius:6px;cursor:pointer;margin-bottom:6px;border:1px solid ${activeContact?.id === c.id ? '#3b82f6' : 'var(--border)'};background:${activeContact?.id === c.id ? 'rgba(59,130,246,0.08)' : 'transparent'};">
                <div style="font-weight:600;font-size:13px;">${esc(c.name)}</div>
                <div style="font-size:11px;color:var(--text-muted);">${esc(c.company)} · ${esc(c.entity_type || 'Individual')}</div>
                <div style="margin-top:4px;display:flex;gap:4px;flex-wrap:wrap;">${verBadge(c.verification_status)}</div>
              </div>
            `).join('')}
          </div>

          <div class="card" style="padding:16px;">
            ${!activeContact ? '<p style="color:var(--text-muted);">Select a contact to prepare LinkedIn or Email outreach.</p>' : `
              <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
                <div>
                  <h4 style="margin:0;">${esc(activeContact.name)} — ${esc(activeContact.designation)} @ ${esc(activeContact.company)}</h4>
                  <div style="font-size:12px;color:var(--text-muted);margin-top:4px;">
                    Type: <strong>${esc(activeContact.entity_type || 'Individual')}</strong> · ${verBadge(activeContact.verification_status)} · Status: <strong>${esc(activeContact.outreach_status)}</strong>
                    ${activeContact.email_verified && activeContact.verified_email ? ` · Verified Email: <strong>${esc(activeContact.verified_email)}</strong>` : ' · No verified email'}
                  </div>
                </div>
                <div style="display:flex;gap:6px;">
                  <button class="btn btn-sm ${state.outreachChannel === 'linkedin' ? 'btn-primary' : 'btn-outline'}" onclick="liNetSwitchChannel('linkedin')">LinkedIn Message</button>
                  <button class="btn btn-sm ${state.outreachChannel === 'email' ? 'btn-primary' : 'btn-outline'}" onclick="liNetSwitchChannel('email')">Email Message</button>
                </div>
              </div>

              <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:10px;">
                <label style="font-size:12px;">Message Type:
                  <select id="liNetDraftType" class="unified-search-input" style="max-width:210px;">
                    ${MESSAGE_TYPES.map((mt) => `<option value="${mt}" ${activeDraft?.message_type === mt ? 'selected' : ''}>${mt}</option>`).join('')}
                  </select>
                </label>
                ${state.outreachChannel === 'email' ? `
                  <label style="font-size:12px;display:flex;align-items:center;gap:6px;">
                    <input type="checkbox" ${state.includeResumeAttachment ? 'checked' : ''} onchange="state.includeResumeAttachment=this.checked;render();" />
                    I confirm I will attach my resume before sending
                  </label>
                ` : ''}
              </div>

              ${state.outreachChannel === 'email' ? `
                <div style="margin-bottom:10px;">
                  <label style="font-size:12px;font-weight:600;">Email Subject</label>
                  <input id="liNetDraftSubject" type="text" value="${esc(activeDraft?.subject || '')}" class="unified-search-input" style="width:100%;margin-top:4px;" placeholder="Generate an Email draft first..." />
                </div>
              ` : ''}

              <textarea id="liNetDraftTextarea" rows="8" class="refinement-text-input" style="width:100%;font-size:13px;" placeholder="Click Generate to create a tailored ${state.outreachChannel === 'email' ? 'Email' : 'LinkedIn'} draft...">${esc(activeDraft?.body || '')}</textarea>

              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;align-items:center;">
                ${state.outreachChannel === 'linkedin' ? `
                  <button class="btn btn-primary btn-sm" onclick="liNetGenerateForActive('linkedin')">Generate LinkedIn Message</button>
                  <button class="btn btn-outline btn-sm" ${!activeDraft ? 'disabled' : ''} onclick="liNetSuggestComparison(${activeDraft?.id || 0})">Improve Message</button>
                  <button class="btn btn-outline btn-sm" ${!activeDraft ? 'disabled' : ''} onclick="liNetCopyDraft()">Copy LinkedIn Message</button>
                  ${canOpenLinkedIn
                    ? `<a class="btn btn-outline btn-sm" href="${esc(activeContact.linkedin_url)}" target="_blank" rel="noreferrer">Open LinkedIn Profile</a>`
                    : `<button class="btn btn-outline btn-sm" disabled title="${isCompanyLinkedInUrl(activeContact.linkedin_url) ? 'Company page URL — not an individual profile' : 'Invalid or missing individual /in/ LinkedIn URL'}">Open LinkedIn Profile (Unavailable)</button>`}
                  <button class="btn btn-outline btn-sm" ${!activeDraft ? 'disabled' : ''} onclick="liNetSaveDraft()">Save LinkedIn Draft</button>
                ` : `
                  <button class="btn btn-primary btn-sm" onclick="liNetGenerateForActive('email')">Generate Email</button>
                  <button class="btn btn-outline btn-sm" ${!activeDraft ? 'disabled' : ''} onclick="liNetSuggestComparison(${activeDraft?.id || 0})">Improve Email</button>
                  <button class="btn btn-outline btn-sm" ${!activeDraft ? 'disabled' : ''} onclick="liNetCopyDraft()">Copy Email</button>
                  ${mailHref
                    ? `<a class="btn btn-outline btn-sm" href="${esc(mailHref)}">Open Email Draft</a>`
                    : `<button class="btn btn-outline btn-sm" disabled title="No verified email address on file. Never guess email addresses.">Open Email Draft (No Verified Email)</button>`}
                  <button class="btn btn-outline btn-sm" ${!activeDraft ? 'disabled' : ''} onclick="liNetSaveDraft()">Save Email Draft</button>
                `}
                <button class="btn btn-outline btn-sm" onclick="liNetMarkContacted(${activeContact.id})">Mark as Contacted</button>
              </div>

              ${!mailHref && state.outreachChannel === 'email' ? `
                <div style="margin-top:8px;font-size:12px;color:#d97706;">Open Email Draft is disabled because no verified email address is recorded for ${esc(activeContact.name)}.</div>
              ` : ''}
              ${!canOpenLinkedIn && state.outreachChannel === 'linkedin' ? `
                <div style="margin-top:8px;font-size:12px;color:#d97706;">${isCompanyLinkedInUrl(activeContact.linkedin_url) ? 'This record has a LinkedIn Company Page URL, not an individual /in/ profile.' : 'Individual LinkedIn /in/ profile URL is missing or invalid.'}</div>
              ` : ''}

              ${quality ? `
                <div style="margin-top:14px;padding:12px;border:1px solid var(--border);border-radius:8px;background:var(--surface-alt,rgba(148,163,184,0.06));">
                  <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:6px;">
                    <strong>Message Quality Score: ${quality.overall}/10</strong>
                    <div style="display:flex;gap:6px;">
                      <button class="btn btn-outline btn-sm" onclick="liNetGenerateForActive('${state.outreachChannel}')">Regenerate</button>
                      ${activeDraft ? `<button class="btn btn-outline btn-sm" onclick="liNetSuggestComparison(${activeDraft.id})">Compare Versions</button>` : ''}
                    </div>
                  </div>
                  <div style="font-size:12px;display:flex;gap:12px;flex-wrap:wrap;color:var(--text-muted);">
                    <span>Personalization: ${quality.personalization}/2</span>
                    <span>Relevance: ${quality.relevance}/2</span>
                    <span>Skills/Exp: ${quality.skillsExperience}/2</span>
                    <span>Clarity: ${quality.clarity}/2</span>
                    <span>CTA: ${quality.callToAction}/1</span>
                    <span>Tone/Channel: ${quality.toneChannel}/1</span>
                  </div>
                  ${(quality.missingInfo?.length || quality.suggestions?.length) ? `
                    <div style="font-size:12px;margin-top:6px;">
                      ${quality.missingInfo?.length ? `<div><strong>Missing:</strong> ${esc(quality.missingInfo.join('; '))}</div>` : ''}
                      ${quality.suggestions?.length ? `<div><strong>Suggestions:</strong> ${esc(quality.suggestions.join(' '))}</div>` : ''}
                    </div>
                  ` : ''}
                  <div style="font-size:11px;color:var(--text-muted);margin-top:4px;">Draft quality rubric only — not a reply or interview probability.</div>
                </div>
              ` : ''}

              ${state.comparison ? `
                <div style="margin-top:14px;padding:12px;border:1px solid #3b82f6;border-radius:8px;">
                  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                    <strong>Compare Improved Version (Quality ${state.comparison.suggested?.quality?.overall ?? 0}/10)</strong>
                    <div style="display:flex;gap:6px;">
                      <button class="btn btn-primary btn-sm" onclick="liNetApplyComparison()">Apply Improved Version</button>
                      <button class="btn btn-outline btn-sm" onclick="state.comparison=null;render();">Dismiss</button>
                    </div>
                  </div>
                  ${state.comparison.suggested?.subject ? `<div style="font-size:12px;margin-bottom:6px;"><strong>Subject:</strong> ${esc(state.comparison.suggested.subject)}</div>` : ''}
                  <pre style="white-space:pre-wrap;font-family:inherit;font-size:13px;margin:0;">${esc(state.comparison.suggested?.body || '')}</pre>
                </div>
              ` : ''}
            `}
          </div>
        </div>
      ` : ''}

      ${state.tab === 'followups' ? `
        <div class="card" style="padding:16px;overflow-x:auto;">
          <h4 style="margin-top:0;">Follow-up Centre (${followUps.length})</h4>
          <p style="font-size:12px;color:var(--text-muted);">Reminders are scheduled 5 working days after user-confirmed outreach when no reply is logged.</p>
          ${followUps.length === 0 ? '<p style="color:var(--text-muted);">No follow-up reminders currently active.</p>' : `
            <table style="width:100%;border-collapse:collapse;font-size:13px;">
              <thead><tr style="border-bottom:1px solid var(--border);text-align:left;">
                <th style="padding:8px;">Contact</th><th style="padding:8px;">Channel &amp; Contact Date</th><th style="padding:8px;">Follow-up Date</th><th style="padding:8px;">Status</th><th style="padding:8px;">Actions</th>
              </tr></thead>
              <tbody>
                ${followUps.map((c) => `
                  <tr style="border-bottom:1px solid var(--border);">
                    <td style="padding:8px;"><strong>${esc(c.name)}</strong><br/><small>${esc(c.designation)} @ ${esc(c.company)}</small></td>
                    <td style="padding:8px;">${esc(c.channel_used || 'LinkedIn')}<br/><small>${esc(c.last_contact_date || c.contacted_at || '—')}</small></td>
                    <td style="padding:8px;"><strong>${esc(c.follow_up_date || 'Dismissed')}</strong></td>
                    <td style="padding:8px;">${esc(c.outreach_status)}</td>
                    <td style="padding:8px;">
                      <div style="display:flex;gap:6px;flex-wrap:wrap;">
                        <button class="btn btn-primary btn-sm" onclick="liNetWriteMessage({contactId:${c.id},channel:'linkedin',messageType:'Follow-up'})">Follow-up LinkedIn</button>
                        <button class="btn btn-outline btn-sm" onclick="liNetEditFollowupDate(${c.id}, '${esc(c.follow_up_date || '')}')">Edit Date</button>
                        <button class="btn btn-outline btn-sm" onclick="liNetDismissFollowup(${c.id})">Dismiss</button>
                      </div>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          `}
        </div>
      ` : ''}

      ${state.tab === 'history' ? `
        <div class="card" style="padding:16px;overflow-x:auto;">
          <h4 style="margin-top:0;">Research History (${researchRuns.length})</h4>
          <table style="width:100%;border-collapse:collapse;font-size:13px;">
            <thead><tr style="border-bottom:1px solid var(--border);text-align:left;">
              <th style="padding:8px;">Date / Time</th><th style="padding:8px;">Category</th><th style="padding:8px;">Query</th><th style="padding:8px;">Found</th><th style="padding:8px;">New</th><th style="padding:8px;">Skipped</th><th style="padding:8px;">Status</th>
            </tr></thead>
            <tbody>
              ${researchRuns.map((r) => `<tr style="border-bottom:1px solid var(--border);"><td style="padding:8px;">${esc((r.completed_at || r.started_at).slice(0, 19).replace('T', ' '))}</td><td style="padding:8px;">${esc(r.category)}</td><td style="padding:8px;">${esc(r.search_query)}</td><td style="padding:8px;">${r.results_found}</td><td style="padding:8px;">${r.new_records}</td><td style="padding:8px;">${r.duplicates_skipped}</td><td style="padding:8px;">${esc(r.status)}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      ` : ''}
    `;
  }

  function renderContactTable(rows, defaultMsgType, isAlumni = false) {
    if (!rows.length) {
      return '<div class="card" style="padding:20px;color:var(--text-muted);">No contacts match your current filters.</div>';
    }
    return `
      <div style="overflow-x:auto;">
        <table style="width:100%;border-collapse:collapse;font-size:13px;">
          <thead><tr style="border-bottom:1px solid var(--border);text-align:left;">
            <th style="padding:8px;">Priority</th><th style="padding:8px;">Name &amp; Profile</th><th style="padding:8px;">Designation &amp; Company</th><th style="padding:8px;">Verification &amp; Source</th><th style="padding:8px;">Status</th><th style="padding:8px;">Actions</th>
          </tr></thead>
          <tbody>
            ${rows.map((c) => {
              const validLi = isValidIndividualLinkedInUrl(c.linkedin_url);
              const isComp = isCompanyLinkedInUrl(c.linkedin_url) || c.entity_type === 'Company Page';
              return `
              <tr style="border-bottom:1px solid var(--border);">
                <td style="padding:8px;"><strong>${c.relevance_score || 0}/100</strong><br/><small style="color:var(--text-muted);">${esc(c.relevance_reasons || 'Priority score')}</small></td>
                <td style="padding:8px;">
                  <strong>${esc(c.name)}</strong> <small style="color:var(--text-muted);">(${esc(c.entity_type || 'Individual')})</small><br/>
                  ${validLi ? `<a href="${esc(c.linkedin_url)}" target="_blank" rel="noreferrer">Open Individual Profile</a>` : (isComp ? `<a href="${esc(c.linkedin_url)}" target="_blank" rel="noreferrer">Company Page</a>` : '<span style="color:var(--text-muted);">No individual /in/ URL</span>')}
                  ${c.email_verified && c.verified_email ? `<br/><small style="color:#10b981;">${esc(c.verified_email)}</small>` : ''}
                </td>
                <td style="padding:8px;">${esc(c.designation)}<br/><span style="color:var(--text-muted);">${esc(c.company)} · ${esc(c.location)}</span><br/><small>${esc(c.relevant_job_title || '')}</small></td>
                <td style="padding:8px;">${verBadge(c.verification_status)}<br/><small>${esc(c.provider_source || c.source)}</small><br/><small style="color:var(--text-muted);">Checked: ${esc((c.last_checked_at || '').slice(0, 10))}</small>${isAlumni ? `<br/><small>${esc(c.aims_verification)}</small>` : ''}</td>
                <td style="padding:8px;">
                  <select class="unified-search-input" style="font-size:11px;padding:4px 6px;" onchange="liNetUpdateContactStatus(${c.id}, this.value)">
                    ${CONTACT_STATUSES.map((s) => `<option value="${s}" ${c.outreach_status === s ? 'selected' : ''}>${s}</option>`).join('')}
                  </select>
                  ${c.follow_up_date ? `<br/><small style="color:var(--text-muted);">Follow-up: ${esc(c.follow_up_date)}</small>` : ''}
                </td>
                <td style="padding:8px;">
                  <div style="display:flex;gap:5px;flex-wrap:wrap;">
                    <button class="btn btn-primary btn-sm" onclick="liNetWriteMessage({contactId:${c.id},channel:'linkedin'${defaultMsgType ? `,messageType:'${esc(defaultMsgType)}'` : ''}})">Write LinkedIn</button>
                    <button class="btn btn-outline btn-sm" onclick="liNetWriteMessage({contactId:${c.id},channel:'email'${defaultMsgType ? `,messageType:'${esc(defaultMsgType)}'` : ''}})">Write Email</button>
                  </div>
                </td>
              </tr>
            `}).join('')}
          </tbody>
        </table>
      </div>
    `;
  }
})();
