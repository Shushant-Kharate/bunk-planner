/* UI for Bunk Planner. All attendance math lives in calc.js (window.BunkCalc). */
(function () {
  'use strict';

  const C = window.BunkCalc;
  const STORAGE_KEY = 'bunk-planner:v1';
  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first in the timetable
  const DEFAULT_HORIZON_DAYS = 28;
  const MAX_SLOTS_PER_DAY = 6;

  // ---------- State and storage ----------

  function defaultState() {
    return {
      version: 1,
      target: 75,
      rule: 'always', // 'always': never dip below target; 'end': only the final % matters
      countedThrough: '', // last date whose lectures are already in the counts (yyyy-mm-dd)
      semesterEnd: '',
      holidays: [],
      subjects: [],
      planned: [], // lecture keys the user plans to skip (what-if)
    };
  }

  function validTarget(n) {
    return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100;
  }

  function toCount(v) {
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 && n <= 100000 ? n : null;
  }

  function newId() {
    return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function sanitizeSubject(x) {
    if (!x || typeof x !== 'object') return null;
    const name = String(x.name || '').trim().slice(0, 40);
    let attended = toCount(x.attended);
    const total = toCount(x.total);
    if (!name || attended === null || total === null) return null;
    if (attended > total) attended = total;
    const slots = [0, 0, 0, 0, 0, 0, 0].map((_, i) => {
      const n = Array.isArray(x.slots) ? toCount(x.slots[i]) : 0;
      return n === null ? 0 : Math.min(n, MAX_SLOTS_PER_DAY);
    });
    return {
      id: typeof x.id === 'string' && x.id ? x.id.slice(0, 40) : newId(),
      name,
      attended,
      total,
      target: validTarget(x.target) ? x.target : null,
      slots,
    };
  }

  function sanitize(s) {
    const out = defaultState();
    if (!s || typeof s !== 'object') return out;
    if (validTarget(s.target)) out.target = s.target;
    if (s.rule === 'end' || s.rule === 'always') out.rule = s.rule;
    out.countedThrough = C.normalizeCountedThrough(s);
    out.semesterEnd = C.isISODate(s.semesterEnd) ? s.semesterEnd : '';
    out.holidays = Array.isArray(s.holidays) ? s.holidays.filter(C.isISODate) : [];
    out.subjects = Array.isArray(s.subjects) ? s.subjects.map(sanitizeSubject).filter(Boolean) : [];
    const seen = new Set();
    out.subjects.forEach((sub) => {
      if (seen.has(sub.id)) sub.id = newId();
      seen.add(sub.id);
    });
    out.planned = Array.isArray(s.planned) ? s.planned.filter((k) => typeof k === 'string') : [];
    return out;
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? sanitize(JSON.parse(raw)) : defaultState();
    } catch (e) {
      return defaultState();
    }
  }

  let state = load();
  let undoSnapshot = null;
  let activeTab = 'subjects';
  let editingId = null;
  // "Away from ... to ..." card: the typed dates, and the last message with the
  // state it was computed from, so it is dropped once anything changes.
  const away = { from: '', to: '', msg: null };

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      toast('Could not save. Storage may be full or disabled in private mode.');
    }
  }

  function commit(withUndo, focusHint) {
    save();
    render(focusHint);
    if (withUndo) toast(withUndo, true);
  }

  function snapshot() {
    undoSnapshot = JSON.stringify(state);
  }

  // ---------- Helpers ----------

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  function todayISO() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function fmtPct(p) {
    if (p === null || p === undefined) return '--';
    const r = Math.round(p * 10) / 10;
    return (Number.isInteger(r) ? String(r) : r.toFixed(1)) + '%';
  }

  function fmtDate(iso, withWeekday) {
    const [y, m, d] = iso.split('-').map(Number);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const base = d + ' ' + months[m - 1];
    const label = withWeekday === false ? base : DAY_NAMES[C.weekdayOf(iso)] + ' ' + base;
    return y === Number(todayISO().slice(0, 4)) ? label : label + ' ' + y;
  }

  function relDay(iso) {
    const today = todayISO();
    if (iso === today) return 'today';
    if (iso === C.addDays(today, 1)) return 'tomorrow';
    const diff = Math.round((Date.parse(iso) - Date.parse(today)) / 86400000);
    if (diff > 1 && diff < 7) return DAY_NAMES[C.weekdayOf(iso)];
    if (diff >= 7 && diff < 14) return 'next ' + DAY_NAMES[C.weekdayOf(iso)];
    return fmtDate(iso);
  }

  function plural(n, word) {
    return n + ' ' + word + (n === 1 ? '' : 's');
  }

  function targetOf(s) {
    return s.target === null ? state.target : s.target;
  }

  function cardSelector(id) {
    const safe = window.CSS && CSS.escape ? CSS.escape(id) : String(id).replace(/["\\]/g, '\\$&');
    return '.card[data-id="' + safe + '"]';
  }

  function subjectById(id) {
    return state.subjects.find((s) => s.id === id);
  }

  function endHasPassed() {
    return !!state.semesterEnd && state.semesterEnd < todayISO();
  }

  function todayIsCounted() {
    return C.planStartDate(todayISO(), state.countedThrough) !== todayISO();
  }

  function hasTimetable() {
    return state.subjects.some((s) => s.slots.some((n) => n > 0));
  }

  let toastTimer = null;
  function toast(msg, offerUndo) {
    const el = document.getElementById('toast');
    el.innerHTML = '<span>' + esc(msg) + '</span>' +
      (offerUndo && undoSnapshot ? '<button type="button" data-action="undo">Undo</button>' : '');
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 5000);
  }

  // Screen reader announcement through a live region outside the panels, because
  // a region that is itself rebuilt by render() is not announced reliably.
  let announceTimer = null;
  function announce(msg) {
    const el = document.getElementById('announce');
    clearTimeout(announceTimer);
    el.textContent = '';
    // The delay makes a repeat of the same message count as a change.
    if (msg) announceTimer = setTimeout(() => { el.textContent = msg; }, 100);
  }

  // ---------- Plan computation (shared by Subjects and Plan tabs) ----------

  function computePlan() {
    const from = C.planStartDate(todayISO(), state.countedThrough);
    const hasEnd = !!state.semesterEnd && state.semesterEnd >= from;
    const pastEnd = !!state.semesterEnd && !hasEnd;
    const to = hasEnd ? state.semesterEnd : C.addDays(from, DEFAULT_HORIZON_DAYS - 1);
    const lectures = C.upcomingLectures(state.subjects, from, to, state.holidays, 400);

    // Forget planned skips that are in the past or no longer in the timetable.
    const validKeys = new Set(lectures.map((l) => l.key));
    const before = state.planned.length;
    state.planned = state.planned.filter((k) => validKeys.has(k));
    if (state.planned.length !== before) save();
    const planned = new Set(state.planned);

    const bySubject = new Map(state.subjects.map((s) => [s.id, []]));
    lectures.forEach((l) => bySubject.get(l.subjectId).push(l));

    const safety = new Map();
    const reports = new Map();
    state.subjects.forEach((s) => {
      const list = bySubject.get(s.id);
      const t = targetOf(s);
      C.skipSafety(s.attended, s.total, t, list, planned, state.rule).forEach((v, k) => safety.set(k, v));
      reports.set(s.id, C.checkPlan(s.attended, s.total, t, list, planned, state.rule));
    });
    return { from, to, hasEnd, pastEnd, lectures, bySubject, safety, reports, planned };
  }

  // ---------- Subjects tab ----------

  function subjectMessage(s, sum, plan) {
    const t = fmtPct(sum.target);
    const lines = [];
    if (sum.state === 'no-data') {
      lines.push('No lectures recorded yet. Your first lecture decides your starting percentage, so attend it.');
    } else if (sum.state === 'safe') {
      lines.push(sum.safeSkips === Infinity
        ? 'Target is 0%, so attendance does not matter for this subject.'
        : 'You can skip the next <strong>' + plural(sum.safeSkips, 'lecture') + '</strong> in a row and stay at or above ' + t + '.');
    } else if (sum.state === 'edge') {
      lines.push('You are right at the limit. Skipping the next lecture takes you below ' + t + '.');
    } else if (sum.toRecover === Infinity) {
      lines.push('With a 100% target, a missed lecture cannot be made up.');
    } else {
      lines.push('Attend the next <strong>' + plural(sum.toRecover, 'lecture') + '</strong> in a row to get back to ' + t + '.');
    }

    if (sum.term && sum.term.remaining > 0) {
      const b = sum.term;
      if (!b.reachable) {
        lines.push('Only ' + plural(b.remaining, 'lecture') + ' left this term. Even attending all of them gets you to ' +
          fmtPct(b.bestPercent) + '. Talk to your faculty or department early.');
      } else if (sum.state === 'below') {
        lines.push('By term end (' + plural(b.remaining, 'lecture') + ' left): attend at least ' + b.minAttend +
          '. That leaves room for ' + plural(b.canSkip, 'skip') +
          (state.rule === 'always' ? ', but only after you are back above target.' : ' in total.'));
      } else {
        lines.push('By term end (' + plural(b.remaining, 'lecture') + ' left): attend at least ' + b.minAttend +
          ', so up to ' + plural(b.canSkip, 'lecture') + ' can be skipped in total if you spread them out.');
      }
    }

    if (plan) {
      const list = plan.bySubject.get(s.id) || [];
      const next = list.find((l) => !plan.planned.has(l.key) && plan.safety.get(l.key).safe);
      const recovering = sum.state === 'below' && state.rule === 'always';
      if (next && (recovering || (sum.state !== 'below' && sum.state !== 'unreachable'))) {
        const rel = relDay(next.date);
        const when = rel === fmtDate(next.date)
          ? '<strong>' + esc(rel) + '</strong>'
          : '<strong>' + esc(rel) + '</strong> (' + esc(fmtDate(next.date, false)) + ')';
        lines.push(recovering
          ? 'After you are back at ' + t + ', the first lecture you can skip' +
            (plan.reports.get(s.id).skips ? ', besides those already planned,' : '') + ' is ' + when + '.'
          : 'Next lecture you can skip: ' + when + '.');
      }
    }
    return lines.map((l) => '<p>' + l + '</p>').join('');
  }

  function subjectCard(s, plan) {
    const target = targetOf(s);
    const remaining = plan ? C.remainingForSubject(s.slots, plan.bySubject.get(s.id).length, plan.hasEnd) : null;
    const sum = C.summarize(s.attended, s.total, target, remaining);
    const pct = sum.percent === null ? 0 : sum.percent;
    const labels = { safe: 'Safe', edge: 'On the edge', below: 'Below target', unreachable: 'Cannot reach target', 'no-data': 'No data' };

    if (editingId === s.id) {
      return '<article class="card" data-id="' + esc(s.id) + '">' + subjectForm(s) + '</article>';
    }
    return '<article class="card state-' + sum.state + '" data-id="' + esc(s.id) + '">' +
      '<div class="card-head">' +
        '<h2>' + esc(s.name) + '</h2>' +
        '<span class="badge">' + labels[sum.state] + '</span>' +
      '</div>' +
      '<div class="stat">' +
        '<span class="pct">' + fmtPct(sum.percent) + '</span>' +
        '<span class="counts">' + s.attended + ' of ' + s.total + ' attended, target ' + fmtPct(target) + '</span>' +
      '</div>' +
      '<div class="bar" role="img" aria-label="' + esc(fmtPct(sum.percent) + ' against a target of ' + fmtPct(target)) + '">' +
        '<span class="fill" style="width:' + Math.min(100, pct) + '%"></span>' +
        '<span class="mark" style="left:' + target + '%"></span>' +
      '</div>' +
      '<div class="msg">' + subjectMessage(s, sum, plan) + '</div>' +
      '<div class="actions">' +
        '<button type="button" class="btn primary" data-action="present" aria-label="Attended ' + esc(s.name) + '">Attended</button>' +
        '<button type="button" class="btn" data-action="absent" aria-label="Missed ' + esc(s.name) + '">Missed</button>' +
        '<button type="button" class="btn ghost" data-action="edit" aria-label="Edit ' + esc(s.name) + '">Edit</button>' +
      '</div>' +
    '</article>';
  }

  function subjectForm(s) {
    const isNew = !s;
    s = s || { name: '', attended: '', total: '', target: null };
    return '<form class="subject-form" data-form="' + (isNew ? 'add' : 'edit') + '" novalidate>' +
      '<h2>' + (isNew ? 'Add a subject' : 'Edit ' + esc(s.name)) + '</h2>' +
      '<div class="grid">' +
        '<label class="span2">Subject name<input name="name" maxlength="40" required value="' + esc(s.name) + '" placeholder="e.g. DBMS"></label>' +
        '<label>Attended<input name="attended" type="number" inputmode="numeric" min="0" step="1" required value="' + esc(s.attended) + '"></label>' +
        '<label>Total held<input name="total" type="number" inputmode="numeric" min="0" step="1" required value="' + esc(s.total) + '"></label>' +
        '<label class="span2">Target % <span class="hint">(leave blank for default ' + fmtPct(state.target) + ')</span>' +
          '<input name="target" type="number" inputmode="decimal" min="0" max="100" step="0.1" value="' + (s.target === null ? '' : esc(s.target)) + '"></label>' +
      '</div>' +
      '<p class="form-error" role="alert"></p>' +
      '<div class="actions">' +
        '<button type="submit" class="btn primary">' + (isNew ? 'Add subject' : 'Save') + '</button>' +
        (isNew ? '' : '<button type="button" class="btn ghost" data-action="cancel-edit">Cancel</button>' +
          '<button type="button" class="btn danger" data-action="delete">Delete</button>') +
      '</div>' +
    '</form>';
  }

  function readSubjectForm(form) {
    const f = new FormData(form);
    const name = String(f.get('name') || '').trim();
    const attended = toCount(String(f.get('attended')).trim() === '' ? NaN : f.get('attended'));
    const total = toCount(String(f.get('total')).trim() === '' ? NaN : f.get('total'));
    const rawTarget = String(f.get('target') || '').trim();
    const target = rawTarget === '' ? null : Number(rawTarget);
    if (!name) return { error: 'Enter a subject name.' };
    if (attended === null || total === null) return { error: 'Attended and total must be whole numbers (0 or more).' };
    if (attended > total) return { error: 'Attended cannot be more than total lectures held.' };
    if (target !== null && !validTarget(target)) return { error: 'Target must be between 0 and 100.' };
    return { value: { name: name.slice(0, 40), attended, total, target } };
  }

  function renderSubjects() {
    const el = document.getElementById('panel-subjects');
    const plan = hasTimetable() ? computePlan() : null;
    let html = '';

    if (state.subjects.length) {
      const a = state.subjects.reduce((n, s) => n + s.attended, 0);
      const t = state.subjects.reduce((n, s) => n + s.total, 0);
      const below = state.subjects.filter((s) => s.total > 0 && !C.meetsTarget(s.attended, s.total, targetOf(s))).length;
      html += '<div class="overview">' +
        '<div><span class="ov-num">' + fmtPct(t ? (a / t) * 100 : null) + '</span><span class="ov-label">overall</span></div>' +
        '<div><span class="ov-num">' + state.subjects.length + '</span><span class="ov-label">subjects</span></div>' +
        '<div><span class="ov-num' + (below ? ' warn' : '') + '">' + below + '</span><span class="ov-label">below target</span></div>' +
      '</div>';
      if (!plan) {
        html += '<p class="note">Add your weekly timetable to see which exact lectures you can skip.</p>';
      }
      html += state.subjects.map((s) => subjectCard(s, plan)).join('');
    } else {
      html += '<div class="empty">' +
        '<p>Add each subject with the number of lectures you attended and the total held so far. ' +
        'Your college portal or ERP usually shows both.</p>' +
        '<button type="button" class="btn ghost" data-action="sample">Try it with sample data</button>' +
      '</div>';
    }
    html += '<div class="card add-card">' + subjectForm(null) + '</div>';
    el.innerHTML = html;
  }

  // ---------- Timetable tab ----------

  function renderTimetable() {
    const el = document.getElementById('panel-timetable');
    if (!state.subjects.length) {
      el.innerHTML = '<p class="empty">Add subjects first, then enter how many lectures of each you have on each weekday.</p>';
      return;
    }
    let html = '<p class="note">Lectures per weekday for each subject. Count a 2-hour practical as however many lectures your college marks it as.</p>' +
      '<div class="tt-scroll"><table class="tt"><thead><tr><th scope="col">Subject</th>' +
      DAY_ORDER.map((d) => '<th scope="col">' + DAY_NAMES[d] + '</th>').join('') + '</tr></thead><tbody>';
    state.subjects.forEach((s) => {
      html += '<tr><th scope="row">' + esc(s.name) + '</th>' + DAY_ORDER.map((d) =>
        '<td><input type="number" inputmode="numeric" min="0" max="' + MAX_SLOTS_PER_DAY + '" step="1" value="' + s.slots[d] +
        '" data-slot="' + d + '" data-id="' + esc(s.id) + '" aria-label="' + esc(s.name) + ' lectures on ' + DAY_NAMES[d] + '"></td>'
      ).join('') + '</tr>';
    });
    html += '</tbody></table></div>';
    html += '<div class="card"><label>Last teaching day of the term' +
      '<input type="date" data-field="semesterEnd" value="' + esc(state.semesterEnd) + '"></label>' +
      '<p class="hint">Optional. With it, the planner counts how many lectures are left and shows a term-wide skip budget. ' +
      'Without it, the plan covers the next ' + DEFAULT_HORIZON_DAYS + ' days.</p>' +
      '<p class="hint warn-text" id="past-end-note"' + (endHasPassed() ? '' : ' hidden') +
        '>This date has already passed, so it is ignored. Enter the new term end.</p>' +
      '</div>';
    el.innerHTML = html;
  }

  // ---------- Plan tab (what-if) ----------

  function daySafe(plan, date) {
    const keys = plan.lectures.filter((l) => l.date === date).map((l) => l.key);
    const trial = new Set(plan.planned);
    keys.forEach((k) => trial.add(k));
    const ids = new Set(plan.lectures.filter((l) => l.date === date).map((l) => l.subjectId));
    for (const id of ids) {
      const s = subjectById(id);
      if (!C.checkPlan(s.attended, s.total, targetOf(s), plan.bySubject.get(id), trial, state.rule).skipOk) return false;
    }
    return true;
  }

  function awaySignature() {
    return todayISO() + JSON.stringify(state);
  }

  // Plain text; escaped where it is rendered.
  function awayErrorText(error, plan) {
    const period = fmtDate(plan.from) + ' to ' + fmtDate(plan.to);
    if (error === 'empty') return 'Enter both dates: the first and the last day you will be away.';
    if (error === 'order') return 'The last day is before the first day. Check the two dates.';
    if (error === 'outside') return 'These dates are outside the plan period (' + period + '). Choose dates within it.';
    return 'There are no lectures from ' + fmtDate(away.from) + ' to ' + fmtDate(away.to) + ', so there is nothing to skip.';
  }

  function awayResultText(range, added, plan) {
    const groups = { 'below-end': [], dips: [], unsafe: [], recovers: [], ok: [] };
    state.subjects.forEach((s) => {
      const r = plan.reports.get(s.id);
      const kind = C.planOutcome(s.attended, s.total, targetOf(s), r);
      if (kind === 'none') return;
      groups[kind].push(s.name + (kind === 'dips' ? ' (' + fmtDate(C.dateOfKey(r.firstBelowKey)) + ')' : ''));
    });
    const parts = [fmtDate(away.from) + ' to ' + fmtDate(away.to) + ': ' + plural(range.days, 'day') + ' with lectures, ' +
      plural(range.keys.length, 'lecture') + (added ? ' planned as skips.' : ', all already planned as skips. Nothing changed.')];
    const add = (kind, label) => {
      if (groups[kind].length) parts.push(label + ': ' + groups[kind].join(', ') + '.');
    };
    add('below-end', 'Ends below target');
    add('dips', state.rule === 'always' ? 'Dips below target' : 'Dips below target but ends at or above it, which your rule allows');
    add('unsafe', 'Below target now and ends at or above it, but the planned skips are not safe');
    add('recovers', 'Below target now, at or above it by the end');
    if (groups.ok.length) {
      parts.push((parts.length > 1 ? 'Every other subject stays' : 'All subjects stay') + ' at or above target.');
    }
    return parts.join(' ');
  }

  function planAway() {
    away.from = document.getElementById('away-from').value;
    away.to = document.getElementById('away-to').value;
    let plan = computePlan();
    const range = C.lecturesInRange(plan.lectures, away.from, away.to, plan.from, plan.to);
    const added = range.error ? 0 : range.keys.filter((k) => !plan.planned.has(k)).length;
    if (added) {
      snapshot();
      state.planned = [...new Set(state.planned.concat(range.keys))];
      plan = computePlan();
    }
    const text = range.error ? awayErrorText(range.error, plan) : awayResultText(range, added, plan);
    away.msg = { text, error: range.error || '', signature: awaySignature() };
    if (added) commit('Planned ' + plural(added, 'more skip'));
    else render();
    announce(text);
  }

  function awayCard(plan) {
    if (away.msg && away.msg.signature !== awaySignature()) away.msg = null;
    const m = away.msg;
    const input = (id, field, label, value) => '<label>' + label +
      '<input type="date" id="' + id + '" data-field="' + field + '" min="' + plan.from + '" max="' + plan.to +
      '" value="' + esc(value) + '" aria-describedby="away-hint' + (m && m.error ? ' away-msg" aria-invalid="true' : '') + '"></label>';
    return '<div class="card"><h2>Away for a few days</h2>' +
      '<p class="hint" id="away-hint">Adds every lecture from the first to the last day to your planned skips. Use dates from ' +
      esc(fmtDate(plan.from)) + ' to ' + esc(fmtDate(plan.to)) + '.</p>' +
      '<div class="away-dates">' +
        input('away-from', 'awayFrom', 'Away from', away.from) +
        input('away-to', 'awayTo', 'to (last day away)', away.to) +
      '</div>' +
      '<button type="button" class="btn" data-action="plan-away">Plan these days as skips</button>' +
      '<p id="away-msg" class="away-msg' + (m && m.error ? ' form-error' : '') + '">' + (m ? esc(m.text) : '') + '</p>' +
    '</div>';
  }

  // Typing a new date answers an error, so remove it. A result names its own
  // dates and stays until the plan changes.
  function awayDateChanged() {
    away.from = document.getElementById('away-from').value;
    away.to = document.getElementById('away-to').value;
    if (!away.msg || !away.msg.error) return;
    away.msg = null;
    announce('');
    document.getElementById('away-msg').textContent = '';
    ['away-from', 'away-to'].forEach((id) => {
      const el = document.getElementById(id);
      el.removeAttribute('aria-invalid');
      el.setAttribute('aria-describedby', 'away-hint');
    });
  }

  function renderPlan() {
    const el = document.getElementById('panel-plan');
    if (!state.subjects.length || !hasTimetable()) {
      el.innerHTML = '<p class="empty">The plan needs your subjects and weekly timetable. Fill in the Timetable tab first.</p>';
      return;
    }
    const plan = computePlan();
    const ruleText = state.rule === 'always'
      ? 'A skip counts as safe only if your percentage never drops below target afterwards. A subject that is below target now gets safe skips only after it is back at target.'
      : 'A skip counts as safe if your percentage at the end of this period meets the target. It may dip in between.';
    let html = '<p class="note">Showing ' + esc(fmtDate(plan.from)) + ' to ' + esc(fmtDate(plan.to)) +
      (plan.hasEnd
        ? ' (term end)'
        : plan.pastEnd
          ? '. Your term end date (' + esc(fmtDate(state.semesterEnd)) + ') has passed, so this shows the next ' +
            DEFAULT_HORIZON_DAYS + ' days instead. Update it in Timetable'
          : ' (set a term end date in Timetable to plan further)') + '. ' +
      'It assumes you attend every lecture you have not marked as a skip. ' + ruleText + '</p>';

    // Projection per subject
    html += '<div class="card"><h2>Projection with your planned skips</h2><div class="tt-scroll"><table class="proj"><thead><tr>' +
      '<th scope="col">Subject</th><th scope="col">Status</th><th scope="col">Now</th><th scope="col">Skips</th><th scope="col">At end</th><th scope="col">Lowest</th>' +
      '</tr></thead><tbody>';
    state.subjects.forEach((s) => {
      const r = plan.reports.get(s.id);
      const t = targetOf(s);
      let status;
      if (r.total === 0) status = '<span class="tag">No lectures</span>';
      else if (r.ok) status = '<span class="tag ok">OK</span>';
      else if (!C.meetsTarget(r.attended, r.total, t)) status = '<span class="tag bad">Below ' + fmtPct(t) + ' at end</span>';
      else if (s.total > 0 && !C.meetsTarget(s.attended, s.total, t)) status = '<span class="tag warn">Below now, recovers</span>';
      else {
        const l = plan.lectures.find((x) => x.key === r.firstBelowKey);
        status = '<span class="tag warn">Dips below' + (l ? ' on ' + esc(fmtDate(l.date)) : '') + '</span>';
      }
      html += '<tr><th scope="row">' + esc(s.name) + '</th><td>' + status + '</td><td>' + fmtPct(C.percentage(s.attended, s.total)) +
        '</td><td>' + r.skips + '</td><td>' + fmtPct(r.finalPercent) + '</td><td>' + fmtPct(r.minPercent) + '</td></tr>';
    });
    html += '</tbody></table></div>' +
      (plan.planned.size ? '<button type="button" class="btn ghost" data-action="clear-plan">Clear all planned skips</button>' : '') +
      '</div>';

    html += awayCard(plan);

    // Upcoming lectures grouped by day
    html += '<h2 class="section-title">Upcoming lectures</h2>' +
      '<p class="hint">Tap a lecture to mark it as a planned skip. Green means skipping it is safe given what you have already planned.</p>';
    if (!plan.lectures.length) {
      html += '<p class="empty">No lectures in this period. Check the timetable, holidays and term end date.</p>';
    }
    const dates = [...new Set(plan.lectures.map((l) => l.date))];
    dates.forEach((date) => {
      const lects = plan.lectures.filter((l) => l.date === date);
      const allPlanned = lects.every((l) => plan.planned.has(l.key));
      const safe = allPlanned ? null : daySafe(plan, date);
      html += '<div class="day"><div class="day-head"><h3>' + esc(fmtDate(date)) + '</h3>' +
        '<button type="button" class="btn small ' + (allPlanned ? 'ghost' : safe ? 'ok' : 'ghost') + '" data-action="toggle-day" data-date="' + date + '">' +
        (allPlanned ? 'Undo day skip' : safe ? 'Whole day: safe to skip' : 'Whole day: not safe') + '</button></div><div class="chips">';
      lects.forEach((l) => {
        const s = subjectById(l.subjectId);
        const info = plan.safety.get(l.key);
        let cls;
        let label;
        if (info.planned) {
          cls = info.safe ? 'planned' : 'planned bad';
          label = info.safe ? 'planned skip' : 'planned skip, puts you below target';
        } else {
          cls = info.safe ? 'safe' : 'needed';
          label = info.safe ? 'safe to skip' : 'attend';
        }
        html += '<button type="button" class="chip ' + cls + '" data-action="toggle-lecture" data-key="' + esc(l.key) + '" aria-pressed="' + info.planned + '">' +
          '<span class="chip-name">' + esc(s.name) + '</span><span class="chip-label">' + label + '</span></button>';
      });
      html += '</div></div>';
    });
    el.innerHTML = html;
  }

  // ---------- Settings tab ----------

  function renderSettings() {
    const el = document.getElementById('panel-settings');
    el.innerHTML =
      '<div class="card"><h2>Attendance rule</h2>' +
        '<label>Default target %<input type="number" inputmode="decimal" min="0" max="100" step="0.1" data-field="target" value="' + esc(state.target) + '"></label>' +
        '<p class="hint">Most Indian universities use 75%. Some subjects or colleges use a different cut-off; you can override it per subject.</p>' +
        '<fieldset><legend>When is a skip "safe"?</legend>' +
          '<label class="radio"><input type="radio" name="rule" value="always"' + (state.rule === 'always' ? ' checked' : '') + '> Never drop below target (safer, for colleges that check attendance every month)</label>' +
          '<label class="radio"><input type="radio" name="rule" value="end"' + (state.rule === 'end' ? ' checked' : '') + '> Only the final percentage matters (for colleges that check once, at term end)</label>' +
        '</fieldset>' +
        '<label class="radio"><input type="checkbox" data-field="countedToday"' + (todayIsCounted() ? ' checked' : '') + '> Today\'s lectures are already included in my counts</label>' +
        '<p class="hint">Applies to today only. Pressing Attended or Missed ticks it for you; it clears itself tomorrow.</p>' +
      '</div>' +
      '<div class="card"><h2>Holidays</h2>' +
        '<label>Dates with no lectures, one per line (yyyy-mm-dd)' +
        '<textarea rows="4" data-field="holidays" placeholder="2027-01-26">' + esc(state.holidays.join('\n')) + '</textarea></label>' +
        '<p class="hint">Holidays are left out of upcoming lectures and the term budget.</p>' +
      '</div>' +
      '<div class="card"><h2>Backup</h2>' +
        '<p class="hint">Your data lives only in this browser. Clearing site data removes it. Export a file to move it to another device.</p>' +
        '<div class="actions">' +
          '<button type="button" class="btn" data-action="export">Export JSON</button>' +
          '<button type="button" class="btn" data-action="import-pick">Import JSON</button>' +
          '<input type="file" class="visually-hidden" tabindex="-1" aria-hidden="true" accept="application/json,.json" data-action="import">' +
          '<button type="button" class="btn danger" data-action="reset">Delete all data</button>' +
        '</div>' +
      '</div>';
  }

  // ---------- Render ----------

  // Panels are rebuilt with innerHTML, which drops keyboard focus. Remember
  // what the focused control was (by its data attributes, not the node) and
  // focus the equivalent control in the new markup.
  function describeFocus() {
    const el = document.activeElement;
    if (!el || el === document.body || !el.closest('[role=tabpanel]')) return null;
    const card = el.closest('[data-id]');
    return {
      el,
      action: el.dataset.action,
      key: el.dataset.key,
      date: el.dataset.date,
      slot: el.dataset.slot,
      field: el.dataset.field,
      name: el.name,
      value: el.type === 'radio' ? el.value : undefined,
      cardId: card ? card.dataset.id : undefined,
    };
  }

  function sameControl(el, f) {
    const card = el.closest('[data-id]');
    return el.dataset.action === f.action && el.dataset.key === f.key && el.dataset.date === f.date &&
      el.dataset.slot === f.slot && el.dataset.field === f.field && el.name === f.name &&
      (f.value === undefined || el.value === f.value) &&
      (card ? card.dataset.id : undefined) === f.cardId;
  }

  function restoreFocus(f, focusHint) {
    if (focusHint) {
      const el = document.querySelector(focusHint);
      if (el) { el.focus(); return; }
    }
    if (!f || document.body.contains(f.el)) return;
    const panel = document.getElementById('panel-' + activeTab);
    const match = [...panel.querySelectorAll('button, input, textarea, select')].find((el) => sameControl(el, f));
    if (match) match.focus();
  }

  function render(focusHint) {
    const focus = describeFocus();
    announce(''); // whatever was last announced may no longer be true
    document.querySelectorAll('[role=tab]').forEach((b) => {
      const on = b.dataset.tab === activeTab;
      b.setAttribute('aria-selected', String(on));
      document.getElementById('panel-' + b.dataset.tab).hidden = !on;
    });
    if (activeTab === 'subjects') renderSubjects();
    else if (activeTab === 'timetable') renderTimetable();
    else if (activeTab === 'plan') renderPlan();
    else renderSettings();
    restoreFocus(focus, focusHint);
  }

  // ---------- Sample data ----------

  function loadSample() {
    const end = C.addDays(todayISO(), 70);
    state = sanitize({
      target: 75,
      rule: 'always',
      semesterEnd: end,
      subjects: [
        { name: 'DBMS', attended: 31, total: 38, slots: [0, 1, 1, 0, 1, 0, 0] },
        { name: 'Operating Systems', attended: 27, total: 36, slots: [0, 0, 1, 1, 0, 1, 0] },
        { name: 'Computer Networks', attended: 22, total: 34, slots: [0, 1, 0, 1, 0, 1, 0] },
        { name: 'Theory of Computation', attended: 30, total: 32, slots: [0, 1, 0, 0, 1, 0, 0] },
        { name: 'DBMS Lab', attended: 8, total: 12, slots: [0, 0, 0, 2, 0, 0, 0] },
      ],
    });
    save();
    render();
    toast('Sample data loaded. Delete it from Settings when you are done.');
  }

  // ---------- Events ----------

  document.querySelector('.tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[role=tab]');
    if (!b) return;
    activeTab = b.dataset.tab;
    editingId = null;
    render();
  });

  document.querySelector('.tabs').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const tabs = [...document.querySelectorAll('[role=tab]')];
    const i = tabs.findIndex((t) => t.dataset.tab === activeTab);
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    activeTab = next.dataset.tab;
    editingId = null;
    render();
    next.focus();
  });

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-action]');
    if (!b || b.tagName === 'INPUT') return;
    const card = b.closest('[data-id]');
    const s = card ? subjectById(card.dataset.id) : null;
    switch (b.dataset.action) {
      case 'present':
      case 'absent':
        if (!s) return;
        snapshot();
        s.total += 1;
        if (b.dataset.action === 'present') s.attended += 1;
        // A lecture logged today means today's lectures are (at least partly) in
        // the counts, so the plan should start tomorrow and not count it twice.
        state.countedThrough = todayISO();
        commit((b.dataset.action === 'present' ? 'Marked attended: ' : 'Marked missed: ') + s.name);
        break;
      case 'edit':
        editingId = s ? s.id : null;
        render(s ? cardSelector(s.id) + ' input[name=name]' : undefined);
        break;
      case 'cancel-edit':
        editingId = null;
        render(s ? cardSelector(s.id) + ' [data-action=edit]' : undefined);
        break;
      case 'delete':
        if (!s) return;
        snapshot();
        state.subjects = state.subjects.filter((x) => x.id !== s.id);
        editingId = null;
        commit('Deleted ' + s.name);
        break;
      case 'undo':
        if (undoSnapshot) {
          state = sanitize(JSON.parse(undoSnapshot));
          undoSnapshot = null;
          save();
          render();
          document.getElementById('toast').hidden = true;
        }
        break;
      case 'sample':
        loadSample();
        break;
      case 'toggle-lecture': {
        const key = b.dataset.key;
        const was = state.planned.includes(key);
        const ls = state.subjects.find((x) => String(key).startsWith(x.id + '|'));
        const date = C.dateOfKey(key);
        snapshot();
        state.planned = was ? state.planned.filter((k) => k !== key) : state.planned.concat(key);
        commit((was ? 'Removed planned skip: ' : 'Planned skip: ') + (ls ? ls.name : 'lecture') +
          (date && C.isISODate(date) ? ', ' + fmtDate(date) : ''));
        break;
      }
      case 'import-pick': {
        const input = document.querySelector('input[data-action=import]');
        if (input) input.click();
        break;
      }
      case 'toggle-day': {
        const date = b.dataset.date;
        const keys = C.upcomingLectures(state.subjects, date, date, state.holidays).map((l) => l.key);
        const all = keys.every((k) => state.planned.includes(k));
        snapshot();
        state.planned = all ? state.planned.filter((k) => !keys.includes(k)) : [...new Set(state.planned.concat(keys))];
        commit((all ? 'Removed day skip: ' : 'Planned day skip: ') + fmtDate(date));
        break;
      }
      case 'plan-away':
        planAway();
        break;
      case 'clear-plan':
        snapshot();
        state.planned = [];
        commit('Cleared planned skips');
        break;
      case 'export': {
        const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'bunk-planner-' + todayISO() + '.json';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        break;
      }
      case 'reset':
        if (window.confirm('Delete all subjects, timetable and settings from this browser?')) {
          snapshot();
          state = defaultState();
          commit('All data deleted');
        }
        break;
      default:
        break;
    }
  });

  document.addEventListener('submit', (e) => {
    const form = e.target.closest('[data-form]');
    if (!form) return;
    e.preventDefault();
    const r = readSubjectForm(form);
    if (r.error) {
      form.querySelector('.form-error').textContent = r.error;
      return;
    }
    if (form.dataset.form === 'add') {
      state.subjects.push(sanitizeSubject(Object.assign({ id: newId(), slots: [0, 0, 0, 0, 0, 0, 0] }, r.value)));
      save();
      render();
      toast('Added ' + r.value.name);
      const first = document.querySelector('.add-card input[name=name]');
      if (first) first.focus();
    } else {
      const s = subjectById(form.closest('[data-id]').dataset.id);
      if (!s) return;
      snapshot();
      Object.assign(s, r.value);
      editingId = null;
      commit('Saved ' + s.name, cardSelector(s.id) + ' [data-action=edit]');
    }
  });

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.slot !== undefined) {
      const s = subjectById(t.dataset.id);
      const n = toCount(t.value);
      if (s) s.slots[Number(t.dataset.slot)] = n === null ? 0 : Math.min(n, MAX_SLOTS_PER_DAY);
      t.value = s ? s.slots[Number(t.dataset.slot)] : 0;
      save();
      return;
    }
    if (t.name === 'rule') {
      state.rule = t.value === 'end' ? 'end' : 'always';
      save();
      return;
    }
    if (t.dataset.action === 'import' && t.files && t.files[0]) {
      const reader = new FileReader();
      const file = t.files[0];
      t.value = ''; // so picking the same file again still fires change
      reader.onload = () => {
        let parsed;
        try {
          parsed = JSON.parse(String(reader.result));
        } catch (err) {
          parsed = undefined;
        }
        if (!C.looksLikeBackup(parsed)) {
          toast('That file is not a Bunk Planner backup (no subjects list found). Your current data was not changed.');
          return;
        }
        snapshot();
        state = sanitize(parsed);
        commit('Imported ' + plural(state.subjects.length, 'subject'));
      };
      reader.onerror = () => toast('Could not read that file. Your current data was not changed.');
      reader.readAsText(file);
      return;
    }
    switch (t.dataset.field) {
      case 'semesterEnd':
        state.semesterEnd = C.isISODate(t.value) ? t.value : '';
        save();
        {
          const note = document.getElementById('past-end-note');
          if (note) note.hidden = !endHasPassed();
        }
        break;
      case 'target': {
        const n = Number(t.value);
        if (t.value.trim() !== '' && validTarget(n)) {
          state.target = n;
          save();
        } else {
          t.value = state.target;
          toast('Target must be between 0 and 100.');
        }
        break;
      }
      case 'awayFrom':
      case 'awayTo':
        awayDateChanged();
        break;
      case 'countedToday':
        state.countedThrough = t.checked ? todayISO() : '';
        save();
        break;
      case 'holidays': {
        const parts = t.value.split(/[\s,]+/).filter(Boolean);
        const good = parts.filter(C.isISODate);
        state.holidays = [...new Set(good)].sort();
        save();
        if (good.length !== parts.length) toast('Ignored ' + (parts.length - good.length) + ' value(s) not in yyyy-mm-dd format.');
        t.value = state.holidays.join('\n');
        break;
      }
      default:
        break;
    }
  });

  // Keep tabs in sync if the app is open in two browser tabs.
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) {
      state = load();
      render();
    }
  });

  render();

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
