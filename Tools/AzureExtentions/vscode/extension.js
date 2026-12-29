"use strict";
const { homedir } = require("node:os");
const { join } = require("node:path");
const vscode = require("vscode");
const { azureClient } = require("./azure.js");
const { findLocalFile } = require("./files.js");
const { startServer } = require("./server.js");

const linkSchemes = ["http:","https:","mailto:","release-merger:"];

async function openLocalFile({repository, paths, line}) {
  try {
    const folders = (vscode.workspace.workspaceFolders || []).map(folder => folder.uri);
    const file = await findLocalFile(folders,String(repository || ""),[].concat(paths || []).map(String),vscode.workspace.fs);
    const at = new vscode.Position(Math.max((Number(line) || 1) - 1,0),0);
    await vscode.window.showTextDocument(file,{preview:false,selection:new vscode.Range(at,at)});
  } catch (error) {
    vscode.window.showWarningMessage("Review Desk: " + error.message);
    throw error;
  }
}

async function saveFile({name, text}) {
  const file = await vscode.window.showSaveDialog({defaultUri:vscode.Uri.file(join(homedir(),String(name))),filters:{JSON:["json"]}});
  if (file) await vscode.workspace.fs.writeFile(file,Buffer.from(String(text)));
  return Boolean(file);
}

exports.activate = context => {
  const tokens = new Map(); // Read from secret storage once, then again after any window changes it.
  context.subscriptions.push(context.secrets.onDidChange(() => tokens.clear()));
  const azure = azureClient({
    async get(server) {
      if (!tokens.has(server)) tokens.set(server,await context.secrets.get(server));
      return tokens.get(server);
    },
    async set(server, token) {
      if (token) await context.secrets.store(server,token); else await context.secrets.delete(server);
      tokens.delete(server);
    }
  });
  // The page's localStorage belongs to a port that changes every session, so its content is kept here.
  const state = () => context.globalState.get("state") || {
    "reviewDesk.theme":[vscode.ColorThemeKind.Light,vscode.ColorThemeKind.HighContrastLight].includes(vscode.window.activeColorTheme.kind) ? "light" : "dark"
  };
  const commands = {
    ...azure,
    state:async () => state(),
    async store({key, value}) {
      const next = {...state()};
      if (value == null) delete next[key]; else next[key] = String(value);
      await context.globalState.update("state",next);
    },
    open:openLocalFile,
    save:saveFile,
    confirm:async ({text}) => await vscode.window.showWarningMessage(String(text),{modal:true},"OK") === "OK",
    prompt:async ({text}) => await vscode.window.showInputBox({prompt:String(text),ignoreFocusOut:true}) ?? null,
    copy:async ({text}) => vscode.env.clipboard.writeText(String(text)),
    paste:async () => vscode.env.clipboard.readText(),
    async browse({url}) {
      if (!linkSchemes.includes(new URL(url).protocol)) throw Error("Unsupported link.");
      await vscode.env.openExternal(url); // A string keeps the URL's own encoding; a Uri would change it.
    }
  };

  let server, panel;
  async function open() {
    if (panel) return panel.reveal();
    try { server ??= await startServer(join(__dirname,"pages"),commands); }
    catch (error) { return void vscode.window.showErrorMessage("Review Desk could not start: " + error.message); }
    if (panel) return panel.reveal();
    panel = vscode.window.createWebviewPanel("reviewDesk","Review Desk",vscode.ViewColumn.Active,{enableScripts:true,retainContextWhenHidden:true});
    panel.iconPath = vscode.Uri.joinPath(context.extensionUri,"icon.png");
    panel.onDidDispose(() => { panel = undefined; });
    panel.webview.html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; frame-src ${server.origin}">
<style>html,body{height:100%;margin:0;padding:0;overflow:hidden}iframe{border:0;width:100%;height:100%;display:block}</style></head>
<body><iframe title="Review Desk" allow="clipboard-write" src="${server.url}index.html"></iframe></body></html>`;
  }
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);
  status.text = "$(git-pull-request) Review Desk";
  status.tooltip = "Open Review Desk";
  status.command = "reviewDesk.open";
  status.show();
  context.subscriptions.push(status,vscode.commands.registerCommand("reviewDesk.open",open),{dispose:() => server?.close()});
};
