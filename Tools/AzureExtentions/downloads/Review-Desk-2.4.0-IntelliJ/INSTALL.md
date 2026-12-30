# Install Review Desk for IntelliJ

Review Desk shows your Azure DevOps pull requests, branches and releases in a tool window.

## You need

- IntelliJ IDEA or another JetBrains IDE, version 2024.1 or later
- An Azure DevOps server that uses HTTPS
- An Azure DevOps personal access token with **Code (Read & write)** access

## Install the plugin

1. Extract this `.tgz` file. Keep `review-desk-intellij-2.4.0.zip` as it is; do not extract the ZIP.
2. In the IDE, open **Settings** (**Preferences** on some Macs) and select **Plugins**.
3. Select the gear icon at the top, then **Install Plugin from Disk**.
4. Choose `review-desk-intellij-2.4.0.zip` and select **OK**. Restart the IDE if it asks.

## Connect to Azure DevOps

1. Open **Review Desk** from the right tool window bar. You can also use **View → Tool Windows → Review Desk**.
2. Enter the connection details:
   - **Base URL**: the server address, such as `https://dev.azure.com` or `https://azure.example.com/tfs`. Leave out the project and repository.
   - **Collection or organization**: your organization name, or the collection on your own server.
   - **Default project** and **Default repository**.
   - **Access token**: your personal access token.
3. Select **Save connection**, then **Pull requests**.

The token is saved in the IDE's password storage and is sent only to the server you entered. Votes, comments and merges change the real pull requests.

## If something goes wrong

- **"Enter an HTTPS server URL"**: the plugin does not send tokens to `http://` servers.
- **"Azure DevOps did not accept the access token"**: the token is wrong or has expired. Create a new one and save the connection again.
- **"Could not reach Azure DevOps"**: check the server address and your VPN or proxy.
- **"Review Desk needs an IDE runtime with JCEF"**: this IDE has no embedded browser. Some Android Studio versions do not include it.

## Update or remove

To update, install the newer ZIP the same way. Before removing the plugin, delete each connection with **×** in Review Desk Settings, which also deletes its saved token. Then uninstall it from **Settings → Plugins → Installed**.
