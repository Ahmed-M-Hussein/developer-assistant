# CodePush Desk

A small desktop app to manage CodePush over-the-air updates.

## Install

Download it from the [tools catalog](https://ahmed-m-hussein.github.io/developer-assistant/).

- **macOS** (Apple Silicon): extract the ZIP and move CodePush Desk to Applications. It is signed and notarized.
- **Windows** (x64): extract the ZIP and run `CodePush Desk.exe`. The build is self-signed, so SmartScreen may ask for confirmation.
- **Linux** (x64): extract the archive and run `CodePush Desk`. Saving a connection needs a keyring such as GNOME Keyring or KWallet.

## Providers

| Provider | Server |
| --- | --- |
| Codemagic | `https://codepush.pro` |
| Self-hosted | Any server that runs the open source [CodePush API](https://github.com/microsoft/code-push-server) |

Add one or more connections, each with its own access key. For Codemagic, create the key under **OTA Updates**, **Manage Access Keys**. Keys are encrypted with the operating system's key storage and are sent only to that connection's server.

## What it does

- Lists apps, deployments and deployment keys, and creates new ones.
- **Overview**: share of the app's users on the latest release, in total and per deployment.
- **Deployment labels**: press Edit in Overview to give a deployment your own label, such as "QA testers". It is saved on this computer and does not rename the deployment on the server.
- **Deployment order**: press Edit in Overview to move deployments up or down. The order is saved on this computer.
- **Releases**: history per deployment; open a release for its active, installed, pending and failed counts.
- **Users**: chart of how many users run each release or store build.
- Releases a bundle file or folder with a target app version, notes, rollout, and mandatory and disabled flags.
- Edits a release, raises its rollout, promotes it to another deployment, or rolls back to it.

It does not build the bundle. Create it first, for example:

```bash
npx react-native bundle --platform ios --dev false --entry-file index.js --bundle-output CodePush/main.jsbundle --assets-dest CodePush
```

If the app uses Hermes, compile the bundle to bytecode first, or release with the `code-push release-react` command, which does both steps.

Deleting apps, deployments or history is left to the provider's own tools.

## How user shares are counted

Total users are the devices CodePush currently counts as active, on any release or on the store build with no update. This is the same total the `code-push` CLI uses. Devices that never reported to CodePush are not included. **Installed** is different: it counts every install ever made of that release, so it is not used for the percentages.

**Pending** is downloads minus installs and failures: devices that have the update but have not applied it yet. Each deployment shows the pending count of its latest release.

## Run

```bash
npm install
npm run codepush-desk
```

Run these from the repository root.

## Package as a macOS app

`npm run codepush-desk:package` writes the app to `Tools/codepush-desk/dist/`, signed and notarized with the same certificate and `release-merger` notary profile as [Release Merger](../release-merger#package-as-a-macos-app). Pushing a `codepush-desk-v*` tag builds and publishes the Windows and Linux packages.

## Test

```bash
node --test test/codepush-desk.test.cjs
```
