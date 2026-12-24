# Azure Review Desk coverage inventory

Status key:
- **Sample-tested**: the workflow ran end to end against the built-in sample data (pages served from localhost, 2026-12-14).
- **Implemented**: the code exists but has not been exercised against Azure DevOps Server yet.
- **Pending**: not built yet.
- **Unsupported**: left to Azure DevOps (the page links there instead).

Nothing has been **verified live**. Every live call targets REST API 5.0 (Azure DevOps Server 2019), and endpoints marked `preview` use `5.0-preview.1`. Live write tests need an authorized test repository and author, reviewer, and maintainer identities. On business PRs, run read-only checks only.

| Area | Native action | Status | Notes |
| --- | --- | --- | --- |
| Labels | Ticket keys in labels link to the tracker | Sample-tested | A key such as `AD-1234` anywhere in a label opens the base URL configured for its prefix in Settings plus KEY (uppercased) in a new tab, on inbox rows, details panel, Overview, Edit PR and the release checklist. |
| Releases | Release checklist: paste identifiers (ad-1234…) and see which have a PR in the release | Sample-tested | Found (true, green) when a PR label, title or source branch contains the identifier as a whole word, e.g. "Ad-1234 login fix" (case-insensitive, never ad-12345); not found (false, red) otherwise. Labels are read per open PR when the list leaves them out across active and completed PRs. Items only mentioned in a PR title or branch are shown as a hint with "Label and add". The list is saved per release tag. |
| Releases | Tag many PRs at once; release view with readiness, progress, bulk approve / auto-complete / untag, release notes | Sample-tested | Inbox rows have checkboxes and a bulk bar (Add tag / Remove tag). `release.html?tag=` lists active and completed PRs with the tag, checks policies and conflicts per PR, and runs bulk actions 4 at a time with per-PR failure reporting. Auto-complete uses the first merge type the branch policy allows and keeps source branches. |
| Releases | Move all to branch | Sample-tested | Changes the target branch of the selected PRs, or of every open PR shown when none are selected. Checks that the branch exists, skips PRs already targeting it, reads each PR back to confirm, and reports failures per PR. Source branches and completed PRs are not changed. |
| Releases | Merge all to release | Sample-tested | Merges the selected PRs, or every PR shown when none are selected, into a chosen branch, one at a time. Skips PRs that are not ready and lists why. Moves PRs that target another branch first; a PR whose merge then fails stays moved. Stops a PR that received a new push, never overrides policies, uses the first merge type the branch policy allows, and reports failures per PR. |
| Releases | Copy branches | Sample-tested | Copies unique source branch names from the visible release PRs in table order, one per line. Select **All PRs** to include the entire release. |
| Branches | Browse files and history, compare branches, and manage branches from the action menu | Fixture-tested | The comparison reads both branch tips before showing changed files. Deletion requires typing the branch name and sends the expected tip to Azure DevOps. Setting the compare branch saves a local repository preference. Setting the default branch updates the repository. |
| Branches | Create a branch from an existing branch | Sample-tested | **New branch** starts at the selected branch’s latest commit. The form checks names and conflicts. The create request uses a zero `oldObjectId` so an existing branch cannot be overwritten. |
| Inbox | Labels on list rows | Sample-tested | Clicking a label filters the list by it. |
| Inbox | Any repository on the Azure DevOps server set in Settings | Sample-tested | A collection and repository picker lists repositories with `/_apis/git/repositories`. The choice is kept in every link (`c`, `p`, `r`) and remembered. Saved items are stored per repository. Listing collections needs server-level rights; without them the picker shows only the current collection. |
| Inbox | Active, completed and abandoned queues | Sample-tested | Loads the whole queue. Completed and abandoned PRs appear as each request of 100 finishes. The release view still reads only the 1,000 most recent completed PRs on Azure DevOps. |
| Inbox, Branches | Pages of 50 | Sample-tested | Search, filters and sorting run on the whole list before it is split into pages. The page number is kept in the URL. |
| Inbox | Personal views (created by me, assigned to me) | Sample-tested | Uses `connectionData` for the user's identity. |
| Inbox | Team view (assigned to my groups) | Sample-tested | Reads the user's nested group memberships as descriptors, then resolves them to the identity IDs used on reviewers. That is 2 identity calls, made once per session. |
| Inbox | Saved PRs, saved searches | Sample-tested | Stored in localStorage, per browser profile. |
| Inbox | Author, reviewer, branch, date and label filters | Sample-tested | |
| Inbox | Work-item and check filters | Sample-tested | Makes 2 requests per candidate PR, 6 at a time. |
| Inbox | Multi-text search, restored selection, filters and scroll | Sample-tested | State is kept in the URL. Scroll position is restored on reload or Back. |
| Authoring | Branch selection, default target | Sample-tested | Uses refs and repository `defaultBranch`. |
| Authoring | Fork selection | Sample-tested | Lists forks with the `forks` preview API, loads branches from the chosen fork, and sends `forkSource` on create. The duplicate check filters on the source repository. The change preview is not available for forks, because the 5.0 diff API works within one repository only. |
| Authoring | Template, Markdown preview | Sample-tested | Checks `.azuredevops/`, `.vsts/`, `docs/` and the repository root for the template. |
| Authoring | Duplicate detection | Sample-tested | Warns on the first submit. A second submit creates the PR anyway. |
| Authoring | Changed files and commit preview | Sample-tested | Uses `diffs/commits` and `commitsbatch`. |
| Authoring | Draft, reviewers, labels, work items on create | Sample-tested | Labels are added after the PR is created. A label that fails is reported. |
| Authoring | Retarget | Implemented | Uses `PATCH targetRefName`, then re-reads the PR. If the server ignores the change, the page reports that. |
| Overview | Next action and owner, labels, work items, reviewers, threads, checks, conflicts, auto-complete, activity | Sample-tested | |
| PR header | Copy title | Sample-tested | Copies the original PR title on every tab. Copy link remains separate. |
| PR header | Review decisions on active PRs | Sample-tested | The bar shows your current vote. Choose a decision and select **Submit vote**. The Vote tab keeps its dedicated form. Both check the PR revision and your previous vote before submitting, then read back the recorded vote. |
| PR header | Copy source and target branch names | Sample-tested | Both buttons copy the exact branch name without the Git ref prefix or fork details. |
| Labels | Add, edit and remove labels on Overview and Edit PR | Sample-tested | Editing replaces a label on this PR only. The editor verifies the new label before removing the original. If removal fails, both labels may remain. Unsaved title and description edits are preserved. |
| Files | Tree list with path, type and extension filters | Sample-tested | Shown as a flat list, not a folder tree. |
| Files | Unified and side-by-side diffs, whitespace, collapsible context, line numbers | Sample-tested | |
| Files | Keyboard navigation | Sample-tested | `j`/`k` move between files and `r` marks a file reviewed. |
| Files | Compare any two iterations | Sample-tested | Uses `$compareTo`. |
| Files | Review tracking that flags files changed since review | Sample-tested | Stored per browser, keyed by blob objectId. |
| Files | Image, binary, large file and rename handling | Sample-tested | Images use an octet-stream blob shown in `<img>`. Files over 1.5 MB link to Azure. |
| Discussion | General, inline, range and left-side (removed line) comments | Sample-tested | |
| Discussion | Outdated anchors | Implemented (partial) | Flags threads from older iterations. Azure's own line tracking is not reproduced. |
| Discussion | Stable thread links, open in original comparison, canonical Azure link | Sample-tested | |
| Discussion | Markdown, edit and delete own comments, status filter, likes | Sample-tested | |
| Discussion | Composing mentions | Sample-tested | Typing `@name` in any comment or description field offers directory matches and inserts `@<id>`. Mentions render with display names, looked up through the identities API when needed. |
| Discussion | Attachments, suggestions | Unsupported | Use Azure DevOps. |
| Reviewers | Directory search for people and groups, required or optional, remove | Sample-tested | Uses `_apis/identities?searchFilter=General`. |
| Reviewers | Group votes, outstanding decisions, my vote, vote-reset explanation | Sample-tested | The explanation reads the minimum-reviewer policy settings. |
| History | Commit details and file changes, SHA copy | Sample-tested | |
| History | Iteration comparison, force-push and retarget markers | Sample-tested | |
| History | Pushes after approval | Sample-tested | Vote times come from the system `VoteUpdate` threads that Azure DevOps writes on every vote. Each iteration lists the approvals that were standing when it was pushed. |
| Checks | Required and optional policies, build result and log links, external statuses, allowed merge types | Sample-tested | |
| Checks | Re-queue a build | Sample-tested | Re-reads the evaluation afterwards and shows the server state. |
| Checks | Conflict list | Sample-tested | |
| Checks | Conflict resolution | Unsupported | Links to the Azure conflict editor. |
| Lifecycle | Draft and publish, abandon and reactivate | Sample-tested | Abandon and reactivate re-read the PR to confirm the result. |
| Lifecycle | Merge readiness, merge types, message, branch deletion, work-item transition | Sample-tested | Sends both `mergeStrategy` and `squashMerge`, because 5.0 servers only read `squashMerge`. |
| Lifecycle | Stale merge rejection | Sample-tested | Completion is refused if `lastMergeSourceCommit` changed after the page loaded. |
| Lifecycle | Terminal result verification | Sample-tested | Polls for up to 30 seconds. An unclear result tells the user to reload and does not retry. |
| Lifecycle | Policy override with reason | Implemented | The checkbox is shown to everyone. The server enforces the bypass permission. |
| Lifecycle | Auto-complete set and cancel | Implemented | |
| Lifecycle | Revert and cherry-pick to a follow-up PR | Sample-tested | Uses the `reverts`/`cherryPicks` preview APIs, then opens a prefilled Create page. |
| Follow-up | Activity since last visit | Sample-tested | Kept per browser, with "New" markers in the Overview, Updates and Discussion pages. |
| Follow-up | Shareable PR, file and thread URLs, canonical Azure links | Sample-tested | |
| Follow-up | Follow and unfollow, notification preferences | Unsupported | Use Azure DevOps notification settings. |

## Still to verify (plan step 5)
- Live runs of every row above in an authorized test repository.
- Session expiry. Redirects are blocked and reported as "expired session", but this has not been tested against real single sign-on.
- Pagination with more than 100 PRs and more than 500 changed files.
- Concurrent edits. The title and description edit checks for this. Other writes rely on the server.
- Responsive layout below 760 px. Only a quick check has been done.
- Performance with large queues and the per-PR enrichment filters.
