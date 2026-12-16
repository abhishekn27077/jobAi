(function () {
  let state = {
    overview: null,
    selectedId: null,
    checkedIds: [],
    busy: false,
    notice: '',
  };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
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

  window.loadAndRenderGmailCentreView = async function () {
    const el = document.getElementById('gmailApplicationCentrePane');
    if (!el) return;
    try {
      state.overview = await apiJson('/api/gmail-centre/overview');
      if (!state.selectedId && state.overview.queue?.length) {
        state.selectedId = state.overview.queue[0].id;
      }
      render();
    } catch (err) {
      el.innerHTML = `<div class="card" style="padding:14px;color:#ef4444;">Gmail Centre error: ${esc(err.message)}</div>`;
    }
  };

  window.gcSelectItem = (id) => { state.selectedId = Number(id); render(); };
  window.gcToggleBatch = (id, checked) => {
    const nid = Number(id);
    if (checked && !state.checkedIds.includes(nid)) state.checkedIds.push(nid);
    if (!checked) state.checkedIds = state.checkedIds.filter((x) => x !== nid);
  };

  window.gcPrepareQueue = async (fullSync = false) => {
    state.busy = true;
    state.notice = fullSync
      ? 'Running Full Apply Sync (Discovery + Tailored PDFs + Gmail Drafts + 12-Sheet Excel)...'
      : 'Preparing tailored PDFs & role-specific Gmail drafts...';
    render();
    try {
      const url = fullSync ? '/api/gmail-centre/run-full-sync' : '/api/gmail-centre/prepare';
      const res = await apiJson(url, {
        method: 'POST',
        body: JSON.stringify({ generatePdf: true, syncToGmailDrafts: true, limit: 15 }),
      });
      state.overview = res;
      state.notice = fullSync
        ? 'Full sync complete! Review drafts below before clicking Approve & Send.'
        : `Prepared ${res.result?.prepared ?? 0} drafts (${res.result?.gmailDraftsSynced ?? 0} synced to Gmail Drafts).`;
    } catch (err) {
      state.notice = `Error: ${err.message}`;
    } finally {
      state.busy = false;
      render();
    }
  };

  window.gcApproveAndSend = async (id) => {
    const item = (state.overview?.queue || []).find((q) => q.id === Number(id));
    if (!item) return;
    const subject = document.getElementById('gcSubjectInput')?.value || item.subject;
    const body = document.getElementById('gcBodyTextarea')?.value || item.body;
    const ok = window.confirm(
      `Approve & Send email via connected Gmail?\n\nTo: ${item.recipient_email}\nCompany: ${item.company}\nRole: ${item.job_title}\nAttachment: ${item.resume_pdf_path ? item.resume_pdf_path.split(/[\\/]/).pop() : 'None'}\n\nClick OK to send now.`
    );
    if (!ok) return;
    state.busy = true;
    render();
    try {
      const res = await apiJson(`/api/gmail-centre/queue/${id}/approve-send`, {
        method: 'POST',
        body: JSON.stringify({ userApproved: true, subject, body }),
      });
      state.overview = res;
      state.notice = `Sent email to ${item.recipient_email} (Gmail ID: ${res.sent?.gmailMessageId || 'ok'}).`;
    } catch (err) {
      state.notice = `Send blocked/failed: ${err.message}`;
    } finally {
      state.busy = false;
      render();
    }
  };

  window.gcBatchApproveSend = async () => {
    const ids = state.checkedIds.slice();
    if (!ids.length) {
      state.notice = 'Select at least one draft checkbox first.';
      render();
      return;
    }
    const ok = window.confirm(`Approve & Send ${ids.length} selected email(s) via Gmail?`);
    if (!ok) return;
    state.busy = true;
    render();
    let sentOk = 0;
    let lastErr = '';
    for (const id of ids) {
      try {
        state.overview = await apiJson(`/api/gmail-centre/queue/${id}/approve-send`, {
          method: 'POST',
          body: JSON.stringify({ userApproved: true }),
        });
        sentOk++;
      } catch (e) {
        lastErr = e.message;
      }
    }
    state.checkedIds = [];
    state.busy = false;
    state.notice = `Batch finished: ${sentOk}/${ids.length} sent.${lastErr ? ` Last error: ${lastErr}` : ''}`;
    render();
  };

  window.gcSuppress = async (email) => {
    if (!email || !window.confirm(`Suppress / opt-out ${email}? CareerOS will never send to this email.`)) return;
    try {
      state.overview = await apiJson('/api/gmail-centre/suppress', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      state.notice = `Suppressed ${email}.`;
      render();
    } catch (err) {
      state.notice = `Suppress failed: ${err.message}`;
      render();
    }
  };

  function render() {
    const el = document.getElementById('gmailApplicationCentrePane');
    if (!el || !state.overview) return;
    const { oauth = {}, queue = [], counts = {}, config = {} } = state.overview;
    const active = queue.find((q) => q.id === state.selectedId) || queue[0] || null;

    el.innerHTML = `
      <div class="card" style="padding:16px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
          <div>
            <h3 style="margin:0 0 4px 0;">Gmail Application Centre (One-Click Approval Queue)</h3>
            <div style="font-size:12px;color:var(--text-muted);">
              Gmail OAuth: <strong style="color:${oauth.authenticated ? '#10b981' : '#f59e0b'};">${oauth.authenticated ? 'Connected' : (oauth.configured ? 'Configured — Sign in via Google OAuth' : 'Needs GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET in .env')}</strong>
              · Daily Limit: <strong>${counts.sentToday ?? 0}/${counts.dailyLimit ?? 15}</strong>
              · Schedule: <strong>${esc(config.schedule_time_ist || '10:00')} AM IST</strong>
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-primary btn-sm" ${state.busy ? 'disabled' : ''} onclick="gcPrepareQueue(false)">Prepare Drafts &amp; PDFs</button>
            <button class="btn btn-outline btn-sm" ${state.busy ? 'disabled' : ''} onclick="gcPrepareQueue(true)">Run Full Apply Sync</button>
            <button class="btn btn-outline btn-sm" ${state.busy ? 'disabled' : ''} onclick="gcBatchApproveSend()">Batch Approve &amp; Send (${state.checkedIds.length})</button>
            <a class="btn btn-outline btn-sm" href="/api/complete-tracker/download">Download 12-Sheet Complete Excel</a>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px;margin-bottom:12px;">
          <div class="card" style="padding:10px;"><div style="font-size:11px;color:var(--text-muted);">Generated Drafts</div><div style="font-size:20px;font-weight:700;">${counts.totalDrafts ?? 0}</div></div>
          <div class="card" style="padding:10px;"><div style="font-size:11px;color:var(--text-muted);">Ready for Approval</div><div style="font-size:20px;font-weight:700;color:#3b82f6;">${counts.draftReady ?? 0}</div></div>
          <div class="card" style="padding:10px;"><div style="font-size:11px;color:var(--text-muted);">Sent Applications</div><div style="font-size:20px;font-weight:700;color:#10b981;">${counts.sent ?? 0}</div></div>
          <div class="card" style="padding:10px;"><div style="font-size:11px;color:var(--text-muted);">Replies Detected</div><div style="font-size:20px;font-weight:700;">${counts.replies ?? 0}</div></div>
        </div>

        ${state.notice ? `<div style="margin-bottom:12px;padding:8px 12px;border-radius:6px;background:rgba(59,130,246,0.08);font-size:13px;">${esc(state.notice)}</div>` : ''}

        <div style="display:grid;grid-template-columns:300px 1fr;gap:14px;">
          <div style="max-height:420px;overflow-y:auto;border:1px solid var(--border);border-radius:8px;padding:8px;">
            ${queue.length === 0 ? '<p style="font-size:12px;color:var(--text-muted);padding:8px;">No drafts in queue yet. Click <strong>Prepare Drafts &amp; PDFs</strong>.</p>' : queue.map((q) => `
              <div onclick="gcSelectItem(${q.id})" style="padding:8px;border-radius:6px;cursor:pointer;margin-bottom:6px;border:1px solid ${active?.id === q.id ? '#3b82f6' : 'var(--border)'};background:${active?.id === q.id ? 'rgba(59,130,246,0.08)' : 'transparent'};">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                  <label onclick="event.stopPropagation();" style="display:flex;align-items:center;gap:6px;font-size:12px;font-weight:600;">
                    <input type="checkbox" ${q.status === 'sent' ? 'disabled' : ''} ${state.checkedIds.includes(q.id) ? 'checked' : ''} onchange="gcToggleBatch(${q.id}, this.checked)" />
                    ${esc(q.company)}
                  </label>
                  <span style="font-size:10px;font-weight:700;color:${q.status === 'sent' ? '#10b981' : '#3b82f6'};">${esc(q.status)}</span>
                </div>
                <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">${esc(q.job_title)}</div>
                <div style="font-size:11px;color:var(--text-muted);">${esc(q.recipient_email)}</div>
              </div>
            `).join('')}
          </div>

          <div style="border:1px solid var(--border);border-radius:8px;padding:12px;">
            ${!active ? '<p style="font-size:13px;color:var(--text-muted);">Select an item from the queue to review, edit, and Approve &amp; Send.</p>' : `
              <div style="font-size:12px;margin-bottom:8px;">
                <strong>To:</strong> ${esc(active.recipient_name)} &lt;${esc(active.recipient_email)}&gt; ·
                <strong>Attachment:</strong> ${active.resume_pdf_path ? `<code>${esc(active.resume_pdf_path.split(/[\\/]/).pop())}</code>` : '<span style="color:#d97706;">No PDF generated</span>'}
                ${active.gmail_draft_id ? ` · <strong>Gmail Draft ID:</strong> <code>${esc(active.gmail_draft_id)}</code>` : ''}
              </div>
              <input id="gcSubjectInput" class="unified-search-input" style="width:100%;margin-bottom:8px;" value="${esc(active.subject)}" />
              <textarea id="gcBodyTextarea" rows="10" class="refinement-text-input" style="width:100%;font-size:13px;">${esc(active.body)}</textarea>
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
                <button class="btn btn-primary btn-sm" ${active.status === 'sent' || state.busy ? 'disabled' : ''} onclick="gcApproveAndSend(${active.id})">
                  ${active.status === 'sent' ? 'Already Sent' : 'Approve & Send via Gmail'}
                </button>
                <button class="btn btn-outline btn-sm" onclick="gcSuppress('${esc(active.recipient_email)}')">Opt-out / Suppress</button>
              </div>
            `}
          </div>
        </div>
      </div>
    `;
  }
})();
