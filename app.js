/* ═══════════════════════════════════════════════════════
   UB PROJECTS — app.js
   Vanilla JS · Supabase auth + persistence · localStorage cache
   ═══════════════════════════════════════════════════════ */

// ── CONFIG ────────────────────────────────────────────
// Replace these with your actual Supabase project URL and anon key
const SUPABASE_URL  = 'https://hmfohbelrzjfbaelqgcg.supabase.co';
const SUPABASE_ANON = 'sb_publishable_eKPmcBpMziL4yZ_o1atvRA_J8ubCWR3';

const { createClient } = supabase;
// ── FX RATES (GBP base, fetched once on load) ─────────
const FX = {
  rates: { GBP: 1 },        // fallback: everything is GBP
  fetchedAt: null,
  async refresh() {
    try {
      // Open exchange rates — no key needed for latest.json on the free CDN mirror
      const res = await fetch('https://open.er-api.com/v6/latest/GBP');
      if (!res.ok) throw new Error('FX fetch failed');
      const data = await res.json();
      if (data.rates) {
        this.rates = { GBP: 1, ...data.rates };
        this.fetchedAt = new Date();
        console.log('[FX] Rates refreshed at', this.fetchedAt.toISOString());
      }
    } catch (e) {
      console.warn('[FX] Could not fetch rates, using 1:1 fallback.', e.message);
    }
  },
  toGBP(amount, currency = 'GBP') {
    const rate = this.rates[currency.toUpperCase()];
    if (!rate || rate === 0) return parseFloat(amount) || 0;
    // rates are GBP→X, so to convert X→GBP divide by rate
    return (parseFloat(amount) || 0) / rate;
  },
  label() {
    if (!this.fetchedAt) return '';
    const d = this.fetchedAt;
    return `Converted at today's rates (${d.getDate()} ${d.toLocaleString('default',{month:'short'})} ${d.getFullYear()})`;
  },
};


const sb = createClient(SUPABASE_URL, SUPABASE_ANON);

// Kick off FX rate fetch after DOM ready so renderDashboard is defined
document.addEventListener('DOMContentLoaded', () => {
  FX.refresh().then(() => { if (typeof renderDashboard === 'function') renderDashboard(); });
});

// ── LOCAL DB (in-memory, synced from Supabase) ────────
let DB = {
  leads:     [],
  proposals: [],
  clients:   [],
  contacts:  [],
  projects:  [],
  ideas:     [],
  venues:    [],
};

// Active context
let activeSection     = 'dashboard';
let navHistory        = [];
let activeCompanyId   = null;
let activeProjectId   = null;
let activeDrawerTab   = 'brief';

// ── UTILITY HELPERS ────────────────────────────────────
const uid = () => crypto.randomUUID ? crypto.randomUUID() : 'id-' + Math.random().toString(36).slice(2);

const formatCurrency = (val, currency = 'GBP') => {
  const sym = currency === 'USD' ? '$' : '£';
  if (!val) return '—';
  return sym + Number(val).toLocaleString('en-GB');
};

function updateProbabilityDisplay(val) {
  const lbl = document.getElementById('lead-probability-display');
  if (lbl) lbl.textContent = val + '%';
}

const formatCompact = (val, currency = 'GBP') => {
  const sym = currency === 'USD' ? '$' : '£';
  if (!val) return '—';
  const n = Number(val);
  if (n >= 1_000_000) return sym + (n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1) + 'M';
  if (n >= 1_000)     return sym + (n / 1_000).toFixed(n % 1_000 === 0 ? 0 : 1) + 'k';
  return sym + n.toLocaleString('en-GB');
};

const formatDate = (iso) => {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  } catch { return iso; }
};

const probColor = (p) => p >= 75 ? '#6d28d9' : p >= 50 ? '#7c3aed' : p >= 25 ? '#a78bfa' : '#c4b5fd';

const typeBadge = (type) => {
  const map = {
    'Theatre': 'badge-theatre',
    'Festival': 'badge-festival',
    'Live Event': 'badge-live',
    'Cultural Experience': 'badge-cultural',
    'Tour': 'badge-tour',
  };
  return `<span class="badge ${map[type] || 'badge-default'}">${type || '—'}</span>`;
};

const statusBadge = (status) => {
  const key = (status || '').toLowerCase().replace(/[\s\/]+/g, '-');
  return `<span class="status-badge status-${key}">${status}</span>`;
};

const initials = (str) => {
  if (!str) return '?';
  return str.split(' ').filter(Boolean).map(w => w[0]).join('').toUpperCase().slice(0, 2);
};

let toastTimer;
const showToast = (msg, type = 'success') => {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = `toast ${type}`;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), (type === 'error' ? 9000 : 3000));
};

// ── MODAL HELPERS ──────────────────────────────────────
const openModal  = (id) => document.getElementById(id).classList.remove('hidden');
const clearProjectLinks = () => { const f = document.getElementById('project-form'); if (f) { f.dataset.fromLead = ''; f.dataset.fromProposal = ''; } };
const closeModal = (id) => { document.getElementById(id).classList.add('hidden'); if (id === 'project-modal') clearProjectLinks(); };

document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-modal]');
  if (btn) closeModal(btn.dataset.modal);

  // Close modal on overlay click
  if (e.target.classList.contains('modal-overlay')) {
    e.target.classList.add('hidden');
    if (e.target.id === 'project-modal') clearProjectLinks();
  }
});

// ── AUTH: one shared team password ────────────────────
// The password itself lives only in Supabase (never in this code). This address is
// just the fixed login name for the shared account; example.com can't receive mail.
const SHARED_LOGIN_EMAIL = 'ub-projects@example.com';
const authScreen = document.getElementById('auth-screen');
const appEl      = document.getElementById('app');

function showLogin() {
  appEl.classList.add('hidden');
  authScreen.classList.remove('hidden');
  const u = document.getElementById('auth-email');
  if (u) u.value = SHARED_LOGIN_EMAIL;
  document.getElementById('auth-password')?.focus();
}

function enterApp() {
  authScreen.classList.add('hidden');
  appEl.classList.remove('hidden');
  const avatarEl = document.getElementById('user-avatar');
  const emailEl  = document.getElementById('user-email');
  if (avatarEl) avatarEl.textContent = 'UB';
  if (emailEl)  emailEl.textContent  = 'Underbelly';
  // Come back to the page you were on after a refresh
  try {
    const last = localStorage.getItem('ub-last-section');
    if (last && last !== 'dashboard' && document.getElementById('section-' + last)) window.navigateTo(last);
  } catch {}
  loadData();
}

async function initAuth() {
  sb.auth.onAuthStateChange((event) => {
    // Signed out here, in another tab, or the session could no longer be renewed
    if (event === 'SIGNED_OUT') location.reload();
  });
  let session = null;
  try { session = (await sb.auth.getSession()).data.session; } catch {}
  if (session) enterApp(); else showLogin();
}

document.getElementById('auth-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const pw    = document.getElementById('auth-password').value;
  const errEl = document.getElementById('auth-error');
  const btn   = document.getElementById('auth-submit');
  errEl.classList.add('hidden');
  if (!pw) return;
  btn.disabled = true; btn.textContent = 'Signing in…';
  const { error } = await sb.auth.signInWithPassword({ email: SHARED_LOGIN_EMAIL, password: pw });
  btn.disabled = false; btn.textContent = 'Sign in';
  if (error) {
    errEl.textContent = /invalid|credentials/i.test(error.message) ? 'That password is not right.' : 'Could not sign in: ' + error.message;
    errEl.classList.remove('hidden');
    document.getElementById('auth-password').select();
    return;
  }
  document.getElementById('auth-password').value = '';
  enterApp();
});

async function signOutApp() {
  await sb.auth.signOut();
  location.reload();
}
window.signOutApp = signOutApp;

// ── DATA LOADING ───────────────────────────────────────
// Tries Supabase tables; falls back to seed data if tables don't exist yet
async function loadData() {
  try {
    const _res = await Promise.all([
      sb.from('leads').select('*').order('created_at', { ascending: false }),
      sb.from('proposals').select('*').order('created_at', { ascending: false }),
      sb.from('clients').select('*').order('name'),
      sb.from('contacts').select('*').order('last'),
      sb.from('projects').select('*').order('name'),
      sb.from('ideas').select('*').order('created_at', { ascending: false }),
      sb.from('tasks').select('*').order('created_at', { ascending: false }),
      sb.from('venues').select('*').order('name'),
    ]);
    const [leads, proposals, clients, contacts, projects, ideas, tasks, venues] = _res.map(r => r.data);
    const _failed = _res.find(r => r.error);
    if (_failed) {
      console.warn('Supabase load error:', _failed.error.message);
      showToast('Could not load your data from the database', 'error');
    }

    if (leads)     DB.leads     = leads.map(l => l.stage === 'Negotiation' ? { ...l, stage: 'Discussion' } : l);
    if (proposals) DB.proposals = proposals;
    if (clients)   DB.clients   = clients;
    if (contacts)  DB.contacts  = contacts;
    if (projects)  DB.projects  = projects;
    if (ideas)     DB.ideas     = ideas;
    if (venues)    DB.venues    = venues;
    if (tasks)     DB.tasks     = tasks.map(t => ({ ...t, type: t.type || t.task_type || 'Task' }));

  } catch (err) {
    console.warn('Could not load data:', err.message);
    showToast('Could not load your data from the database', 'error');
  }

  renderAll();
}

// Save helpers (no-op if Supabase tables not yet set up)
async function persist(table, record) {
  try {
    const { error } = await sb.from(table).upsert(record);
    if (error) {
      console.warn('Supabase persist error [' + table + ']:', error.message);
      showToast('NOT SAVED: ' + error.message, 'error');
      return false;
    }
    return true;
  } catch (e) {
    console.warn('Supabase persist exception:', e);
    showToast('NOT SAVED: could not reach the database', 'error');
    return false;
  }
}

async function remove(table, id) {
  try {
    const { error } = await sb.from(table).delete().eq('id', id);
    if (error) {
      console.warn('Supabase remove error:', error.message);
      showToast('NOT DELETED: ' + error.message, 'error');
    }
  } catch {
    showToast('NOT DELETED: could not reach the database', 'error');
  }
}

