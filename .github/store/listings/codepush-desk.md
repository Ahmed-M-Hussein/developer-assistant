# CodePush Desk

Draft Microsoft Store listing. Store ID `9NFRKP3GQK6J`.

## Description

Requires an account and access key for Codemagic or for your own CodePush-compatible server. This is an independent app. It is not made or endorsed by Microsoft or Codemagic.

CodePush Desk manages over-the-air updates for your mobile apps from a desktop window instead of the command line.

See what share of your users run the latest release, in total and for each deployment. Open a release to check its active, installed, pending and failed counts.

When an update is ready, choose the bundle file or folder, set the app version it targets, add notes and pick a rollout percentage. Later, raise the rollout, promote the release to another deployment, or roll back to an earlier one.

Work with several servers by adding a connection for each. Give deployments your own labels, such as "QA testers", and put them in the order you prefer. Labels and order stay on your computer.

CodePush Desk releases bundles that you have already built. It does not build them, and it does not delete apps, deployments or release history.

YOUR DATA
There is no tracking. Access keys are encrypted on your computer and sent only to the server they belong to.

## Short description

Manage CodePush over-the-air updates from your desktop: release, promote, roll back and see how many users have each update. Requires a Codemagic or self-hosted CodePush server.

## Product features

- See the share of users on the latest release
- Check active, installed, pending and failed counts for each release
- Release a bundle with a target version, notes and rollout percentage
- Raise a rollout, promote a release or roll back
- See how many users run each release
- Connect to Codemagic and your own servers
- Label and reorder deployments

## Search terms

- over-the-air updates
- OTA updates
- mobile app updates
- React Native tools
- staged rollout
- developer tools

## Screenshots

1. `codepush-desk-1-overview.png`: See how many users have the latest release.
2. `codepush-desk-2-releases.png`: Open a release for its installs, failures and rollout.
3. `codepush-desk-3-users.png`: Compare how many users run each release.
4. `codepush-desk-4-promote.png`: Promote a tested release to another deployment.

## Properties

- **Category:** Developer tools
- **Additional system requirements:** An internet connection, and an access key for a CodePush-compatible server.

## Notes for certification

> The app needs a CodePush-compatible server. Select Add under Connection, choose the provider and enter this test access key: [add a test key in Partner Center only]. The app then lists the apps, deployments and releases on that account.
>
> The app uses runFullTrust because it is a packaged Electron desktop (Win32) app.
