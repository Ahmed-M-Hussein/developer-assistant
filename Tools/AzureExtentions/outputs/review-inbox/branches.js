"use strict";
// Repository branch list, workspace, and actions.
const params = new URLSearchParams(location.search);
const selectedBranch = params.get("branch") || "";
const views = {overview:"Overview",files:"Files",history:"History",compare:"Compare"};
const branchView = Object.hasOwn(views,params.get("view")) ? params.get("view") : "overview";
$("mode").textContent = live ? "Repository view" : "Sample data";
$("prsLink").href = repoLink("index.html");
$("branchesLink").href = repoLink("branches.html");
$("releasesLink").href = repoLink("release.html");
repositoryPicker("branches.html");
$("crumb").textContent = repoContext.c + " / " + repoContext.p;
$("repoName").textContent = repoContext.r;
$("repoLink").href = selectedBranch ? azureBranch(selectedBranch) : repo + (provider === "gitlab" ? "/-/branches" : "/branches");
document.title = (selectedBranch || "Branches") + " · " + repoContext.r + " · Review Desk";
$("query").value = params.get("q") || "";
$("show").value = [...$("show").options].some(option => option.value === params.get("show")) ? params.get("show") : "all";
$("sort").value = [...$("sort").options].some(option => option.value === params.get("sort")) ? params.get("sort") : "recent";

let page = pageNumber(params.get("page"));
let rows = [], openPRs = new Map(), activePRs = [], defaultBranch = "develop", comparisonBranch = "develop", repositoryId, me = null;
let detailMenu;
const stale = date => Date.now() - new Date(date) > 90 * 864e5;
const viewOptions = () => Object.fromEntries(Object.entries({q:$("query").value.trim(),
  show:$("show").value === "all" ? "" : $("show").value,
  sort:$("sort").value === "recent" ? "" : $("sort").value,
  page:page > 1 ? page : ""}).filter(([,value]) => value));

if (selectedBranch) {
  $("branchesTitle").textContent = selectedBranch;
  $("allBranches").href = repoLink("branches.html",viewOptions());
  $("allBranches").hidden = false;
  $("branchHeader").append($("refresh"));
  $("refresh").textContent = "Refresh";
  $("newBranch").textContent = "New branch from here";
  $("branchFilters").hidden = $("branchList").hidden = true;
  $("branchDetail").hidden = false;
}

function newPullRequest(from) {
  const control = link("New pull request",repoLink("pr.html",{create:1,source:from,target:from === defaultBranch ? "" : defaultBranch}));
  control.className = "small ghostlink";
  return control;
}

const menu = $("branchMenu");
let menuTrigger;
menu.setAttribute("role","group");
menu.addEventListener("toggle",event => {
  if (event.newState === "closed") menuTrigger?.setAttribute("aria-expanded","false");
});
menu.addEventListener("keydown",event => {
  if (event.key !== "Escape") return;
  event.preventDefault();
  menu.hidePopover();
  menuTrigger?.focus();
});
window.addEventListener("resize",() => { if (menu.matches(":popover-open")) menu.hidePopover(); });
window.addEventListener("scroll",() => { if (menu.matches(":popover-open")) menu.hidePopover(); });

function branchMenuButton(b) {
  const trigger = element("button","⋯","branchMenuButton");
  trigger.type = "button";
  trigger.title = "Branch actions";
  trigger.setAttribute("aria-label","Actions for " + b.name);
  trigger.setAttribute("aria-controls",menu.id);
  trigger.setAttribute("aria-expanded","false");
  trigger.onclick = () => {
    const wasOpen = menu.matches(":popover-open");
    if (wasOpen) menu.hidePopover();
    menuTrigger?.setAttribute("aria-expanded","false");
    if (wasOpen && menuTrigger === trigger) return;
    menuTrigger = trigger;
    const name = b.name, options = viewOptions();
    const action = (label, handler, disabled = false) => {
      const button = element("button",label);
      button.type = "button";
      button.disabled = disabled;
      button.onclick = () => { menu.hidePopover(); trigger.focus(); handler(); };
      return button;
    };
    const remove = action("Delete branch",() => openBranchChange("delete",b),provider === "datacenter" || b.isBaseVersion || !b.commit?.commitId);
    remove.className = "dangerText";
    if (provider === "datacenter") remove.title = "Delete this branch in Bitbucket Data Center";
    else if (b.isBaseVersion) remove.title = "The default branch cannot be deleted";
    menu.setAttribute("aria-label","Branch actions for " + name);
    menu.replaceChildren(action("New branch",() => openBranchDialog(name)),newPullRequest(name),remove,element("hr"),
      link("View files",branchPage(name,{...options,view:"files"})),
      link("View history",branchPage(name,{...options,view:"history"})),
      link("Compare branches",branchPage(name,{...options,view:"compare"})),
      action("Set as compare branch",() => {
        const saved = writeStore("compareBranch",name);
        refresh(saved ? "Comparing branches with “" + name + "”." : "Browser storage is unavailable. Could not save the compare branch.");
      },name === comparisonBranch),
      action("Set as default branch",() => openBranchChange("default",b),b.isBaseVersion),element("hr"),
      copyButton(name,"Copy branch name"),link("Open in "+providerNames[provider]+" ↗",azureBranch(name),true));
    const rect = trigger.getBoundingClientRect();
    menu.style.left = Math.max(8,Math.min(rect.right - 225,innerWidth - 233)) + "px";
    menu.style.top = "8px";
    menu.showPopover();
    menu.style.top = Math.max(8,Math.min(rect.bottom + 4,innerHeight - menu.offsetHeight - 8)) + "px";
    trigger.setAttribute("aria-expanded","true");
    menu.firstElementChild.focus({preventScroll:true});
  };
  return trigger;
}