// ── EXPORT / IMPORT ───────────────────────────────────
function exportData() {
  const snapshot = {
    exported_at: new Date().toISOString(),
    version: 1,
    leads:     DB.leads,
    proposals: DB.proposals,
    clients:   DB.clients,
    contacts:  DB.contacts,
    projects:  DB.projects,
    ideas:     DB.ideas,
    tasks:     DB.tasks,
    venues:    DB.venues,
  };
  const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  const ts   = new Date().toISOString().slice(0, 10);
  a.href     = url;
  a.download = `ub-projects-backup-${ts}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Backup exported ✓');
}

function importData() {
  const input = document.createElement('input');
  input.type  = 'file';
  input.accept = '.json,application/json';
  input.onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const snap = JSON.parse(text);
      if (!snap.leads || !snap.projects) throw new Error('Unrecognised backup format');
      if (!confirm(`Import backup from ${snap.exported_at ? snap.exported_at.slice(0, 10) : 'unknown date'}?\n\nThis will replace all current data.`)) return;

      // Write to Supabase
      const tables = { leads: snap.leads, proposals: snap.proposals, clients: snap.clients,
                       contacts: snap.contacts, projects: snap.projects, ideas: snap.ideas || [], tasks: snap.tasks || [], venues: snap.venues || [] };
      for (const [table, rows] of Object.entries(tables)) {
        if (!rows.length) continue;
        // Delete existing rows then upsert
        await sb.from(table).delete().neq('id', '__none__');
        for (const row of rows) await sb.from(table).upsert(row);
      }
      // Reload
      showToast('Import complete — reloading…');
      setTimeout(() => location.reload(), 1200);
    } catch (err) {
      showToast('Import failed: ' + err.message, 'error');
    }
  };
  input.click();
}

// ── NAVIGATION ─────────────────────────────────────────
document.querySelectorAll('.nav-item').forEach(item => {
  item.addEventListener('click', (e) => {
    e.preventDefault();
    navigateTo(item.dataset.section);
  });
});

function navigateTo(section, pushHistory = true) {
  if (pushHistory && section !== activeSection) {
    navHistory.push(activeSection);
    if (navHistory.length > 20) navHistory.shift();
  }
  activeSection = section;

  document.querySelectorAll('.nav-item').forEach(i => i.classList.toggle('active', i.dataset.section === section));
  document.querySelectorAll('.tab-item').forEach(i => i.classList.toggle('active', i.dataset.section === section));
  document.querySelectorAll('.section').forEach(s => s.classList.toggle('active', s.id === `section-${section}`));

  // Show/hide back button
  const backBtns = document.querySelectorAll('.back-btn');
  backBtns.forEach(b => b.classList.toggle('hidden', navHistory.length === 0));

  // Update mobile top bar title
  const titleEl = document.getElementById('mobile-top-title');
  if (titleEl) {
    const labels = {
      dashboard: 'Dashboard', ideas: 'Ideas Park', leads: 'Leads',
      proposals: 'Proposals', projects: 'Projects', clients: 'Partners', venues: 'Venues',
      tasks: 'Tasks', finance: 'Finance'
    };
    titleEl.textContent = labels[section] || section;
  }
}

function navigateBack() {
  if (navHistory.length === 0) return;
  const prev = navHistory.pop();
  navigateTo(prev, false);
}

// ── MOBILE TAB BAR ────────────────────────────────────
document.querySelectorAll('.tab-item').forEach(item => {
  item.addEventListener('click', (e) => {
    e.preventDefault();
    navigateTo(item.dataset.section);
  });
});

// ── RENDER ALL ──────────────────────────────────────────
function renderAll() {
  renderDashboard();
  renderIdeas();
  renderLeads();
  renderProposals();
  renderClients();
  renderProjects();
  renderVenues();
  updateBadgeCounts();
}

function updateBadgeCounts() {
  document.getElementById('leads-count').textContent     = DB.leads.filter(isOpenLead).length;
  document.getElementById('proposals-count').textContent = DB.proposals.length;
  document.getElementById('clients-count').textContent   = DB.clients.length;
  document.getElementById('projects-count').textContent  = DB.projects.length;
  const _vc = document.getElementById('venues-count');
  if (_vc) _vc.textContent = DB.venues.length;
}

// ══════════════════════════════════════════════════════
// LEADS
// ══════════════════════════════════════════════════════
const STAGES = ['Enquiry', 'Proposal', 'Discussion', 'Confirmed'];
const isOpenLead = (l) => l.stage !== 'Lost' && l.stage !== 'Converted';

function renderLeads() {
  STAGES.forEach(stage => {
    const cards = DB.leads.filter(l => l.stage === stage);
    document.getElementById(`count-${stage}`).textContent = cards.length;
    const col = document.getElementById(`col-${stage}`);
    col.innerHTML = cards.length ? cards.map(leadCardHTML).join('') : `<div class="empty-state" style="padding:1.5rem;"><p>No leads</p></div>`;
  });
  // Confirmed is only a doorway into Projects; show its column only if an old lead is still sitting there
  renderLost();
  const conf = document.querySelector('.kanban-col[data-stage="Confirmed"]');
  if (conf) conf.style.display = DB.leads.some(l => l.stage === 'Confirmed') ? '' : 'none';
}

// Lost leads live behind a header button instead of taking a board column
let lostOpen = false;
function renderLost() {
  const lost = DB.leads.filter(l => l.stage === 'Lost');
  const btn = document.getElementById('lost-toggle');
  const panel = document.getElementById('lost-panel');
  if (!btn || !panel) return;
  btn.textContent = `Lost (${lost.length}) ${lostOpen ? '▾' : '▸'}`;
  panel.classList.toggle('hidden', !lostOpen);
  panel.innerHTML = lost.length ? lost.map(l => `
    <div class="lost-row">
      <div class="lost-row-main" onclick="editLead('${l.id}')"><strong>${l.name}</strong><span>${l.venue || ''}</span></div>
      <span class="lost-row-value">${formatCurrency(l.value, l.currency)}</span>
      <button class="card-action-btn convert" onclick="reopenLead('${l.id}')">Reopen</button>
    </div>`).join('') : '<div class="lost-empty">No lost leads.</div>';
}
document.getElementById('lost-toggle')?.addEventListener('click', () => { lostOpen = !lostOpen; renderLost(); });
window.reopenLead = async (id) => {
  const l = DB.leads.find(x => x.id === id);
  if (!l) return;
  l.stage = 'Discussion';
  l.moved_at = new Date().toISOString();
  await persist('leads', l);
  renderLeads(); updateBadgeCounts();
  showToast('Lead reopened in Discussion');
};

// ── Next step: a quick "what's stopping this?" line on every lead card ──
function daysSince(iso) {
  const t = iso ? new Date(iso).getTime() : NaN;
  if (isNaN(t)) return null;
  return Math.max(0, Math.floor((Date.now() - t) / 86400000));
}
function ageLabel(d) {
  if (d === null) return '';
  if (d === 0) return 'today';
  if (d < 14) return d + 'd';
  if (d < 70) return Math.floor(d / 7) + 'w';
  return Math.floor(d / 30) + 'mo';
}
function nextStepHTML(lead) {
  if (lead.stage === 'Lost') return '';
  const d = daysSince(lead.moved_at || lead.created_at);
  const tone = d === null ? 'ok' : d >= 14 ? 'stale' : d >= 7 ? 'warn' : 'ok';
  const text = (lead.next_step || '').trim();
  const age = ageLabel(d);
  return `<div class="next-step next-step--${tone} ${text ? '' : 'next-step--empty'}" onclick="editNextStep('${lead.id}', event)" title="Click to update. The time shows how long since this last moved.">
      <span class="next-step-label">Next</span>
      <span class="next-step-text">${text ? escHtml(text) : 'Add next step…'}</span>
      ${age ? `<span class="next-step-age">${age}</span>` : ''}
    </div>`;
}
window.editNextStep = (id, ev) => {
  if (ev) ev.stopPropagation();
  const lead = DB.leads.find(l => l.id === id);
  if (!lead) return;
  const strip = ev && ev.currentTarget;
  if (!strip || strip.querySelector('input')) return;
  strip.className = 'next-step next-step--editing';
  strip.innerHTML = `<input type="text" maxlength="60" value="${escAttr(lead.next_step || '')}" placeholder="e.g. Waiting on Adam, With client, Senior team to decide" />`;
  const input = strip.querySelector('input');
  input.addEventListener('click', e => e.stopPropagation());
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    if (save) {
      lead.next_step = input.value.trim();
      lead.moved_at = new Date().toISOString();
      await persist('leads', lead);
    }
    renderLeads();
  };
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
  input.focus();
};

function leadCardHTML(lead) {
  return `
    <div class="lead-card ${lead.stage === 'Lost' ? 'lead-card--lost' : ''}" data-id="${lead.id}" onclick="editLead('${lead.id}')" style="cursor:pointer;">
      ${lead.image ? `<div class="card-thumb card-thumb--lead">${ideaThumbHTML(lead.image)}</div>` : ''}
      <div class="lead-card-name">${lead.name}</div>
      <div class="lead-card-venue">${lead.venue || '—'}</div>
      ${typeBadge(lead.type)}
      ${nextStepHTML(lead)}
      <div class="lead-card-footer">
        <div class="lead-card-footer-top">
          <span class="lead-card-value">${formatCurrency(lead.value, lead.currency)}</span>
          ${lead.probability != null && lead.stage !== 'Lost' ? `<span class="lead-prob-badge" style="background:${probColor(lead.probability)};color:${lead.probability >= 50 ? '#fff' : '#4c1d95'}">${lead.probability}%</span>` : ''}
        </div>
        <div class="lead-card-actions">
          <button class="card-action-btn" onclick="editLead('${lead.id}'); event.stopPropagation();">Edit</button>
          <button class="card-action-btn" onclick="matchVenues('lead','${lead.id}'); event.stopPropagation();" title="Find matching venues and partners">Match</button>
          <button class="card-action-btn convert" onclick="convertLeadToProposal('${lead.id}'); event.stopPropagation();" title="Convert to Proposal">→ Proposal</button>
          <button class="card-action-btn danger" onclick="deleteLead('${lead.id}'); event.stopPropagation();">Delete</button>
        </div>
      </div>
    </div>`;
}

document.getElementById('new-lead-btn').addEventListener('click', () => {
  document.getElementById('lead-id').value        = '';
  document.getElementById('lead-form').reset();
  updateProbabilityDisplay(50);
  document.getElementById('lead-modal-title').textContent = 'New Lead';
  setFormImage('lead', null);
  openModal('lead-modal');
});

document.getElementById('lead-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('lead-id').value || uid();
  const existing = DB.leads.find(l => l.id === id);
  let stage = document.getElementById('lead-stage').value;
  // Picking "Confirmed" doesn't park the lead: it opens a project instead.
  const toProject = stage === 'Confirmed';
  if (toProject) stage = (existing && existing.stage !== 'Confirmed') ? existing.stage : 'Discussion';
  const nextStep = document.getElementById('lead-next-step').value.trim();
  const moved = !existing || existing.stage !== stage || (existing.next_step || '') !== nextStep;
  const record = {
    id,
    name:       document.getElementById('lead-name').value.trim(),
    type:       document.getElementById('lead-type').value,
    venue:      document.getElementById('lead-venue').value.trim(),
    contact:    document.getElementById('lead-contact').value.trim(),
    currency:   document.getElementById('lead-currency').value,
    value:      parseFloat(document.getElementById('lead-value').value) || 0,
    stage,
    next_step:  nextStep,
    moved_at:   moved ? new Date().toISOString() : (existing.moved_at || null),
    source:      document.getElementById('lead-source').value.trim(),
    probability: parseInt(document.getElementById('lead-probability').value) || 0,
    image:       formImages.lead || null,
    notes:      document.getElementById('lead-notes').value.trim(),
    created_at: existing ? existing.created_at : new Date().toISOString(),
  };

  const idx = DB.leads.findIndex(l => l.id === id);
  if (idx >= 0) DB.leads[idx] = record; else DB.leads.unshift(record);

  await persist('leads', record);
  closeModal('lead-modal');
  renderLeads();
  updateBadgeCounts();
  if (toProject) { openProjectFromLead(record.id); return; }
  showToast(idx >= 0 ? 'Lead updated' : 'Lead added');
});

// Confirmed lead → pre-filled project form. The lead only leaves the board once the project is saved.
function openProjectFromLead(leadId) {
  const lead = DB.leads.find(l => l.id === leadId);
  if (!lead) return;
  const form = document.getElementById('project-form');
  document.getElementById('project-id').value = '';
  form.reset();
  document.getElementById('project-modal-title').textContent = 'Confirmed — create the project';
  document.getElementById('project-name').value   = lead.name || '';
  document.getElementById('project-type').value   = lead.type || '';
  document.getElementById('project-venue').value  = lead.venue || '';
  document.getElementById('project-client').value = lead.contact || '';
  document.getElementById('project-fee').value    = lead.value || '';
  document.getElementById('project-brief').value  = lead.notes || '';
  form.dataset.fromLead = leadId;
  navigateTo('projects');
  setFormImage('project', lead.image || null);
  openModal('project-modal');
  showToast('Lead saved. Check the project details and save.');
}

window.editLead = (id) => {
  const lead = DB.leads.find(l => l.id === id);
  if (!lead) return;
  document.getElementById('lead-modal-title').textContent = 'Edit Lead';
  document.getElementById('lead-id').value       = lead.id;
  document.getElementById('lead-name').value     = lead.name;
  document.getElementById('lead-type').value     = lead.type;
  document.getElementById('lead-venue').value    = lead.venue || '';
  document.getElementById('lead-contact').value  = lead.contact || '';
  document.getElementById('lead-currency').value = lead.currency || 'GBP';
  document.getElementById('lead-value').value    = lead.value || '';
  document.getElementById('lead-stage').value    = lead.stage;
  document.getElementById('lead-source').value       = lead.source || '';
  document.getElementById('lead-probability').value  = lead.probability ?? 50;
  updateProbabilityDisplay(lead.probability ?? 50);
  document.getElementById('lead-notes').value    = lead.notes || '';
  document.getElementById('lead-next-step').value = lead.next_step || '';
  setFormImage('lead', lead.image || null);
  openModal('lead-modal');
};

window.deleteLead = async (id) => {
  if (!confirm('Delete this lead?')) return;
  DB.leads = DB.leads.filter(l => l.id !== id);
  await remove('leads', id);
  renderLeads();
  updateBadgeCounts();
  showToast('Lead deleted');
};

// ══════════════════════════════════════════════════════
// PROPOSALS
// ══════════════════════════════════════════════════════
function renderProposals() {
  const tbody = document.getElementById('proposals-tbody');
  if (!DB.proposals.length) {
    tbody.innerHTML = `<tr><td colspan="7"><div class="empty-state"><div class="empty-state-icon">📄</div><p>No proposals yet. Create one to get started.</p></div></td></tr>`;
    return;
  }
  tbody.innerHTML = DB.proposals.map(p => {
    const lead = DB.leads.find(l => l.id === p.lead_id);
    const total = (p.phases || []).reduce((s, ph) => s + (ph.fee || 0), 0);
    return `
      <tr onclick="editProposal('${p.id}')">
        <td data-label="Title"><strong>${p.title}</strong></td>
        <td data-label="Partner">${p.client || '—'}</td>
        <td data-label="Lead">${lead ? lead.name : '—'}</td>
        <td data-label="Value">${formatCurrency(total)}</td>
        <td data-label="Status">${statusBadge(p.status || 'Draft')}</td>
        <td data-label="Sent">${formatDate(p.sent_date)}</td>
        <td data-label="Actions">
          ${p.status === 'Confirmed' ? `<button class="btn-ghost convert-btn" onclick="convertProposalToProject('${p.id}'); event.stopPropagation();">→ Project</button>` : ''}
          <button class="btn-ghost" onclick="previewProposal('${p.id}'); event.stopPropagation();">Preview</button>
          <button class="btn-ghost" onclick="deleteProposal('${p.id}'); event.stopPropagation();" style="color:var(--red)">Delete</button>
        </td>
      </tr>`;
  }).join('');
}

// Phase row management
let proposalPhases = [];

function renderPhases() {
  const list = document.getElementById('phases-list');
  list.innerHTML = proposalPhases.map((ph, i) => `
    <div class="phase-row">
      <input type="text" class="phase-name" data-i="${i}" placeholder="Phase name" value="${ph.name || ''}">
      <input type="number" class="phase-amount" data-i="${i}" placeholder="Fee (£)" value="${ph.fee || ''}" style="width:110px;text-align:right">
      <button type="button" class="phase-remove" data-i="${i}">×</button>
    </div>`).join('');

  list.querySelectorAll('.phase-name').forEach(el => {
    el.addEventListener('input', () => { proposalPhases[el.dataset.i].name = el.value; });
  });
  list.querySelectorAll('.phase-amount').forEach(el => {
    el.addEventListener('input', () => { proposalPhases[el.dataset.i].fee = parseFloat(el.value) || 0; });
  });
  list.querySelectorAll('.phase-remove').forEach(el => {
    el.addEventListener('click', () => { proposalPhases.splice(el.dataset.i, 1); renderPhases(); });
  });
}

document.getElementById('add-phase-btn').addEventListener('click', () => {
  proposalPhases.push({ name: '', fee: 0 });
  renderPhases();
});

document.getElementById('new-proposal-btn').addEventListener('click', () => {
  document.getElementById('proposal-id').value = '';
  document.getElementById('proposal-form').reset();
  document.getElementById('proposal-modal-title').textContent = 'New Proposal';
  proposalPhases = [{ name: 'Phase 1', fee: 0 }];
  renderPhases();
  populateLeadSelect();
  openModal('proposal-modal');
});

function populateLeadSelect(selectedId = '') {
  const sel = document.getElementById('proposal-lead');
  sel.innerHTML = `<option value="">None</option>` +
    DB.leads.map(l => `<option value="${l.id}" ${l.id === selectedId ? 'selected' : ''}>${l.name}</option>`).join('');
}

document.getElementById('proposal-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('proposal-id').value || uid();
  const record = {
    id,
    title:              document.getElementById('proposal-title').value.trim(),
    client:             document.getElementById('proposal-client').value.trim(),
    lead_id:            document.getElementById('proposal-lead').value || null,
    status:             document.getElementById('proposal-status').value,
    intro:              document.getElementById('proposal-intro').value.trim(),
    investment_notes:   document.getElementById('proposal-investment').value.trim(),
    phases:             JSON.parse(JSON.stringify(proposalPhases)),
    sent_date:          document.getElementById('proposal-status').value === 'Sent' ? new Date().toISOString().slice(0, 10) : null,
    created_at:         new Date().toISOString(),
  };

  const idx = DB.proposals.findIndex(p => p.id === id);
  if (idx >= 0) DB.proposals[idx] = record; else DB.proposals.unshift(record);

  await persist('proposals', record);
  closeModal('proposal-modal');
  renderProposals();
  showToast(idx >= 0 ? 'Proposal updated' : 'Proposal saved');
});

window.editProposal = (id) => {
  const p = DB.proposals.find(x => x.id === id);
  if (!p) return;
  document.getElementById('proposal-modal-title').textContent = 'Edit Proposal';
  document.getElementById('proposal-id').value        = p.id;
  document.getElementById('proposal-title').value     = p.title || '';
  document.getElementById('proposal-client').value    = p.client || '';
  document.getElementById('proposal-status').value    = p.status || 'Draft';
  document.getElementById('proposal-intro').value     = p.intro || '';
  document.getElementById('proposal-investment').value = p.investment_notes || '';
  proposalPhases = JSON.parse(JSON.stringify(p.phases || []));
  renderPhases();
  populateLeadSelect(p.lead_id || '');
  openModal('proposal-modal');
};

window.deleteProposal = async (id) => {
  if (!confirm('Delete this proposal?')) return;
  DB.proposals = DB.proposals.filter(p => p.id !== id);
  await remove('proposals', id);
  renderProposals();
  showToast('Proposal deleted');
};

// PDF Preview
document.getElementById('proposal-preview-btn').addEventListener('click', () => {
  const id = document.getElementById('proposal-id').value;
  if (id) {
    previewProposal(id);
  } else {
    // Preview current unsaved form
    const tempProposal = {
      title:            document.getElementById('proposal-title').value,
      client:           document.getElementById('proposal-client').value,
      status:           document.getElementById('proposal-status').value,
      intro:            document.getElementById('proposal-intro').value,
      investment_notes: document.getElementById('proposal-investment').value,
      phases:           proposalPhases,
    };
    renderProposalPreview(tempProposal);
  }
});

window.previewProposal = (id) => {
  const p = DB.proposals.find(x => x.id === id);
  if (!p) return;
  renderProposalPreview(p);
};

function renderProposalPreview(p) {
  const total = (p.phases || []).reduce((s, ph) => s + (ph.fee || 0), 0);
  const today = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  document.getElementById('pdf-preview-content').innerHTML = `
    <div class="pdf-header">
      <div>
        <div class="pdf-logo">UNDERBELLY</div>
        <div style="font-size:0.75rem;color:var(--text-muted);">General Management &amp; Production</div>
      </div>
      <div class="pdf-date">Prepared ${today}</div>
    </div>

    <h1>${p.title || 'Untitled Proposal'}</h1>
    <div class="pdf-client">${p.client ? 'Prepared for: ' + p.client : ''}</div>

    ${p.intro ? `
    <div class="pdf-section">
      <div class="pdf-section-title">Introduction</div>
      <p>${p.intro.replace(/\n/g, '<br>')}</p>
    </div>` : ''}

    ${p.phases && p.phases.length ? `
    <div class="pdf-section">
      <div class="pdf-section-title">Scope &amp; Fee Proposal</div>
      <table>
        <thead><tr><th>Phase</th><th style="text-align:right">Fee (excl. VAT)</th></tr></thead>
        <tbody>
          ${p.phases.map(ph => `<tr><td>${ph.name}</td><td style="text-align:right">${formatCurrency(ph.fee)}</td></tr>`).join('')}
        </tbody>
      </table>
      <div class="pdf-total">Total: ${formatCurrency(total)}</div>
    </div>` : ''}

    ${p.investment_notes ? `
    <div class="pdf-section">
      <div class="pdf-section-title">Investment &amp; Terms</div>
      <p>${p.investment_notes.replace(/\n/g, '<br>')}</p>
    </div>` : ''}

    <div class="pdf-section" style="margin-top:3rem;border-top:1px solid #eee;padding-top:1rem;font-size:0.75rem;color:#999;">
      Underbelly Ltd · Registered in Scotland SC329448 · 56 Cowgate, Edinburgh EH1 1JX
    </div>`;

  closeModal('proposal-modal');
  openModal('pdf-preview-modal');
}

document.getElementById('print-proposal-btn').addEventListener('click', () => window.print());

// ══════════════════════════════════════════════════════
// CLIENTS
// ══════════════════════════════════════════════════════
function renderClients(filter = '') {
  const list = document.getElementById('company-list');
  const companies = filter
    ? DB.clients.filter(c => c.name.toLowerCase().includes(filter.toLowerCase()))
    : DB.clients;

  if (!companies.length) {
    list.innerHTML = `<li style="padding:1rem;color:var(--text-muted);font-size:0.875rem;">No companies found</li>`;
    return;
  }

  list.innerHTML = companies.map(c => `
    <li class="company-item ${c.id === activeCompanyId ? 'active' : ''}" data-id="${c.id}">
      <div class="company-avatar">${initials(c.name)}</div>
      <div class="company-info">
        <div class="company-name">${c.name}</div>
        <div class="company-type">${c.type || ''} ${c.city ? '· ' + c.city : ''}</div>
      </div>
      <button class="btn-ghost" style="font-size:0.75rem;padding:2px 6px;" onclick="editClient('${c.id}'); event.stopPropagation();">✎</button>
    </li>`).join('');

  list.querySelectorAll('.company-item').forEach(item => {
    item.addEventListener('click', () => {
      activeCompanyId = item.dataset.id;
      renderClients(document.getElementById('clients-search').value);
      renderContacts(activeCompanyId);
    });
  });

  if (activeCompanyId) renderContacts(activeCompanyId);
}

function renderContacts(companyId) {
  const company = DB.clients.find(c => c.id === companyId);
  const contacts = DB.contacts.filter(c => c.company_id === companyId);
  const nameEl = document.getElementById('contacts-company-name');
  const btn    = document.getElementById('new-contact-btn');
  const panel  = document.getElementById('contacts-list');

  nameEl.textContent = company ? company.name : 'Select a company';
  btn.style.display  = company ? '' : 'none';

  if (!contacts.length) {
    panel.innerHTML = `<div class="empty-state"><div class="empty-state-icon">👤</div><p>No contacts for this company yet.</p></div>`;
    return;
  }

  panel.innerHTML = contacts.map(con => `
    <div class="contact-card">
      <div class="contact-avatar">${initials(con.first + ' ' + con.last)}</div>
      <div class="contact-info">
        <div class="contact-name">${con.first} ${con.last}</div>
        <div class="contact-role">${con.role || ''}</div>
        ${con.email ? `<a class="contact-detail" href="mailto:${con.email}">${con.email}</a>` : ''}
        ${con.phone ? `<div class="contact-detail">${con.phone}</div>` : ''}
        ${con.notes ? `<div style="font-size:0.75rem;color:var(--text-muted);margin-top:0.25rem;">${con.notes}</div>` : ''}
      </div>
      <div class="contact-actions">
        <button class="card-action-btn" onclick="editContact('${con.id}')">Edit</button>
        <button class="card-action-btn danger" onclick="deleteContact('${con.id}')">Delete</button>
      </div>
    </div>`).join('');
}

document.getElementById('clients-search').addEventListener('input', (e) => {
  renderClients(e.target.value);
});

document.getElementById('new-client-btn').addEventListener('click', () => {
  document.getElementById('client-id').value = '';
  document.getElementById('client-form').reset();
  document.getElementById('client-modal-title').textContent = 'New Company';
  document.getElementById('client-country').value = 'UK';
  openModal('client-modal');
});

document.getElementById('client-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('client-id').value || uid();
  const record = {
    id,
    name:    document.getElementById('client-name').value.trim(),
    type:    document.getElementById('client-type').value,
    city:    document.getElementById('client-city').value.trim(),
    country: document.getElementById('client-country').value.trim(),
    website: document.getElementById('client-website').value.trim(),
    notes:   document.getElementById('client-notes').value.trim(),
  };

  const idx = DB.clients.findIndex(c => c.id === id);
  if (idx >= 0) DB.clients[idx] = record; else DB.clients.push(record);
  DB.clients.sort((a, b) => a.name.localeCompare(b.name));

  await persist('clients', record);
  closeModal('client-modal');
  renderClients();
  updateBadgeCounts();
  showToast(idx >= 0 ? 'Company updated' : 'Company added');
});

window.editClient = (id) => {
  const c = DB.clients.find(x => x.id === id);
  if (!c) return;
  document.getElementById('client-modal-title').textContent = 'Edit Company';
  document.getElementById('client-id').value      = c.id;
  document.getElementById('client-name').value    = c.name;
  document.getElementById('client-type').value    = c.type || '';
  document.getElementById('client-city').value    = c.city || '';
  document.getElementById('client-country').value = c.country || 'UK';
  document.getElementById('client-website').value = c.website || '';
  document.getElementById('client-notes').value   = c.notes || '';
  openModal('client-modal');
  setTimeout(() => renderLinkedTasks('client', id, 'client-tasks-list', 'client-add-task-btn'), 0);
};

// Contact modal
document.getElementById('new-contact-btn').addEventListener('click', () => {
  document.getElementById('contact-id').value = '';
  document.getElementById('contact-form').reset();
  document.getElementById('contact-company-id').value = activeCompanyId || '';
  document.getElementById('contact-modal-title').textContent = 'New Contact';
  openModal('contact-modal');
});

document.getElementById('contact-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('contact-id').value || uid();
  const record = {
    id,
    company_id: document.getElementById('contact-company-id').value,
    first:  document.getElementById('contact-first').value.trim(),
    last:   document.getElementById('contact-last').value.trim(),
    role:   document.getElementById('contact-role').value.trim(),
    email:  document.getElementById('contact-email').value.trim(),
    phone:  document.getElementById('contact-phone').value.trim(),
    notes:  document.getElementById('contact-notes').value.trim(),
  };

  const idx = DB.contacts.findIndex(c => c.id === id);
  if (idx >= 0) DB.contacts[idx] = record; else DB.contacts.push(record);

  await persist('contacts', record);
  closeModal('contact-modal');
  renderContacts(record.company_id);
  showToast(idx >= 0 ? 'Contact updated' : 'Contact added');
});

window.editContact = (id) => {
  const c = DB.contacts.find(x => x.id === id);
  if (!c) return;
  document.getElementById('contact-modal-title').textContent = 'Edit Contact';
  document.getElementById('contact-id').value         = c.id;
  document.getElementById('contact-company-id').value = c.company_id;
  document.getElementById('contact-first').value      = c.first;
  document.getElementById('contact-last').value       = c.last;
  document.getElementById('contact-role').value       = c.role || '';
  document.getElementById('contact-email').value      = c.email || '';
  document.getElementById('contact-phone').value      = c.phone || '';
  document.getElementById('contact-notes').value      = c.notes || '';
  openModal('contact-modal');
};

window.deleteContact = async (id) => {
  if (!confirm('Delete this contact?')) return;
  const con = DB.contacts.find(c => c.id === id);
  DB.contacts = DB.contacts.filter(c => c.id !== id);
  await remove('contacts', id);
  if (con) renderContacts(con.company_id);
  showToast('Contact deleted');
};

// ══════════════════════════════════════════════════════
// PROJECTS
// ══════════════════════════════════════════════════════
function renderProjects() {
  const grid = document.getElementById('projects-grid');
  const _searchTerm = (document.getElementById('projects-search')?.value || '').toLowerCase();
  const filteredProjects = _searchTerm
    ? DB.projects.filter(p =>
        p.name.toLowerCase().includes(_searchTerm) ||
        (p.client||'').toLowerCase().includes(_searchTerm) ||
        (p.venue||'').toLowerCase().includes(_searchTerm))
    : DB.projects;
  if (!filteredProjects.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;padding:3rem;"><div class="empty-state-icon">📋</div><p>${_searchTerm ? 'No projects match "' + _searchTerm + '"' : 'No projects yet.'}</p></div>`;
    return;
  }
  grid.innerHTML = filteredProjects.map(p => {
    const dates = p.start_date ? `${formatDate(p.start_date)}${p.end_date ? ' – ' + formatDate(p.end_date) : ''}` : '';
    return `
      <div class="project-card" data-id="${p.id}">
        <div class="card-thumb card-thumb--project">${ideaThumbHTML(p.image)}</div>
        <div class="project-card-top">
          <div class="project-card-header">
            <div class="project-card-name">${p.name}</div>
            ${statusBadge(p.status || 'Development')}
          </div>
          <div class="project-card-venue">${p.client ? p.client + (p.venue ? ' · ' + p.venue : '') : (p.venue || '—')}</div>
          ${typeBadge(p.type)}
        </div>
        <div class="project-card-footer">
          <span class="project-dates">${dates}</span>
          <div class="project-card-actions">
            <button class="card-action-btn" onclick="editProject('${p.id}'); event.stopPropagation();">Edit</button>
            <button class="card-action-btn danger" onclick="deleteProject('${p.id}'); event.stopPropagation();">Delete</button>
          </div>
        </div>
      </div>`;
  }).join('');

  document.querySelectorAll('.project-card').forEach(card => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('.card-action-btn')) return;
      openProjectDrawer(card.dataset.id);
    });
  });
}

