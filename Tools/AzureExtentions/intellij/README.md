# Review Desk for IntelliJ

A tool window that shows the Review Desk pages inside JetBrains IDEs, version 2024.1 or later. It supports Azure DevOps over HTTPS. The pages come from `outputs/review-inbox`, the same source as the browser extension.

## Build

You need Java 17 and Node.js 24.4 or newer. The first build downloads the IntelliJ SDK (about 800 MB).

```sh
npm ci --prefix ../tools/distribution --ignore-scripts
./gradlew test buildPlugin
```

The plugin ZIP is written to `build/distributions`. Use `./gradlew runIde` to try it in a separate sandbox IDE.

## Install

In the IDE, open **Settings → Plugins**, select the gear icon, choose **Install Plugin from Disk** and pick the ZIP. Open **Review Desk** from the right tool window bar.

In Review Desk Settings, enter the server URL, collection, project, repository and an Azure DevOps personal access token with Code (Read & write) access. The token is saved in the IDE's Password Safe and is sent only to that server.

## Open in IDE

Changed files and the branch file browser have an **Open in IDE** button. It opens the project's own copy, and only from a clone whose remote matches the repository in Review Desk.

## Limits

- Plain HTTP servers are refused, because the token would be sent unprotected.
- One token is kept per server URL. Organizations on `dev.azure.com` share it.
- GitHub, GitLab, Bitbucket and settings export are available only in the browser extension.
- The IDE must run on a runtime with JCEF. Some Android Studio versions do not include it.
