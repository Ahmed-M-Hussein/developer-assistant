# Release Merger

Desktop app (Electron, macOS) that merges a list of branches into a release branch, pausing on conflicts so you can resolve them.

## Run

```bash
npm install
npm run release-merger
```

## AI conflict resolution

Select **AI** in the title bar to choose a provider (Claude or OpenAI, including Codex models), a model, and an API key. Keys are encrypted with the system keychain (Electron `safeStorage`) and never reach the page.

- **Resolve with AI** on the conflict card: the AI rewrites the conflicted files, they open in VS Code for review, then you select Continue.
- **Auto-merge with AI** in Merge setup: conflicts are resolved and committed without stopping. If the AI can't resolve a file (binary, deleted on one side, over 300 KB, or markers left), the run pauses for manual resolution as usual.

Conflicted file contents are sent to the chosen provider.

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