document.getElementById('new-project-btn').addEventListener('click', () => {
  document.getElementById('project-id').value = '';
  document.getElementById('project-form').reset();
  document.getElementById('project-modal-title').textContent = 'New Project';
  setFormImage('project', null);
  openModal('project-modal');
});

document.getElementById('project-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('project-id').value || uid();
  const fromProposal = document.getElementById('project-form').dataset.fromProposal || null;
  const fromLead = document.getElementById('project-form').dataset.fromLead || null;
  clearProjectLinks();
  const record = {
    id,
    proposal_id: fromProposal || (DB.projects.find(p => p.id === id) || {}).proposal_id || null,
    name:       document.getElementById('project-name').value.trim(),
    type:       document.getElementById('project-type').value,
    venue:      document.getElementById('project-venue').value.trim(),
    status:     document.getElementById('project-status').value,
    client:     document.getElementById('project-client').value.trim(),
    fee:        parseFloat(document.getElementById('project-fee').value) || null,
    brief:      document.getElementById('project-brief') ? document.getElementById('project-brief').value.trim() : '',
    start_date: document.getElementById('project-start').value || null,
    end_date:   document.getElementById('project-end').value || null,
    image:      formImages.project || null,
    milestones: [],
    docs:       [],
  };

  const idx = DB.projects.findIndex(p => p.id === id);
  if (idx >= 0) {
    // Preserve existing brief/milestones/docs on edit
    record.brief      = DB.projects[idx].brief || '';
    record.milestones = DB.projects[idx].milestones || [];
    record.docs       = DB.projects[idx].docs || [];
    DB.projects[idx]  = record;
  } else {
    DB.projects.unshift(record);
  }

  const savedOk = await persist('projects', record);
  closeModal('project-modal');
  if (fromLead && savedOk) {
    const ld = DB.leads.find(l => l.id === fromLead);
    if (ld) { ld.stage = 'Converted'; ld.moved_at = new Date().toISOString(); await persist('leads', ld); renderLeads(); }
  }
  renderProjects();
  updateBadgeCounts();
  showToast(idx >= 0 ? 'Project updated' : (fromLead ? 'Project created from lead' : 'Project created'));
});

