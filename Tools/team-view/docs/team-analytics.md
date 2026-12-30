# Team analytics: design

Team analytics is the second area of the Team View app. It turns local git history from one or more repositories into a team lead's dashboard: activity, contributors, engineering practices, code ownership, collaboration, repository health, an action center, review preparation and reports.

Git history is the only automated source. Everything the app shows is either measured from git, calculated from those measurements, estimated from patterns (for example, a commit's type from its message), or typed in by the manager. The app labels which is which, and it never turns git activity into a performance score.

## 1. Product requirements

**User.** A team lead who wants to understand what the team is working on, who knows which parts of the code, where the risks are, and what to bring to one-on-ones and reviews.

**Goals.**

- Show what changed in a period and how it compares with the period before.
- Give each contributor a profile built from evidence, with links to the commits behind every statement.
- Show who has worked on each module, where knowledge sits with one person, and the bus factor.
- Flag files and modules that change often, are corrected often or are owned by one person.
- Turn these into a short list of actions the lead can acknowledge, dismiss, resolve or follow up.
- Help prepare reviews: git evidence per dimension next to the manager's own notes and ratings, kept apart.

**Non-goals.** The app does not measure productivity, working hours, delivery, quality of reviews, test coverage, production defects, business value or wellbeing. Where a lead would expect one of these, the app says which data source would be needed.

**Principles.**

- More commits or more lines are not better. Deltas are coloured only where a direction is clearly better (for example, fewer reverts), and even then they are signals to ask about.
- Compare a person with their own earlier periods before comparing people. There is no leaderboard.
- Every insight shows the numbers and commits it came from, and how confident the app is.
- Everything runs locally. Nothing is sent to any external service.

## 2. Features

| Area | Features |
|---|---|
| Overview | 22 KPI cards with previous period, change, sparkline, definition and drill-down to commits; team activity trend; what changed |
| Manager's Action Center | 14 rules for risks, recognition and context; evidence, commits, confidence, suggested action; acknowledge, dismiss, resolve, follow-up, notes, review date |
| My Team | Members table; member profiles (sections A–F of the brief); comparison of contributors, repositories or modules against the team median and each person's own previous period |
| Engineering Activity | Daily, weekly, monthly, quarterly trends; active contributors; consistency; frequency and size distributions; additions vs deletions; net growth; distribution by member, repository, module; concentration; calendar heatmap |
| Engineering Practices | Churn and short-term churn; bug-fix indicators; reverts; testing (test-to-production ratio); documentation; commit message quality and Conventional Commit compliance; large commits |
| Code Ownership | Ownership matrix with five methods (commits, change volume, recency-weighted, unique files, git blame on demand); knowledge distribution; bus factor per repository and module; recommendations |
| Collaboration | Shared-file matrix, developer-to-module matrix, collaboration network, co-authored commits, sequential edits, isolated areas; all labelled as inferred |
| Repository Health | Repositories, modules (with criticality), file hotspots, risk assessment with transparent factors |
| Performance Reviews | Ten dimensions with evidence, metrics, trend, commits, confidence and discussion points; optional manual ratings and notes; configurable rubric; stored separately |
| Reports | Daily, weekly, monthly, quarterly, individual, review, ownership, risk, repository health and knowledge reports, with filters, definitions and limitations; PDF, Excel and CSV |
| Metric dictionary | Every metric with formula, source, unit, aggregation, interpretation, confidence, limitations, misleading cases and management use; a list of metrics git cannot provide |
| Settings | Repositories and branches, teams, identity mapping and bots, exclusion rules, metric configuration, alert thresholds, data sync and retention, passcode and audit log |

## 3. Layout

- **Title bar:** switch between Release Stats and Team Analytics.
- **Toolbar:** search people, modules, files and commits.
- **Period and filters:** choose a preset or custom date range. Open Filters to narrow by repository, branch, developer, team, module, directory, language, extension or commit type.
- **Sidebar:** open Overview, Action Center, Team Members, Performance Reviews and Reports directly. Expand Team Activity, Code Health or Settings for detailed pages.
- **Overview:** links to common tasks and four headline metrics. Open More Metrics for the full set. Charts and tables provide additional detail.
- **Side panel:** drill-down. Selecting a KPI, bar, cell or row opens the commits behind it.

## 4. Architecture

```
git (read-only) ─► ingest.js ─► SQLite (analytics.db) ─► engine.js ─► IPC ─► team.js (pages)
                   parse log      repos, commits,          normalize       main      render charts,
                   numstat,       tags, identities,        classify        process   tables, panels
                   renames,       insight status,          metrics
                   co-authors     reviews, audit           insights.js
                                                           reports.js ─► PDF / Excel / CSV
```

| Layer | File | Role |
|---|---|---|
| Git ingestion | `analytics/ingest.js` | Runs `git log` per branch, incrementally from stored tips; parses commits, files, renames, creations, deletions, co-authors; reads tags; redacts secrets in messages |
| Storage | `analytics/db.js` | SQLite through Node's built-in `node:sqlite`; schema below |
| Normalization | `analytics/engine.js` (`normalize`) | Identity mapping, bots, exclusions, duplicate commits, modules, languages, timezone |
| Classification | `analytics/classify.js` | Commit type with confidence and reason; manual overrides |
| Analytics and metrics | `analytics/engine.js` | Pure functions over normalized commits; every page's view model |
| Insights | `analytics/insights.js` | Action Center rules and summaries |
| Dictionary | `analytics/dictionary.js` | Metric definitions shown in the app and in reports |
| Reporting | `analytics/reports.js` | Report HTML, CSV and Excel (SpreadsheetML) |
| Thank-you pages | `analytics/thanks.js`, `analytics/recognition.js`, `analytics/wording.js`, `analytics/statistics.js` | 48 A4 designs in 8 categories, each with an editable title (`given.title`, sized to its space by `fitTitle`) and colors (`given.colors[design]`; `PALETTES` holds the originals), and print styles shared by the preview and PDF. Any design can add a daily commit map, a monthly commit chart and an uploaded logo, which the app redraws as a PNG and keeps with the draft. Local TF-IDF ranking identifies distinctive features from changed paths, recurring workdays and matching commit descriptions. Positive evaluation signals help choose highlights. Only curated topics and readable feature names appear in drafts. Each category has a different voice and suggests different contributions first. They never read saved review notes or ratings. `readyMade` in `wording.js` has one general message per statistic; `statistics.js` picks each developer's (`stats.match`), and `given.matched` prints it. Messages have no length limit. The app measures each page and reduces the message when it would overflow, and sends that reduction (`given.fit`) with the export because the print window runs no scripts. Personal edits are keyed by developer, year, and category and take priority over the automatic or shared default. |
| API | `main.js` IPC handlers | `ta.*` calls listed below |
| Frontend | `team.html`, `team.js`, `team.css` | Sidebar app, charts in plain SVG |

The engine is pure and runs in the main process, so it is tested in Node without Electron. Future integrations (Jira, Azure DevOps, GitHub, GitLab, SonarQube, CI/CD, HR) would add an ingestion module and tables keyed by commit hash, ticket key or person, without changing the git layers.

## 5. Technology

Electron (already used), Node's built-in `node:sqlite` (no native build step), plain SVG charts, no frontend framework. The app is a local desktop tool for one lead with one or a few repositories, so a server, a separate database or a chart library would add moving parts without benefit.

At the scale in the brief (millions of commits), the next steps would be: per-file rows instead of a JSON column, pre-aggregated daily tables per developer and module, and a worker thread for analysis.

## 6. Database schema

```sql
repos(id PK, path UNIQUE, name, branches JSON, tips JSON, last_sync, commits)
commits(repo_id, hash, parents, author_name, author_email, committer_name, committer_email,
        author_date, commit_date, subject, body, branch, files JSON, PRIMARY KEY(repo_id, hash))
tags(repo_id, name, hash, date, PRIMARY KEY(repo_id, name))
overrides(repo_id, hash, type, PRIMARY KEY(repo_id, hash))          -- manual commit type
insights(id PK, status, note, review_date, follow_up, first_seen, updated)
reviews(developer, period, data JSON, updated, PRIMARY KEY(developer, period))  -- manual only
criticality(module PK, level)
audit(ts, action, detail)
```

`files` holds `[path, oldPath, added, deleted, status]` per file. Settings (identity mapping, teams, exclusions, thresholds, rubric) live in the app's `config.json`.

## 7. Git extraction

- `git log <branch> --not <stored tips> -M --numstat --summary --format=…` per configured branch. The first sync reads history since the configured start date; later syncs read only new commits.
- **Sync all branches** asks each remote for its heads, downloads missing commits without writing refs (names that differ only in case cannot coexist on macOS or Windows disks), and combines them with local branches. A single `git log --stdin` walk excludes configured history. Extra commits replace the previous `open_work` snapshot on each successful sync. The `branchDays` setting filters extra branches by tip date. Zero means no age limit. Deleted remote branches are excluded after a successful server refresh, while local branches remain eligible.
- Commits are keyed by repository and hash, so a commit reachable from several branches is stored once.
- Merge commits are stored without file stats (git shows no diff for them by default) and are excluded from size metrics; a setting includes them in commit counts.
- Renames: `{old => new}` paths are expanded; the new path is used and the old path kept for history.
- Cherry-picks and rebased copies: commits with the same author email, author time and subject are counted once.
- Squash merges are attributed to the squashed commit's author, which is all git records.
- Co-authors come from `Co-authored-by:` trailers.
- `.mailmap` is applied by git (`%aN`, `%aE`); the app's identity mapping is applied on top.
- Commit messages are scanned for secret-looking values (private keys, AWS keys, `password=`) and those values are redacted before storage. File contents are never read except by on-demand `git blame`, which counts lines and stores nothing.

## 8. KPIs

Total contributors, active contributors, repositories, commits, commits per active contributor, lines added, lines deleted, net change, files changed, average and median commit size, active contribution days, bug-fix, feature and refactoring commits, revert rate, churn rate, test-related changes, documentation changes, knowledge concentration, high-risk files, bus factor. Each is defined in the in-app metric dictionary.

## 9. Formulas (main ones)

| Metric | Formula |
|---|---|
| Active contributor | Author of at least one non-merge commit in the period |
| Commit size | Lines added + deleted in included files |
| Churn rate | Lines deleted ÷ lines added |
| Short-term churn | For each file, consecutive changes within N days (default 21): Σ min(earlier lines added, later lines deleted) ÷ lines added |
| Revert rate | Revert commits ÷ non-merge commits |
| Bug-fix ratio | Commits classified as bug fix ÷ non-merge commits |
| Test-to-production ratio | Lines changed in test files ÷ lines changed in other code files |
| Ownership share | A developer's value ÷ module total, where value is commits, lines changed, lines changed × 0.5^(age ÷ half-life), unique files, or current blamed lines |
| Knowledge concentration | Modules (with at least the minimum number of changes) whose top contributor holds ≥ 75% of change volume ÷ such modules |
| Bus factor | Remove the developer who covers the most files, repeatedly, until more than half the files have no remaining developer with ≥ 25% of their change volume; the number removed |
| File risk | Mean percentile of change frequency, churn, corrective changes, reverts, ownership concentration, few active maintainers and recent volume, × module criticality (1, 1.25 or 1.5) |

Zero denominators give "—", not 0. Values from fewer than 5 commits are marked as a small sample.

## 10. Accuracy and limits

- Attribution goes to the commit author. Pair work, squash merges and commits made on someone's behalf are misattributed.
- Commit type is estimated from the message and files; confidence is shown and can be corrected.
- Lines are not effort, and commits are not value.
- A fix commit does not mean its author caused the bug; a revert does not mean the original author did poor work.
- Ownership is history of changes, not proof of knowledge or responsibility.
- Shared files suggest, but do not prove, collaboration.
- Branch filtering uses the branch a commit was first found on.

## 11. API (IPC)

| Call | Returns |
|---|---|
| `ta.status` | Repositories, sync state, data range, settings |
| `sync({options, full, join})` | Fetches once per repository and updates both areas. A second caller joins the active job. Progress events use `progress`. |
| `syncState` | Returns shared progress, warnings and the last successful release report. HTML and export data are cached locally. |
| `ta.view({page, scope})` | View model for a page (scope = date range, compare, filters) |
| `ta.commits({scope, drill})` | Commits behind a drill-down (max 500) |
| `ta.search({q})` | People, modules, files and commits matching the text |
| `ta.blame({module})` | Current line ownership of a module by `git blame` |
| `ta.insight({id, patch})` | Updates an insight's status, note, review date or follow-up |
| `ta.override({repo, hash, type})` | Manual commit type |
| `ta.review({dev, period, data, scope, refresh})` | Saves manager notes, ratings and the evidence snapshot. Set `refresh` to replace existing evidence. Requires the passcode when configured. |
| `ta.criticality({module, level})` | Module criticality |
| `ta.settings(patch)` | Saves analytics settings |
| `ta.report({kind, scope, format})` | Writes a PDF, Excel or CSV report |
| `ta.branches({days, update})` | Unmerged branches read from git (`analytics/branches.js`); `update` fetches from the server first |
| `ta.includeOpen(on)` | Turns open-branch commits on or off in all analytics; they are stored apart from the main history (`open_work`) |
| `ta.thanksPreview({year, pages, template})` | Returns the page HTML for each developer, in one design or all of them |
| `ta.thanksExport({year, template, pages})` | Writes a PDF with one A4 page per developer |
| `ta.unlock({passcode})`, `ta.audit` | Passcode check, audit log |
| `ta.demo(on)` | Turns labelled demo data on or off |

## 12. Roadmap

1. Ingestion, identity mapping, storage, overview, activity, profiles.
2. Classification, churn, practices, ownership, knowledge distribution, repository health.
3. Action Center, insights, comparisons, review preparation, reports.
4. Tests, security (passcode, audit, redaction, retention), documentation, integration points.

## 13. MVP scope (this version)

All four phases in a first working form, on local repositories, with demo data available for trying the app without a repository.

## 14. Phase 5 complete · Fair member evaluation

1. **Role-based expectations.** Settings › Roles and Teams stores role definitions in `roles` and assignments in `memberRoles`. Reviews show the selected member's role and its expectations.
2. **Review snapshots.** Saving a review captures its date range, filters, Git evidence for each dimension, role and expectations alongside the manager's notes and ratings. Later saves keep the snapshot unless the manager selects **Use current period instead** and saves. **Back to saved evidence** returns to the saved snapshot. Review exports use the saved period, filters and evidence.
3. **Previous review.** The comparison uses the member's latest other saved review ending on or before this review's end date. It shows key Git metrics, ratings and notes alongside the current review.

`npm test` covers snapshot persistence across a real Git sync, explicit refresh, role changes, previous-review selection, report evidence and passcode protection. The Electron workflow was checked with synthetic data, including role assignment, reopening a saved review, switching evidence views, comparing two reviews, exporting a PDF and unlocking a passcode-protected review.
