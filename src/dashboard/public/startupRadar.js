(function () {
  let state = {
    tab: 'overview',
    overview: null,
    busy: false,
    notice: '',
    selectedSourceIds: [],
    filters: {
      search: '',
      experience: '',
      location: '',
      skills: '',
      stage: '',
      industry: '',
      remote: '',
      employment: '',
      verification: '',
    },
  };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function verBadge(status) {
    if (status === 'VERIFIED') return '<span class="badge" style="background:rgba(16,185,129,0.16);color:#10b981;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;">VERIFIED</span>';
    if (status === 'MISMATCH') return '<span class="badge" style="background:rgba(239,68,68,0.16);color:#ef4444;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;">MISMATCH</span>';
    return '<span class="badge" style="background:rgba(245,158,11,0.16);color:#d97706;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;">UNSUPPORTED</span>';
  }

  function tierBadge(tier) {
    if (tier === 'Apply first') return '<span class="badge" style="background:rgba(16,185,129,0.18);color:#10b981;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;">Apply first</span>';
    if (tier === 'Strong shortlist') return '<span class="badge" style="background:rgba(59,130,246,0.18);color:#3b82f6;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;">Strong shortlist</span>';
    if (tier === 'Manual review') return '<span class="badge" style="background:rgba(245,158,11,0.16);color:#d97706;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;">Manual review</span>';
    return '<span class="badge" style="background:rgba(148,163,184,0.2);color:var(--text-muted);padding:2px 8px;border-radius:999px;font-size:11px;">Low priority</span>';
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

  window.loadAndRenderStartupRadarView = async function () {
    const el = document.getElementById('viewStartupRadarBody');
    if (!el) return;
    if (!state.overview) el.innerHTML = '<div class="card" style="padding:20px;">Loading Startup Opportunity Radar...</div>';
    try {
      state.overview = await apiJson('/api/startup-radar/overview');
      render();
    } catch (err) {
      el.innerHTML = `<div class="card" style="padding:20px;color:#ef4444;">Failed to load Startup Radar: ${esc(err.message)}</div>`;
    }
  };

  window.srSwitchTab = (tab) => { state.tab = tab; render(); };
  window.srSetFilter = (k, v) => { state.filters[k] = v; render(); };
  window.srToggleSelectSource = (id, checked) => {
    if (checked && !state.selectedSourceIds.includes(id)) state.selectedSourceIds.push(id);
    if (!checked) state.selectedSourceIds = state.selectedSourceIds.filter((x) => x !== id);
  };

  window.srRefreshAll = async (selectedOnly = false) => {
    state.busy = true;
    state.notice = selectedOnly ? 'Refreshing selected startup sources...' : 'Refreshing all enabled startup sources & updating Excel workbook...';
    render();
    try {
      const res = await apiJson('/api/startup-radar/refresh', {
        method: 'POST',
        body: JSON.stringify({
          sourceIds: selectedOnly && state.selectedSourceIds.length ? state.selectedSourceIds : null,
        }),
      });
      state.overview = res.overview;
      state.notice = `Sync complete: ${res.summary.discovered} processed (${res.summary.inserted} new, ${res.summary.merged} merged). Excel refreshed (${res.excel?.counts?.all ?? 0} jobs).`;
    } catch (err) {
      state.notice = `Refresh error: ${err.message}`;
    } finally {
      state.busy = false;
      render();
    }
  };

  window.srVerifyJob = async (id) => {
    try {
      const res = await apiJson(`/api/startup-radar/jobs/${id}/verify`, { method: 'POST' });
      state.overview = res;
      state.notice = `Job #${id} verified: ${res.verification_status} (${res.verification_reason}).`;
      render();
    } catch (err) {
      state.notice = `Verify failed: ${err.message}`;
      render();
    }
  };

  window.srToggleSave = async (id, saved) => {
    try {
      state.overview = await apiJson(`/api/startup-radar/jobs/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ saved }),
      });
      state.notice = saved ? 'Job saved to shortlist.' : 'Removed from saved jobs.';
      render();
    } catch (err) {
      state.notice = `Save failed: ${err.message}`;
      render();
    }
  };

  window.srShortlistToApp = async (id) => {
    try {
      state.overview = await apiJson(`/api/startup-radar/jobs/${id}/shortlist-to-app`, { method: 'POST' });
      state.notice = 'Job shortlisted into Applications tracker (never auto-applied).';
      render();
    } catch (err) {
      state.notice = `Shortlist failed: ${err.message}`;
      render();
    }
  };

  window.srToggleSourceEnabled = async (id, enabled) => {
    try {
      state.overview = await apiJson(`/api/startup-radar/sources/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      });
      render();
    } catch (err) {
      state.notice = `Source toggle failed: ${err.message}`;
      render();
    }
  };

  function filterJobs(list) {
    const f = state.filters;
    return (list || []).filter((j) => {
      if (f.search && !`${j.job_title} ${j.company} ${j.skills} ${j.location}`.toLowerCase().includes(f.search.toLowerCase())) return false;
      if (f.experience && !String(j.experience_req || '').toLowerCase().includes(f.experience.toLowerCase())) return false;
      if (f.location && !String(j.location || '').toLowerCase().includes(f.location.toLowerCase())) return false;
      if (f.skills && !`${j.skills} ${j.description}`.toLowerCase().includes(f.skills.toLowerCase())) return false;
      if (f.stage && !String(j.startup_stage || '').toLowerCase().includes(f.stage.toLowerCase())) return false;
      if (f.industry && !String(j.industry || '').toLowerCase().includes(f.industry.toLowerCase())) return false;
      if (f.remote && String(j.remote_status || '').toLowerCase() !== f.remote.toLowerCase()) return false;
      if (f.employment && !String(j.job_type || '').toLowerCase().includes(f.employment.toLowerCase())) return false;
      if (f.verification && j.verification_status !== f.verification) return false;
      return true;
    });
  }

  function renderJobTable(rows) {
    if (!rows.length) return '<div class="card" style="padding:20px;color:var(--text-muted);">No startup jobs match your current filters. Click <strong>Refresh All Sources</strong> to sync.</div>';
    return `
      <div style="overflow-x:auto;">
        <table style="width:100%;border-collapse:collapse;font-size:13px;">
          <thead><tr style="border-bottom:1px solid var(--border);text-align:left;">
            <th style="padding:8px;">Priority</th>
            <th style="padding:8px;">Role &amp; Company</th>
            <th style="padding:8px;">Location / Exp</th>
            <th style="padding:8px;">Elig / Tech</th>
            <th style="padding:8px;">Verification</th>
            <th style="padding:8px;">Actions</th>
          </tr></thead>
          <tbody>
            ${rows.slice(0, 120).map((j) => `
              <tr style="border-bottom:1px solid var(--border);">
                <td style="padding:8px;">${tierBadge(j.priority_tier)}<br/><strong>${j.priority_score}/100</strong></td>
                <td style="padding:8px;"><strong>${esc(j.job_title)}</strong><br/><span style="color:var(--text-muted);">${esc(j.company)} · ${esc(j.primary_source)}</span></td>
                <td style="padding:8px;">${esc(j.location || 'Unspecified')}<br/><small>${esc(j.remote_status)} · ${esc(j.experience_req)}</small></td>
                <td style="padding:8px;">Elig: <strong>${j.eligibility_score}</strong><br/>Tech: <strong>${j.technical_score}</strong><br/><small style="color:var(--text-muted);">${esc(j.eligibility_reasons).slice(0, 60)}</small></td>
                <td style="padding:8px;">${verBadge(j.verification_status)}<br/><small>${esc(j.posted_date || 'Date unknown')}</small></td>
                <td style="padding:8px;">
                  <div style="display:flex;gap:5px;flex-wrap:wrap;">
                    ${j.apply_url ? `<a class="btn btn-primary btn-sm" href="${esc(j.apply_url)}" target="_blank" rel="noreferrer">View Posting</a>` : ''}
                    <button class="btn btn-outline btn-sm" onclick="srVerifyJob(${j.id})">Verify</button>
                    <button class="btn btn-outline btn-sm" onclick="srToggleSave(${j.id}, ${j.saved ? 'false' : 'true'})">${j.saved ? 'Saved' : 'Save'}</button>
                    <button class="btn btn-outline btn-sm" onclick="srShortlistToApp(${j.id})">Shortlist</button>
                    <button class="btn btn-outline btn-sm" onclick="switchWorkspaceView('resume-studio')">Prepare Resume</button>
                    <button class="btn btn-outline btn-sm" onclick="switchWorkspaceView('linkedin-networking')">Outreach</button>
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function render() {
    const el = document.getElementById('viewStartupRadarBody');
    if (!el || !state.overview) return;
    const { sources = [], jobs = [], directory = [], contacts = [], runs = [], counts = {} } = state.overview;
    const filtered = filterJobs(jobs);
    const fresherJobs = filtered.filter((j) => j.eligibility_status === 'Eligible');
    const bengaluruJobs = filtered.filter((j) => /bengaluru|bangalore/i.test(j.location || ''));
    const remoteJobs = filtered.filter((j) => j.remote_status === 'Remote India');
    const savedJobs = jobs.filter((j) => j.saved === 1);

    const tabs = [
      { id: 'overview', label: 'Overview' },
      { id: 'all', label: `All Startup Jobs (${filtered.length})` },
      { id: 'fresher', label: `Fresher Opportunities (${fresherJobs.length})` },
      { id: 'bengaluru', label: `Bengaluru Startups (${bengaluruJobs.length})` },
      { id: 'remote', label: `Remote India (${remoteJobs.length})` },
      { id: 'directory', label: `Startup Directory (${directory.length})` },
      { id: 'contacts', label: `Founder & HR Contacts (${contacts.length})` },
      { id: 'saved', label: `Saved Jobs (${savedJobs.length})` },
      { id: 'analytics', label: 'Application Analytics' },
      { id: 'sources', label: `Source Settings (${sources.length})` },
    ];

    const filterBar = `
      <div class="card" style="padding:12px;margin-bottom:12px;display:flex;gap:8px;flex-wrap:wrap;">
        <input class="unified-search-input" style="max-width:190px;" placeholder="Title / company / skill..." value="${esc(state.filters.search)}" onchange="srSetFilter('search', this.value)" />
        <input class="unified-search-input" style="max-width:140px;" placeholder="Location..." value="${esc(state.filters.location)}" onchange="srSetFilter('location', this.value)" />
        <input class="unified-search-input" style="max-width:130px;" placeholder="Experience..." value="${esc(state.filters.experience)}" onchange="srSetFilter('experience', this.value)" />
        <select class="unified-search-input" style="max-width:150px;" onchange="srSetFilter('verification', this.value)">
          <option value="">All Verification</option>
          <option value="VERIFIED" ${state.filters.verification === 'VERIFIED' ? 'selected' : ''}>VERIFIED</option>
          <option value="UNSUPPORTED" ${state.filters.verification === 'UNSUPPORTED' ? 'selected' : ''}>UNSUPPORTED</option>
          <option value="MISMATCH" ${state.filters.verification === 'MISMATCH' ? 'selected' : ''}>MISMATCH</option>
        </select>
        <select class="unified-search-input" style="max-width:150px;" onchange="srSetFilter('remote', this.value)">
          <option value="">All Remote Modes</option>
          <option value="Remote India" ${state.filters.remote === 'Remote India' ? 'selected' : ''}>Remote India</option>
          <option value="Hybrid" ${state.filters.remote === 'Hybrid' ? 'selected' : ''}>Hybrid</option>
          <option value="Onsite" ${state.filters.remote === 'Onsite' ? 'selected' : ''}>Onsite</option>
        </select>
      </div>
    `;

    el.innerHTML = `
      <div class="card" style="padding:14px;margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
          <div style="font-size:13px;color:var(--text-muted);">
            CLI Command: <code>npm run careeros:startups</code> · Priority: <strong>Bengaluru</strong> first, <strong>Remote India</strong> second · Eligibility separated from technical match
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-primary btn-sm" ${state.busy ? 'disabled' : ''} onclick="srRefreshAll(false)">${state.busy ? 'Syncing...' : 'Refresh All Sources'}</button>
            <button class="btn btn-outline btn-sm" ${state.busy ? 'disabled' : ''} onclick="srRefreshAll(true)">Refresh Selected Sources</button>
            <a class="btn btn-outline btn-sm" href="/api/startup-radar/excel/download">Download Startup Excel</a>
          </div>
        </div>
        ${state.notice ? `<div style="margin-top:8px;padding:8px 10px;border-radius:6px;background:rgba(59,130,246,0.08);font-size:13px;">${esc(state.notice)}</div>` : ''}
      </div>

      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px;">
        ${tabs.map((t) => `<button class="btn btn-sm ${state.tab === t.id ? 'btn-primary' : 'btn-outline'}" onclick="srSwitchTab('${t.id}')">${esc(t.label)}</button>`).join('')}
      </div>

      ${state.tab === 'overview' ? `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-bottom:16px;">
          <div class="card" style="padding:12px;"><div style="font-size:11px;color:var(--text-muted);">Total Startup Jobs</div><div style="font-size:22px;font-weight:700;">${counts.totalJobs ?? 0}</div></div>
          <div class="card" style="padding:12px;"><div style="font-size:11px;color:var(--text-muted);">Apply First (80–100)</div><div style="font-size:22px;font-weight:700;color:#10b981;">${counts.applyFirst ?? 0}</div></div>
          <div class="card" style="padding:12px;"><div style="font-size:11px;color:var(--text-muted);">Strong Shortlist (65–79)</div><div style="font-size:22px;font-weight:700;color:#3b82f6;">${counts.strongShortlist ?? 0}</div></div>
          <div class="card" style="padding:12px;"><div style="font-size:11px;color:var(--text-muted);">Fresher Eligible</div><div style="font-size:22px;font-weight:700;">${counts.fresherJobs ?? 0}</div></div>
          <div class="card" style="padding:12px;"><div style="font-size:11px;color:var(--text-muted);">Bengaluru Startups</div><div style="font-size:22px;font-weight:700;">${counts.bengaluruJobs ?? 0}</div></div>
          <div class="card" style="padding:12px;"><div style="font-size:11px;color:var(--text-muted);">Remote India</div><div style="font-size:22px;font-weight:700;">${counts.remoteIndiaJobs ?? 0}</div></div>
          <div class="card" style="padding:12px;"><div style="font-size:11px;color:var(--text-muted);">Verified Jobs</div><div style="font-size:22px;font-weight:700;color:#10b981;">${counts.verifiedJobs ?? 0}</div></div>
          <div class="card" style="padding:12px;"><div style="font-size:11px;color:var(--text-muted);">Startup Directory</div><div style="font-size:22px;font-weight:700;">${counts.directoryCount ?? 0}</div></div>
        </div>
        <div class="card" style="padding:14px;">
          <h4 style="margin-top:0;">Top Apply-First Startup Roles</h4>
          ${renderJobTable(fresherJobs.slice(0, 15))}
        </div>
      ` : ''}

      ${state.tab === 'all' ? `${filterBar}<div class="card" style="padding:14px;">${renderJobTable(filtered)}</div>` : ''}
      ${state.tab === 'fresher' ? `${filterBar}<div class="card" style="padding:14px;">${renderJobTable(fresherJobs)}</div>` : ''}
      ${state.tab === 'bengaluru' ? `${filterBar}<div class="card" style="padding:14px;">${renderJobTable(bengaluruJobs)}</div>` : ''}
      ${state.tab === 'remote' ? `${filterBar}<div class="card" style="padding:14px;">${renderJobTable(remoteJobs)}</div>` : ''}
      ${state.tab === 'saved' ? `<div class="card" style="padding:14px;">${renderJobTable(savedJobs)}</div>` : ''}

      ${state.tab === 'directory' ? `
        <div class="card" style="padding:14px;overflow-x:auto;">
          <table style="width:100%;border-collapse:collapse;font-size:13px;">
            <thead><tr style="border-bottom:1px solid var(--border);text-align:left;">
              <th style="padding:8px;">Company</th><th style="padding:8px;">Location</th><th style="padding:8px;">Industry</th><th style="padding:8px;">Open Jobs</th><th style="padding:8px;">Links</th>
            </tr></thead>
            <tbody>
              ${directory.slice(0, 200).map((d) => `<tr style="border-bottom:1px solid var(--border);"><td style="padding:8px;"><strong>${esc(d.company_name)}</strong></td><td style="padding:8px;">${esc(d.location)}</td><td style="padding:8px;">${esc(d.industry)}</td><td style="padding:8px;">${d.open_job_count}</td><td style="padding:8px;">${d.website_url ? `<a href="${esc(d.website_url)}" target="_blank" rel="noreferrer">Website</a>` : ''} ${d.career_url ? `· <a href="${esc(d.career_url)}" target="_blank" rel="noreferrer">Careers</a>` : ''}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      ` : ''}

      ${state.tab === 'contacts' ? `
        <div class="card" style="padding:14px;overflow-x:auto;">
          <table style="width:100%;border-collapse:collapse;font-size:13px;">
            <thead><tr style="border-bottom:1px solid var(--border);text-align:left;">
              <th style="padding:8px;">Name</th><th style="padding:8px;">Role &amp; Company</th><th style="padding:8px;">Category</th><th style="padding:8px;">Links</th>
            </tr></thead>
            <tbody>
              ${contacts.map((c) => `<tr style="border-bottom:1px solid var(--border);"><td style="padding:8px;"><strong>${esc(c.name)}</strong></td><td style="padding:8px;">${esc(c.designation)} @ ${esc(c.company)}</td><td style="padding:8px;">${esc(c.category)}</td><td style="padding:8px;">${c.linkedin_url ? `<a href="${esc(c.linkedin_url)}" target="_blank" rel="noreferrer">Profile</a>` : ''} <button class="btn btn-outline btn-sm" onclick="switchWorkspaceView('linkedin-networking')">Draft Outreach</button></td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      ` : ''}

      ${state.tab === 'analytics' ? `
        <div class="card" style="padding:14px;">
          <h4 style="margin-top:0;">Recent Startup Radar Sync Runs</h4>
          <table style="width:100%;border-collapse:collapse;font-size:13px;">
            <thead><tr style="border-bottom:1px solid var(--border);text-align:left;">
              <th style="padding:8px;">Time</th><th style="padding:8px;">Trigger</th><th style="padding:8px;">Sources</th><th style="padding:8px;">Discovered</th><th style="padding:8px;">New</th><th style="padding:8px;">Merged</th>
            </tr></thead>
            <tbody>
              ${runs.map((r) => `<tr style="border-bottom:1px solid var(--border);"><td style="padding:8px;">${esc((r.completed_at || r.started_at).slice(0, 19).replace('T', ' '))}</td><td style="padding:8px;">${esc(r.trigger_type)}</td><td style="padding:8px;">${r.sources_succeeded}/${r.sources_attempted}</td><td style="padding:8px;">${r.jobs_discovered}</td><td style="padding:8px;">${r.jobs_new}</td><td style="padding:8px;">${r.duplicates_merged}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      ` : ''}

      ${state.tab === 'sources' ? `
        <div class="card" style="padding:14px;overflow-x:auto;">
          <table style="width:100%;border-collapse:collapse;font-size:13px;">
            <thead><tr style="border-bottom:1px solid var(--border);text-align:left;">
              <th style="padding:8px;">Select</th><th style="padding:8px;">Enabled</th><th style="padding:8px;">Source</th><th style="padding:8px;">Method</th><th style="padding:8px;">Discovered / Verified</th><th style="padding:8px;">Notes</th>
            </tr></thead>
            <tbody>
              ${sources.map((s) => `<tr style="border-bottom:1px solid var(--border);"><td style="padding:8px;"><input type="checkbox" ${state.selectedSourceIds.includes(s.id) ? 'checked' : ''} onchange="srToggleSelectSource('${esc(s.id)}', this.checked)" /></td><td style="padding:8px;"><input type="checkbox" ${s.enabled ? 'checked' : ''} onchange="srToggleSourceEnabled('${esc(s.id)}', this.checked)" /></td><td style="padding:8px;"><strong>${esc(s.name)}</strong><br/><small>${esc(s.category)}</small></td><td style="padding:8px;"><code>${esc(s.integration_method)}</code></td><td style="padding:8px;">${s.discovered_count} / ${s.verified_count}</td><td style="padding:8px;"><small>${esc(s.status_note)}</small></td></tr>`).join('')}
            </tbody>
          </table>
        </div>
      ` : ''}
    `;
  }
})();