window.editProject = (id) => {
  const p = DB.projects.find(x => x.id === id);
  if (!p) return;
  document.getElementById('project-modal-title').textContent = 'Edit Project';
  document.getElementById('project-id').value     = p.id;
  document.getElementById('project-name').value   = p.name;
  document.getElementById('project-type').value   = p.type || '';
  document.getElementById('project-venue').value  = p.venue || '';
  document.getElementById('project-status').value = p.status || '';
  document.getElementById('project-client').value = p.client || '';
  document.getElementById('project-fee').value    = p.fee || '';
  const briefEl = document.getElementById('project-brief');
  if (briefEl) briefEl.value = p.brief || '';
  document.getElementById('project-start').value  = p.start_date || '';
  document.getElementById('project-end').value    = p.end_date || '';
  setFormImage('project', p.image || null);
  openModal('project-modal');
};

window.deleteProject = async (id) => {
  if (!confirm('Delete this project?')) return;
  DB.projects = DB.projects.filter(p => p.id !== id);
  await remove('projects', id);
  renderProjects();
  updateBadgeCounts();
  showToast('Project deleted');
};

// ── PROJECT DRAWER ─────────────────────────────────────
function openProjectDrawer(id) {
  activeProjectId = id;
  const p = DB.projects.find(x => x.id === id);
  if (!p) return;

  document.getElementById('drawer-project-name').textContent = p.name;
  const linkedProposal = p.proposal_id ? DB.proposals.find(pr => pr.id === p.proposal_id) : null;
  const proposalLink = linkedProposal
    ? ` <span class="drawer-back-link" onclick="navigateTo('proposals'); setTimeout(() => editProposal('${linkedProposal.id}'), 100);" title="View proposal">📄 ${linkedProposal.title}</span>`
    : '';
  const feeTag = p.fee ? ` <span style="color:var(--text-muted);font-size:0.8rem;">${formatCurrency(p.fee, 'GBP')}</span>` : '';
  document.getElementById('drawer-project-meta').innerHTML =
    `${typeBadge(p.type)} ${statusBadge(p.status || 'Development')} <span style="color:var(--text-muted)">${p.venue || ''}</span>${feeTag}${proposalLink}`;

  // Switch to brief tab
  switchDrawerTab('brief');
  document.getElementById('brief-content').value = p.brief || '';
  renderTimeline(p);
  renderDocs(p);
  renderLinkedTasks('project', id, 'project-tasks-list', 'project-add-task-btn');

  document.getElementById('project-drawer').classList.remove('hidden');
}

document.getElementById('drawer-close-btn').addEventListener('click', () => {
  document.getElementById('project-drawer').classList.add('hidden');
  activeProjectId = null;
});

document.getElementById('project-drawer').addEventListener('click', (e) => {
  if (e.target === document.getElementById('project-drawer')) {
    document.getElementById('project-drawer').classList.add('hidden');
    activeProjectId = null;
  }
});

document.getElementById('drawer-edit-btn').addEventListener('click', () => {
  if (activeProjectId) editProject(activeProjectId);
});

// Drawer tabs
document.querySelectorAll('.drawer-tab').forEach(tab => {
  tab.addEventListener('click', () => switchDrawerTab(tab.dataset.tab));
});

function switchDrawerTab(tab) {
  activeDrawerTab = tab;
  document.querySelectorAll('.drawer-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
  document.querySelectorAll('.drawer-tab-panel').forEach(p => p.classList.toggle('active', p.id === `tab-${tab}`));
}

// Brief
document.getElementById('save-brief-btn').addEventListener('click', async () => {
  const p = DB.projects.find(x => x.id === activeProjectId);
  if (!p) return;
  p.brief = document.getElementById('brief-content').value;
  await persist('projects', p);
  showToast('Brief saved');
});

// Milestones
function renderTimeline(p) {
  const list = document.getElementById('timeline-list');
  const milestones = (p.milestones || []).sort((a, b) => new Date(a.date) - new Date(b.date));
  list.innerHTML = milestones.length
    ? milestones.map(m => `
        <div class="milestone-item">
          <div class="milestone-dot"></div>
          <div class="milestone-info">
            <div class="milestone-title">${m.title}</div>
            <div class="milestone-date">${formatDate(m.date)}</div>
            ${m.notes ? `<div class="milestone-notes">${m.notes}</div>` : ''}
          </div>
          <button class="card-action-btn danger" onclick="deleteMilestone('${m.id}')">×</button>
        </div>`).join('')
    : `<div class="empty-state"><div class="empty-state-icon">📅</div><p>No milestones yet.</p></div>`;
}

document.getElementById('add-milestone-btn').addEventListener('click', () => {
  document.getElementById('milestone-form').reset();
  openModal('milestone-modal');
});

document.getElementById('milestone-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const p = DB.projects.find(x => x.id === activeProjectId);
  if (!p) return;
  const m = {
    id:    uid(),
    title: document.getElementById('milestone-title').value.trim(),
    date:  document.getElementById('milestone-date').value,
    notes: document.getElementById('milestone-notes').value.trim(),
  };
  p.milestones = [...(p.milestones || []), m];
  await persist('projects', p);
  closeModal('milestone-modal');
  renderTimeline(p);
  showToast('Milestone added');
});

window.deleteMilestone = async (id) => {
  const p = DB.projects.find(x => x.id === activeProjectId);
  if (!p) return;
  p.milestones = (p.milestones || []).filter(m => m.id !== id);
  await persist('projects', p);
  renderTimeline(p);
  showToast('Milestone removed');
};

// Docs
function renderDocs(p) {
  const list = document.getElementById('docs-list');
  const docs = p.docs || [];
  list.innerHTML = docs.length
    ? docs.map(d => `
        <div class="doc-item">
          <div class="doc-icon">${(d.type || 'DOC').slice(0, 3)}</div>
          <div class="doc-info">
            <div class="doc-name">${d.name}</div>
            <div class="doc-type">${d.type}</div>
            ${d.url ? `<a class="doc-link" href="${d.url}" target="_blank" rel="noopener">Open link ↗</a>` : '<span class="doc-link" style="color:var(--text-muted)">No link</span>'}
          </div>
          <button class="card-action-btn danger" onclick="deleteDoc('${d.id}')">×</button>
        </div>`).join('')
    : `<div class="empty-state"><div class="empty-state-icon">📁</div><p>No documents linked yet.</p></div>`;
}

document.getElementById('add-doc-btn').addEventListener('click', () => {
  document.getElementById('doc-form').reset();
  openModal('doc-modal');
});

document.getElementById('doc-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const p = DB.projects.find(x => x.id === activeProjectId);
  if (!p) return;
  const d = {
    id:   uid(),
    name: document.getElementById('doc-name').value.trim(),
    url:  document.getElementById('doc-url').value.trim(),
    type: document.getElementById('doc-type').value,
  };
  p.docs = [...(p.docs || []), d];
  await persist('projects', p);
  closeModal('doc-modal');
  renderDocs(p);
  showToast('Document added');
});

window.deleteDoc = async (id) => {
  const p = DB.projects.find(x => x.id === activeProjectId);
  if (!p) return;
  p.docs = (p.docs || []).filter(d => d.id !== id);
  await persist('projects', p);
  renderDocs(p);
  showToast('Document removed');
};


// ── DASHBOARD ──────────────────────────────────────────
function renderDashboard() {
  const el = document.getElementById('dashboard-content');
  if (!el) return;

  const pipelineValue    = DB.leads.filter(isOpenLead).reduce((s, l) => s + FX.toGBP(l.value, l.currency || 'GBP'), 0);
  const weightedPipeline = DB.leads.filter(isOpenLead).reduce((s, l) => s + FX.toGBP(l.value, l.currency || 'GBP') * ((l.probability ?? 50) / 100), 0);
  const multiCurrency    = DB.leads.some(l => l.currency && l.currency !== 'GBP');
  const activeProjects = DB.projects.filter(p => p.status !== 'Wrapped').length;
  const today = new Date().toISOString().slice(0, 10);
  const overdueTasks = DB.tasks.filter(t => t.status !== 'Done' && t.due_date && t.due_date < today).length;
  const dueSoon = DB.tasks.filter(t => {
    if (t.status === 'Done' || !t.due_date) return false;
    const diff = (new Date(t.due_date) - new Date(today)) / 86400000;
    return diff >= 0 && diff <= 7;
  }).length;

  const stageOrder = ['Enquiry','Proposal','Discussion','Confirmed','Lost'];
  const byStage = stageOrder.map(s => ({
    stage: s,
    count: DB.leads.filter(l => l.stage === s).length,
    value: DB.leads.filter(l => l.stage === s).reduce((sum, l) => sum + FX.toGBP(l.value, l.currency || 'GBP'), 0),
    weighted: DB.leads.filter(l => l.stage === s).reduce((sum, l) => sum + FX.toGBP(l.value, l.currency || 'GBP') * ((l.probability ?? 50) / 100), 0),
  }));

  const recentLeads = DB.leads.filter(isOpenLead).slice(0, 4);
  const upcomingMilestones = [];
  DB.projects.forEach(p => {
    (p.milestones || []).forEach(m => {
      if (m.date >= today) upcomingMilestones.push({ ...m, project: p.name });
    });
  });
  upcomingMilestones.sort((a, b) => a.date.localeCompare(b.date));
  const nextMilestones = upcomingMilestones.slice(0, 5);

  // milestone project id lookup
  const upcomingWithId = [];
  DB.projects.forEach(p => {
    (p.milestones || []).forEach(m => {
      if (m.date >= today) upcomingWithId.push({ ...m, projectName: p.name, projectId: p.id });
    });
  });
  upcomingWithId.sort((a, b) => a.date.localeCompare(b.date));
  const nextMilestonesClickable = upcomingWithId.slice(0, 5);

  el.innerHTML = `
    <div class="dash-kpis">
      <div class="dash-kpi dash-kpi--link" onclick="navigateTo('leads')" title="View all leads">
        <div class="dash-kpi-value">${formatCompact(pipelineValue, 'GBP')}</div>
        <div class="dash-kpi-label">Total Pipeline</div>
      </div>
      <div class="dash-kpi dash-kpi--link" onclick="navigateTo('leads')" title="Probability-weighted forecast">
        <div class="dash-kpi-value">${formatCompact(weightedPipeline, 'GBP')}</div>
        <div class="dash-kpi-label">Weighted Forecast</div>
      </div>
      <div class="dash-kpi dash-kpi--link" onclick="navigateTo('leads')" title="View all leads">
        <div class="dash-kpi-value">${DB.leads.filter(isOpenLead).length}</div>
        <div class="dash-kpi-label">Active Leads</div>
      </div>
      <div class="dash-kpi dash-kpi--link" onclick="navigateTo('projects')" title="View all projects">
        <div class="dash-kpi-value">${activeProjects}</div>
        <div class="dash-kpi-label">Active Projects</div>
      </div>

    </div>
    ${multiCurrency && FX.fetchedAt ? `<p class="dash-fx-note">${FX.label()}</p>` : ''}

    <div class="dash-grid">
      <div class="dash-panel">
        <div class="dash-panel-title">Pipeline by Stage</div>
        ${byStage.map(s => s.count > 0 ? `
          <div class="dash-stage-row dash-stage-row--link" onclick="navigateTo('leads')" title="View ${s.stage} leads">
            <span class="dash-stage-name">${s.stage}</span>
            <span class="dash-stage-count">${s.count}</span>
            <span class="dash-stage-value">${formatCompact(s.value, 'GBP')}</span>
            <span class="dash-stage-weighted" title="Weighted value">${formatCompact(s.weighted, 'GBP')}</span>
          </div>` : '').join('')}
      </div>

      <div class="dash-panel">
        <div class="dash-panel-title">Recent Leads</div>
        ${recentLeads.length ? recentLeads.map(l => `
          <div class="dash-lead-row" onclick="openLeadDrawer('${l.id}')" style="cursor:pointer;" title="Open ${l.name}">
            <div>
              <div class="dash-lead-name">${l.name}</div>
              <div class="dash-lead-meta">${l.venue || '—'}</div>
            </div>
            <div style="text-align:right;flex-shrink:0;">
              <div class="dash-lead-value">${formatCurrency(l.value, l.currency)}</div>
              <div class="dash-lead-stage">${l.stage}</div>
            </div>
          </div>`).join('') : '<div class="dash-empty">No leads yet</div>'}
      </div>

      <div class="dash-panel">
        <div class="dash-panel-title">Upcoming Milestones</div>
        ${nextMilestonesClickable.length ? nextMilestonesClickable.map(m => `
          <div class="dash-milestone-row dash-milestone-row--link" onclick="openProjectDrawer('${m.projectId}')" title="Open ${m.projectName}">
            <div>
              <div class="dash-milestone-title">${m.title}</div>
              <div class="dash-milestone-project">${m.projectName}</div>
            </div>
            <div class="dash-milestone-date">${formatDate(m.date)}</div>
          </div>`).join('') : '<div class="dash-empty">No upcoming milestones</div>'}
      </div>

      <div class="dash-panel">
        <div class="dash-panel-title">Tasks Due This Week ${dueSoon > 0 ? `<span class="dash-badge">${dueSoon}</span>` : ''}</div>
        ${DB.tasks.filter(t => {
          if (t.status === 'Done' || !t.due_date) return false;
          const diff = (new Date(t.due_date) - new Date(today)) / 86400000;
          return diff >= 0 && diff <= 7;
        }).slice(0, 5).map(t => `
          <div class="dash-task-row dash-task-row--link" onclick="navigateTo('tasks')" title="${t.title}">
            <span class="dash-task-title">${t.title}</span>
            <span class="dash-task-due ${t.due_date < today ? 'overdue' : ''}">${formatDate(t.due_date)}</span>
          </div>`).join('') || '<div class="dash-empty">All clear this week</div>'}
      </div>
    </div>
  `;
}

// ── PIPELINE: Convert Lead → Proposal ─────────────────
window.convertLeadToProposal = (leadId) => {
  const lead = DB.leads.find(l => l.id === leadId);
  if (!lead) return;

  // Pre-fill proposal form from lead data
  document.getElementById('proposal-id').value        = '';
  document.getElementById('proposal-modal-title').textContent = 'New Proposal';
  document.getElementById('proposal-title').value     = `General Management — ${lead.name}`;
  document.getElementById('proposal-client').value    = lead.contact || '';
  document.getElementById('proposal-status').value    = 'Draft';
  document.getElementById('proposal-intro').value     = '';
  document.getElementById('proposal-investment').value = '';
  proposalPhases = [
    { name: 'Development & Planning', fee: 0 },
    { name: 'Pre-Production', fee: 0 },
    { name: 'Production', fee: 0 },
    { name: 'Wrap & Reconciliation', fee: 0 },
  ];
  renderPhases();
  populateLeadSelect(lead.id);
  navigateTo('proposals');
  openModal('proposal-modal');
};


