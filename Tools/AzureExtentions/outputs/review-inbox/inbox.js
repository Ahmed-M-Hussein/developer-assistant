"use strict";
// Inbox page. All filter state lives in the URL so a reload, a saved search, or the back button restores it.
const defaults = {status:"active",scope:"all",queue:"All",q:"",match:"any",sort:"new",saved:"",author:"",reviewer:"",source:"",target:"",from:"",to:"",label:"",wi:"",policy:"",sel:""};
const controls = {status:"status",scope:"scope",q:"query",match:"match",sort:"sort",author:"author",reviewer:"reviewer",source:"source",target:"target",from:"from",to:"to",label:"label",wi:"wi",policy:"policy"};
const filterKeys = ["author","reviewer","source","target","from","to","label","wi","policy"];
let state = {...defaults}, records = [], loaded = false, loadedStatus = null, me = null, myGroups = new Set(), restoredScroll = false;
let savedPRs = new Set(readStore("saved",[]));
const enriched = new Map(), enriching = new Set();
const releaseTag = new URLSearchParams(location.search).get("releaseTag")?.trim();
const inRelease = labels => releaseTag && labels?.some(label => label.name.toLowerCase() === releaseTag.toLowerCase());
let addingToRelease = false;

function readState() {
  const query = new URLSearchParams(location.search);
  state = Object.fromEntries(Object.entries(defaults).map(([key,value]) => [key,query.get(key) ?? value]));
  for (const [key,id] of Object.entries(controls)) $(id).value = state[key];
  $("saved").setAttribute("aria-pressed",String(!!state.saved));
  if (filterKeys.some(key => state[key])) $("filters").open = true;
}
function writeState() {
  const query = new URLSearchParams([...Object.entries(repoContext),...Object.entries(state).filter(([key,value]) => value && value !== defaults[key])]);
  if (releaseTag) query.set("releaseTag",releaseTag);
  history.replaceState(null,"",location.pathname + (query.size ? "?" + query : ""));
}
const contains = (value, needle) => String(value || "").toLowerCase().includes(needle.trim().toLowerCase());

