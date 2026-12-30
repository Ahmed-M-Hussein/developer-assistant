# Release Merger

Desktop app (Electron) that merges a list of branches into a release branch, pausing on conflicts so you can resolve them.

On macOS and Windows, enter a release branch and select **Copy branch & open NitroHub Queue**. Release Merger copies the destination branch to the clipboard and opens the installed NitroHub Agent at `nitrohub://queue`. Paste the branch into your workflow input. This requires an agent build with Queue link support. Nothing is queued or run automatically.

## Run

```bash
npm install
npm run release-merger
```

## AI conflict resolution

Select **AI** in the title bar to choose a provider (Claude or OpenAI, including Codex models), a model, and an API key. Keys are encrypted with the system keychain (Electron `safeStorage`) and never reach the page.

- **Resolve with AI** on the conflict card: the AI rewrites the conflicted files, they open in VS Code for review, then you select Continue.
- **Auto-merge with AI** in Merge setup: conflicts are resolved and committed without stopping. If the AI can't resolve a file (binary, deleted on one side, over 300 KB, or markers left), the run pauses for manual resolution as usual.

- **Merge rules** in AI settings: extra instructions added to every AI resolution (for example, "keep the release branch version in package.json"). They override the default rules.

- **Commit message for AI-resolved merges** in AI settings. Placeholders: `{branch}`, `{release}`, `{files}`, `{provider}`, `{model}`. Leave it empty for Git's default. Clean merges and merges you resolve yourself keep Git's default message.

Conflicted file contents are sent to the chosen provider.

**Report AI output** in AI settings, and in the main view once AI has worked on a run, opens a public GitHub issue. Nothing is sent until you submit it there.

## Package as a macOS app

```bash
npm run release-merger:package
```

The app is written to `Tools/release-merger/dist/`.

Packaging signs with the `Developer ID Application` certificate in your keychain and notarizes the app. One-time setup:

1. Create a Developer ID Application certificate (Account Holder only, at developer.apple.com) and install it in your login keychain.
2. Store notarization credentials under the profile name the script uses:

```bash
xcrun notarytool store-credentials release-merger --apple-id <apple-id> --team-id <TEAMID>
```