// ── PIPELINE: Convert Proposal → Project ──────────────────
window.convertProposalToProject = (proposalId) => {
  const proposal = DB.proposals.find(p => p.id === proposalId);
  if (!proposal) return;

  const total = (proposal.phases || []).reduce((s, ph) => s + (ph.fee || 0), 0);

  // Reset form
  document.getElementById('project-id').value = '';
  document.getElementById('project-form').reset();
  document.getElementById('project-modal-title').textContent = 'Convert to Project';

  // Pre-fill from proposal
  document.getElementById('project-name').value   = proposal.title || '';
  document.getElementById('project-client').value = proposal.client || '';
  document.getElementById('project-brief').value  = proposal.intro || '';
  document.getElementById('project-fee').value    = total || '';

  // Store proposal_id to link back
  document.getElementById('project-form').dataset.fromProposal = proposalId;

  navigateTo('projects');
  setFormImage('project', null);
  openModal('project-modal');
};


// ── Search ──────────────────────────────────────────────
document.getElementById('leads-search')?.addEventListener('input', () => renderLeads());
document.getElementById('projects-search')?.addEventListener('input', () => renderProjects());

// ── BOOT ───────────────────────────────────────────────
initAuth();

// ── IDEAS PARK ─────────────────────────────────────────

const INSPIRE_IDEAS = [
  { type: 'Festival', title: 'Fringe After Dark', desc: 'A late-night festival strand running midnight–3am across Edinburgh Fringe. Club nights, immersive performance and secret gigs in unexpected spaces.' },
  { type: 'Live Event', title: 'Southbank Summer Spectacular', desc: 'A weekend takeover of the South Bank with free outdoor performance, food market and a headline ticketed show under the stars.' },
  { type: 'Theatre', title: 'Site-Specific Scottish Tour', desc: 'A new play performed in non-traditional Scottish venues — distilleries, castles, community halls — touring 8 locations over 3 weeks.' },
  { type: 'Cultural Experience', title: 'The Great British Circus Revival', desc: 'A touring big top celebrating the history of British circus. New acts, heritage archive, and a community skills programme at each stop.' },
  { type: 'Festival', title: 'Edinburgh Eats & Beats', desc: 'A food and music festival running alongside the Edinburgh Fringe — local producers, guest chefs, and live music across three stages.' },
  { type: 'Live Event', title: 'Rooftop Cinema Series', desc: 'Monthly rooftop film screenings in London with live score performances. Partner with a film composer to create original accompaniments.' },
  { type: 'Tour', title: 'New Writing Road Trip', desc: 'A van tour of 15 UK towns with no existing theatre infrastructure. A small company, a new play, performed in pubs, libraries and car parks.' },
  { type: 'Theatre', title: 'West End Lunchtime Theatre', desc: 'Short 45-minute lunchtime productions in a West End venue. New writing, affordable tickets, aimed at workers and tourists.' },
  { type: 'Cultural Experience', title: 'Underground Edinburgh', desc: 'A walking experience through Edinburgh\'s hidden underground vaults — immersive theatre, storytelling and local history brought to life.' },
  { type: 'Festival', title: 'UK Spoken Word Festival', desc: 'A national festival celebrating spoken word, poetry slam and storytelling. Touring 6 cities with a headline weekend in London.' },
  { type: 'Live Event', title: 'The Underbelly Games Night', desc: 'A large-scale competitive games evening for 500+ people. Teams, prizes, giant versions of classic games, hosted by a comedian.' },
  { type: 'Theatre', title: 'Immersive Panto', desc: 'A fully immersive pantomime where the audience moves between rooms following different storylines. Suitable for families and adults.' },
];

let inspireIndex = Math.floor(Math.random() * INSPIRE_IDEAS.length);

function showInspireIdea() {
  const idea = INSPIRE_IDEAS[inspireIndex % INSPIRE_IDEAS.length];
  document.getElementById('inspire-tag').textContent = idea.type;
  document.getElementById('inspire-title').textContent = idea.title;
  document.getElementById('inspire-desc').textContent = idea.desc;
}

document.getElementById('inspire-btn').addEventListener('click', () => {
  inspireIndex = Math.floor(Math.random() * INSPIRE_IDEAS.length);
  showInspireIdea();
  openModal('inspire-modal');
});

document.getElementById('inspire-skip-btn').addEventListener('click', () => {
  inspireIndex++;
  showInspireIdea();
});

document.getElementById('inspire-add-btn').addEventListener('click', () => {
  const idea = INSPIRE_IDEAS[inspireIndex % INSPIRE_IDEAS.length];
  const newIdea = {
    id: uid(),
    name: idea.title,
    type: idea.type,
    venue: '',
    notes: idea.desc,
    created_at: new Date().toISOString().slice(0, 10),
    source: 'Inspired',
  };
  DB.ideas.push(newIdea);
  persist('ideas', newIdea);
  closeModal('inspire-modal');
  renderIdeas();
  showToast('Idea added to Ideas Park 🐄');
  navigateTo('ideas');
});

// ── IDEA IMAGES / DECK LINKS ───────────────────────────
let ideaImageData = null;   // data-URL of the image currently in the idea form

const safeUrl = (u) => /^https?:\/\//i.test(u || '') ? u : '';
const escAttr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

const ideaThumbHTML = (image) => image
  ? `<img class="idea-thumb-img" src="${escAttr(image)}" alt="">`
  : `<img class="idea-thumb-logo" src="cow-head-white.png" alt="">`;

function setIdeaImage(dataUrl) {
  ideaImageData = dataUrl || null;
  const prev = document.getElementById('idea-image-preview');
  const rm   = document.getElementById('idea-image-remove');
  if (prev) prev.innerHTML = ideaThumbHTML(ideaImageData);
  if (rm)   rm.hidden = !ideaImageData;
}

// Shrink the picked image so it stays small enough to store with the idea
function resizeImageFile(file, maxSize = 900, quality = 0.8) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width  = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

document.getElementById('idea-image-input')?.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try { setIdeaImage(await resizeImageFile(file)); }
  catch { showToast('Could not read that image', 'error'); }
  e.target.value = '';
});
document.getElementById('idea-image-remove')?.addEventListener('click', () => setIdeaImage(null));

// Same image picker for the lead and project forms
const formImages = { lead: null, project: null };
function setFormImage(kind, dataUrl) {
  formImages[kind] = dataUrl || null;
  const prev = document.getElementById(`${kind}-image-preview`);
  const rm   = document.getElementById(`${kind}-image-remove`);
  if (prev) prev.innerHTML = ideaThumbHTML(formImages[kind]);
  if (rm)   rm.hidden = !formImages[kind];
}
['lead', 'project'].forEach(kind => {
  document.getElementById(`${kind}-image-input`)?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try { setFormImage(kind, await resizeImageFile(file)); }
    catch { showToast('Could not read that image', 'error'); }
    e.target.value = '';
  });
  document.getElementById(`${kind}-image-remove`)?.addEventListener('click', () => setFormImage(kind, null));
});

document.getElementById('new-idea-btn').addEventListener('click', () => {
  document.getElementById('idea-modal-title').textContent = 'New Idea';
  document.getElementById('idea-form').reset();
  document.getElementById('idea-form').dataset.editId = '';
  setIdeaImage(null);
  openModal('idea-modal');
});

document.getElementById('idea-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const editId = e.target.dataset.editId;
  const record = {
    id: editId || uid(),
    name: document.getElementById('idea-name').value.trim(),
    type: document.getElementById('idea-type').value,
    venue: document.getElementById('idea-venue').value.trim(),
    notes: document.getElementById('idea-notes').value.trim(),
    created_at: new Date().toISOString().slice(0, 10),
    source: 'Manual',
    image: ideaImageData || null,
    deck_url: (() => {
      let u = document.getElementById('idea-deck').value.trim();
      if (u && !/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u;
      return safeUrl(u) || null;
    })(),
  };
  if (editId) {
    const prev = DB.ideas.find(x => x.id === editId);
    if (prev) { record.created_at = prev.created_at || record.created_at; record.source = prev.source || record.source; }
    const i = DB.ideas.findIndex(x => x.id === editId);
    if (i > -1) DB.ideas[i] = record;
  } else {
    DB.ideas.push(record);
  }
  persist('ideas', record);
  closeModal('idea-modal');
  renderIdeas();
  showToast(editId ? 'Idea updated' : 'Idea saved 🐄');
});

function renderIdeas() {
  const grid = document.getElementById('ideas-grid');
  const count = document.getElementById('ideas-count');
  if (count) count.textContent = DB.ideas.length;

  if (!DB.ideas.length) {
    grid.innerHTML = `<div class="ideas-empty">
      <div class="ideas-empty-icon">🐄</div>
      <p>No ideas yet</p>
      <span>Click <strong>Graze on an idea</strong> for inspiration, or add your own</span>
    </div>`;
    return;
  }

  grid.innerHTML = DB.ideas.map(idea => `
    <div class="idea-card" data-id="${idea.id}">
      <div class="idea-thumb">${ideaThumbHTML(idea.image)}</div>
      <div style="display:flex;justify-content:space-between;align-items:flex-start;">
        ${typeBadge(idea.type)}
        <span style="font-size:0.75rem;color:var(--text-muted);">${formatDate(idea.created_at)}</span>
      </div>
      <div class="idea-card-title">${idea.name}</div>
      ${idea.venue ? `<div class="idea-card-meta">📍 ${idea.venue}</div>` : ''}
      ${idea.notes ? `<div class="idea-card-notes">${idea.notes}</div>` : ''}
      ${safeUrl(idea.deck_url) ? `<a class="idea-deck-link" href="${escAttr(safeUrl(idea.deck_url))}" target="_blank" rel="noopener noreferrer">📎 View deck</a>` : ''}
      <div class="idea-card-actions">
        <button class="btn btn-outline btn-sm idea-match" data-id="${idea.id}" title="Find matching venues and partners">✦ Match</button>
        <button class="btn btn-outline btn-sm idea-to-lead" data-id="${idea.id}">→ Lead</button>
        <button class="btn btn-outline btn-sm idea-to-project" data-id="${idea.id}">→ Project</button>
        <button class="btn btn-ghost btn-sm idea-edit" data-id="${idea.id}" style="flex:0;" title="Edit idea">✎</button>
        <button class="btn btn-ghost btn-sm idea-delete" data-id="${idea.id}" style="flex:0;">✕</button>
      </div>
    </div>
  `).join('');

  // Card action handlers
  grid.querySelectorAll('.idea-to-lead').forEach(btn => {
    btn.addEventListener('click', () => {
      const idea = DB.ideas.find(x => x.id === btn.dataset.id);
      if (!idea) return;
      // Pre-fill lead modal
      document.getElementById('lead-id').value = '';
      document.getElementById('lead-form').reset();
      updateProbabilityDisplay(50);
      document.getElementById('lead-name').value = idea.name;
      document.getElementById('lead-type').value = idea.type;
      document.getElementById('lead-venue').value = idea.venue || '';
      document.getElementById('lead-notes').value = idea.notes || '';
      document.getElementById('lead-modal-title').textContent = 'Convert to Lead';
      document.getElementById('lead-form').dataset.editId = '';
      document.getElementById('lead-form').dataset.fromIdea = idea.id;
      setFormImage('lead', idea.image || null);
      openModal('lead-modal');
      navigateTo('leads');
    });
  });

  grid.querySelectorAll('.idea-to-project').forEach(btn => {
    btn.addEventListener('click', () => {
      const idea = DB.ideas.find(x => x.id === btn.dataset.id);
      if (!idea) return;
      document.getElementById('project-name').value = idea.name;
      document.getElementById('project-type').value = idea.type;
      document.getElementById('project-venue').value = idea.venue || '';
      document.getElementById('project-brief').value = idea.notes || '';
      document.getElementById('project-modal-title').textContent = 'Convert to Project';
      document.getElementById('project-form').dataset.editId = '';
      setFormImage('project', idea.image || null);
      openModal('project-modal');
      navigateTo('projects');
    });
  });

  grid.querySelectorAll('.idea-match').forEach(btn => {
    btn.addEventListener('click', (e) => { e.stopPropagation(); matchVenues('idea', btn.dataset.id); });
  });
  const openIdeaEditor = (id) => {
    const idea = DB.ideas.find(x => x.id === id);
    if (!idea) return;
    document.getElementById('idea-name').value  = idea.name || '';
    document.getElementById('idea-type').value  = idea.type || '';
    document.getElementById('idea-venue').value = idea.venue || '';
    document.getElementById('idea-notes').value = idea.notes || '';
    document.getElementById('idea-deck').value  = idea.deck_url || '';
    setIdeaImage(idea.image || null);
    document.getElementById('idea-form').dataset.editId = id;
    document.getElementById('idea-modal-title').textContent = 'Edit Idea';
    openModal('idea-modal');
  };
  grid.querySelectorAll('.idea-edit').forEach(btn => {
    btn.addEventListener('click', (e) => { e.stopPropagation(); openIdeaEditor(btn.dataset.id); });
  });
  grid.querySelectorAll('.idea-card').forEach(card => {
    card.style.cursor = 'pointer';
    card.addEventListener('click', (e) => {
      if (e.target.closest('.idea-card-actions, a')) return;
      openIdeaEditor(card.dataset.id);
    });
  });

  grid.querySelectorAll('.idea-delete').forEach(btn => {
    btn.addEventListener('click', () => {
      const ideaId = btn.dataset.id;
      DB.ideas = DB.ideas.filter(x => x.id !== ideaId);
      remove('ideas', ideaId);
      renderIdeas();
      showToast('Idea removed');
    });
  });
}

// ── FLOATING ACTION BUTTON ─────────────────────────────
const fabMain = document.getElementById('fab-main');
const fabMenu = document.getElementById('fab-menu');

fabMain.addEventListener('click', () => {
  const open = fabMenu.classList.toggle('open');
  fabMain.classList.toggle('open', open);
});

// Close on outside click
document.addEventListener('click', (e) => {
  if (!e.target.closest('#fab-container')) {
    fabMenu.classList.remove('open');
    fabMain.classList.remove('open');
  }
});

const fabActions = {
  'fab-new-idea':  () => { navigateTo('ideas'); document.getElementById('idea-form').reset(); document.getElementById('idea-form').dataset.editId = ''; setIdeaImage(null); document.getElementById('idea-modal-title').textContent = 'New Idea'; openModal('idea-modal'); },
  'fab-new-lead':  () => { navigateTo('leads'); document.getElementById('lead-form').reset(); updateProbabilityDisplay(50); document.getElementById('lead-form').dataset.editId = ''; setFormImage('lead', null); document.getElementById('lead-modal-title').textContent = 'New Lead'; openModal('lead-modal'); },
};

Object.entries(fabActions).forEach(([id, fn]) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener('click', () => {
    fabMenu.classList.remove('open');
    fabMain.classList.remove('open');
    fn();
  });
});


// ══════════════════════════════════════════════════════
// TASKS
// ══════════════════════════════════════════════════════

// Add tasks to the DB
DB.tasks = [];

// ── Active task filter ──
let activeTaskFilter = 'all';

