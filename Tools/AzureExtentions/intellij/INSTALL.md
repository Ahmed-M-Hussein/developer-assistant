# Install Review Desk for IntelliJ

Review Desk shows your Azure DevOps pull requests, branches and releases in a tool window.

## You need

- IntelliJ IDEA or another JetBrains IDE, version 2024.1 or later. Check yours under **About**; 2023.3 and older cannot install this plugin.
- An Azure DevOps server that uses HTTPS
- An Azure DevOps personal access token with **Code (Read & write)** access

## Install the plugin

1. Extract this `.tgz` file. Keep `review-desk-intellij-2.4.5.zip` as it is; do not extract the ZIP.
2. In the IDE, open **Settings** (**Preferences** on some Macs) and select **Plugins**.
3. Select the gear icon at the top, then **Install Plugin from Disk**.
4. Choose `review-desk-intellij-2.4.5.zip` and select **OK**. Restart the IDE if it asks.

## Connect to Azure DevOps

1. Open **Review Desk** from the right tool window bar. You can also use **View → Tool Windows → Review Desk**.
2. Enter the connection details:
   - **Base URL**: the server address, such as `https://dev.azure.com` or `https://azure.example.com/tfs`. Leave out the project and repository.
   - **Collection or organization**: your organization name, or the collection on your own server.
   - **Default project** and **Default repository**.
   - **Access token**: your personal access token.
3. Select **Save connection**, then **Pull requests**.

The token is saved in the IDE's password storage and is sent only to the server you entered. Votes, comments and merges change the real pull requests.

## Open a file in the editor

Select **Open in IDE** above a file in a pull request's **Files** view, or in the file browser under **Branches**. The editor opens your local copy; from a pull request it goes to the first changed line.

- Open the repository's clone as the IDE project first. The button does not open files from a clone of another repository.
- The local copy can differ from the pull request. Check out its branch to see the same version.
- Deleted files have no button.

## Move your settings

In **Settings → Export and import**, select **Export settings** to save your connection, ticket patterns and description fields as a file. Import that file in another IDE or in the browser extension. Access tokens are not exported, so enter yours again after importing.

## If something goes wrong

- **"Enter an HTTPS server URL"**: the plugin does not send tokens to `http://` servers.
- **"Azure DevOps did not accept the access token"**: the token is wrong or has expired. Create a new one and save the connection again.
- **"Could not reach Azure DevOps"**: check the server address and your VPN or proxy.
- **"Review Desk needs an IDE runtime with JCEF"**: this IDE has no embedded browser. Some Android Studio versions do not include it.
- **"This project is not a clone of …"**: open that repository's folder in the IDE.
- **"… is not in your local copy"**: check out the pull request's branch or pull the latest changes.

## Update or remove

To update, install the newer ZIP the same way. Before removing the plugin, delete each connection with **×** in Review Desk Settings, which also deletes its saved token. Then uninstall it from **Settings → Plugins → Installed**.
