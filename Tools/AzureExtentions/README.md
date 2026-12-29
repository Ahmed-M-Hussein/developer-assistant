# Review Desk

Review Desk brings Azure DevOps, GitHub, GitLab and Bitbucket into one browser extension. Select one connection at a time in **Settings → Provider**. The inbox, PR workspace, branch browser, releases, saved searches and light and dark themes use the same layout for every provider.

## Install

- **Chrome or Edge** — Extract [Review Desk for Chrome](downloads/Review-Desk-2.4.0.zip), enable Developer mode on the browser's Extensions page and select **Load unpacked**. Choose the folder containing `manifest.json`.
- **Firefox 140 or later** — Download [Review Desk for Firefox](downloads/Review-Desk-2.4.0-Firefox.zip). Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and select the ZIP. This unsigned build lasts until Firefox restarts.
- **IntelliJ and other JetBrains IDEs** — Preview, Azure DevOps only. Download the [IntelliJ plugin](https://github.com/Ahmed-M-Hussein/developer-assistant/releases/tag/review-desk-intellij-v2.4.2) and follow its [install guide](intellij/INSTALL.md). To build it yourself, see [intellij](intellij/README.md).
- **VS Code** — Preview, Azure DevOps only. Install [Review Desk for Azure DevOps](https://marketplace.visualstudio.com/items?itemName=AhmedMHussein.review-desk-azure-devops) from the Marketplace and follow its [setup guide](vscode/INSTALL.md). To build it yourself, see [vscode](vscode/README.md).

## Connect a repository

Open Review Desk from the extensions menu. Choose a provider and enter the web server URL, including any installation path. Leave off the repository and API suffix. Enter the repository name separately, without `.git`.

| Provider | Server | Project field | Authentication |
| --- | --- | --- | --- |
| Azure DevOps | Azure organization host or Server base URL | Collection and project | Sign in through the same browser |
| GitHub | `https://github.com` or GitHub Enterprise Server | Owner or organization | Personal access token |
| GitLab | `https://gitlab.com` or GitLab Self-Managed | Namespace, including any subgroups | Personal access token |
| Bitbucket Cloud | `https://bitbucket.org` | Workspace | Atlassian email and scoped API token |
| Bitbucket Data Center | HTTPS server URL | Project key | Username and personal access token |

Choose **Save connection** and approve browser access to the API host. Open **Pull requests**. Use the repository picker or type `owner / repository` to switch repositories. Saving another connection replaces the current one. Reopen existing review tabs after changing providers.

Tokens are held in extension session storage and excluded from exports. Re-enter the token in Settings after restarting the browser. Check the server URL before entering a token, especially after importing settings. Grant read access to repositories, pull requests, account identity and checks as needed. Grant write access only for actions you intend to perform.

## Review a change

Filter the inbox by author, reviewer, branch or status. Open a request to inspect files, leave comments, submit a review or check the build status. Use **Edit PR** for title, description and target branch. **Lifecycle** contains merge and close actions. GitLab merge requests appear as pull requests in this interface.

Pull requests and branches are shown 50 to a page. Search, filters and sorting cover every page. Long completed and abandoned lists keep loading in the background, and the count says **so far** until every pull request is included.

The host enforces permissions, protected branches and merge rules. Confirm approvals and required checks there before merging. The provider link opens the original request.

### Provider differences

- The new integrations show the latest revision. Historical Azure iterations, group filters, required reviewers, work items, auto-complete, policy overrides, recovery actions and build requeue remain Azure-specific. Review fork changes on the provider if the source revision is inaccessible.
- GitHub supports approval and requesting changes. Use GitHub to dismiss reviews, resolve threads or change draft status. Replies to general GitHub comments are posted to the PR conversation.
- GitLab supports approving and withdrawing approval. GitLab and Bitbucket Cloud support resolving threads where the provider permits it.
- Bitbucket release labels are local to this browser. Bitbucket Data Center branch deletion and ancestry checks require the host. Branch list divergence counts are Azure-specific.
- **Move all to branch** in the Releases view changes the target branch of the selected PRs, or of every open PR shown. Each PR is read back to confirm the change.
- **Merge all to release** in the Releases view merges the selected PRs, or every PR shown, into the release branch you choose. PRs that are not ready are skipped. PRs that target another branch are moved first. They merge one at a time, source branches are kept, and failures are listed per PR.
- Release checklist, local review marks, ticket patterns and saved searches remain available. Provider list responses may omit votes or checks. Open the PR for details.

## Build and verify

From `tools/distribution`, run `npm ci --ignore-scripts`, `npm run build:catalog`, then `npm test`. Set `CHROME_PATH` to a Chromium executable that supports loading unpacked extensions. The build uses Node.js 24.4 or later and zip/unzip on Unix or tar.exe on Windows. The tests use simulated API responses and an isolated Chromium profile. Live hosted and self-managed servers require separate verification.
