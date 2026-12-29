"use strict";

function branchFileUrl(name, path) {
  if (external) {
    const file = path.split("/").map(enc).join("/");
    if (provider === "datacenter") return repo+"/browse"+file+"?at="+enc(name);
    return repo+(provider==="github"?"/blob/":provider==="gitlab"?"/-/blob/":"/src/")+enc(name)+file;
  }
  return azureBranch(name) + "&path=" + encodeURIComponent(path);
}

function branchViewPanel(panel, title) {
  const section = element("div",null,"branchDetailBlock branchContent");
  section.append(element("h2",title));
  panel.replaceChildren(section);
  return section;
}

function drawBranchFiles(panel, name, commit) {
  const section = branchViewPanel(panel,"Files");
  const pathBar = element("div",null,"toolbar"), up = element("button","Up one folder");
  const folderName = element("code",null,"branch");
  const layout = element("div",null,"branchFileGrid");
  const entries = element("nav",null,"branchFileList"), viewer = element("div",null,"branchFileViewer");
  entries.setAttribute("aria-label","Files and folders");
  up.type = "button";
  pathBar.append(up,folderName);
  layout.append(entries,viewer);
  section.append(pathBar,layout);
  let folder = "/", folderRun = 0, fileRun = 0;

  async function openFile(path, button) {
    const run = ++fileRun;
    entries.querySelector("[aria-current]")?.removeAttribute("aria-current");
    button.setAttribute("aria-current","true");
    const tools = element("div",null,"toolbar"), body = element("div");
    tools.append(element("strong",path),ideButton([path]),link("Open in "+providerNames[provider]+" ↗",branchFileUrl(name,path),true));
    body.append(loader("Loading file…"));
    viewer.replaceChildren(tools,body);
    try {
      const file = await api.content(path,commit);
      if (run !== fileRun) return;
      if (file.binary || file.large) {
        body.replaceChildren(element("p",file.binary ? "Binary file. Open it in Azure DevOps." : "File is too large to preview here.","meta"));
      } else {
        tools.append(copyButton(file.text,"Copy code"));
        body.replaceChildren(file.text === "" ? element("p","Empty file.","meta") : element("pre",file.text,"code branchSource"));
      }
    } catch (error) {
      if (run === fileRun) body.replaceChildren(element("p",error.message,"warning"));
    }
  }

  async function openFolder(path) {
    folder = path;
    folderName.textContent = path;
    up.disabled = path === "/";
    const run = ++folderRun;
    fileRun++;
    entries.replaceChildren(loader("Loading folder…"));
    viewer.replaceChildren(element("p","Select a file to view its code.","empty"));
    try {
      const items = await api.branchFiles(commit,path);
      if (run !== folderRun) return;
      items.sort((a,b) => Number(!!b.isFolder) - Number(!!a.isFolder) || a.path.localeCompare(b.path));
      entries.replaceChildren(...items.map(item => {
        const name = item.path.split("/").at(-1) + (item.isFolder ? "/" : "");
        const button = element("button",name);
        button.type = "button";
        button.onclick = () => item.isFolder ? openFolder(item.path) : openFile(item.path,button);
        return button;
      }));
      if (!items.length) entries.append(element("p","Empty folder.","empty"));
    } catch (error) {
      if (run === folderRun) entries.replaceChildren(element("p",error.message,"warning"));
    }
  }
  up.onclick = () => openFolder(folder.slice(0,folder.lastIndexOf("/")) || "/");
  openFolder(folder);
}

function drawBranchHistory(panel, commit) {
  const section = branchViewPanel(panel,"Commit history");
  const list = element("div"), status = element("p",null,"meta"), more = element("button","Load more commits");
  status.setAttribute("role","status");
  more.type = "button";
  more.hidden = true;
  section.append(list,status,more);
  let shown = 0;
  async function load() {
    more.disabled = true;
    status.replaceChildren(loader("Loading commits…"));
    try {
      const commits = await api.branchHistory(commit,shown);
      for (const c of commits) {
        const row = element("div",null,"historyRow");
        row.append(link((c.comment || "").split("\n")[0] || c.commitId,commitLink + encodeURIComponent(c.commitId),true),
          element("p",[c.commitId.slice(0,8),c.author?.name,displayDate(c.author?.date,true)].filter(Boolean).join(" · "),"meta"));
        list.append(row);
      }
      shown += commits.length;
      more.hidden = commits.length < 50;
      status.textContent = shown ? "" : "No commits found.";
    } catch (error) {
      status.textContent = error.message;
      more.hidden = false;
    } finally { more.disabled = false; }
  }
  more.onclick = load;
  load();
}

