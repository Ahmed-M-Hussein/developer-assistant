# Developer Assistant

A monorepo of small tools for everyday developer work.

**Tools catalog:** https://ahmed-m-hussein.github.io/developer-assistant/

## Tools

| Tool | Description |
| --- | --- |
| [Release Merger](Tools/release-merger) | Desktop app (macOS, Windows, Linux) that merges a list of branches into a release branch, pausing on conflicts. |
| [CodePush Desk](Tools/codepush-desk) | Desktop app that manages CodePush releases on Codemagic or a self-hosted server. |
| [Year Overview](Tools/year-overview) | Desktop app that turns a year of git history, by release or overall, into an animated overview with per-developer stats. |
| [Review Desk](Tools/AzureExtentions) | Review pull requests in Azure DevOps, GitHub, GitLab and Bitbucket with one Chrome or Firefox extension. |
| [NitroHub](https://ahmed-m-hussein.github.io/NitroHub.io/download.html) | Turn your phone or tablet into a control deck for your Mac or Windows PC. [Learn how to use workflows](https://ahmed-m-hussein.github.io/developer-assistant/Tools/nitrohub/workflows.html). |

## Layout

- `index.html` is the static catalog page, served by GitHub Pages from the root of `main`.
- Local tools are npm workspaces under `Tools/*`. `Tools/nitrohub/` redirects visitors to NitroHub's download page.
