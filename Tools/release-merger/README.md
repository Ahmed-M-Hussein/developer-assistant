# Release Merger

Desktop app (Electron) that merges a list of branches into a release branch, pausing on conflicts so you can resolve them.

On macOS and Windows, enter a release branch and select **Copy branch & open NitroHub Queue**. Release Merger copies the destination branch to the clipboard and opens the installed NitroHub Agent at `nitrohub://queue`. Paste the branch into your workflow input. This requires an agent build with Queue link support. Nothing is queued or run automatically.

## Run

```bash
npm install
npm run release-merger
```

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