function drawBranchCompare(panel, head, branches, preferred, requested, viewOptions) {
  const section = branchViewPanel(panel,"Compare branches");
  const choices = branches.filter(name => name !== head).sort((a,b) => a.localeCompare(b));
  if (!choices.length) {
    section.append(element("p","There is no other branch to compare.","meta"));
    return;
  }
  const form = element("form",null,"toolbar"), label = element("label","Base branch ","inline");
  const select = element("select");
  select.append(...choices.map(name => new Option(name,name)));
  const base = choices.includes(requested) ? requested : choices.includes(preferred) ? preferred : choices[0];
  select.value = base;
  label.append(select);
  const submit = element("button","Compare","primary");
  submit.type = "submit";
  const swap = link("Swap branches",branchPage(base,{...viewOptions,view:"compare",base:head}),false);
  form.append(label,submit,swap);
  form.onsubmit = event => {
    event.preventDefault();
    location.href = branchPage(head,{...viewOptions,view:"compare",base:select.value});
  };
  const status = element("p",null,"meta"), summary = element("p",null,"meta");
  status.setAttribute("role","status");
  const layout = element("div",null,"branchFileGrid"), files = element("nav",null,"branchFileList");
  files.setAttribute("aria-label","Changed files");
  const viewer = element("div",null,"branchFileViewer"), more = element("button","Load more changed files");
  more.type = "button";
  layout.hidden = more.hidden = true;
  layout.append(files,viewer);
  const prefs = readStore("diffPrefs",{split:false,collapse:true,ignoreWhitespace:false});
  let tips, next = 0, fileRun = 0, textDiff;
  const render = () => {
    if (!textDiff) return;
    textDiff.body.replaceChildren();
    showComparison(textDiff.body,textDiff.before,textDiff.after,prefs);
  };
  section.append(form,summary,status,diffPrefsBar(prefs,render),layout,more);

  async function openFile(change, button) {
    const run = ++fileRun;
    textDiff = null;
    files.querySelector("[aria-current]")?.removeAttribute("aria-current");
    button.setAttribute("aria-current","true");
    const path = change.item.path, previous = change.originalPath || change.sourceServerItem || path;
    const kind = String(change.changeType).toLowerCase();
    const title = element("strong",previous === path ? path : previous + " → " + path);
    const tools = element("div",null,"toolbar"), body = element("div");
    tools.append(title);
    if (!kind.includes("add")) tools.append(link("Base file ↗",branchFileUrl(base,previous),true));
    if (!kind.includes("delete")) tools.append(link("Compared file ↗",branchFileUrl(head,path),true));
    body.append(loader("Loading comparison…"));
    viewer.replaceChildren(tools,body);
    try {
      const [before,after] = await Promise.all([
        kind.includes("add") ? {text:""} : api.content(previous,tips[0]),
        kind.includes("delete") ? {text:""} : api.content(path,tips[1])
      ]);
      if (run !== fileRun) return;
      if (before.binary || after.binary || before.large || after.large) {
        body.replaceChildren(element("p","Text diff unavailable for this file. Open either version in Azure DevOps.","meta"));
        return;
      }
      textDiff = {body,before:before.text,after:after.text};
      render();
    } catch (error) {
      if (run === fileRun) body.replaceChildren(element("p",error.message,"warning"));
    }
  }

  async function load() {
    more.disabled = true;
    status.replaceChildren(loader("Comparing branches…"));
    try {
      tips ||= await Promise.all([api.branchTip(base),api.branchTip(head)]);
      if (!tips.every(Boolean)) throw Error("A branch could not be found. Refresh the branch list and try again.");
      const result = await api.branchChanges(...tips,next);
      const first = !files.childElementCount;
      for (const change of result.changes) {
        const button = element("button",change.item.path);
        button.type = "button";
        button.title = String(change.changeType);
        button.onclick = () => openFile(change,button);
        files.append(button);
      }
      next = result.next;
      more.hidden = next == null;
      layout.hidden = !files.childElementCount;
      summary.textContent = head + " compared with " + base + " · " + result.ahead + " ahead · " + result.behind + " behind";
      status.textContent = layout.hidden && more.hidden ? "No changed files." : "";
      if (first) files.firstElementChild?.click();
    } catch (error) {
      status.textContent = error.message;
      more.hidden = false;
      more.textContent = "Retry changed files";
    } finally { more.disabled = false; }
  }
  more.onclick = () => { more.textContent = "Load more changed files"; load(); };
  load();
}