function passesFilters(pr, ignoreEnriched) {
  if (state.status === "active" && state.queue !== groups[0] && reviewState(pr)[2] !== state.queue) return false;
  if (state.saved && !savedPRs.has(pr.pullRequestId)) return false;
  const reviewers = pr.reviewers || [];
  if (state.scope === "mine" && pr.createdBy?.id !== me?.id) return false;
  if (state.scope === "assigned" && !reviewers.some(r => r.id === me?.id)) return false;
  if (state.scope === "group" && !reviewers.some(r => r.isContainer && myGroups.has(r.id))) return false;
  if (state.author && !contains(pr.createdBy?.displayName + " " + pr.createdBy?.uniqueName,state.author)) return false;
  if (state.reviewer && !reviewers.some(r => contains(r.displayName + " " + r.uniqueName,state.reviewer))) return false;
  if (state.source && !contains(branch(pr.sourceRefName),state.source)) return false;
  if (state.target && !contains(branch(pr.targetRefName),state.target)) return false;
  const created = (pr.creationDate || "").slice(0,10);
  if (state.from && created < state.from) return false;
  if (state.to && created > state.to) return false;
  if (state.label && !(pr.labels || []).some(l => contains(l.name,state.label))) return false;
  if (ignoreEnriched) return true;
  const extra = enriched.get(pr.pullRequestId);
  if (state.wi && !extra?.workItems.includes(Number(state.wi.replace(/\D/g,"")))) return false;
  if (state.policy && extra?.policy !== state.policy) return false;
  const searches = state.q.toLowerCase().split(/[,،\r\n]+/).map(text => text.trim()).filter(Boolean).map(text => text.split(/\s+/));
  if (!searches.length) return true;
  const fields = [pr.title,pr.description,"#" + pr.pullRequestId,pr.createdBy?.displayName,branch(pr.sourceRefName),branch(pr.targetRefName),
    ...reviewers.map(r => r.displayName),...(pr.labels || []).map(l => l.name)].join(" ").toLowerCase();
  const matches = words => words.every(word => /^#\d+$/.test(word) ? word === "#" + pr.pullRequestId : fields.includes(word));
  return state.match === "all" ? searches.every(matches) : searches.some(matches);
}

// Work-item and check filters need one request per PR; fetch only for PRs that pass every other filter.
// ponytail: six requests at a time with no persistent cache; add a TTL cache if large queues make this slow.
async function enrich() {
  if (!state.wi && !state.policy) return;
  const todo = records.filter(pr => !enriched.has(pr.pullRequestId) && !enriching.has(pr.pullRequestId) && passesFilters(pr,true));
  if (!todo.length) return;
  todo.forEach(pr => enriching.add(pr.pullRequestId));
  $("feedback").replaceChildren(loader("Loading work items and checks for " + todo.length + " pull requests…"));
  const queue = [...todo];
  let failed = 0;
  await Promise.all(Array.from({length:6},async () => {
    for (let pr; (pr = queue.shift());) {
      try {
        const [items,evaluations] = await Promise.all([api.workItems(pr.pullRequestId),api.policies(pr)]);
        enriched.set(pr.pullRequestId,{workItems:items.map(w => Number(w.id)),policy:policySummary(evaluations)});
      } catch { failed++; }
      finally { enriching.delete(pr.pullRequestId); }
    }
  }));
  $("feedback").textContent = failed ? failed + " pull requests could not be checked and are hidden by this filter." : "";
  draw();
}

function drawDetail(pr) {
  const panel = $("detail");
  panel.replaceChildren();
  if (!pr) { panel.append(element("p","Select a pull request to see its review details.","empty")); return; }
  const top = element("div",null,"itemtop");
  const pin = element("button",savedPRs.has(pr.pullRequestId) ? "★ Saved" : "☆ Save");
  pin.setAttribute("aria-pressed",String(savedPRs.has(pr.pullRequestId)));
  pin.onclick = () => {
    if (!savedPRs.delete(pr.pullRequestId)) savedPRs.add(pr.pullRequestId);
    if (!writeStore("saved",[...savedPRs])) $("feedback").textContent = "Saved for this session. Browser storage is unavailable.";
    draw(); $("detail").querySelector("button").focus();
  };
  top.append(element("span","PR #" + pr.pullRequestId,"id"),pin);
  const labels = element("div",null,"labels");
  for (const l of pr.labels || []) labels.append(labelChip(l.name));
  panel.append(top,ticketText("h2",pr.title),chip(pr),labels,
    element("p",(pr.createdBy?.displayName || "Unknown author") + " · created " + displayDate(pr.creationDate) + (pr.closedDate ? " · closed " + displayDate(pr.closedDate) : ""),"meta"),
    descriptionFacts(pr) || "",
    element("h3","Branches"),prBranches(pr),
    element("h3","Description"),markdown(pr.description),element("h3","Reviewers"));
  for (const r of pr.reviewers || []) {
    const row = element("div",null,"reviewer");
    row.append(element("span",r.displayName + (r.isContainer ? (myGroups.has(r.id) ? " (your group)" : " (group)") : "") + (r.isRequired ? " · required" : "")),element("span",voteText.get(r.vote) || "Unknown vote","muted"));
    panel.append(row);
  }
  if (!pr.reviewers?.length) panel.append(element("p","No reviewers assigned.","muted"));
  const links = element("nav",null,"prtools");
  for (const view of ["Overview","Files","Discussion","Checks","Reviewers","Lifecycle"]) links.append(link(view + " ↗",prPage(pr.pullRequestId,view),true));
  links.append(link(providerNames[provider]+" ↗",azurePR(pr.pullRequestId),true));
  panel.append(element("h3","Open"),links);
}

function draw() {
  const active = state.status === "active";
  $("metrics").hidden = !active;
  $("metrics").replaceChildren(...groups.map(group => {
    const count = records.filter(pr => group === groups[0] || reviewState(pr)[2] === group).length;
    const button = element("button",group,"metric");
    button.append(element("strong",loaded ? count : "—"));
    button.setAttribute("aria-pressed",String(group === state.queue));
    button.onclick = () => { state.queue = group; draw(); $("metrics").children[groups.indexOf(group)].focus(); };
    return button;
  }));
  const activeFilters = filterKeys.filter(key => state[key]).length;
  $("filterCount").textContent = activeFilters ? "(" + activeFilters + " active)" : "";
  const matches = records.filter(pr => passesFilters(pr)).sort((a,b) => (state.sort === "old" ? 1 : -1) * (Date.parse(a.creationDate) - Date.parse(b.creationDate)));
  const current = matches.find(pr => String(pr.pullRequestId) === state.sel) || matches[0];
  if (loaded) state.sel = current ? String(current.pullRequestId) : "";
  $("count").textContent = loaded ? matches.length + (matches.length === 1 ? " pull request" : " pull requests") + " · " + state.status : "Pull requests";
  $("rows").replaceChildren(...matches.map(pr => {
    const row = element("div",null,"row");
    row.dataset.id = pr.pullRequestId;
    const pick = element("input",null,"pick");
    pick.type = "checkbox";
    pick.setAttribute("aria-label","Select PR #" + pr.pullRequestId);
    const included = inRelease(pr.labels);
    if (releaseTag && (included || pr.status === "abandoned")) {
      picked.delete(pr.pullRequestId);
      pick.disabled = true;
    } else pick.disabled = addingToRelease;
    pick.checked = picked.has(pr.pullRequestId);
    pick.onchange = () => { pick.checked ? picked.add(pr.pullRequestId) : picked.delete(pr.pullRequestId); drawBulk(); };
    row.append(pick);
    row.setAttribute("aria-current",String(current === pr));
    const top = element("span",null,"itemtop");
    const unseen = !readStore("visit." + pr.pullRequestId,0);
    top.append(element("span",(savedPRs.has(pr.pullRequestId) ? "★ " : "") + "#" + pr.pullRequestId + (unseen ? " · ● not opened" : ""),"id"),chip(pr));
    const summary = link(null,prPage(pr.pullRequestId),true);
    summary.className = "prsummary";
    summary.title = "Open PR #" + pr.pullRequestId + " in a new tab";
    const tags = element("span",null,"rowtags");
    if (included) tags.append(element("span","In release","chip positive"));
    else if (releaseTag && pr.status === "abandoned") tags.append(element("span","Cannot add abandoned PRs","chip draft"));
    // Clicking a tag filters the list by it instead of opening the PR.
    for (const l of pr.labels || []) {
      const tag = labelChip(l.name,true);
      tag.title = "Show PRs labelled " + l.name;
      tag.onclick = event => { event.preventDefault(); event.stopPropagation(); $("label").value = l.name; $("label").dispatchEvent(new Event("input")); $("filters").open = true; };
      tags.append(tag);
    }
    summary.append(top,ticketText("strong",pr.title,true),tags,element("span",(pr.createdBy?.displayName || "Unknown") + " · " + displayDate(pr.creationDate),"meta"));
    const facts = descriptionFacts(pr,true);
    if (facts) summary.append(facts);
    summary.onclick = () => { state.sel = String(pr.pullRequestId); writeState(); };
    const manage = element("button","Details","manage");
    manage.setAttribute("aria-label","Show details for PR #" + pr.pullRequestId);
    manage.onclick = () => select(pr.pullRequestId,true);
    const main = element("div",null,"inboxRowMain");
    main.append(summary,prBranches(pr));
    row.append(main,manage);
    return row;
  }));
  drawBulk();
  if (!matches.length) {
    const empty = element("p",null,"empty");
    empty.append(loaded && !enriching.size ? "No matching pull requests." : loader(loaded ? "Checking work items and policies…" : "Loading pull requests…"));
    $("rows").append(empty);
  }
  drawDetail(current);
  writeState();
  fillLists();
  if (loaded && !restoredScroll) {
    restoredScroll = true;
    const y = initialScroll;
    if (y) requestAnimationFrame(() => window.scrollTo(0,y));
  }
  enrich();
}
function select(id, showDetail) {
  state.sel = String(id); draw();
  const row = $("rows").querySelector('[data-id="' + id + '"]');
  row?.scrollIntoView({block:"nearest"});
  (row?.querySelector("a") || row)?.focus({preventScroll:true});
  if (showDetail && matchMedia("(max-width:760px)").matches) $("detail").scrollIntoView({block:"start"});
}
function fillLists() {
  const fill = (id, values) => $(id).replaceChildren(...[...new Set(values.filter(Boolean))].sort().map(v => new Option(v)));
  fill("peopleList",records.flatMap(pr => [pr.createdBy?.displayName,...(pr.reviewers || []).map(r => r.displayName)]));
  fill("branchList",records.flatMap(pr => [branch(pr.sourceRefName),branch(pr.targetRefName)]));
  fill("labelList",records.flatMap(pr => (pr.labels || []).map(l => l.name)));
}

async function refresh() {
  setBusy($("refresh"),true);
  const status = state.status;
  $("feedback").replaceChildren(loader("Loading " + status + " pull requests…"));
  try {
    const [list,user,groupIds] = await Promise.all([api.list(status),me ? me : api.me().catch(() => null),api.myGroups().catch(() => null)]);
    if (status !== state.status) return; // a newer refresh owns the page
    me = user;
    if (groupIds) myGroups = groupIds;
    if (loadedStatus !== status) enriched.clear();
    records = list; loaded = true; loadedStatus = status;
    $("feedback").textContent = (live ? "" : "Sample data · ") + "Updated at " + new Date().toLocaleTimeString() + "." + (!me && state.scope !== "all" ? " Your account could not be identified, so personal views are empty." : "") + (state.scope === "group" && !groupIds ? " Your group memberships could not be loaded." : "");
    draw();
  } catch (error) {
    $("feedback").textContent = (loaded ? "Showing the previous refresh. " : "") + error.message;
  } finally { setBusy($("refresh"),false); }
}

function drawSavedSearches() {
  const searches = readStore("searches",[]);
  $("savedSearches").replaceChildren(new Option("Choose…",""),...searches.map(s => new Option(s.name,s.query)));
  $("savedSearches").value = searches.some(s => s.query === location.search) ? location.search : "";
}

$("mode").textContent = live ? "Repository view" : "Sample data";
$("repoLink").href = external ? repo : repo + "/pullrequests?_a=active";
$("createLink").href = repoLink("pr.html",{create:1});
$("releasesLink").href = repoLink("release.html");

// Multi-select and bulk tagging (for example, tag every PR going into a release).
const picked = new Set();
if (releaseTag) {
  $("releaseTarget").hidden = false;
  $("releaseTarget").querySelector("code").textContent = releaseTag;
  $("bulkTag").value = releaseTag;
  $("bulkTag").hidden = $("bulkRemove").hidden = true;
  $("bulkAdd").textContent = "Add to release";
  $("bulkRelease").textContent = "Back to release";
  $("releasesLink").href = repoLink("release.html",{tag:releaseTag});
}
function drawBulk() {
  const shown = [...$("rows").querySelectorAll(".pick:not(:disabled)")];
  $("bulkbar").hidden = !releaseTag && !picked.size;
  if (releaseTag) {
    $("bulkAdd").disabled = addingToRelease || !picked.size;
    $("bulkClear").hidden = !picked.size;
    $("bulkClear").disabled = addingToRelease;
    $("pickAll").disabled = !shown.length;
  }
  $("pickedCount").textContent = picked.size + " selected";
  $("pickAll").checked = shown.length > 0 && shown.every(box => box.checked);
  $("pickAll").indeterminate = !$("pickAll").checked && shown.some(box => box.checked);
  const tag = $("bulkTag").value.trim();
  $("bulkRelease").hidden = !tag;
  $("bulkRelease").href = repoLink("release.html",{tag});
}
$("pickAll").onchange = () => {
  for (const row of $("rows").querySelectorAll(".row")) {
    if (row.querySelector(".pick").disabled) continue;
    row.querySelector(".pick").checked = $("pickAll").checked;
    $("pickAll").checked ? picked.add(Number(row.dataset.id)) : picked.delete(Number(row.dataset.id));
  }
  drawBulk();
};
$("bulkTag").oninput = drawBulk;
$("bulkClear").onclick = () => { picked.clear(); draw(); };
async function bulkTag(add) {
  const tag = $("bulkTag").value.trim();
  if (!tag) { $("bulkTag").focus(); $("feedback").textContent = "Type a tag first, for example release/2026-12-30."; return; }
  const ids = [...picked];
  const button = add ? $("bulkAdd") : $("bulkRemove");
  setBusy(button,true);
  $("feedback").replaceChildren(loader((add ? "Adding “" : "Removing “") + tag + "” " + (add ? "to " : "from ") + ids.length + " pull requests…"));
  const failed = await runAll(ids,id => add ? api.addLabel(id,tag) : api.removeLabel(id,tag));
  setBusy(button,false);
  await refresh();
  const done = ids.length - failed.length;
  $("feedback").textContent = (live ? "" : "Sample · ") + (add ? "Tagged " : "Untagged ") + done + " of " + ids.length + " pull requests" + (add ? " with “" : " from “") + tag + "”." +
    (failed.length ? " Failed: " + failed.map(([id,error]) => "#" + id + " (" + error.message + ")").join(", ") + "." : "");
  if (add && done) { const open = link(" Open release view",repoLink("release.html",{tag})); $("feedback").append(open); }
}
async function addToRelease() {
  if (addingToRelease || !picked.size) return;
  addingToRelease = true;
  const ids = [...picked];
  setBusy($("bulkAdd"),true);
  draw();
  $("feedback").replaceChildren(loader("Adding selected PRs to “" + releaseTag + "”…"));
  const failed = await runAll(ids,async id => {
    // Some Azure DevOps versions omit labels in list responses.
    if (!inRelease(await api.labels(id))) await api.addLabel(id,releaseTag);
    picked.delete(id);
  });
  // Hints for servers that omit labels on completed PRs. The release rechecks membership.
  const key = "releasePRs." + releaseTag.toLowerCase();
  const added = ids.filter(id => !picked.has(id));
  if (added.length) writeStore(key,[...new Set([...added,...readStore(key,[])])].slice(0,1000));
  if (!failed.length) {
    location.replace(repoLink("release.html",{tag:releaseTag}));
    return;
  }
  await refresh();
  addingToRelease = false;
  setBusy($("bulkAdd"),false);
  draw();
  $("feedback").textContent = "Added " + (ids.length - failed.length) + " of " + ids.length + " PRs. Retry the selected PRs. " +
    failed.map(([id,error]) => "#" + id + " (" + error.message + ")").join(", ");
}
$("bulkAdd").onclick = releaseTag ? addToRelease : () => bulkTag(true);
$("bulkRemove").onclick = () => bulkTag(false);
$("branchesLink").href = repoLink("branches.html");
$("crumb").textContent = repoContext.c + " / " + repoContext.p;
$("repoName").textContent = repoContext.r;
document.title = "Review Desk · " + repoContext.r;
// Repository picker: any collection and repository the account can see on the server.
const repoLabel = r => r.project + " / " + r.name;
let repoChoices = [];
async function loadRepositories() {
  $("repoList").replaceChildren();
  try {
    repoChoices = await api.repositories($("collectionPick").value);
    $("repoList").append(...repoChoices.map(r => new Option(repoLabel(r))));
  } catch (error) { $("feedback").textContent = "Could not list repositories: " + error.message; }
}
api.collections().then(names => {
  $("collectionPick").replaceChildren(...[...new Set([repoContext.c,...names])].map(name => new Option(name)));
  $("collectionPick").value = repoContext.c;
  loadRepositories();
});
// The current repository is a placeholder, not a value: browsers filter datalist options by the value, which would hide every other repository.
$("repoPick").placeholder = repoContext.p + " / " + repoContext.r;
// Choosing an option opens it. Typing a full name does not, because a longer name can start with it.
$("repoPick").oninput = event => {
  if ((!event.inputType || event.inputType === "insertReplacementText") && repoChoices.some(r => repoLabel(r) === $("repoPick").value)) $("repoForm").requestSubmit();
};
$("collectionPick").onchange = () => { $("repoPick").value = ""; $("repoPick").placeholder = "project / repository"; loadRepositories(); };
$("repoForm").onsubmit = event => {
  event.preventDefault();
  const typed = $("repoPick").value.trim().toLowerCase();
  if (!typed) { $("repoPick").focus(); $("feedback").textContent = "Type or choose a repository first."; return; }
  const matches = repoChoices.filter(r => repoLabel(r).toLowerCase().includes(typed));
  let found = repoChoices.find(r => repoLabel(r).toLowerCase() === typed) || (matches.length === 1 ? matches[0] : null);
  if (!found && external) {
    const parts = $("repoPick").value.split("/").map(v=>v.trim());
    const name = parts.pop(), project = parts.join("/");
    if (validRepo(project,name,provider)) found = {project,name};
  }
  if (!found) { $("feedback").textContent = matches.length ? matches.length + " repositories match. Pick one from the list." : "No repository matches “" + $("repoPick").value + "”."; return; }
  location.href = "index.html?" + new URLSearchParams({c:$("collectionPick").value,p:found.project,r:found.name});
};
if (!live) {
  $("setup").hidden = false;
  $("resetSample").onclick = () => { resetSample(); refresh(); };
  addEventListener("storage",event => { if (event.key === sampleKey) refresh(); });
}
if (external) {
  $("wi").parentElement.hidden = true;
  $("scope").querySelector('[value="group"]').remove();
  $("repoLink").textContent = providerNames[provider]+" ↗";
  for (const option of $("policy").options) option.textContent = option.textContent.replace(/required /i,"");
}
const initialScroll = Number(sessionStorage.getItem("reviewDesk.inboxScroll." + location.search));
readState();
for (const [key,id] of Object.entries(controls)) {
  $(id).addEventListener(["status"].includes(key) ? "change" : "input",() => {
    state[key] = $(id).value;
    if (key === "status") { state.queue = groups[0]; loaded = false; records = []; draw(); refresh(); } else draw();
  });
}
$("saved").onclick = () => { state.saved = state.saved ? "" : "1"; $("saved").setAttribute("aria-pressed",String(!!state.saved)); draw(); };
$("refresh").onclick = refresh;
$("clearFilters").onclick = () => { for (const key of filterKeys) { state[key] = ""; $(controls[key]).value = ""; } draw(); };
$("saveSearch").onclick = () => {
  const name = prompt("Name this search");
  if (!name?.trim()) return;
  writeState();
  const search = new URLSearchParams(location.search); search.delete("sel");
  search.delete("releaseTag");
  const searches = readStore("searches",[]).filter(s => s.name !== name.trim());
  searches.push({name:name.trim(),query:search.size ? "?" + search : ""});
  writeStore("searches",searches); drawSavedSearches();
  $("feedback").textContent = "Saved search “" + name.trim() + "”.";
};
$("deleteSearch").onclick = () => {
  const option = $("savedSearches").selectedOptions[0];
  if (!option?.value && option?.textContent === "Choose…") { $("feedback").textContent = "Choose a saved search to delete."; return; }
  writeStore("searches",readStore("searches",[]).filter(s => s.name !== option.textContent));
  drawSavedSearches();
};
$("savedSearches").onchange = () => {
  const option = $("savedSearches").selectedOptions[0];
  if (option.textContent === "Choose…") return;
  const previousStatus = state.status;
  history.replaceState(null,"",location.pathname + option.value);
  readState();
  if (state.status !== previousStatus) { loaded = false; records = []; refresh(); }
  draw();
};
document.addEventListener("keydown",event => {
  if (event.target.closest("input,textarea,select") || event.altKey || event.ctrlKey || event.metaKey || !["j","k"].includes(event.key)) return;
  const ids = [...$("rows").querySelectorAll(".row")].map(row => row.dataset.id);
  if (!ids.length) return;
  const index = ids.indexOf(state.sel) + (event.key === "j" ? 1 : -1);
  select(ids[Math.max(0,Math.min(ids.length - 1,index))]);
});
addEventListener("pagehide",() => sessionStorage.setItem("reviewDesk.inboxScroll." + location.search,String(scrollY)));
drawSavedSearches();
draw();
refresh();