// ── Date helpers ──
function isToday(dateStr) {
  if (!dateStr) return false;
  return dateStr === new Date().toISOString().slice(0, 10);
}

function isOverdue(dateStr, status) {
  if (!dateStr || status === 'Done') return false;
  return dateStr < new Date().toISOString().slice(0, 10);
}

function taskDueLabel(task) {
  const d = task.due_date;
  if (!d) return '';
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  if (d === today) return 'Today' + (task.due_time ? ' ' + task.due_time : '');
  if (d === tomorrow) return 'Tomorrow' + (task.due_time ? ' ' + task.due_time : '');
  return formatDate(d) + (task.due_time ? ' ' + task.due_time : '');
}

function linkedRecordName(task) {
  if (!task.linked_type || !task.linked_id) return '';
  const maps = {
    lead:     { arr: DB.leads,     key: 'name' },
    proposal: { arr: DB.proposals, key: 'title' },
    client:   { arr: DB.clients,   key: 'name' },
    project:  { arr: DB.projects,  key: 'name' },
  };
  const m = maps[task.linked_type];
  if (!m) return '';
  const rec = m.arr.find(r => r.id === task.linked_id);
  return rec ? rec[m.key] : '';
}

function taskTypeBadgeClass(type) {
  const map = {
    'Meeting':   'type-meeting',
    'Follow-up': 'type-follow-up',
    'Chase':     'type-chase',
    'Call':      'type-call',
    'Reminder':  'type-reminder',
  };
  return map[type] || '';
}

// ── Render ──
function renderTasks() {
  const container = document.getElementById('tasks-list');
  if (!container) return;

  const today = new Date().toISOString().slice(0, 10);

  let tasks = DB.tasks.slice();

  // Filter
  if (activeTaskFilter === 'today') {
    tasks = tasks.filter(t => t.due_date === today && t.status !== 'Done');
  } else if (activeTaskFilter === 'overdue') {
    tasks = tasks.filter(t => isOverdue(t.due_date, t.status));
  }

  // Sort: overdue first, then by date asc, done last
  tasks.sort((a, b) => {
    if (a.status === 'Done' && b.status !== 'Done') return 1;
    if (b.status === 'Done' && a.status !== 'Done') return -1;
    return (a.due_date || '').localeCompare(b.due_date || '');
  });

  if (!tasks.length) {
    container.innerHTML = `<div class="tasks-empty"><div class="tasks-empty-icon">✓</div><p>${activeTaskFilter === 'overdue' ? 'No overdue tasks' : activeTaskFilter === 'today' ? 'Nothing due today' : 'No tasks yet'}</p></div>`;
    return;
  }

  // Group into sections
  const groups = [];
  if (activeTaskFilter === 'all') {
    const overdue   = tasks.filter(t => isOverdue(t.due_date, t.status));
    const todayT    = tasks.filter(t => t.due_date === today && t.status !== 'Done');
    const upcoming  = tasks.filter(t => t.due_date > today && t.status !== 'Done');
    const done      = tasks.filter(t => t.status === 'Done');
    if (overdue.length)  groups.push({ label: 'Overdue',  cls: 'overdue', items: overdue });
    if (todayT.length)   groups.push({ label: 'Today',    cls: 'today',   items: todayT });
    if (upcoming.length) groups.push({ label: 'Upcoming', cls: '',        items: upcoming });
    if (done.length)     groups.push({ label: 'Done',     cls: '',        items: done });
  } else {
    groups.push({ label: activeTaskFilter === 'overdue' ? 'Overdue' : 'Today', cls: activeTaskFilter, items: tasks });
  }

  container.innerHTML = groups.map(group => `
    <div class="tasks-group">
      <div class="tasks-group-header">
        <span class="tasks-group-title ${group.cls}">${group.label}</span>
        <span class="tasks-group-count">${group.items.length}</span>
      </div>
      ${group.items.map(task => taskRowHTML(task)).join('')}
    </div>
  `).join('');

  // Bind checkboxes
  container.querySelectorAll('.task-checkbox').forEach(cb => {
    cb.addEventListener('click', () => {
      const id = cb.dataset.id;
      const task = DB.tasks.find(t => t.id === id);
      if (!task) return;
      task.status = task.status === 'Done' ? 'Pending' : 'Done';
      renderTasks();
      updateTasksCount();
      showToast(task.status === 'Done' ? 'Task marked done' : 'Task reopened');
    });
  });

  // Bind edit buttons
  container.querySelectorAll('.task-edit-btn').forEach(btn => {
    btn.addEventListener('click', () => openTaskModal(btn.dataset.id));
  });

  // Bind delete buttons
  container.querySelectorAll('.task-delete-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      DB.tasks = DB.tasks.filter(t => t.id !== btn.dataset.id);
      renderTasks();
      updateTasksCount();
      showToast('Task deleted');
    });
  });
}

function taskRowHTML(task) {
  const done    = task.status === 'Done';
  const overdue = isOverdue(task.due_date, task.status);
  const todayT  = isToday(task.due_date) && !done;
  const linked  = linkedRecordName(task);
  const dueLabel = taskDueLabel(task);

  let rowCls = 'task-row';
  if (done) rowCls += ' done';
  else if (overdue) rowCls += ' overdue';

  let dueCls = 'task-due';
  if (overdue) dueCls += ' overdue';
  else if (todayT) dueCls += ' today';

  return `
    <div class="${rowCls}" data-id="${task.id}">
      <div class="task-checkbox ${done ? 'checked' : ''}" data-id="${task.id}" title="${done ? 'Reopen' : 'Mark done'}"></div>
      <div class="task-body">
        <div class="task-title">${task.title}</div>
        <div class="task-meta">
          <span class="task-type-badge ${taskTypeBadgeClass(task.type)}">${task.type}</span>
          ${linked ? `<span class="task-linked">↳ ${linked}</span>` : ''}
        </div>
      </div>
      <span class="${dueCls}">${dueLabel}</span>
      <div class="task-actions">
        <button class="task-action-btn task-edit-btn" data-id="${task.id}" title="Edit">Edit</button>
        <button class="task-action-btn delete task-delete-btn" data-id="${task.id}" title="Delete">✕</button>
      </div>
    </div>
  `;
}

function updateTasksCount() {
  const pending = DB.tasks.filter(t => t.status !== 'Done').length;
  const el = document.getElementById('tasks-count');
  if (el) el.textContent = pending;
}

// ── Task filter buttons ──
document.querySelectorAll('.tasks-filter').forEach(btn => {
  btn.addEventListener('click', () => {
    activeTaskFilter = btn.dataset.filter;
    document.querySelectorAll('.tasks-filter').forEach(b => b.classList.toggle('active', b === btn));
    renderTasks();
  });
});

// ── Task modal ──
let editingTaskId = null;

function openTaskModal(taskId = null, preLinkedType = null, preLinkedId = null) {
  editingTaskId = taskId;
  const form = document.getElementById('task-form');
  form.reset();

  document.getElementById('task-modal-title').textContent = taskId ? 'Edit Task' : 'New Task';

  // Populate linked-type dropdown handler
  const linkedTypeEl = document.getElementById('task-linked-type');
  const linkedIdGroup = document.getElementById('task-linked-id-group');
  const linkedIdEl = document.getElementById('task-linked-id');

  linkedTypeEl.onchange = () => {
    const type = linkedTypeEl.value;
    linkedIdGroup.style.display = type ? 'flex' : 'none';
    if (type) {
      const records = {
        lead:     DB.leads.map(r => ({ id: r.id, name: r.name })),
        proposal: DB.proposals.map(r => ({ id: r.id, name: r.title })),
        client:   DB.clients.map(r => ({ id: r.id, name: r.name })),
        project:  DB.projects.map(r => ({ id: r.id, name: r.name })),
      }[type] || [];
      linkedIdEl.innerHTML = records.map(r => `<option value="${r.id}">${r.name}</option>`).join('');
    }
  };

  if (taskId) {
    const task = DB.tasks.find(t => t.id === taskId);
    if (task) {
      document.getElementById('task-title').value    = task.title;
      document.getElementById('task-type').value     = task.type;
      document.getElementById('task-due-date').value = task.due_date;
      document.getElementById('task-due-time').value = task.due_time || '';
      document.getElementById('task-notes').value    = task.notes || '';
      linkedTypeEl.value = task.linked_type || '';
      linkedTypeEl.onchange();
      if (task.linked_id) linkedIdEl.value = task.linked_id;
    }
  } else {
    // Default due date to today
    document.getElementById('task-due-date').value = new Date().toISOString().slice(0, 10);
    if (preLinkedType) {
      linkedTypeEl.value = preLinkedType;
      linkedTypeEl.onchange();
      if (preLinkedId) {
        // Wait for options to be populated
        linkedIdEl.value = preLinkedId;
      }
    } else {
      linkedTypeEl.value = '';
      linkedIdGroup.style.display = 'none';
    }
  }

  openModal('task-modal');
}

document.getElementById('new-task-btn').addEventListener('click', () => openTaskModal());

document.getElementById('task-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const title = document.getElementById('task-title').value.trim();
  const dueDate = document.getElementById('task-due-date').value;
  if (!title || !dueDate) { showToast('Please fill in title and due date', 'error'); return; }

  const taskTypeVal = document.getElementById('task-type').value;
  const task = {
    id:           editingTaskId || uid(),
    title,
    type:         taskTypeVal,
    task_type:    taskTypeVal,
    due_date:     dueDate,
    due_time:     document.getElementById('task-due-time').value,
    linked_type:  document.getElementById('task-linked-type').value,
    linked_id:    document.getElementById('task-linked-id').value,
    status:       editingTaskId ? (DB.tasks.find(t => t.id === editingTaskId)?.status || 'Pending') : 'Pending',
    notes:        document.getElementById('task-notes').value.trim(),
    created_at:   editingTaskId ? (DB.tasks.find(t => t.id === editingTaskId)?.created_at || new Date().toISOString()) : new Date().toISOString(),
  };

  if (editingTaskId) {
    DB.tasks = DB.tasks.map(t => t.id === editingTaskId ? task : t);
    showToast('Task updated');
  } else {
    DB.tasks.unshift(task);
    showToast('Task added');
  }

  closeModal('task-modal');
  renderTasks();
  updateTasksCount();
});

// ── FAB: New Task ──
const fabNewTask = document.getElementById('fab-new-task');
if (fabNewTask) {
  fabNewTask.addEventListener('click', () => {
    fabMenu.classList.remove('open');
    fabMain.classList.remove('open');
    navigateTo('tasks');
    openTaskModal();
  });
}

// ── Hook into renderAll ──
const _origRenderAll = renderAll;
renderAll = function() {
  _origRenderAll();
  renderTasks();
  updateTasksCount();
};

// Init tasks now if DB already loaded
if (DB.leads.length) {
  renderTasks();
  updateTasksCount();
}


// ══════════════════════════════════════════════════════
// PHASE 2 — RECORD-LINKED TASKS
// ══════════════════════════════════════════════════════

function taskCountChip(linkedType, linkedId) {
  const count = DB.tasks.filter(t => t.linked_type === linkedType && t.linked_id === linkedId && t.status !== 'Done').length;
  if (!count) return '';
  return `<span class="task-count-chip">${count} task${count > 1 ? 's' : ''}</span>`;
}

function linkedTaskRowHTML(task) {
  const overdue = isOverdue(task.due_date, task.status);
  const today   = isToday(task.due_date);
  const dueClass = overdue ? 'due-overdue' : today ? 'due-today' : '';
  return `
    <div class="linked-task-row ${task.status === 'Done' ? 'is-done' : ''}" data-id="${task.id}">
      <input type="checkbox" class="linked-task-check" data-id="${task.id}" ${task.status === 'Done' ? 'checked' : ''}>
      <div class="linked-task-body">
        <div class="linked-task-title">${task.title}</div>
        <div class="linked-task-meta">
          <span class="${taskTypeBadgeClass(task.type)}">${task.type}</span>
          ${task.due_date ? `<span class="linked-task-due ${dueClass}">${taskDueLabel(task)}</span>` : ''}
        </div>
      </div>
      <button class="linked-task-edit" data-id="${task.id}" title="Edit">✎</button>
    </div>`;
}

function renderLinkedTasks(linkedType, linkedId, listElId, addBtnId) {
  const listEl = document.getElementById(listElId);
  const addBtn = document.getElementById(addBtnId);
  if (!listEl) return;

  const tasks = DB.tasks.filter(t => t.linked_type === linkedType && t.linked_id === linkedId);
  if (!tasks.length) {
    listEl.innerHTML = '<div class="linked-tasks-empty">No tasks yet</div>';
  } else {
    listEl.innerHTML = tasks.map(linkedTaskRowHTML).join('');
  }

  // Checkbox toggle
  listEl.querySelectorAll('.linked-task-check').forEach(cb => {
    cb.addEventListener('change', async () => {
      const task = DB.tasks.find(t => t.id === cb.dataset.id);
      if (!task) return;
      task.status = cb.checked ? 'Done' : 'Pending';
      await persist('tasks', task);
      renderLinkedTasks(linkedType, linkedId, listElId, addBtnId);
      renderTasks();
      updateTasksCount();
    });
  });

  // Edit buttons
  listEl.querySelectorAll('.linked-task-edit').forEach(btn => {
    btn.addEventListener('click', () => openTaskModal(btn.dataset.id));
  });

  // Add task button
  if (addBtn) {
    // Remove old listener by replacing node
    const newBtn = addBtn.cloneNode(true);
    addBtn.parentNode.replaceChild(newBtn, addBtn);
    newBtn.addEventListener('click', () => {
      openTaskModal(null, linkedType, linkedId);
      // After modal closes, re-render — we hook via a one-time callback
      const origClose = window._taskModalCallback;
      window._taskModalCallback = () => {
        renderLinkedTasks(linkedType, linkedId, listElId, newBtn.id);
        if (origClose) origClose();
      };
    });
  }
}

// ── Lead drawer ─────────────────────────────────────────────────────────────

let activeLeadId = null;


