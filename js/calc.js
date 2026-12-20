/*
 * Attendance math for Bunk Planner. No DOM, no storage, no side effects.
 * Loaded as a classic <script> in the browser (exposes window.BunkCalc)
 * and with require() in Node for the tests.
 *
 * Targets are percentages (0-100). Counts are non-negative integers.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BunkCalc = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Tolerance for float comparisons, so a target like 66.67 or 75.5 does not
  // flip a result because of rounding noise.
  const EPS = 1e-7;

  function isCount(n) {
    return Number.isInteger(n) && n >= 0;
  }

  function checkCounts(attended, total) {
    if (!isCount(attended) || !isCount(total)) {
      throw new RangeError('attended and total must be non-negative integers');
    }
    if (attended > total) throw new RangeError('attended cannot be more than total');
  }

  function checkTarget(target) {
    if (typeof target !== 'number' || !Number.isFinite(target) || target < 0 || target > 100) {
      throw new RangeError('target must be a number from 0 to 100');
    }
  }

  // Current percentage, or null when no lectures have happened yet.
  function percentage(attended, total) {
    checkCounts(attended, total);
    return total === 0 ? null : (attended / total) * 100;
  }

  // attended/total >= target%, written without division. 0/0 counts as meeting it.
  function meetsTarget(attended, total, target) {
    return attended * 100 >= target * total - EPS;
  }

  // How many lectures in a row can be missed right now while staying at or
  // above the target. Largest k with attended / (total + k) >= target.
  function safeSkips(attended, total, target) {
    checkCounts(attended, total);
    checkTarget(target);
    if (target === 0) return Infinity;
    if (!meetsTarget(attended, total, target)) return 0;
    const k = Math.floor((100 * attended - target * total) / target + EPS);
    return Math.max(0, k);
  }

  // How many lectures in a row must be attended to get back to the target.
  // Smallest n with (attended + n) / (total + n) >= target. Infinity when the
  // target is 100% and a lecture has already been missed.
  function lecturesToRecover(attended, total, target) {
    checkCounts(attended, total);
    checkTarget(target);
    if (meetsTarget(attended, total, target)) return 0;
    if (target >= 100) return Infinity;
    const n = Math.ceil((target * total - 100 * attended) / (100 - target) - EPS);
    return Math.max(0, n);
  }

  // With a known number of lectures left in the term, the minimum to attend so
  // the final percentage meets the target, and how many may be skipped overall.
  function termBudget(attended, total, remaining, target) {
    checkCounts(attended, total);
    checkTarget(target);
    if (!isCount(remaining)) throw new RangeError('remaining must be a non-negative integer');
    const finalTotal = total + remaining;
    if (finalTotal === 0) {
      return { remaining: 0, minAttend: 0, canSkip: 0, reachable: true, bestPercent: null };
    }
    const minAttend = Math.max(0, Math.ceil((target * finalTotal - 100 * attended) / 100 - EPS));
    const reachable = minAttend <= remaining;
    return {
      remaining,
      minAttend: reachable ? minAttend : remaining,
      canSkip: reachable ? remaining - minAttend : 0,
      reachable,
      bestPercent: ((attended + remaining) / finalTotal) * 100,
    };
  }

  // One object with everything the UI needs for a subject card.
  // remaining is optional (null when the term end or timetable is unknown).
  function summarize(attended, total, target, remaining) {
    const percent = percentage(attended, total);
    checkTarget(target);
    const skips = safeSkips(attended, total, target);
    const recover = lecturesToRecover(attended, total, target);
    const term = remaining == null ? null : termBudget(attended, total, remaining, target);
    let state;
    if (total === 0) state = 'no-data';
    else if (recover > 0) state = term && !term.reachable ? 'unreachable' : 'below';
    else if (skips === 0) state = 'edge';
    else state = 'safe';
    return { attended, total, target, percent, safeSkips: skips, toRecover: recover, term, state };
  }

  // ---------- Dates (ISO yyyy-mm-dd strings, handled in UTC to avoid DST bugs) ----------

  function isISODate(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const [y, m, d] = s.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  function toUTC(s) {
    if (!isISODate(s)) throw new RangeError('expected a yyyy-mm-dd date, got ' + s);
    const [y, m, d] = s.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d));
  }

  function fromUTC(dt) {
    const p = (n) => String(n).padStart(2, '0');
    return dt.getUTCFullYear() + '-' + p(dt.getUTCMonth() + 1) + '-' + p(dt.getUTCDate());
  }

  function addDays(s, n) {
    const dt = toUTC(s);
    dt.setUTCDate(dt.getUTCDate() + n);
    return fromUTC(dt);
  }

  // 0 = Sunday ... 6 = Saturday
  function weekdayOf(s) {
    return toUTC(s).getUTCDay();
  }

  function lectureKey(subjectId, date, slot) {
    return subjectId + '|' + date + '|' + slot;
  }

  function dateOfKey(key) {
    const parts = String(key).split('|');
    return parts.length >= 3 ? parts[parts.length - 2] : null;
  }

  // Expand a weekly timetable into dated lectures between from and to (inclusive).
  // subjects: [{ id, slots: [sun, mon, ..., sat] }] where each slot is a count.
  // Holidays are skipped entirely. Sorted by date, then subject order.
  function upcomingLectures(subjects, from, to, holidays, maxDays) {
    toUTC(from);
    toUTC(to);
    const limit = maxDays == null ? 400 : maxDays;
    const off = new Set(holidays || []);
    const out = [];
    let d = from;
    for (let i = 0; d <= to && i < limit; i++, d = addDays(d, 1)) {
      if (off.has(d)) continue;
      const wd = weekdayOf(d);
      for (const s of subjects) {
        const count = s.slots ? Math.max(0, Math.floor(Number(s.slots[wd]) || 0)) : 0;
        for (let slot = 0; slot < count; slot++) {
          out.push({ key: lectureKey(s.id, d, slot), subjectId: s.id, date: d, weekday: wd, slot });
        }
      }
    }
    return out;
  }

  // ---------- Planner helpers used by the UI ----------

  // Lectures left this term for one subject, as passed to summarize().
  // null (unknown) when there is no term end, or when the subject has no
  // weekly slots: 0 lectures from an empty timetable row is not "0 left".
  function remainingForSubject(slots, upcomingCount, hasEnd) {
    if (!hasEnd) return null;
    const hasSlots = Array.isArray(slots) && slots.some((n) => Number(n) > 0);
    return hasSlots ? upcomingCount : null;
  }

  // First date the plan should cover. countedThrough is the last date whose
  // lectures are already in the attended/total counts ('' when unknown).
  function planStartDate(today, countedThrough) {
    toUTC(today);
    return isISODate(countedThrough) && countedThrough >= today ? addDays(today, 1) : today;
  }

  // Reads countedThrough from saved data. Older versions stored a boolean
  // todayCounted with no date, so it cannot be trusted for any day: drop it.
  function normalizeCountedThrough(saved) {
    return saved && isISODate(saved.countedThrough) ? saved.countedThrough : '';
  }

  // True when parsed JSON has the shape of a Bunk Planner export.
  function looksLikeBackup(parsed) {
    return !!parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Array.isArray(parsed.subjects);
  }

  // ---------- What-if simulation ----------

  // Walk through one subject's upcoming lectures, attending every one that is
  // not in skipSet. rule 'always': the plan is ok only if the percentage never
  // falls below target (including right now). rule 'end': ok if the final
  // percentage meets the target.
  // skipOk answers "are the skips in this plan safe?". It equals ok, except for
  // a subject that starts below target under 'always': there it is true when
  // the subject gets back to target with no skip before that point and never
  // falls below target again.
  function checkPlan(attended, total, target, lectures, skipSet, rule, extraSkipKey) {
    checkCounts(attended, total);
    checkTarget(target);
    const skipped = (key) => key === extraSkipKey || (skipSet ? skipSet.has(key) : false);
    let a = attended;
    let t = total;
    let ok = !(rule === 'always' && !meetsTarget(a, t, target));
    let reached = meetsTarget(a, t, target);
    let skipsSafe = true;
    let minPercent = t > 0 ? (a / t) * 100 : null;
    let firstBelowKey = null;
    let skips = 0;
    for (const l of lectures) {
      t += 1;
      if (skipped(l.key)) {
        skips += 1;
        if (!reached) skipsSafe = false;
      } else a += 1;
      const p = (a / t) * 100;
      if (minPercent === null || p < minPercent) minPercent = p;
      if (!meetsTarget(a, t, target)) {
        if (firstBelowKey === null) firstBelowKey = l.key;
        if (rule === 'always') ok = false;
        if (reached) skipsSafe = false;
      } else reached = true;
    }
    if (rule !== 'always') ok = meetsTarget(a, t, target);
    return {
      ok,
      skipOk: rule === 'always' ? reached && skipsSafe : ok,
      attended: a,
      total: t,
      skips,
      finalPercent: t > 0 ? (a / t) * 100 : null,
      minPercent,
      firstBelowKey,
    };
  }

  // For each upcoming lecture of one subject: is it already planned as a skip,
  // and would skipping it (on top of the current plan) still be ok?
  function skipSafety(attended, total, target, lectures, planned, rule) {
    const result = new Map();
    const planOk = checkPlan(attended, total, target, lectures, planned, rule).skipOk;
    for (const l of lectures) {
      if (planned && planned.has(l.key)) {
        result.set(l.key, { planned: true, safe: planOk });
      } else {
        const ok = checkPlan(attended, total, target, lectures, planned, rule, l.key).skipOk;
        result.set(l.key, { planned: false, safe: ok });
      }
    }
    return result;
  }

  // Lectures between two dates (inclusive) to add to the plan, or the reason
  // the dates cannot be used: 'empty', 'order', 'outside' or 'none'.
  // lectures covers the plan period planFrom..planTo.
  function lecturesInRange(lectures, from, to, planFrom, planTo) {
    if (!isISODate(from) || !isISODate(to)) return { error: 'empty' };
    if (to < from) return { error: 'order' };
    if (from < planFrom || to > planTo) return { error: 'outside' };
    const hits = lectures.filter((l) => l.date >= from && l.date <= to);
    if (!hits.length) return { error: 'none' };
    return { keys: hits.map((l) => l.key), days: new Set(hits.map((l) => l.date)).size };
  }

  // What a plan does to one subject, from its checkPlan report:
  // 'none' no lectures at all, 'below-end' ends below target, 'dips' starts and
  // ends at target but falls below in between, 'recovers' starts below and its
  // skips are safe, 'unsafe' starts below and ends at target but its skips are
  // not safe, 'ok' never below target.
  function planOutcome(attended, total, target, report) {
    if (report.total === 0) return 'none';
    if (!meetsTarget(report.attended, report.total, target)) return 'below-end';
    if (!meetsTarget(attended, total, target)) return report.skipOk ? 'recovers' : 'unsafe';
    return report.firstBelowKey === null ? 'ok' : 'dips';
  }

  return {
    percentage,
    meetsTarget,
    safeSkips,
    lecturesToRecover,
    termBudget,
    summarize,
    isISODate,
    addDays,
    weekdayOf,
    lectureKey,
    dateOfKey,
    upcomingLectures,
    remainingForSubject,
    planStartDate,
    normalizeCountedThrough,
    looksLikeBackup,
    checkPlan,
    skipSafety,
    lecturesInRange,
    planOutcome,
  };
});
