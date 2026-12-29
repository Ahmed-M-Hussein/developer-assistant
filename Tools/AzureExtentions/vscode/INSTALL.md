# Review Desk for Azure DevOps

Review Desk shows your Azure DevOps pull requests, branches and releases in a VS Code tab. This is a preview.

- Read diffs, reply to threads, vote, and complete or retarget pull requests
- Compare branches and follow the pull requests of a release
- Open a changed file from your local copy at the first change
- Works with Azure DevOps Services and your own server, over HTTPS

## You need

- VS Code 1.96 or later, on Windows, macOS or Linux
- An Azure DevOps server that uses HTTPS
- An Azure DevOps personal access token with **Code (Read & write)** access

## Install from a file

Skip this if you installed Review Desk from the Marketplace.

1. In VS Code, open the **Extensions** view.
2. Select **…** at the top of the view, then **Install from VSIX**.
3. Choose `Review-Desk-2.4.2-VSCode.vsix`.

## Connect to Azure DevOps

1. Select **Review Desk** in the status bar at the bottom. You can also run **Review Desk: Open** from the Command Palette.
2. Enter the connection details:
   - **Base URL**: the server address, such as `https://dev.azure.com` or `https://azure.example.com/tfs`. Leave out the project and repository.
   - **Collection or organization**: your organization name, or the collection on your own server.
   - **Default project** and **Default repository**.
   - **Access token**: your personal access token.
3. Select **Save connection**, then **Pull requests**.

The token is saved in VS Code's secret storage and is sent only to the server you entered. Votes, comments and merges change the real pull requests.

## Open a file in the editor

Select **Open in IDE** above a file in a pull request's **Files** view, or in the file browser under **Branches**. VS Code opens your local copy; from a pull request it goes to the first changed line.

- Open the repository's folder in VS Code first. The button does not open files from a clone of another repository.
- The local copy can differ from the pull request. Check out its branch to see the same version.
- Deleted files have no button.

## Move your settings

In **Settings → Export and import**, select **Export settings** to save your connection, ticket patterns and description fields as a file. Import that file in another IDE or in the browser extension. Access tokens are not exported, so enter yours again after importing.

## If something goes wrong

- **"Enter an HTTPS server URL"**: the extension does not send tokens to `http://` servers.
- **"Azure DevOps did not accept the access token"**: the token is wrong or has expired. Create a new one and save the connection again.
- **"Could not reach Azure DevOps"**: check the server address and your VPN or proxy.
- **"This window is not a clone of …"**: open that repository's folder in VS Code.
- **"… is not in your local copy"**: check out the pull request's branch or pull the latest changes.

## Update or remove

To update, install the newer VSIX the same way. Before removing the extension, delete each connection with **×** in Review Desk Settings, which also deletes its saved token. Then uninstall it from the **Extensions** view.
