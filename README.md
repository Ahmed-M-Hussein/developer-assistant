# Developer Assistant

A monorepo of small tools for everyday developer work.

**Tools catalog:** https://ahmed-m-hussein.github.io/developer-assistant/

## Tools

| Tool | Description |
| --- | --- |
| [Release Merger](Tools/release-merger) | Desktop app (macOS, Windows, Linux) that merges a list of branches into a release branch, pausing on conflicts. |
| [Azure Review Desk](Tools/AzureExtentions) | Chrome and Firefox extension to search, review and complete Azure DevOps pull requests. |

## Layout

- `index.html` is the static catalog page, served by GitHub Pages from the root of `main`.
- `Tools/<tool>/` holds each tool. Tools are npm workspaces (`Tools/*`).
