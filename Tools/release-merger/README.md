# Release Merger

Desktop app (Electron, macOS) that merges a list of branches into a release branch, pausing on conflicts so you can resolve them.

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
