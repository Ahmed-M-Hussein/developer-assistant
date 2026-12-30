# Team View

Desktop app (Electron) that reads a year of git history and shows it as an animated annual recap: changes, change complexity, and per-developer commits and lines. Count by release, or by everything that landed on the main branch.

## Run

```bash
npm install
npm run team-view
```

1. Open **Release Stats → Settings** and choose **Count by**:
   - **Releases**: release pull requests merged into the first repository's main branch. Changes from the other repositories are added to those releases.
   - **All Changes**: every branch and direct commit that landed on each repository's main branch in the year, grouped by month.
2. Select **Add repository** for each repository. The main branch is detected (`origin/develop`, `origin/production`, `origin/main` or `origin/master`); edit it in the list if needed. In Releases mode, the repository marked **Releases** provides the releases; use the up arrow to pick another one.
3. Pick the year. In Releases mode, **Also include an unmerged release** lists remote `release/*` branches that are newer than the year's last merged release; pick one to count it from its branch tip.
4. Select **Sync all** in either area. One job fetches the main and release branches plus configured analytics branches on the same remote, then updates Team Analytics and Release Stats. If a fetch fails, the app warns you and uses local refs. **Dismiss** hides a warning until the next sync. You can switch areas while the job runs.

The last successful release report and its export data reopen after navigation or restart. If a refresh fails, the previous report stays visible with a warning. The dashboard remembers its tab and filters for that report during the session. Team Analytics uses its own date range and branch settings, so totals can differ from Release Stats.

The result shows in the window in two views:

- **Dashboard** (management follow-up), in tabs: **Overview** (headline numbers against the comparison year, year comparison table, changes per month for both years, changes per release or month), **Developers** (sortable table with the change against the comparison year; tick two to five to compare side by side), **Tickets** (one row per AD ticket across releases and repositories: who wrote and merged it, size, commits, fix and late flags, plus ticket coverage and new tickets per month), **Activity** (commits-per-day maps for the team and each developer), **Quality** (signals below), **Delivery** (time between releases, lead time, late additions, the release in progress) and **Releases** or **Months** (a scorecard). A filter bar above the tabs narrows every tab by months, release, person, repository, size, bug fix, late addition, or ticket and branch text; the comparison year is filtered the same way. Commits and lines are known per developer for the whole year only, so they follow the person filter alone.
- **Annual recap**: the animated year in releases.

Set **Compare with** to the year to compare against (default: the year before). Leave it empty, or pick a year without data, to compare the first and second half of the year instead.

Export the change rows or developer stats as JSON or CSV, save the dashboard as a **PDF summary**, or open either view in your browser. Both work offline: without Google Fonts the overview uses system fonts.

### Quality signals

All are read from git, so they are proxies, not defect counts:

- **Bug-fix share**: a change is a fix when its branch starts with `fix/`, `bugfix/` or `hotfix/` (or `fix-`), or its AD ticket branch says fix, issue, bug or crash.
- **Reverts**: `Revert "…"` commits in what shipped that year (a revert of a revert counts too).
- **Rework**: the same AD ticket shipped in more than one release or month.
- **Very large changes**: the complex share and the ten biggest changes.
- **Hotfix and follow-up releases**: a suffix after the release date (`2026-08-31-1`), or merged within 2 days of the previous release.
- **Churn**: lines deleted as a share of lines added.
- **Late additions**: changes merged into a release branch more than N days after its first merge (N is in Settings, default 3).

Your choices are remembered between runs.

## Team analytics

Select **Team Analytics** in the title bar for engineering analytics across the configured repositories. The overview links directly to the Action Center, team members and reviews. Use **Team Activity**, **Code Health** or **Settings** in the sidebar to find detailed views. The design, schema, formulas and limits are in [docs/team-analytics.md](docs/team-analytics.md).