function renderLeadProposals(leadId) {
  const el = document.getElementById('lead-proposals-list');
  if (!el) return;
  const proposals = DB.proposals.filter(p => p.lead_id === leadId);
  if (!proposals.length) {
    el.innerHTML = '<p style="color:var(--text-muted);font-size:0.875rem;padding:12px 0;">No proposals yet. Use → Proposal on the lead card to create one.</p>';
    return;
  }
  el.innerHTML = proposals.map(p => {
    const statusColour = p.status === 'Confirmed' ? '#22c55e' : p.status === 'Sent' ? '#f59e0b' : 'var(--text-muted)';
    const linkedProject = DB.projects.find(pr => pr.proposal_id === p.id);
    return `<div class="lead-proposal-row" onclick="navigateTo('proposals'); setTimeout(() => editProposal('${p.id}'), 100);">
      <div style="display:flex;align-items:center;gap:8px;flex:1;min-width:0;">
        <span style="font-size:0.85rem;font-weight:600;truncate;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${p.title}</span>
        <span style="font-size:0.75rem;color:${statusColour};flex-shrink:0;">${p.status || 'Draft'}</span>
      </div>
      ${linkedProject ? `<span style="font-size:0.75rem;color:var(--ub-purple);flex-shrink:0;" onclick="event.stopPropagation();openProjectDrawer('${linkedProject.id}')">→ ${linkedProject.name}</span>` : ''}
    </div>`;
  }).join('');
}
window.openLeadDrawer = function(id) {
  activeLeadId = id;
  const lead = DB.leads.find(l => l.id === id);
  if (!lead) return;

  document.getElementById('lead-drawer-name').textContent = lead.name;
  const probVal = lead.probability ?? null;
  const probPill = probVal != null
    ? `<span style="background:${probColor(probVal)};color:${probVal >= 50 ? '#fff' : '#4c1d95'};border-radius:999px;padding:2px 8px;font-size:0.75rem;font-weight:600;margin-left:4px;">${probVal}% likely</span>`
    : '';
  document.getElementById('lead-drawer-meta').innerHTML =
    `${typeBadge(lead.type)} ${probPill} <span style="color:var(--text-muted)">${lead.venue || ''}</span>`;

  // Notes tab
  const notesEl = document.getElementById('lead-drawer-notes');
  notesEl.textContent = lead.notes || '';
  notesEl.style.color = lead.notes ? '' : 'var(--text-muted)';

  // Tasks tab
  renderLinkedTasks('lead', id, 'lead-tasks-list', 'lead-add-task-btn');

  // Proposals tab
  renderLeadProposals(id);

  // Switch to notes tab by default
  switchLeadDrawerTab('lead-notes');

  document.getElementById('lead-drawer').classList.remove('hidden');
};

function switchLeadDrawerTab(tab) {
  document.querySelectorAll('#lead-drawer .drawer-tab').forEach(t =>
    t.classList.toggle('active', t.dataset.tab === tab));
  document.querySelectorAll('#lead-drawer .drawer-tab-panel').forEach(p =>
    p.classList.toggle('active', p.id === `tab-${tab}`));
}

document.querySelectorAll('#lead-drawer .drawer-tab').forEach(tab => {
  tab.addEventListener('click', () => switchLeadDrawerTab(tab.dataset.tab));
});

document.getElementById('lead-drawer-close-btn').addEventListener('click', () => {
  document.getElementById('lead-drawer').classList.add('hidden');
  activeLeadId = null;
});

document.getElementById('lead-drawer').addEventListener('click', (e) => {
  if (e.target === document.getElementById('lead-drawer')) {
    document.getElementById('lead-drawer').classList.add('hidden');
    activeLeadId = null;
  }
});

document.getElementById('lead-drawer-edit-btn').addEventListener('click', () => {
  if (activeLeadId) editLead(activeLeadId);
});

// ── Task modal callback hook ─────────────────────────────────────────────────
// Re-render linked tasks after task save
// Patch task form submit to fire callback
const taskForm = document.getElementById('task-form');
const _origTaskSubmit = taskForm.onsubmit;
taskForm.addEventListener('submit', () => {
  setTimeout(() => {
    if (window._taskModalCallback) {
      window._taskModalCallback();
    }
    // Re-render linked tasks in open drawers/modals
    if (activeLeadId) renderLinkedTasks('lead', activeLeadId, 'lead-tasks-list', 'lead-add-task-btn');
    if (activeProjectId) renderLinkedTasks('project', activeProjectId, 'project-tasks-list', 'project-add-task-btn');
  }, 50);
});


// ══════════════════════════════════════════════════════
// PHASE 3 — CALENDAR VIEW
// ══════════════════════════════════════════════════════

let activeTasksView = 'list'; // 'list' | 'calendar'
let calYear  = new Date().getFullYear();
let calMonth = new Date().getMonth(); // 0-indexed
let calSelectedDate = null;

// ── View toggle ──────────────────────────────────────
document.querySelectorAll('.tasks-view-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    activeTasksView = btn.dataset.view;
    document.querySelectorAll('.tasks-view-btn').forEach(b =>
      b.classList.toggle('active', b === btn));

    const listEl     = document.getElementById('tasks-list');
    const calEl      = document.getElementById('tasks-calendar');
    const filterGrp  = document.getElementById('tasks-filter-group');

    if (activeTasksView === 'calendar') {
      listEl.classList.add('hidden');
      calEl.classList.remove('hidden');
      filterGrp.style.visibility = 'hidden';
      renderCalendar();
    } else {
      listEl.classList.remove('hidden');
      calEl.classList.add('hidden');
      filterGrp.style.visibility = '';
      renderTasks();
    }
  });
});

// ── Month navigation ─────────────────────────────────
document.getElementById('cal-prev').addEventListener('click', () => {
  calMonth--;
  if (calMonth < 0) { calMonth = 11; calYear--; }
  calSelectedDate = null;
  document.getElementById('cal-day-panel').classList.add('hidden');
  renderCalendar();
});

document.getElementById('cal-next').addEventListener('click', () => {
  calMonth++;
  if (calMonth > 11) { calMonth = 0; calYear++; }
  calSelectedDate = null;
  document.getElementById('cal-day-panel').classList.add('hidden');
  renderCalendar();
});

document.getElementById('cal-day-panel-close').addEventListener('click', () => {
  calSelectedDate = null;
  document.getElementById('cal-day-panel').classList.add('hidden');
  document.querySelectorAll('.cal-day.selected').forEach(d => d.classList.remove('selected'));
});

document.getElementById('cal-add-task-btn').addEventListener('click', () => {
  if (!calSelectedDate) return;
  openTaskModal(null);
  // Pre-fill the date after modal opens
  setTimeout(() => {
    document.getElementById('task-due-date').value = calSelectedDate;
  }, 50);
});

// ── Core render ──────────────────────────────────────
function renderCalendar() {
  const MONTHS = ['January','February','March','April','May','June',
                  'July','August','September','October','November','December'];
  document.getElementById('cal-month-label').textContent = `${MONTHS[calMonth]} ${calYear}`;

  const today = new Date().toISOString().slice(0, 10);
  const grid  = document.getElementById('cal-grid');

  // First day of month (Mon=0 offset)
  const firstDay = new Date(calYear, calMonth, 1);
  const lastDay  = new Date(calYear, calMonth + 1, 0);
  // Monday-first offset (0=Mon ... 6=Sun)
  let startOffset = firstDay.getDay() - 1;
  if (startOffset < 0) startOffset = 6;

  // Build index: dateStr -> tasks[]
  const tasksByDate = {};
  DB.tasks.forEach(t => {
    if (!t.due_date) return;
    if (!tasksByDate[t.due_date]) tasksByDate[t.due_date] = [];
    tasksByDate[t.due_date].push(t);
  });

  let cells = '';

  // Leading empty cells
  for (let i = 0; i < startOffset; i++) {
    cells += `<div class="cal-day cal-day--empty"></div>`;
  }

  // Day cells
  for (let d = 1; d <= lastDay.getDate(); d++) {
    const mm     = String(calMonth + 1).padStart(2, '0');
    const dd     = String(d).padStart(2, '0');
    const dateStr = `${calYear}-${mm}-${dd}`;
    const dayTasks = tasksByDate[dateStr] || [];
    const isToday  = dateStr === today;
    const isSelected = dateStr === calSelectedDate;

    const pending  = dayTasks.filter(t => t.status !== 'Done');
    const done     = dayTasks.filter(t => t.status === 'Done');
    const overdue  = pending.filter(t => isOverdue(t.due_date, t.status));

    let dayCls = 'cal-day';
    if (isToday)    dayCls += ' cal-day--today';
    if (isSelected) dayCls += ' selected';
    if (overdue.length && !isToday) dayCls += ' cal-day--overdue';

    // Up to 3 dots
    const dots = pending.slice(0, 3).map(t => {
      const dotCls = isOverdue(t.due_date, t.status) ? 'cal-dot cal-dot--overdue'
                   : isToday ? 'cal-dot cal-dot--today'
                   : `cal-dot cal-dot--${t.type.toLowerCase().replace(/[^a-z]/g,'-')}`;
      return `<span class="${dotCls}"></span>`;
    }).join('');
    const overflow = pending.length > 3
      ? `<span class="cal-overflow">+${pending.length - 3}</span>` : '';

    cells += `
      <div class="${dayCls}" data-date="${dateStr}">
        <span class="cal-day-num">${d}</span>
        <div class="cal-dots">${dots}${overflow}</div>
      </div>`;
  }

  grid.innerHTML = cells;

  // Click handler on day cells
  grid.querySelectorAll('.cal-day:not(.cal-day--empty)').forEach(cell => {
    cell.addEventListener('click', () => {
      const date = cell.dataset.date;
      grid.querySelectorAll('.cal-day.selected').forEach(d => d.classList.remove('selected'));

      if (calSelectedDate === date) {
        // Toggle off
        calSelectedDate = null;
        document.getElementById('cal-day-panel').classList.add('hidden');
      } else {
        calSelectedDate = date;
        cell.classList.add('selected');
        renderCalDayPanel(date);
        document.getElementById('cal-day-panel').classList.remove('hidden');
      }
    });
  });
}

function renderCalDayPanel(dateStr) {
  const [y, m, d] = dateStr.split('-');
  const label = new Date(+y, +m - 1, +d).toLocaleDateString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long'
  });
  document.getElementById('cal-day-panel-title').textContent = label;

  const tasks = DB.tasks.filter(t => t.due_date === dateStr);
  const el = document.getElementById('cal-day-tasks');

  if (!tasks.length) {
    el.innerHTML = '<div class="cal-day-empty">No tasks</div>';
    return;
  }

  el.innerHTML = tasks.map(task => {
    const done = task.status === 'Done';
    const linked = linkedRecordName(task);
    return `
      <div class="cal-task-row ${done ? 'is-done' : ''}" data-id="${task.id}">
        <input type="checkbox" class="cal-task-check" data-id="${task.id}" ${done ? 'checked' : ''}>
        <div class="cal-task-body">
          <div class="cal-task-title">${task.title}</div>
          <div class="cal-task-meta">
            <span class="${taskTypeBadgeClass(task.type)}">${task.type}</span>
            ${task.due_time ? `<span class="cal-task-time">${task.due_time}</span>` : ''}
            ${linked ? `<span class="linked-task-linked">↳ ${linked}</span>` : ''}
          </div>
        </div>
        <button class="linked-task-edit cal-task-edit" data-id="${task.id}" title="Edit">✎</button>
      </div>`;
  }).join('');

  el.querySelectorAll('.cal-task-check').forEach(cb => {
    cb.addEventListener('change', async () => {
      const task = DB.tasks.find(t => t.id === cb.dataset.id);
      if (!task) return;
      task.status = cb.checked ? 'Done' : 'Pending';
      await persist('tasks', task);
      renderCalDayPanel(dateStr);
      renderCalendar();
      updateTasksCount();
    });
  });

  el.querySelectorAll('.cal-task-edit').forEach(btn => {
    btn.addEventListener('click', () => openTaskModal(btn.dataset.id));
  });
}

// Re-render calendar when tasks change (if calendar is active)
const _origRenderTasksForCal = renderTasks;
function renderTasksAndCal() {
  _origRenderTasksForCal();
  if (activeTasksView === 'calendar') {
    renderCalendar();
    if (calSelectedDate) renderCalDayPanel(calSelectedDate);
  }
}


// ══════════════════════════════════════════════════════
// EASTER EGG — Spin the Wheel
// ══════════════════════════════════════════════════════
const EGG_CONCEPTS = [
  'Late-night jazz festival',
  'Immersive theatre season',
  'Rooftop comedy club',
  'Underground drag cabaret',
  'Multi-day folk festival',
  'Street food & live music market',
  'Classic film & live score event',
  'Midnight circus spectacular',
  'Open-air opera',
  'Spoken word & poetry slam',
  'Electronic music weekender',
  'Site-specific dance festival',
  'International puppetry festival',
  'Comedy & craft beer festival',
  'One-night immersive rave',
  'Family circus festival',
  'Outdoor Shakespeare season',
  'Dark tourism theatre trail',
  'Improv & sketch comedy marathon',
  'Night-time botanical garden experience',
  'Experimental noise & art festival',
  'Burlesque & variety show',
  'Floating stage river festival',
  'Secret supper club with live performance',
  'Winter light & fire festival',
];

const EGG_PLACES = [
  'in Reykjavik', 'on a rooftop in Lisbon', 'in a Glasgow car park',
  'in a Belfast shipyard', 'under the arches in Manchester',
  'on a ferry in Stockholm', 'in a decommissioned power station in Berlin',
  'in a vineyard in the Douro Valley', 'on a beach in Thessaloniki',
  'in a converted warehouse in Rotterdam', 'in a castle in Kraków',
  'in the middle of a cornfield in Iowa', 'on the roof of a multi-storey in Bristol',
  'in a quarry in Wales', 'in a brutalist car park in Peckham',
  'in a botanical garden in Singapore', 'on a barge in Amsterdam',
  'in a desert canyon in New Mexico', 'in an abandoned factory in Detroit',
  'on a Croatian island', 'in a forest in Scandinavia',
  'in a salt flat in Bolivia', 'in a cathedral crypt in Vienna',
  'on a rooftop in Seoul', 'in a lido in South London',
  'in a lighthouse on the Scottish coast',
];

function spinWheel() {
  const concept = EGG_CONCEPTS[Math.floor(Math.random() * EGG_CONCEPTS.length)];
  const place   = EGG_PLACES[Math.floor(Math.random() * EGG_PLACES.length)];

  const conceptEl = document.getElementById('egg-concept');
  const whereEl   = document.getElementById('egg-where');

  // quick flash animation
  conceptEl.classList.remove('spinning');
  whereEl.classList.remove('spinning');
  void conceptEl.offsetWidth; // reflow
  conceptEl.classList.add('spinning');
  whereEl.classList.add('spinning');

  conceptEl.textContent = concept;
  whereEl.textContent   = place;
}

function openEgg() {
  const overlay = document.getElementById('egg-overlay');
  if (!overlay) { console.warn('egg-overlay not found'); return; }
  spinWheel();
  overlay.classList.remove('hidden');
}

function closeEgg() {
  document.getElementById('egg-overlay').classList.add('hidden');
}

const cowBtn = document.getElementById('cowhead-btn');
if (cowBtn) cowBtn.addEventListener('click', openEgg);

// Also close on Escape
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeEgg();
});

// ══════════════════════════════════════════════════════
// MOBILE TOP BAR + GROUPED TAB BAR WITH TRAYS
// ══════════════════════════════════════════════════════
const SECTION_TITLES = {
    dashboard: 'Dashboard',
  ideas: 'Ideas Park', leads: 'Leads', proposals: 'Proposals',
  clients: 'Partners', venues: 'Venues', projects: 'Projects', tasks: 'Tasks',
};
const DEVELOP_SECTIONS = ['ideas', 'leads', 'proposals'];
const MANAGE_SECTIONS  = ['clients', 'venues', 'projects', 'tasks'];