function drawBranch(b) {
  const panel = $("branchDetail");
  detailMenu?.remove();
  $("branchTabs").hidden = !b;
  if (!b) {
    panel.replaceChildren(element("p","Branch “" + selectedBranch + "” was not found in this repository.","empty"));
    return;
  }
  detailMenu = branchMenuButton(b);
  $("branchHeader").append(detailMenu);
  $("branchTabs").replaceChildren(...Object.entries(views).map(([view,label]) => {
    const target = branchPage(b.name,{...viewOptions(),...(view === "overview" ? {} : {view})});
    const tab = link(label,target);
    if (view === branchView) tab.setAttribute("aria-current","page");
    return tab;
  }));
  const commit = b.commit || {};
  if (branchView === "compare") {
    drawBranchCompare(panel,b.name,rows.map(row => row.name),comparisonBranch,params.get("base"),viewOptions());
    return;
  }
  if (branchView !== "overview") {
    if (!commit.commitId) panel.replaceChildren(element("p","The branch’s latest commit is unavailable.","empty"));
    else if (branchView === "files") drawBranchFiles(panel,b.name,commit.commitId);
    else drawBranchHistory(panel,commit.commitId);
    return;
  }
  const summary = element("div",null,"branchDetailBlock");
  const comparison = b.name === comparisonBranch ? (b.isBaseVersion ? "Default branch" : "Compare branch") :
    (b.isBaseVersion ? "Default branch · " : "") + b.aheadCount + " ahead · " + b.behindCount + " behind " + comparisonBranch;
  summary.append(element("p",comparison,"meta"));
  const tools = element("div",null,"prtools");
  tools.append(copyButton(b.name,"Copy branch name"));
  if (!b.isBaseVersion && !openPRs.has(b.name)) tools.append(newPullRequest(b.name));
  summary.append(tools);

  const latest = element("div",null,"branchDetailBlock");
  latest.append(element("h2","Latest commit"));
  if (commit.commitId) {
    const sha = commit.commitId;
    latest.append(element("p",(commit.comment || "").split("\n")[0] || "Commit " + sha.slice(0,8)),
      element("p",[commit.author?.name,displayDate(commit.author?.date,true)].filter(Boolean).join(" · "),"meta"));
    const commitTools = element("div",null,"prtools");
    commitTools.append(link(sha.slice(0,8),commitLink + encodeURIComponent(sha),true),copyButton(sha,"Copy SHA"));
    latest.append(commitTools);
  } else latest.append(element("p","No commit details available.","meta"));

  const related = element("div",null,"branchDetailBlock");
  related.append(element("h2","Open pull requests"));
  const prs = activePRs.filter(pr => branch(pr.targetRefName) === b.name || (!pr.forkSource?.repository && branch(pr.sourceRefName) === b.name));
  for (const pr of prs) {
    const row = element("div",null,"historyRow");
    row.append(link("#" + pr.pullRequestId + " " + pr.title,prPage(pr.pullRequestId)),
      element("p",branch(pr.targetRefName) === b.name ? "Targets this branch" : "From this branch","meta"));
    related.append(row);
  }
  if (!prs.length) related.append(element("p","No open pull requests for this branch.","meta"));
  panel.replaceChildren(summary,latest,related);
}

