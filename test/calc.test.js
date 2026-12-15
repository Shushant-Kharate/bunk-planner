'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/calc.js');

// Brute-force references used to cross-check the closed-form formulas.
function bruteSkips(a, t, target) {
  if (target === 0) return Infinity;
  if (!C.meetsTarget(a, t, target)) return 0;
  let k = 0;
  while (C.meetsTarget(a, t + k + 1, target)) k++;
  return k;
}
function bruteRecover(a, t, target) {
  for (let n = 0; n < 20000; n++) if (C.meetsTarget(a + n, t + n, target)) return n;
  return Infinity;
}

test('percentage', () => {
  assert.equal(C.percentage(3, 4), 75);
  assert.equal(C.percentage(0, 0), null);
  assert.equal(C.percentage(0, 5), 0);
});

test('rejects invalid counts and targets', () => {
  assert.throws(() => C.safeSkips(5, 4, 75), RangeError);
  assert.throws(() => C.safeSkips(-1, 4, 75), RangeError);
  assert.throws(() => C.safeSkips(1.5, 4, 75), RangeError);
  assert.throws(() => C.safeSkips(1, 4, 101), RangeError);
  assert.throws(() => C.safeSkips(1, 4, -1), RangeError);
  assert.throws(() => C.safeSkips(1, 4, NaN), RangeError);
  assert.throws(() => C.lecturesToRecover(1, 4, '75'), RangeError);
});

test('safe skips: worked examples', () => {
  assert.equal(C.safeSkips(45, 50, 75), 10); // 45/60 = 75%
  assert.equal(C.safeSkips(30, 40, 75), 0); // exactly on target
  assert.equal(C.safeSkips(20, 40, 75), 0); // below target
  assert.equal(C.safeSkips(40, 40, 75), 13); // 40/53 = 75.47%, 40/54 = 74.07%
});

test('recover: worked examples', () => {
  assert.equal(C.lecturesToRecover(30, 50, 75), 30); // 60/80 = 75%
  assert.equal(C.lecturesToRecover(30, 40, 75), 0);
  assert.equal(C.lecturesToRecover(0, 1, 75), 3); // 3/4
  assert.equal(C.lecturesToRecover(0, 4, 50), 4); // 4/8
});

test('edge case: no lectures yet', () => {
  assert.equal(C.safeSkips(0, 0, 75), 0); // skipping the first one gives 0%
  assert.equal(C.lecturesToRecover(0, 0, 75), 0);
  assert.equal(C.summarize(0, 0, 75).state, 'no-data');
  assert.equal(C.summarize(0, 0, 75).percent, null);
});

test('edge case: 100% target', () => {
  assert.equal(C.safeSkips(10, 10, 100), 0);
  assert.equal(C.lecturesToRecover(10, 10, 100), 0);
  assert.equal(C.lecturesToRecover(9, 10, 100), Infinity);
  assert.equal(C.safeSkips(9, 10, 100), 0);
});

test('edge case: 0% target', () => {
  assert.equal(C.safeSkips(0, 10, 0), Infinity);
  assert.equal(C.lecturesToRecover(0, 10, 0), 0);
});

test('formulas match brute force over a grid, including decimal targets', () => {
  const targets = [1, 33.33, 50, 60, 65, 66.67, 70, 75, 75.5, 80, 85, 90, 99, 100];
  for (const target of targets) {
    for (let t = 0; t <= 60; t++) {
      for (let a = 0; a <= t; a++) {
        assert.equal(C.safeSkips(a, t, target), bruteSkips(a, t, target), `skips a=${a} t=${t} p=${target}`);
        assert.equal(C.lecturesToRecover(a, t, target), bruteRecover(a, t, target), `recover a=${a} t=${t} p=${target}`);
      }
    }
  }
});

test('result of skipping/attending actually lands on the right side of the target', () => {
  for (let t = 1; t <= 80; t++) {
    for (let a = 0; a <= t; a++) {
      const k = C.safeSkips(a, t, 75);
      if (k > 0) assert.ok(C.meetsTarget(a, t + k, 75));
      if (C.meetsTarget(a, t, 75)) assert.ok(!C.meetsTarget(a, t + k + 1, 75));
      const n = C.lecturesToRecover(a, t, 75);
      assert.ok(C.meetsTarget(a + n, t + n, 75));
      if (n > 0) assert.ok(!C.meetsTarget(a + n - 1, t + n - 1, 75));
    }
  }
});