- **Sync all** reads the configured branches of each repository with read-only git commands (`git log`, `git blame`) into a local SQLite file (`analytics.db` in the app's data folder). Later syncs read only new commits. File contents are never stored, and secret-looking values in commit messages are redacted before storage. Analytics and reports stay on this computer.
- **Pages**: Overview (22 KPIs, each against the previous period, with a definition and the commits behind it), Manager's Action Center (observations with evidence, confidence and a suggested action; acknowledge, dismiss, resolve, follow up, add notes and a review date), team members and profiles, comparison, activity trends, contribution types, commit analytics, code changes, churn, bug-fix indicators, reverts, testing, documentation, ownership (by commits, change volume, recency, files or `git blame`), knowledge distribution, bus factor, collaboration, repositories, modules, file hotspots, technical risks, performance reviews, reports and the metric dictionary.
- **Filters**: a date preset or custom range, plus repository, branch, developer, team, module, directory, language, extension and commit type. Every page and export uses them.
- **Identities**: a repository's `.mailmap`, then the email mapping in Settings › Identity Mapping, then the name aliases above. Bots and excluded paths (lock files, vendor, build output, generated files, binaries) are left out. A commit on several branches, in several repositories, or cherry-picked counts once.
- **Commit types** are estimated from Conventional Commit prefixes, message keywords and file paths, each with a confidence. Open a commit to correct its type.
- **Performance Reviews** has separate views for **Git Evidence**, **Manager Assessment** and **Previous Review**. Save from any view. Notes, reviews and the audit log are stored apart from git data and can be locked with a passcode in **Settings › Security and Audit**. There is no automatic score from git activity.
- **Roles and expectations** are editable in **Settings › Roles and Teams**. Assign a role to each member so their review shows the expectations for that role.
- **Saved reviews** keep the selected date range, git evidence, role and expectations as they were when saved. Later syncs and role edits leave that evidence intact. To replace it, select **Use current period instead** and save. Select **Back to saved evidence** to return without replacing it. An exported saved review uses its saved evidence.
- **Previous review** shows the member's latest other saved review ending on or before the current review's end date. Compare key git metrics, manager ratings and notes side by side.
- **Open Branches** lists work not merged into the main branch yet, with its developer, age, commits and whether it would merge cleanly. It uses git alone, so it works with any host and needs no token, but it cannot tell which branches have a pull request. **Update from server** fetches all branches and leaves out those deleted on the server; it downloads missing commits and updates only the main branch's remote ref in your clone.
- **Branch sync** is available under **Team Analytics → Settings → Data Synchronization**. Select **Sync all branches**, leave **Active within** at **0** for no limit, then choose **Save and sync**. This includes all local and remote branches, including release branches. Enter a positive number of days to restrict extra branches by their most recent commit. Configured branches always sync. The report period, history start and retention settings still apply. Choose **Configured branches only** to return to the original scope. **Include open branches** adds only unmerged feature work. Release Stats keeps its own branch selection.
- **Thank-you pages** offer 48 designs across Official, Awards, Casual, Celebration, Application, Nature, Minimal, and End of Year. Type your own **Title** to replace the large text of any design; it can be any length, and leaving it blank restores the design's text. Under **Colors**, change the page, title, text, detail and artwork colors of each design. Clear **Show top artwork** to remove the drawings and emblems from every page. Choose **Application → Commit Map** to show each developer’s daily commits for the selected year. Under **Commits and logo**, you can add a daily commit map, a monthly commit chart and your own logo (PNG, JPEG, WebP or SVG) to any design. Each category suggests a message based on the developer’s annual Git evidence. Team View ranks recurring work across the configured repositories, using module rules and changed folders. In flat projects it can use a Conventional Commit scope or the repository name. If there is too little evidence, the draft stays general. Suggestions run locally and exclude saved review notes. Write a shared message or save personal edits separately for each category. Open a page to edit its message and highlights for that year. Select the recipients to generate one PDF with an A4 page per person. By default each page uses one of 10 ready-made, certificate-style messages, chosen from the person's top statistics (for example, test updates lead to a message about quality); teammates get different ones where possible. Choose **Describe each person’s work** for messages about their recurring work instead. Those come in six tones (Formal, Warm, Cheerful, Short, By the numbers and Looking back) with four wordings each; teammates start with different wordings. Set a tone for everyone with **Way of saying it**, or open a page to pick an exact wording. You can also pick any ready-made message yourself, and change the opening line above the name. Messages can be any length. Set **Message text size** from 50% to 200%; a message too long for its page is made smaller to fit. Drafts stay on this computer. Each page prints the person's **top 4 of 10 statistics** (the counts where they stand highest in the team). Choose the same statistics for everyone, or open a page to change one person's.
- **Reports**: executive, daily, weekly, monthly, quarterly, individual, review, ownership, risk, health and knowledge, exported as PDF, Excel or CSV with the period, filters, definitions and the limits of git data.
- **Demo mode** (Settings › Data Synchronization) shows generated sample data, labelled on every page.

Git cannot show code review quality, production incidents, test coverage, delivery against plans, or work done outside the repositories. The Metric Dictionary lists the data source each of those would need.

## How it counts

- **Release** (Releases mode): a `Pull request #N: Release/…` (Bitbucket) or `Merged PR N: release/…` (Azure DevOps) merge into the main branch. The last release before the year is the baseline. Two pull requests with the same release name count once.
- **Change**: one Jira ticket (`AD-xxxxx`), or one branch without a ticket (`Merge branch 'X'` or `Merge remote-tracking branch 'origin/X'`). In Releases mode, branches reverted from a release are skipped, and when a release has no feature merges, the features committed straight onto the release branch are counted from their sync merges. In Git overall mode, a release pull request counts as the branches merged into it, a direct commit is a change of its own, and the same ticket in the same month counts once.
- **Developer**: whoever wrote most of a change's commits. **Merger**: the author of the merge that brought it in.
- **Other repositories** (Releases mode): each of their changes after the baseline counts in the first release merged on or after it landed. If that release, or the one before, has the same ticket, its files and lines are added to that change.
- **Complexity** and **commits and lines** use the limits and skipped files in Settings.

## Settings

Select **Settings** to edit, saved on this computer:

- The title shown in the overview and dashboard.
- Late addition threshold in days (default 3).
- Complexity limits (default: simple is up to 3 files and under 100 lines; medium is up to 15 files and 500 lines; anything bigger is complex).
- Name aliases, one per line: `pattern => Real Name`. The pattern is a case-insensitive regular expression matched against the git author name.
- Skipped files (lock files, `.pbxproj`, `.snap`), and files skipped only from developer line counts (`patches/`).

## Check

```bash
npm test -w team-view
```

The tests build small local Git repositories with synthetic commits. They check release merges, an unmerged release, alias handling, and matching tickets across repositories. All Changes mode counts only the commits reachable from the configured branches.

- Release fixtures exercise both Azure DevOps and Bitbucket merge message formats.
- The dashboard rules (bug-fix detection, late additions, lead time, cadence, hotfix releases, merger counts) are checked on small fixed examples.
- Team analytics (`test-analytics.js`) builds a small git repository in a temporary folder and checks renames, created and deleted files, quoted paths, `.mailmap`, bots, exclusions, co-authors, reverts, merges, cherry-picks, secret redaction, incremental sync, classification, bus factor, short-term churn, empty periods, filters and every report. It also checks review snapshot persistence and refresh, role expectations, previous-review lookup, report evidence and passcode protection.

## Package as a macOS app

```bash
npm run team-view:package
```

The app is written to `Tools/team-view/dist/`. Signing and notarization use the same setup as [Release Merger](../release-merger#package-as-a-macos-app).
