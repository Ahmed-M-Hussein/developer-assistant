# Build Review Desk

Run the following from the workspace root with Node.js 24.4 or newer, npm, and either zip/unzip or Windows tar.exe. The smoke test defaults to Chrome on macOS. Set `CHROME_PATH` for a different executable.

```sh
npm ci --prefix tools/distribution --ignore-scripts --no-audit --no-fund
npm run build:catalog --prefix tools/distribution
npm test --prefix tools/distribution
```

The catalog build reads `outputs/review-inbox` and creates Chrome and Firefox ZIPs and SHA-256 files under `outputs/private-distribution`. It also copies both ZIPs into `downloads` for the static catalog. The test extracts that ZIP into a temporary directory and loads it in a fresh Chrome profile with simulated provider responses and HTTP requests blocked. There is no publishing step.

Increment `version` in the source manifest before distributing a new release. Update the catalog links and [setup guide](../../README.md) to match the version. Keep the same store item or enterprise signing key for updates. Distribute only the intended ZIP, checksum and handoff guide.

## Firefox

After installing the build dependencies above, run the Firefox build from the workspace root.

```sh
npm run build:firefox --prefix tools/distribution
```

The build creates `Azure-Review-Desk-<version>-Firefox.zip` and its SHA-256 file. The ZIP supports desktop Firefox 140 or newer. To try it, open `about:debugging#/runtime/this-firefox`, select **Load Temporary Add-on**, and select the ZIP. Open **Review Desk** from the Extensions menu and select the provider in Settings. Firefox removes the temporary add-on when it restarts.

For a permanent deployment on standard Firefox, use a [Mozilla-signed add-on](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/). Keep the same Firefox add-on ID for updates. Before sending this internal package to Mozilla, obtain authorization and complete the [data collection declaration](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/).
