# Bunk Planner

An attendance planner for students who need to keep 75% (or any other cut-off) in every subject.

Live demo: https://shushant-kharate.github.io/bunk-planner/

## The problem

Most Indian engineering colleges require 75% attendance per subject, and falling short can mean being barred from exams. Students keep asking the same two questions: "How many lectures can I skip?" and "How many do I need to attend to get back above 75%?" Working it out by hand for six subjects every week is slow and easy to get wrong, and the portal only shows the current percentage.

## What it does

- **Per-subject status.** Enter lectures attended and total held. For each subject you see the current percentage, how many lectures in a row you can skip and stay at or above target, or how many in a row you must attend to get back.
- **Per-subject targets.** The default is 75%. You can change it globally or per subject (for example a lab with a different rule).
- **Weekly timetable.** Enter how many lectures of each subject you have on each weekday. The app then names actual dates: "Next lecture you can skip: next Tue (22 Dec)".
- **Term budget.** With a last-teaching-day date, it counts the lectures left and tells you the minimum you must attend and how many you can skip over the rest of the term.
- **What-if plan.** The Plan tab lists every upcoming lecture. Tap one to mark it as a planned skip; every other lecture is re-checked against your plan, and a projection table shows the final and lowest percentage per subject. You can also check whether skipping a whole day is safe.
- **Two rules for "safe".** Strict (never drop below target at any point, for colleges that check monthly) or end-of-term only (for colleges that check once).
- **Holidays** are left out of upcoming lectures.
- **Quick logging.** "Attended" and "Missed" buttons update counts after each lecture, with undo. Using them also tells the planner that today's lectures are already in your counts, so they are not counted twice; this resets the next day.
- **Offline and private.** No account, no server. Data stays in the browser's localStorage. A service worker caches the app so it works offline after the first visit. JSON export and import for backups.

## Edge cases handled

| Case | Behaviour |
|---|---|
| No lectures held yet (0/0) | Shows "No data"; safe skips is 0, because skipping the first lecture would put you at 0%. |
| Target 100% | Safe skips is 0. If a lecture has already been missed, recovery is reported as impossible instead of a huge number. |
| Target 0% | Any number of skips. |
| Already below target | Shows lectures needed in a row. Under the strict rule no lecture is marked safe to skip. Under the end-of-term rule, the Plan tab can still mark a skip as safe if you would be back at or above target by the end of the plan period. |
| Subject with no timetable slots | No term budget is shown for it (lectures left are unknown), instead of "Cannot reach target". |
| Cannot recover before term end | Says so and shows the best percentage still reachable. |
| Exactly on target | "On the edge": the next skip drops you below. |
| Decimal targets (e.g. 66.67%) | Compared with a small tolerance so float rounding does not flip results. |
| Attended > total, negative or fractional input | Rejected with a message. |
| Importing a JSON file that is not a Bunk Planner backup | Rejected with a message; current data is left as it was. |
| Term end date already in the past | Ignored, with a note saying so; the plan covers the next 28 days. |

## How the calculation works

With `a` lectures attended out of `t`, and target `p` (as a fraction):

- Safe skips now: the largest `k` with `a / (t + k) >= p`, which is `floor(a / p - t)`.
- Lectures to recover: the smallest `n` with `(a + n) / (t + n) >= p`, which is `ceil((p*t - a) / (1 - p))`.
- Term budget with `R` lectures left: you need `ceil(p * (t + R)) - a` more attended; the rest of `R` can be skipped.
- The what-if plan simulates the upcoming lectures in date order, attending every lecture you have not marked, and checks the rule you picked.

Attending first earns extra skips later: at 45/50, ten skips in a row land exactly on 75%, but after attending four more you can skip again. The plan view accounts for this.

All of this lives in `js/calc.js`, which has no DOM or storage code. The tests compare the closed-form formulas against a brute-force loop for every `a <= t <= 60` across 14 targets.

## Run locally

No build step and no dependencies.

```bash
# open directly
start index.html          # Windows; or just double-click the file

# or serve it (needed for the offline service worker)
npx serve .
# or
python -m http.server 5173
```

Opening `index.html` as a file works, but the service worker (offline mode) only registers over http/https.

## Tests

Requires Node.js 18 or newer.

```bash
npm test        # same as: node --test
```

## Deploy

It is a static folder, so any static host works. Deploy the contents of this directory as the site root.

- **Netlify**: drag the folder into the Netlify dashboard, or `npx netlify deploy --dir . --prod`.
- **Vercel**: `npx vercel --prod` from this folder; choose "Other" as the framework, no build command, output directory `.`.
- **GitHub Pages**: push to a repository, then Settings > Pages > Deploy from branch > `main` / root.

After changing any app file, bump `CACHE` in `sw.js` so returning visitors get the new version.

## Project structure

```
index.html            markup and tab layout
styles.css            mobile-first styles, light and dark
js/calc.js            attendance math and timetable expansion (pure, tested)
js/app.js             UI, localStorage, events
sw.js                 offline cache
manifest.webmanifest  install metadata
test/calc.test.js     node:test unit tests
```

## Limitations

- Data is per browser. Clearing site data deletes it; use Export for a backup.
- The planner assumes you attend every lecture you have not marked as a skip.
- Cancelled lectures and extra lectures are not predicted; update the counts when they happen.
- Some colleges round percentages (for example 74.5% counted as 75%). The app does not round; set the target to 74.5 if that is your college's rule.

## License

MIT