const drawPager = pager($("pager"),next => { page = next; draw(); showListTop($("count")); });
function draw() {
  if (selectedBranch) {
    drawBranch(rows.find(b => b.name === selectedBranch));
    return;
  }
  const q = $("query").value.trim().toLowerCase(), show = $("show").value;
  const list = rows.filter(b => {
    if (q && !b.name.toLowerCase().includes(q)) return false;
    const pr = openPRs.get(b.name), author = b.commit?.author?.name || "";
    if (show === "mine") return me && (author === me.displayName || pr?.createdBy?.id === me.id);
    if (show === "pr") return !!pr;
    if (show === "nopr") return !pr && !b.isBaseVersion;
    if (show === "stale") return stale(b.commit?.author?.date);
    return true;
  }).sort({
    name:(a,b) => a.name.localeCompare(b.name),
    behind:(a,b) => b.behindCount - a.behindCount,
    recent:(a,b) => new Date(b.commit?.author?.date) - new Date(a.commit?.author?.date),
  }[$("sort").value]);
  // The default branch always comes first.
  list.sort((a,b) => b.isBaseVersion - a.isBaseVersion);
  page = Math.min(page,pageCount(list.length));
  const options = viewOptions();
  history.replaceState(null,"",repoLink("branches.html",options));
  $("count").textContent = list.length + (list.length === 1 ? " branch" : " branches") + " · compared with " + comparisonBranch + pageRange(page,list.length);
  drawPager(page,list.length);
  const max = rows.reduce((value,row) => Math.max(value,row.aheadCount || 0,row.behindCount || 0),1);
  $("rows").replaceChildren(...list.slice((page - 1) * pageSize,page * pageSize).map(b => {
    const row = element("div",null,"row branchrow");
    const main = element("div",null,"branchmain");
    const name = element("span",null,"itemtop");
    const label = link(null,branchPage(b.name,options));
    label.append(element("code",b.name,"branch"));
    name.append(label);
    if (b.isBaseVersion) name.append(element("span","default","chip draft"));
    if (b.name === comparisonBranch && !b.isBaseVersion) name.append(element("span","compare","chip draft"));
    if (stale(b.commit?.author?.date)) name.append(element("span","stale","chip attention"));
    const c = b.commit || {};
    main.append(name,element("span",(c.author?.name || "Unknown") + " · " + displayDate(c.author?.date) + " · " + (c.comment || "").split("\n")[0],"meta"));
    const counts = element("div",null,"aheadbehind");
    counts.title = b.behindCount + " behind, " + b.aheadCount + " ahead of " + comparisonBranch;
    if (b.name !== comparisonBranch) {
      const behind = element("span",String(b.behindCount),"behind"), ahead = element("span",String(b.aheadCount),"ahead");
      behind.style.setProperty("--w",Math.round(b.behindCount / max * 100) + "%");
      ahead.style.setProperty("--w",Math.round(b.aheadCount / max * 100) + "%");
      counts.append(behind,ahead);
    }
    const tools = element("div",null,"cardtools");
    const pr = openPRs.get(b.name);
    if (pr) tools.append(link("#" + pr.pullRequestId + (pr.isDraft ? " draft" : ""),prPage(pr.pullRequestId),true));
    tools.append(branchMenuButton(b));
    row.append(main,counts,tools);
    return row;
  }));
  if (!list.length) $("rows").append(element("p",rows.length ? "No branches match." : "No branches.","empty"));
}

const dialog = $("branchDialog"), branchName = $("branchName"), source = $("branchSource");
function openBranchDialog(from) {
  $("branchRepo").textContent = repoContext.p + " / " + repoContext.r;
  $("branchForm").reset();
  $("branchError").textContent = "";
  const names = rows.map(row => row.name).sort();
  $("branchOptions").replaceChildren(...names.map(name => new Option(name,name)));
  source.value = names.includes(from) ? from : "";
  dialog.showModal();
}
$("newBranch").onclick = () => openBranchDialog(selectedBranch || defaultBranch);
$("cancelBranch").onclick = () => dialog.close();
source.onfocus = () => source.select();
dialog.oncancel = event => { if ($("createBranch").disabled) event.preventDefault(); };
$("branchForm").oninput = () => { $("branchError").textContent = ""; };
$("branchForm").onsubmit = async event => {
  event.preventDefault();
  const submit = $("createBranch");
  if (submit.disabled) return;
  const name = branch(branchName.value.trim()), from = branch(source.value.trim());
  const problem = branchNameError(name,rows.map(row => row.name));
  if (problem || !from) {
    $("branchError").textContent = problem || "Choose a source branch.";
    (problem ? branchName : source).focus();
    return;
  }
  setBusy(submit,true);
  branchName.disabled = source.disabled = $("cancelBranch").disabled = true;
  try {
    await api.createBranch(name,from);
  } catch (error) {
    $("branchError").textContent = error.message;
    return;
  } finally {
    setBusy(submit,false);
    branchName.disabled = source.disabled = $("cancelBranch").disabled = false;
  }
  dialog.close();
  const message = "Created “" + name + "” from “" + from + "”.";
  if (selectedBranch) {
    $("feedback").replaceChildren(document.createTextNode(message + " "),link("View new branch",branchPage(name,viewOptions())));
    return;
  }
  $("query").value = name;
  $("show").value = "all";
  page = 1;
  await refresh(message);
};