function updateMobileTopBar(section) {
  const titleEl = document.getElementById('mobile-top-title');
  if (titleEl) titleEl.textContent = SECTION_TITLES[section] || section;

  // Highlight active group button
  const devBtn = document.getElementById('tab-develop-btn');
  const mngBtn = document.getElementById('tab-manage-btn');
  if (devBtn) devBtn.classList.toggle('active', DEVELOP_SECTIONS.includes(section));
  if (mngBtn) mngBtn.classList.toggle('active', MANAGE_SECTIONS.includes(section));
}

function closeAllTrays() {
  ['tray-develop', 'tray-manage', 'tray-quick-add'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });
  const addBtn = document.getElementById('tab-quick-add-btn');
  if (addBtn) addBtn.classList.remove('open');
  const backdrop = document.getElementById('tray-backdrop');
  if (backdrop) backdrop.classList.remove('active');
}

function openTray(trayId) {
  closeAllTrays();
  const tray = document.getElementById(trayId);
  if (tray) {
    tray.classList.remove('hidden');
    const backdrop = document.getElementById('tray-backdrop');
    if (backdrop) backdrop.classList.add('active');
  }
}

// Tray backdrop closes all trays
const trayBackdrop = document.getElementById('tray-backdrop');
if (trayBackdrop) trayBackdrop.addEventListener('click', closeAllTrays);

// Develop button
const devBtn = document.getElementById('tab-develop-btn');
if (devBtn) devBtn.addEventListener('click', () => {
  const tray = document.getElementById('tray-develop');
  if (tray && !tray.classList.contains('hidden')) { closeAllTrays(); return; }
  openTray('tray-develop');
});

// Manage button
const mngBtn = document.getElementById('tab-manage-btn');
if (mngBtn) mngBtn.addEventListener('click', () => {
  const tray = document.getElementById('tray-manage');
  if (tray && !tray.classList.contains('hidden')) { closeAllTrays(); return; }
  openTray('tray-manage');
});

// Quick Add button
const qaBtn = document.getElementById('tab-quick-add-btn');
if (qaBtn) qaBtn.addEventListener('click', () => {
  const tray = document.getElementById('tray-quick-add');
  if (tray && !tray.classList.contains('hidden')) { closeAllTrays(); return; }
  openTray('tray-quick-add');
  qaBtn.classList.add('open');
});

// Tray navigation items
document.querySelectorAll('.tray-item[data-section]').forEach(item => {
  item.addEventListener('click', (e) => {
    e.preventDefault();
    navigateTo(item.dataset.section);
    closeAllTrays();
  });
});

// Quick Add tray actions
const QA_MAP = {
  'qa-idea':     () => document.getElementById('new-idea-btn')?.click(),
  'qa-lead':     () => document.getElementById('new-lead-btn')?.click(),
  'qa-proposal': () => document.getElementById('new-proposal-btn')?.click(),
  'qa-task':     () => document.getElementById('new-task-btn')?.click(),
};
Object.entries(QA_MAP).forEach(([id, fn]) => {
  const el = document.getElementById(id);
  if (el) el.addEventListener('click', (e) => {
    e.preventDefault();
    closeAllTrays();
    fn();
  });
});

// Hook into navigateTo to update top bar title
const _origNavigateTo = navigateTo;
// patch: extend navigateTo to also update top bar
const _navigateToPatched = (section) => {
  _origNavigateTo(section);
  updateMobileTopBar(section);
  try { localStorage.setItem('ub-last-section', section); } catch {}
};
// override global
window.navigateTo = _navigateToPatched;
// update on first load
updateMobileTopBar(activeSection);

// Cowhead in mobile top bar → Easter egg
const cowMobileBtn = document.getElementById('cowhead-mobile-btn');
if (cowMobileBtn) cowMobileBtn.addEventListener('click', openEgg);


// ══════════════════════════════════════════════════════
// VENUES
// ══════════════════════════════════════════════════════
function escHtml(v) {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderVenues() {
  const grid = document.getElementById('venues-grid');
  if (!grid) return;
  const q  = (document.getElementById('venues-search')?.value || '').toLowerCase();
  const st = document.getElementById('venues-status-filter')?.value || '';

  const list = DB.venues.filter(v =>
    (!st || v.status === st) &&
    (!q || [v.name, v.city, v.country, v.kind, v.notes, (v.suits || []).join(' ')].join(' ').toLowerCase().includes(q))
  );

  if (!list.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;padding:3rem;"><div class="empty-state-icon">📍</div><p>${DB.venues.length ? 'No venues match your search' : 'No venues yet — add the sites you could bring events to.'}</p></div>`;
    return;
  }

  grid.innerHTML = list.map(v => {
    const status = v.status || 'Prospect';
    const place  = [v.city, v.country].filter(Boolean).join(', ');
    const site   = safeUrl(v.website);
    const contact = [v.contact, v.email, v.phone].filter(Boolean).map(escHtml).join(' · ');
    return `
      <div class="venue-card" data-id="${escAttr(v.id)}">
        <div class="venue-card-top">
          <span class="venue-status venue-status--${escAttr(status.toLowerCase())}">${escHtml(status)}</span>
          <span class="venue-card-meta">${escHtml(v.kind || '')}</span>
        </div>
        <div class="venue-card-name" data-act="edit" data-id="${escAttr(v.id)}">${escHtml(v.name)}</div>
        <div class="venue-card-meta">${place ? '📍 ' + escHtml(place) : ''}${v.capacity ? ` · Capacity ${Number(v.capacity).toLocaleString('en-GB')}` : ''}</div>
        ${(v.suits || []).length ? `<div class="venue-chips">${v.suits.map(t => `<span class="venue-chip">${escHtml(t)}</span>`).join('')}</div>` : ''}
        ${contact ? `<div class="venue-card-meta">${contact}</div>` : ''}
        ${v.notes ? `<div class="venue-card-notes">${escHtml(v.notes)}</div>` : ''}
        ${site ? `<a class="venue-card-link" href="${escAttr(site)}" target="_blank" rel="noopener noreferrer">Website ↗</a>` : ''}
        <div class="venue-card-actions">
          <button class="btn btn-outline btn-sm" data-act="edit" data-id="${escAttr(v.id)}">Edit</button>
          <button class="btn btn-ghost btn-sm" data-act="delete" data-id="${escAttr(v.id)}">Delete</button>
        </div>
      </div>`;
  }).join('');

  grid.onclick = (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    if (el.dataset.act === 'edit')   openVenueEditor(el.dataset.id);
    if (el.dataset.act === 'delete') deleteVenue(el.dataset.id);
  };
}

function openVenueEditor(id) {
  const form = document.getElementById('venue-form');
  const v = id ? DB.venues.find(x => x.id === id) : null;
  form.reset();
  document.getElementById('venue-id').value       = v ? v.id : '';
  document.getElementById('venue-name').value     = v?.name || '';
  document.getElementById('venue-status').value   = v?.status || 'Prospect';
  document.getElementById('venue-city').value     = v?.city || '';
  document.getElementById('venue-country').value  = v ? (v.country || '') : 'UK';
  document.getElementById('venue-kind').value     = v?.kind || '';
  document.getElementById('venue-capacity').value = v?.capacity ?? '';
  document.getElementById('venue-contact').value  = v?.contact || '';
  document.getElementById('venue-email').value    = v?.email || '';
  document.getElementById('venue-phone').value    = v?.phone || '';
  document.getElementById('venue-website').value  = v?.website || '';
  document.getElementById('venue-notes').value    = v?.notes || '';
  const suits = v?.suits || [];
  document.querySelectorAll('#venue-suits input[type="checkbox"]').forEach(cb => { cb.checked = suits.includes(cb.value); });
  document.getElementById('venue-modal-title').textContent = v ? 'Edit Venue' : 'New Venue';
  openModal('venue-modal');
}

async function deleteVenue(id) {
  const v = DB.venues.find(x => x.id === id);
  if (!v || !confirm(`Delete "${v.name}"?`)) return;
  DB.venues = DB.venues.filter(x => x.id !== id);
  await remove('venues', id);
  renderVenues();
  updateBadgeCounts();
  showToast('Venue deleted');
}

document.getElementById('new-venue-btn')?.addEventListener('click', () => openVenueEditor(null));
document.getElementById('venues-search')?.addEventListener('input', () => renderVenues());
document.getElementById('venues-status-filter')?.addEventListener('change', () => renderVenues());

document.getElementById('venue-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = document.getElementById('venue-name').value.trim();
  if (!name) { showToast('Please add a venue name', 'error'); return; }
  const id   = document.getElementById('venue-id').value || uid();
  const prev = DB.venues.find(v => v.id === id);
  let website = document.getElementById('venue-website').value.trim();
  if (website && !/^[a-z][a-z0-9+.-]*:/i.test(website)) website = 'https://' + website;

  const record = {
    id,
    name,
    status:   document.getElementById('venue-status').value,
    city:     document.getElementById('venue-city').value.trim(),
    country:  document.getElementById('venue-country').value.trim(),
    kind:     document.getElementById('venue-kind').value,
    capacity: parseInt(document.getElementById('venue-capacity').value, 10) || null,
    suits:    [...document.querySelectorAll('#venue-suits input:checked')].map(cb => cb.value),
    contact:  document.getElementById('venue-contact').value.trim(),
    email:    document.getElementById('venue-email').value.trim(),
    phone:    document.getElementById('venue-phone').value.trim(),
    website:  safeUrl(website) || '',
    notes:    document.getElementById('venue-notes').value.trim(),
    created_at: prev?.created_at || new Date().toISOString(),
  };

  const idx = DB.venues.findIndex(v => v.id === id);
  if (idx >= 0) DB.venues[idx] = record; else DB.venues.push(record);
  DB.venues.sort((a, b) => a.name.localeCompare(b.name));

  await persist('venues', record);
  closeModal('venue-modal');
  renderVenues();
  updateBadgeCounts();
  showToast(idx >= 0 ? 'Venue updated' : 'Venue added');
});

// ── Matching: ideas / leads  →  venues + partners ──────
function matchVenues(kind, id) {
  const src = (kind === 'idea' ? DB.ideas : DB.leads).find(x => x.id === id);
  if (!src) return;

  const hay = [src.name, src.venue, src.notes].join(' ').toLowerCase();
  const mentions = (txt) => { const t = (txt || '').trim().toLowerCase(); return t.length >= 3 && hay.includes(t); };

  // Venues: must fit on type, place or name; relationship status only adds weight
  const venueRows = DB.venues.map(v => {
    let fit = 0, bonus = 0; const why = [];
    if ((v.suits || []).includes(src.type)) { fit += 50; why.push('Suits ' + src.type); }
    if (mentions(v.city))         { fit += 35; why.push('In ' + v.city); }
    else if (mentions(v.country)) { fit += 10; why.push(v.country); }
    if (mentions(v.name))         { fit += 40; why.push('Named in your notes'); }
    if (v.status === 'Inbound')      { bonus += 15; why.push('Wants events brought to them'); }
    else if (v.status === 'Active')  { bonus += 8;  why.push('Active relationship'); }
    else if (v.status === 'Dormant' || v.status === 'Past') { bonus -= 10; }
    return { v, fit, score: fit + bonus, why };
  }).filter(r => r.fit > 0).sort((a, b) => b.score - a.score).slice(0, 10);

  // Partners: same place first, then useful types
  const partnerRows = DB.clients.map(c => {
    let score = 0; const why = [];
    if (mentions(c.city)) { score += 40; why.push('In ' + c.city); }
    if (c.type === 'Venue')            { score += 10; why.push('Venue partner'); }
    else if (c.type === 'Co-producer') { score += 10; why.push('Could co-produce'); }
    else if (c.type === 'Promoter')    { score += 10; why.push('Could promote'); }
    else if (c.type === 'Funder')      { score += 10; why.push('Possible funder'); }
    else if (c.type === 'Festival' && src.type === 'Festival') { score += 20; why.push('Festival partner'); }
    return { c, score, why };
  }).filter(r => r.score > 0).sort((a, b) => b.score - a.score).slice(0, 6);

  const chips = (arr) => arr.length ? `<div class="venue-chips">${arr.map(w => `<span class="venue-chip">${escHtml(w)}</span>`).join('')}</div>` : '';

  const venueHTML = !DB.venues.length
    ? `<div class="match-empty">No venues saved yet. Add some in Venues and tick which project types they suit.</div>`
    : venueRows.length
      ? venueRows.map(({ v, why }) => `
        <div class="match-row">
          <div class="match-row-main">
            <div class="match-row-name">${escHtml(v.name)}</div>
            <div class="match-row-sub">${escHtml([v.city, v.country].filter(Boolean).join(', '))}${v.kind ? ' · ' + escHtml(v.kind) : ''}${v.capacity ? ' · Capacity ' + Number(v.capacity).toLocaleString('en-GB') : ''}</div>
            ${chips(why)}
          </div>
          <button class="btn btn-outline btn-sm" data-open-venue="${escAttr(v.id)}">Open</button>
        </div>`).join('')
      : `<div class="match-empty">No saved venues fit yet. Tick the project types each venue suits, and mention a city in the idea to match by place.</div>`;

  const partnerHTML = partnerRows.length
    ? partnerRows.map(({ c, why }) => `
        <div class="match-row">
          <div class="match-row-main">
            <div class="match-row-name">${escHtml(c.name)}</div>
            <div class="match-row-sub">${escHtml([c.type, c.city].filter(Boolean).join(' · '))}</div>
            ${chips(why)}
          </div>
          <button class="btn btn-outline btn-sm" data-open-partner="${escAttr(c.id)}">Open</button>
        </div>`).join('')
    : `<div class="match-empty">No partners to suggest yet.</div>`;

  document.getElementById('match-modal-title').textContent = 'Matches for ' + src.name;
  const body = document.getElementById('match-body');
  body.innerHTML = `
    <p class="match-intro">${escHtml(src.type || 'Project')}${src.venue ? ' · ' + escHtml(src.venue) : ''}. Ranked by project type, place and relationship. Mention a city in the location or notes to improve the matches.</p>
    <div class="match-heading">Venues</div>${venueHTML}
    <div class="match-heading">Partners</div>${partnerHTML}`;

  body.onclick = (e) => {
    const vb = e.target.closest('[data-open-venue]');
    const pb = e.target.closest('[data-open-partner]');
    if (vb) { closeModal('match-modal'); navigateTo('venues'); openVenueEditor(vb.dataset.openVenue); }
    if (pb) { closeModal('match-modal'); navigateTo('clients'); }
  };
  openModal('match-modal');
}
window.matchVenues = matchVenues;