test('term budget', () => {
  // 45/50 now, 40 left: final needs 67.5 -> 68 attended in total, so 23 more; 17 can be skipped.
  assert.deepEqual(C.termBudget(45, 50, 40, 75), {
    remaining: 40, minAttend: 23, canSkip: 17, reachable: true, bestPercent: (85 / 90) * 100,
  });
  // 10/40 now, 20 left: even attending all gives 30/60 = 50%.
  const b = C.termBudget(10, 40, 20, 75);
  assert.equal(b.reachable, false);
  assert.equal(b.canSkip, 0);
  assert.equal(b.bestPercent, 50);
  // nothing recorded, nothing left
  assert.equal(C.termBudget(0, 0, 0, 75).bestPercent, null);
  // already safe for the term even if every remaining lecture is skipped
  assert.equal(C.termBudget(40, 40, 5, 75).canSkip, 5);
  assert.throws(() => C.termBudget(1, 2, -1, 75), RangeError);
});

test('summarize states', () => {
  assert.equal(C.summarize(45, 50, 75).state, 'safe');
  assert.equal(C.summarize(30, 40, 75).state, 'edge');
  assert.equal(C.summarize(20, 40, 75).state, 'below');
  assert.equal(C.summarize(10, 40, 75, 20).state, 'unreachable');
  assert.equal(C.summarize(20, 40, 75, 200).state, 'below');
  assert.equal(C.summarize(45, 50, 75, 40).term.canSkip, 17);
});