const changeDialog = $("branchChange"), confirmBranch = $("confirmBranch"), changeSubmit = $("submitBranchChange");
let branchChange;
function openBranchChange(kind, selected) {
  branchChange = {kind,selected};
  const removing = kind === "delete", {name} = selected;
  const label = removing ? "Delete branch" : "Set as default branch";
  $("branchChangeTitle").textContent = label;
  $("branchChangeMessage").textContent = removing ? "Permanently delete “" + name + "” from " + repoContext.r + "?" +
    (activePRs.some(pr => ((!pr.forkSource?.repository && branch(pr.sourceRefName) === name) || branch(pr.targetRefName) === name)) ? " This branch has open pull requests." : "") :
    "Set “" + name + "” as the default branch for " + repoContext.r + "? This changes the default for everyone using this repository.";
  $("branchChangeError").textContent = "";
  $("confirmBranchLabel").hidden = !removing;
  confirmBranch.value = "";
  confirmBranch.required = removing;
  changeSubmit.textContent = label;
  changeSubmit.className = removing ? "branchDelete" : "primary";
  changeSubmit.disabled = removing;
  changeDialog.showModal();
  (removing ? confirmBranch : $("cancelBranchChange")).focus();
}
$("cancelBranchChange").onclick = () => changeDialog.close();
changeDialog.oncancel = event => { if (changeSubmit.classList.contains("busy")) event.preventDefault(); };
confirmBranch.oninput = () => { changeSubmit.disabled = confirmBranch.value !== branchChange.selected.name; };
$("branchChangeForm").onsubmit = async event => {
  event.preventDefault();
  const {kind,selected} = branchChange, name = selected.name, removing = kind === "delete";
  if (changeSubmit.disabled || (removing && confirmBranch.value !== name)) return;
  setBusy(changeSubmit,true);
  confirmBranch.disabled = $("cancelBranchChange").disabled = true;
  $("branchChangeError").textContent = "";
  try {
    if (removing) await api.deleteBranch(name,selected.commit.commitId);
    else await api.setDefaultBranch(name,repositoryId);
  } catch (error) {
    $("branchChangeError").textContent = error.message;
    return;
  } finally {
    setBusy(changeSubmit,false);
    confirmBranch.disabled = $("cancelBranchChange").disabled = false;
  }
  changeDialog.close();
  const message = removing ? "Deleted “" + name + "”." : "Set “" + name + "” as the default branch.";
  if (removing && readStore("compareBranch","") === name) writeStore("compareBranch","");
  if (removing && selectedBranch) {
    sessionStorage.setItem("reviewDesk.branchNotice",message);
    location.replace(repoLink("branches.html",viewOptions()));
    return;
  }
  refresh(message);
};

async function refresh(message = "") {
  if (menu.matches(":popover-open")) menu.hidePopover();
  detailMenu?.remove();
  $("newBranch").disabled = true;
  $("feedback").textContent = message;
  setBusy($("refresh"),true);
  const panel = $(selectedBranch ? "branchDetail" : "rows");
  const loading = element("p",null,"empty");
  loading.append(loader(selectedBranch ? "Loading branch…" : "Loading branches…"));
  panel.replaceChildren(loading);
  try {
    const preferred = readStore("compareBranch","");
    const [repository,self,prs,compareTip] = await Promise.all([api.repository(),api.me().catch(() => null),api.list("active"),
      preferred ? api.branchTip(preferred).catch(() => null) : null]);
    me = self;
    repositoryId = repository.id;
    defaultBranch = branch(repository.defaultBranch || "refs/heads/develop");
    comparisonBranch = compareTip ? preferred : defaultBranch;
    rows = (await api.branchStats(comparisonBranch)).map(row => ({...row,isBaseVersion:row.name === defaultBranch}));
    activePRs = prs;
    openPRs = new Map(prs.filter(pr => !pr.forkSource?.repository).map(pr => [branch(pr.sourceRefName),pr]));
    draw();
    $("newBranch").disabled = selectedBranch ? !rows.some(row => row.name === selectedBranch) : !rows.length;
  } catch (error) { panel.replaceChildren(element("p","Could not load branches: " + error.message,"empty")); }
  finally { setBusy($("refresh"),false); }
}
for (const id of ["query","show","sort"]) $(id).addEventListener("input",() => { page = 1; draw(); });
$("refresh").onclick = () => refresh();
const branchNotice = sessionStorage.getItem("reviewDesk.branchNotice") || "";
sessionStorage.removeItem("reviewDesk.branchNotice");
refresh(branchNotice);
