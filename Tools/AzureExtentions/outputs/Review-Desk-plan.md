# Review Desk · Pull request coverage plan

The target is a complete author, reviewer, and maintainer workflow for an Azure DevOps repository. Each PR, comparison, and thread should have a stable Review Desk link. The inbox should retain search context when a reviewer opens a PR in another tab.

## Scope and acceptance

| Area | Deliverables | Acceptance example |
| --- | --- | --- |
| Inbox | Active, completed and abandoned queues, personal and team views, saved PRs and searches, combined author/reviewer/branch/date/label/work-item/policy filters, multi-text search, restored selection and scroll. | Find an abandoned PR, open its history, and return to the same filtered queue. |
| Authoring | Branch and fork selection, default target, templates and Markdown preview, duplicate detection, changed files and commit preview, drafts, publishing, reviewers, labels, work items and retargeting. | Create a draft from the correct branches, preview its changes, assign reviewers, link work, publish, and see the result on refresh. |
| Overview | Author, branches, work items, labels, outstanding reviews, unresolved threads, build and policy results, conflicts, auto-complete and activity history. | Identify the next action and its owner without leaving the PR. |
| Files | Tree and path/type filters, unified and side-by-side comparisons, whitespace controls, collapsible context, line numbers, keyboard navigation, any two iterations, file review tracking, image/binary/large-file behavior and rename handling. | Review three files, push an edit to one, and identify just the changed file on return. |
| Discussion | General, inline, range and removed-line comments, outdated anchors, stable thread links, Markdown, mentions, own-comment editing/deletion, status filters, reactions, attachments and suggestions where supported. | Follow a thread across revisions, reply, resolve, and return to its original comparison. |
| Reviewers | Directory lookup for people and groups, optional and required reviewers, team votes, policy assignments, outstanding decisions, user's vote, and vote-reset explanations. | Locate someone outside the active inbox and see which required decision is missing. |
| History | Commit details and file changes, SHA copying, iteration comparison, pushes after approval, retargeting and rewritten history. | Open a commit, inspect its changes, and compare two specific pushes. |
| Checks | Required and optional evaluations, build results and logs, external statuses, allowed merge types, retry eligibility, conflict list and supported conflict resolutions. | Explain a failing check, identify its revision and see the new server state after a permitted retry. |
| Lifecycle | Draft/publish, abandon/reactivate, merge readiness, merge options, message, branch deletion, work-item transitions, auto-complete, permission-gated override with reason, terminal result verification, revert and cherry-pick to a follow-up PR. | Reject a stale merge request, complete an approved revision, find the merged PR and prepare a revert. |
| Follow-up | Follow/unfollow, supported notification preferences, personal activity indicators and shareable PR/file/thread URLs plus canonical Azure links. | Share a precise review location and identify activity since the last visit. |

## Delivery and verification

1. Inventory native actions by PR state, role, API version, and installed extensions. Classify each as implemented, sample-tested, verified live, permission denied, unsupported, or pending. An untested feature stays unverified.
2. Implement discovery and authoring. Test identity/branch selection, draft creation, metadata, history search, and the return trip to the inbox.
3. Implement reviewer workflows. Test the three-file revision scenario, inline anchors, filters, changed votes, and large or non-text files.
4. Implement merge and recovery. Exercise blocked, stale, completed, and abandoned cases. Verify server state after submission and reconcile ambiguous outcomes before retrying.
5. Verify keyboard navigation, responsive layout, pagination, session expiry, concurrent edits, network failures, and performance. Use representative author/reviewer/maintainer identities and an authorized test repository for live write tests.

The release criterion is a passed workflow or an identified server limitation for each native action. Repository administration remains in Azure DevOps. Read-only verification is appropriate on business PRs. Write-path evidence should identify whether it came from sample data, a simulated server, or an authorized test repo.

Reference documentation: [Azure Repos review](https://learn.microsoft.com/en-us/azure/devops/repos/git/review-pull-requests), [branch policies](https://learn.microsoft.com/en-us/azure/devops/repos/git/branch-policies-overview), [completion and recovery](https://learn.microsoft.com/en-us/azure/devops/repos/git/complete-pull-requests).