test('date helpers', () => {
  assert.ok(C.isISODate('2026-12-15'));
  assert.ok(C.isISODate('2028-02-29'));
  assert.ok(!C.isISODate('2027-02-29'));
  assert.ok(!C.isISODate('2026-13-01'));
  assert.ok(!C.isISODate('15-12-2026'));
  assert.ok(!C.isISODate(null));
  assert.equal(C.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(C.addDays('2027-03-01', -1), '2027-02-28');
  assert.equal(C.weekdayOf('2026-12-15'), 2); // Tuesday
  assert.equal(C.dateOfKey(C.lectureKey('s1', '2026-12-15', 0)), '2026-12-15');
});

const subjects = [
  { id: 'dbms', slots: [0, 1, 1, 0, 1, 0, 0] }, // Mon, Tue, Thu
  { id: 'os', slots: [0, 0, 2, 0, 0, 1, 0] }, // 2 on Tue, 1 on Fri
];

test('upcomingLectures expands the timetable in date order and skips holidays', () => {
  // 2026-12-14 is a Monday
  const list = C.upcomingLectures(subjects, '2026-12-14', '2026-12-20', []);
  assert.deepEqual(
    list.map((l) => l.subjectId + '@' + l.date + '#' + l.slot),
    [
      'dbms@2026-12-14#0',
      'dbms@2026-12-15#0', 'os@2026-12-15#0', 'os@2026-12-15#1',
      'dbms@2026-12-17#0',
      'os@2026-12-18#0',
    ],
  );
  const withHoliday = C.upcomingLectures(subjects, '2026-12-14', '2026-12-20', ['2026-12-15']);
  assert.equal(withHoliday.length, 3);
  assert.deepEqual(C.upcomingLectures(subjects, '2026-12-20', '2026-12-14', []), []);
  assert.throws(() => C.upcomingLectures(subjects, 'bad', '2026-12-14', []), RangeError);
});

function lecturesFor(n) {
  return Array.from({ length: n }, (_, i) => ({ key: 'k' + i }));
}

test('checkPlan: attending everything', () => {
  const r = C.checkPlan(30, 50, 75, lecturesFor(30), new Set(), 'always');
  assert.equal(r.ok, false); // below target at the start
  assert.equal(r.finalPercent, 75);
  assert.equal(r.firstBelowKey, 'k0');
  const end = C.checkPlan(30, 50, 75, lecturesFor(30), new Set(), 'end');
  assert.equal(end.ok, true);
});

test('checkPlan: strict rule catches a dip that the end rule allows', () => {
  // 30/40 = 75%. Skip the first, attend the next 9: 39/50 = 78% at the end.
  const lectures = lecturesFor(10);
  const plan = new Set(['k0']);
  assert.equal(C.checkPlan(30, 40, 75, lectures, plan, 'always').ok, false);
  assert.equal(C.checkPlan(30, 40, 75, lectures, plan, 'end').ok, true);
});

test('skipSafety agrees with safeSkips when nothing is planned', () => {
  const lectures = lecturesFor(5);
  const s = C.skipSafety(45, 50, 75, lectures, new Set(), 'always');
  assert.ok([...s.values()].every((v) => v.safe && !v.planned));
  const edge = C.skipSafety(30, 40, 75, lectures, new Set(), 'always');
  assert.equal(edge.get('k0').safe, false);
});

test('skipSafety: attending first earns later skips', () => {
  // 45/50 with 10 skips planned at the start lands exactly on 75% (45/60).
  const lectures = lecturesFor(20);
  const planned = new Set(Array.from({ length: 10 }, (_, i) => 'k' + i));
  const s = C.skipSafety(45, 50, 75, lectures, planned, 'always');
  assert.equal(s.get('k0').planned, true);
  assert.equal(s.get('k0').safe, true);
  assert.equal(s.get('k10').safe, false); // 45/61 would dip below
  assert.equal(s.get('k14').safe, true); // attend k10..k13 (49/64), skip k14 -> 49/65 = 75.4%
});

test('skipSafety: nothing is safe for a subject below target', () => {
  const s = C.skipSafety(20, 40, 75, lecturesFor(10), new Set(), 'always');
  assert.ok([...s.values()].every((v) => !v.safe));
});

test('skipSafety marks an over-planned schedule as unsafe', () => {
  const lectures = lecturesFor(3);
  const planned = new Set(['k0', 'k1', 'k2']);
  const s = C.skipSafety(30, 40, 75, lectures, planned, 'always');
  assert.ok([...s.values()].every((v) => v.planned && !v.safe));
});

// ---------- Regression tests for the audit fixes ----------

test('B1: a subject with no timetable slots is not "unreachable" once a term end is set', () => {
  const noSlots = [0, 0, 0, 0, 0, 0, 0];
  const remaining = C.remainingForSubject(noSlots, 0, true);
  assert.equal(remaining, null);
  const sum = C.summarize(20, 40, 75, remaining);
  assert.equal(sum.state, 'below');
  assert.equal(sum.term, null);
  assert.equal(sum.toRecover, 40);
  // Missing or malformed slots are treated the same way.
  assert.equal(C.remainingForSubject(undefined, 0, true), null);
  // With slots, the real count is used, and a genuinely short term is still unreachable.
  assert.equal(C.remainingForSubject([0, 1, 0, 0, 0, 0, 0], 3, true), 3);
  assert.equal(C.summarize(20, 40, 75, C.remainingForSubject([0, 1, 0, 0, 0, 0, 0], 3, true)).state, 'unreachable');
  // No term end: always unknown.
  assert.equal(C.remainingForSubject([0, 1, 0, 0, 0, 0, 0], 3, false), null);
});

test('S1: plan start depends on the date the counts cover, not a permanent flag', () => {
  assert.equal(C.planStartDate('2026-12-15', ''), '2026-12-15');
  assert.equal(C.planStartDate('2026-12-15', '2026-12-15'), '2026-12-16'); // today already logged
  assert.equal(C.planStartDate('2026-12-16', '2026-12-15'), '2026-12-16'); // next day: today counts again
  assert.equal(C.planStartDate('2026-12-31', '2026-12-31'), '2027-01-01');
  assert.equal(C.planStartDate('2026-12-15', 'garbage'), '2026-12-15');
  assert.throws(() => C.planStartDate('bad', ''), RangeError);
});

test('S1: old saved data with the todayCounted boolean migrates safely', () => {
  assert.equal(C.normalizeCountedThrough({ todayCounted: true }), '');
  assert.equal(C.normalizeCountedThrough({ todayCounted: false }), '');
  assert.equal(C.normalizeCountedThrough({ countedThrough: '2026-12-15' }), '2026-12-15');
  assert.equal(C.normalizeCountedThrough({ countedThrough: '2026-02-30' }), '');
  assert.equal(C.normalizeCountedThrough({ countedThrough: 5 }), '');
  assert.equal(C.normalizeCountedThrough(null), '');
});

test('S4: only files shaped like a Bunk Planner export are accepted for import', () => {
  assert.equal(C.looksLikeBackup({ version: 1, subjects: [] }), true);
  assert.equal(C.looksLikeBackup({ subjects: [{ name: 'DBMS', attended: 1, total: 2 }] }), true);
  assert.equal(C.looksLikeBackup(5), false);
  assert.equal(C.looksLikeBackup([]), false);
  assert.equal(C.looksLikeBackup(null), false);
  assert.equal(C.looksLikeBackup(undefined), false);
  assert.equal(C.looksLikeBackup({ foo: 1 }), false);
  assert.equal(C.looksLikeBackup({ name: 'pkg', version: '1.0.0', scripts: {} }), false);
  assert.equal(C.looksLikeBackup({ subjects: 'DBMS' }), false);
});