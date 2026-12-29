# Review Desk for VS Code

Shows Azure DevOps pull requests, branches and releases in a VS Code tab. It supports Azure DevOps over HTTPS. The pages come from `outputs/review-inbox`, the same source as the browser extension. It is published as [Review Desk for Azure DevOps](https://marketplace.visualstudio.com/items?itemName=AhmedMHussein.review-desk-azure-devops). See [INSTALL.md](INSTALL.md) to install and connect.

## Build

You need Node.js 24.4 or newer. In `tools/distribution`:

```sh
npm ci --ignore-scripts
npm test
npm run build:vscode
```

The `.vsix` is written to `outputs/private-distribution`.

## How it works

VS Code's web views cannot move between pages or show dialogs. The extension serves the pages from `127.0.0.1` on a random port and folder name, and shows them in a frame. `ide.js` sends the page's requests to the extension, which adds the token. The token never goes back to the page.

## Limits

- Plain HTTP servers are refused, because the token would be sent unprotected.
- One token is kept per server URL. Organizations on `dev.azure.com` share it.
- GitHub, GitLab and Bitbucket are available only in the browser extension.
- It does not run in VS Code for the Web.
