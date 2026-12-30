# Publish the Windows apps to the Microsoft Store

Release Merger, CodePush Desk and Team View are submitted as MSIX packages. The Store signs them for free, so no certificate is needed. That signature covers Store installs only: the ZIPs on GitHub stay self-signed.

## Once per app

1. In [Partner Center](https://partner.microsoft.com/dashboard/apps-and-games/overview), create an **MSIX or PWA app** and reserve its name.
2. Open **Product identity** and copy these values, exactly as shown, into [`identity.json`](identity.json):

   | Partner Center | `identity.json` |
   | --- | --- |
   | Package/Identity/Name | `apps.<tool>.name` |
   | Package/Identity/Publisher (`CN=…`) | `publisher` |
   | Package/Properties/PublisherDisplayName | `publisherDisplayName` |

   `displayName` must match the reserved name. If the app's `.exe` is named differently, set `exe` too: "Team View" was taken, so that app is **Team View for Git** in the Store.

These values are public in every published package. They are not secrets.

## Each release

1. Raise `version` in the tool's `package.json`. The Store version is that number plus `.0`.
2. Push, then download the `Store-<App>` artifact from the tool's GitHub Actions run. A file ending in `-test.msix` means `identity.json` is still empty; the Store rejects it.
3. In Partner Center, start a submission, upload the `.msix`, and submit it.

## Submission answers

Draft listing text, screenshots and certification notes for each app are in [`listings/`](listings).

- **Privacy policy URL:** `https://ahmed-m-hussein.github.io/developer-assistant/privacy.html`
- **Description:** Release Merger and Team View need Git. Store policy 10.2.4 requires the description to begin with this: "Requires Git for Windows, installed separately and available on PATH."
- **Why `runFullTrust`:** "This is a packaged Electron desktop (Win32) app. It needs full trust to run as a desktop process." For Release Merger and Team View add: "It also runs the user's installed Git on repositories the user selects."
- **Notes for certification:** give testers a way to use the app. Release Merger and Team View need Git and a sample repository; CodePush Desk needs a server and a test access key. Enter the key in Partner Center only, never in this repository.

## Build a package locally

Needs the Windows SDK. From `Tools/team-view`, after `npm install --workspaces=false`:

```powershell
npx electron-packager . "Team View" --platform=win32 --arch=x64 --out=dist --overwrite --icon=build/icon.ico "--ignore=^/(dist|build|reference|docs|test\.js|test-analytics\.js)($|/)"
..\..\.github\store\pack-msix.ps1 team-view "dist\Team View-win32-x64"
```

The package is written to `dist/store/`. To try it without signing, turn on Windows Developer Mode and run `Add-AppxPackage -Register dist\store\stage\AppxManifest.xml`.
