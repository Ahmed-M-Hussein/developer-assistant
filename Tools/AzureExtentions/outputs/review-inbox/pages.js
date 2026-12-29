"use strict";
// PR workspace (pr.html): page shell plus the read views. Write views live in actions.js.
const params = new URLSearchParams(location.search);
const prId = Number(params.get("id"));
const sections = ["Overview","Files","Commits","Updates","Discussion","Checks","Reviewers","Vote","Edit PR","Lifecycle"];
const requestedView = params.get("view") === "Policies" ? "Checks" : params.get("view");
const view = sections.includes(requestedView) ? requestedView : "Overview";
const root = $("pageBody");
// "New since last visit" is measured from the visit before this tab opened, so moving between tabs keeps the markers.
const baselineKey = "reviewDesk.baseline." + prId;
if (sessionStorage.getItem(baselineKey) == null) sessionStorage.setItem(baselineKey,String(readStore("visit." + prId,0)));
const lastVisit = Number(sessionStorage.getItem(baselineKey));
const isNew = date => lastVisit > 0 && Date.parse(date) > lastVisit;
const clampInt = (value, min, max) => { const n = Number.parseInt(value,10); return Number.isInteger(n) && n >= min && n <= max ? n : null; };

function entry(parent, title, meta, fresh) {
  const row = element("article",null,"historyRow");
  const heading = element("strong",title);
  if (fresh) heading.append(element("span","New","chip newchip"));
  row.append(heading,element("p",meta,"meta"));
  parent.append(row);
  return row;
}
function shareBar(extra = {}, azureExtra = {}) {
  const bar = $("share");
  bar.replaceChildren(copyButton(absolute(prPage(prId,view,extra)),"Copy link"),link(providerNames[provider]+" ↗",azurePR(prId,view,azureExtra),true));
}
const userComments = thread => (thread.comments || []).filter(c => !c.isDeleted && c.commentType !== "system" && c.commentType !== 3);
const isActiveThread = thread => thread.status === "active" || thread.status === 1 || thread.status === "pending";

// ---------- Overview ----------
function nextAction(pr, threads, evaluations) {
  const author = pr.createdBy?.displayName || "Author";
  const names = list => list.map(r => r.displayName).join(", ");
  if (pr.status === "completed") return ["Completed","Merged " + displayDate(pr.closedDate,true) + ". Revert or cherry-pick from Lifecycle if needed.","Maintainer"];
  if (pr.status === "abandoned") return ["Abandoned","Reactivate from Lifecycle to continue the review.",author];
  if (pr.isDraft) return ["Publish for review","Reviewers are not notified while the PR is a draft.",author];
  if (pr.mergeStatus === "conflicts") return ["Resolve merge conflicts",pr.mergeFailureMessage || "The source branch conflicts with the target.",author];
  const rejecting = (pr.reviewers || []).filter(r => r.vote < 0);
  if (rejecting.length) return ["Address reviewer feedback",rejecting.map(r => r.displayName + ": " + voteText.get(r.vote)).join(", "),author];
  const failing = evaluations.filter(e => isBlocking(e) && ["rejected","broken"].includes(e.status));
  if (failing.length) return ["Fix failing checks",failing.map(policyName).join(", "),author];
  const open = threads.filter(t => isActiveThread(t) && userComments(t).length);
  if (open.length) return ["Resolve discussion",open.length + " active thread" + (open.length > 1 ? "s" : ""),author];
  const waiting = (pr.reviewers || []).filter(r => r.isRequired && !r.vote);
  if (waiting.length) return ["Review required",names(waiting) + " have not voted.",names(waiting)];
  const pending = evaluations.filter(e => isBlocking(e) && e.status !== "approved" && e.status !== "notApplicable");
  if (pending.length) return ["Wait for checks",pending.map(e => policyName(e) + " (" + e.status + ")").join(", "),"Pipeline / reviewers"];
  if (external) return ["Verify merge requirements","Check the latest approvals and branch rules on "+providerNames[provider]+".",author];
  return ["Complete the merge","All required reviews and checks pass.",pr.autoCompleteSetBy ? "Auto-complete (" + pr.autoCompleteSetBy.displayName + ")" : author];
}
async function overview(pr) {
  const settle = promise => promise.then(value => value,() => null);
  const [threads,evaluations,workItems,iterations] = await Promise.all([settle(api.threads(prId)),settle(api.policies(pr)),settle(api.workItems(prId)),settle(api.iterations(prId))]);
  const [action,why,owner] = nextAction(pr,threads || [],evaluations || []);
  const next = element("section",null,"nextaction");
  next.append(element("span","NEXT ACTION","eyebrow"),element("strong",action),element("p",why),element("p","Owner: " + owner,"meta"));
  root.append(next);
  const grid = element("div",null,"overviewGrid"), info = element("section"), side = element("section");
  const facts = descriptionFacts(pr,false,"");
  if (facts) info.append(element("h3","Details"),facts);
  info.append(element("h3","Description"),markdown(pr.description),element("h3","Merge direction"),element("p",branch(pr.sourceRefName) + " → " + branch(pr.targetRefName),"branch"));
  if (pr.mergeStatus) {
    info.append(element("h3","Merge check"));
    const text = element("p",pr.mergeFailureMessage || pr.mergeStatus);
    if (pr.mergeStatus === "conflicts") text.append(" ",link("See conflicts",prPage(prId,"Checks")));
    info.append(text);
  }
  if (pr.autoCompleteSetBy) info.append(element("h3","Auto-complete"),element("p","Set by " + pr.autoCompleteSetBy.displayName + (pr.completionOptions?.mergeStrategy ? " · " + pr.completionOptions.mergeStrategy : "")));
  info.append(element("h3","Activity"));
  const activity = [
    ...(iterations || []).map(i => ({date:i.createdDate,title:"Iteration " + i.id + " · " + iterationReason(i),meta:i.author?.displayName || ""})),
    ...(threads || []).flatMap(t => (t.comments || []).filter(c => !c.isDeleted).map(c => ({date:c.publishedDate,title:(c.commentType === "system" ? "" : (c.author?.displayName || "Someone") + ": ") + String(c.content || "").split("\n")[0].slice(0,140),meta:t.threadContext?.filePath || "Discussion",thread:t.id})))
  ].filter(a => a.date).sort((a,b) => Date.parse(b.date) - Date.parse(a.date));
  for (const item of activity.slice(0,25)) {
    const row = entry(info,item.title,item.meta + " · " + displayDate(item.date,true),isNew(item.date));
    if (item.thread) row.append(link("Open thread",prPage(prId,"Discussion",{thread:item.thread})));
  }
  if (!activity.length) info.append(element("p","No activity reported.","muted"));

  side.append(element("h3","Labels"));
  side.append(labelEditor(pr,true));
  side.append(element("h3","Work items"));
  if (external) side.append(element("p","Open the provider to view linked issues.","muted"));
  else if (!workItems) side.append(element("p","Work items unavailable.","muted"));
  else if (!workItems.length) side.append(element("p","No linked work items.","muted"));
  for (const w of workItems || []) {
    const row = element("p");
    row.append(link("#" + w.id + " " + (w.title || ""),project + "/_workitems/edit/" + w.id,true),element("span"," · " + (w.state || ""),"meta"));
    side.append(row);
  }
  side.append(element("h3","Reviewers"));
  for (const r of pr.reviewers || []) entry(side,r.displayName + (r.isContainer ? " (group)" : ""),(r.isRequired ? "Required · " : "Optional · ") + (voteText.get(r.vote) || "Awaiting vote"));
  if (!pr.reviewers?.length) side.append(element("p","No reviewers assigned.","muted"));
  const open = (threads || []).filter(t => isActiveThread(t) && userComments(t).length).length;
  side.append(element("h3","Discussion"));
  side.append(link(open + " unresolved thread" + (open === 1 ? "" : "s"),prPage(prId,"Discussion")));
  side.append(element("h3","Checks"));
  if (!evaluations) side.append(element("p","Checks unavailable.","muted"));
  for (const e of evaluations || []) entry(side,policyName(e),(isBlocking(e) ? "Required · " : "Optional · ") + e.status);
  grid.append(info,side); root.append(grid);
}
function iterationReason(i) {
  return ({create:"Created",push:"Push",forcePush:"Force push (history rewritten)",rebase:"Rebased",retarget:"Retargeted",unlock:"Unlocked",resolveConflicts:"Conflicts resolved"})[i.reason] || i.reason || "Update";
}

const imagePattern = /\.(png|jpe?g|gif|svg|webp|bmp|ico)$/i;
// Renders one file comparison. Returns {after, stats}: the new text (null for images/binaries) and line counts.
async function compareFile(target, path, originalPath, kind, beforeCommit, afterCommit, prefs, hooks) {
  if (imagePattern.test(path)) {
    const [before,after] = await Promise.all([kind.includes("add") ? null : api.image(originalPath || path,beforeCommit),kind.includes("delete") ? null : api.image(path,afterCommit)]);
    const grid = element("div",null,"versions");
    for (const [label,src] of [["Before",before],["After",after]]) {
      const column = element("section"); column.append(element("h3",label));
      if (src) { const img = element("img"); img.src = src; img.alt = label + " version of " + path; img.className = "imagepreview"; column.append(img); }
      else column.append(element("p",(label === "Before" && kind.includes("add")) || (label === "After" && kind.includes("delete")) ? "(none)" : "No preview available.","muted"));
      grid.append(column);
    }
    target.append(grid);
    return {after:null,stats:null};
  }
  const [before,after] = await Promise.all([
    kind.includes("add") ? {text:""} : api.content(originalPath || path,beforeCommit),
    kind.includes("delete") ? {text:""} : api.content(path,afterCommit)
  ]);
  if (before.binary || after.binary) { target.append(element("p","Binary file: no text comparison.","muted"),link("Open in "+providerNames[provider]+" ↗",azurePR(prId,"Files",{path}),true)); return {after:null,stats:null}; }
  if (before.large || after.large) { target.append(element("p","File too large to compare here.","muted"),link("Open in "+providerNames[provider]+" ↗",azurePR(prId,"Files",{path}),true)); return {after:null,stats:null}; }
  return {after:after.text,stats:showComparison(target,before.text,after.text,prefs,hooks)};
}
// Blame for path at commit, built from its history: the REST API has no blame endpoint.
// ponytail: walks the last 30 commits that touched the file; older lines go to the 30th. Raise the cap if teams need deeper history.
async function blameFile(target, path, commit) {
  const commits = await api.history(path,commit,30);
  if (!commits.length) throw Error("No history found for this file.");
  const contents = [], versions = [];
  await runAll(commits.map((_,i) => i),async i => { contents[i] = await api.content(path,commits[i].commitId); },6);
  for (const content of contents) {
    if (!content || content.binary || content.large) {
      if (!versions.length) { target.append(element("p",content?.binary ? "Binary file: no blame." : "File too large to blame here.","muted")); return; }
      break;
    }
    versions.push(content);
  }
  const owners = blameLines(versions);
  if (versions.length === 30 || versions.length < commits.length) target.append(element("p","Showing the last " + versions.length + " commits that changed this file; older lines are attributed to the oldest of them.","meta"));
  target.append(renderBlame(versions[0].text,owners,commits,sha => commitLink + sha));
}
// ---------- Files ----------
// Bitbucket-style: folder tree on the left; the selected file's diff on the right.
const changeLetter = change => { const t = String(change.changeType); return t.includes("rename") ? "R" : t.includes("add") ? "A" : t.includes("delete") ? "D" : "M"; };
function inlineThread(thread) {
  const box = element("div",null,"inlinethread");
  const comments = userComments(thread);
  const head = element("p",null,"meta");
  head.append(element("strong",comments[0].author?.displayName || "Reviewer")," · " + displayDate(comments[0].publishedDate,true) + " · ",element("span",String(thread.status),"chip"));
  box.append(head,markdown(comments[0].content));
  const foot = element("p",null,"meta");
  if (comments.length > 1) foot.append(comments.length - 1 + " repl" + (comments.length > 2 ? "ies" : "y") + " · ");
  foot.append(link("Open thread",prPage(prId,"Discussion",{thread:thread.id})));
  box.append(foot);
  return box;
}
async function files(pr) {
  const iterations = [...await api.iterations(prId)].sort((a,b) => a.id - b.id);
  if (!iterations.length) { root.append(element("p","No review iterations available.")); return; }
  const last = iterations.at(-1).id;
  const target = clampInt(params.get("target"),1,last) ?? last;
  const base = clampInt(params.get("base"),0,target - 1) ?? 0;
  const iteration = id => iterations.find(i => i.id === id);
  const beforeCommit = base ? iteration(base)?.sourceRefCommit?.commitId : iteration(target)?.commonRefCommit?.commitId;
  const afterCommit = iteration(target)?.sourceRefCommit?.commitId;
  const [allChanges,threads] = await Promise.all([api.changes(prId,target,base),api.threads(prId).catch(() => [])]);
  const changes = allChanges.filter(c => !c.item?.isFolder && c.item?.path).sort((a,b) => a.item.path.localeCompare(b.item.path));
  const prefs = {split:false,ignoreWhitespace:false,...readStore("diffPrefs",{}),collapse:true}; // always start collapsed; the checkbox expands for this visit only
  const reviewed = readStore("reviewed." + prId,{});
  const fileVersion = change => external ? afterCommit : change.item.objectId || change.item.originalObjectId || "deleted";
  const reviewStatus = change => !reviewed[change.item.path] ? "" : reviewed[change.item.path] === fileVersion(change) ? "reviewed" : "changed";

  // Comparison range
  const range = element("form",null,"toolbar");
  const baseSelect = choice(range,"Compare",[[0,"Base (" + branch(pr.targetRefName) + ")"],...iterations.filter(i => i.id < last).map(i => [i.id,"Iteration " + i.id])],base);
  const targetSelect = choice(range,"with",iterations.map(i => [i.id,"Iteration " + i.id + (i.id === last ? " (latest)" : "")]),target);
  const go = element("button","Compare","small"); go.type = "submit"; range.append(go);
  range.onsubmit = event => {
    event.preventDefault();
    const b = Number(baseSelect.value), t = Number(targetSelect.value);
    if (b >= t) { $("feedback").textContent = "Choose an earlier iteration (or the base) on the left."; return; }
    location.href = prPage(prId,"Files",{base:b,target:t});
  };
  root.append(range);
  if (!changes.length) { root.append(element("p","No changed files in this comparison.","muted")); return; }

  // Filters and view options
  const tools = element("div",null,"toolbar");
  const filter = element("input"); filter.type = "search"; filter.placeholder = "Filter " + changes.length + " files"; filter.setAttribute("aria-label","Filter changed files by path");
  const typeFilter = element("select"); typeFilter.setAttribute("aria-label","Filter by change type");
  for (const [value,text] of [["","All changes"],["A","Added"],["M","Modified"],["D","Deleted"],["R","Renamed"]]) typeFilter.add(new Option(text,value));
  const extFilter = element("select"); extFilter.setAttribute("aria-label","Filter by file type");
  extFilter.add(new Option("All file types",""));
  [...new Set(changes.map(c => (c.item.path.match(/\.[^./]+$/) || [""])[0].toLowerCase()).filter(Boolean))].sort().forEach(ext => extFilter.add(new Option(ext,ext)));
  const hideLabel = element("label",null,"check"), hideReviewed = element("input");
  hideReviewed.type = "checkbox"; hideLabel.append(hideReviewed," Hide reviewed");
  tools.append(filter,typeFilter,extFilter,hideLabel);
  const summary = element("p",null,"meta filesummary");
  // A view option changes how every diff renders: drop cached diffs and redraw the open file.
  root.append(tools,diffPrefsBar(prefs,() => { cards.clear(); if (current) show(current); }),summary);

  const layout = element("div",null,"bbfiles");
  const tree = element("nav",null,"filetree"); tree.setAttribute("aria-label","Changed files");
  const viewer = element("div",null,"difflist");
  layout.append(tree,viewer);
  root.append(layout);

  const fileThreadsFor = change => threads.filter(t => !t.isDeleted && userComments(t).length && t.threadContext?.filePath && [change.item.path,change.originalPath].includes(t.threadContext.filePath));
  // Only the selected file is rendered. Cards are cached so going back to a file does not refetch it.
  const cards = new Map();
  function makeCard(change) {
    const path = change.item.path, slash = path.lastIndexOf("/");
    const card = element("article",null,"filecard");
    const head = element("header",null,"cardhead");
    const name = element("span",null,"cardname");
    name.append(element("span",changeLetter(change),"badge badge" + changeLetter(change)),element("span",path.slice(0,slash + 1),"dir"),element("strong",path.slice(slash + 1)));
    if (change.originalPath && change.originalPath !== path) name.append(element("span"," ← " + change.originalPath,"dir"));
    const stats = element("span",null,"stats");
    const flag = element("span",null,"flag");
    const actions = element("span",null,"cardtools");
    const comment = element("button","Comment","small"); comment.type = "button";
    const blame = element("button","Blame","small"); blame.type = "button"; blame.setAttribute("aria-pressed","false");
    blame.hidden = String(change.changeType).includes("delete") || imagePattern.test(path);
    const reviewLabel = element("label",null,"check"), reviewBox = element("input");
    reviewBox.type = "checkbox"; reviewLabel.append(reviewBox," Reviewed");
    const deleted = String(change.changeType).includes("delete");
    actions.append(comment,blame,deleted ? "" : ideButton([path,change.originalPath],() => card.line || 1),copyButton(absolute(prPage(prId,"Files",{base,target,path})),"Copy link"),link(providerNames[provider]+" ↗",azurePR(prId,"Files",{path}),true),reviewLabel);
    head.append(name,stats,flag,actions);
    const body = element("div",null,"cardbody"), blameBody = element("div",null,"cardbody");
    blameBody.hidden = true;
    card.append(head,body,blameBody);
    Object.assign(card,{change,body,stats,flag,reviewBox,comment,loaded:false,after:null});
    reviewBox.onchange = () => {
      if (reviewBox.checked) reviewed[path] = fileVersion(change); else delete reviewed[path];
      writeStore("reviewed." + prId,reviewed);
      refreshStatus();
    };
    comment.onclick = () => openComment(card,"R",1,null);
    let blameLoaded = false;
    blame.onclick = async () => {
      const on = blameBody.hidden;
      blame.setAttribute("aria-pressed",String(on));
      blame.textContent = on ? "Diff" : "Blame";
      blameBody.hidden = !on; body.hidden = on;
      if (!on || blameLoaded) return;
      blameLoaded = true;
      blameBody.replaceChildren(loader("Loading blame…"));
      const holder = element("div");
      try { await blameFile(holder,path,afterCommit); blameBody.replaceChildren(holder); }
      catch (error) { blameLoaded = false; blameBody.replaceChildren(element("p",error.message,"warning")); }
    };
    return card;
  }
  async function loadCard(card) {
    if (card.loaded || card.loading) return card.loading;
    const {change} = card, path = change.item.path, kind = String(change.changeType).toLowerCase();
    const all = fileThreadsFor(change);
    const currentThreads = all.filter(t => (t.pullRequestThreadContext?.iterationContext?.secondComparingIteration || target) === target);
    const annotations = new Map();
    for (const t of currentThreads) {
      const c = t.threadContext, key = c.rightFileStart ? "R:" + c.rightFileStart.line : c.leftFileStart ? "L:" + c.leftFileStart.line : null;
      if (key) annotations.set(key,[...(annotations.get(key) || []),inlineThread(t)]);
    }
    card.body.replaceChildren(loader("Loading " + path.split("/").pop() + "…"));
    card.loading = (async () => {
      try {
        const holder = element("div");
        const canComment = pr.status === "active";
        const result = await compareFile(holder,path,change.originalPath,kind,beforeCommit,afterCommit,prefs,{annotations,onLine:canComment ? (side,line,row) => openComment(card,side,line,row) : null});
        card.after = result.after;
        card.line = result.stats?.line;
        card.body.replaceChildren(holder);
        card.stats.replaceChildren();
        if (result.stats) card.stats.append(element("span","+" + result.stats.added,"plus"),element("span","−" + result.stats.removed,"minus"));
        const older = all.filter(t => !currentThreads.includes(t) || !(t.threadContext.rightFileStart || t.threadContext.leftFileStart));
        if (older.length) {
          card.body.append(element("h4","Comments from other iterations"));
          older.forEach(t => card.body.append(inlineThread(t)));
        }
        if (!canComment || result.after == null) card.comment.hidden = true;
        card.loaded = true;
      } catch (error) {
        card.body.replaceChildren(element("p",error.message,"warning"));
        const retry = element("button","Retry","small"); retry.type = "button"; retry.onclick = () => loadCard(card);
        card.body.append(retry);
      } finally { card.loading = null; }
    })();
    return card.loading;
  }
  // One comment form at a time, placed under the clicked line (or at the end of the file).
  let openForm = null;
  async function openComment(card, side, line, row) {
    if (!card.loaded) { await loadCard(card); if (!card.loaded) return; }
    openForm?.remove();
    const form = inlineCommentForm(null,card.change,card.after || "",base,target,{side,line});
    if (row) {
      const holder = element("tr",null,"annotation"), td = element("td");
      td.colSpan = row.children.length; td.append(form); holder.append(td);
      row.after(holder); openForm = holder;
    } else { card.body.append(form); openForm = form; }
    const cancel = element("button","Cancel","small"); cancel.type = "button";
    cancel.onclick = () => { openForm?.remove(); openForm = null; };
    form.append(cancel);
    form.querySelector("textarea")?.focus();
  }

  const visible = change => {
    const path = change.item.path.toLowerCase();
    return path.includes(filter.value.trim().toLowerCase()) && (!typeFilter.value || changeLetter(change) === typeFilter.value)
      && (!extFilter.value || path.endsWith(extFilter.value)) && (!hideReviewed.checked || reviewStatus(change) !== "reviewed");
  };
  // Tree order, so j/k follow what the reviewer sees on the left.
  let order = [];
  function drawTree() {
    const rootNode = {dirs:new Map(),files:[]};
    for (const change of changes.filter(visible)) {
      const parts = change.item.path.split("/").filter(Boolean);
      let node = rootNode;
      for (const part of parts.slice(0,-1)) {
        if (!node.dirs.has(part)) node.dirs.set(part,{dirs:new Map(),files:[]});
        node = node.dirs.get(part);
      }
      node.files.push({name:parts.at(-1),change});
    }
    order = [];
    const render = node => {
      const ul = element("ul");
      for (let [name,child] of [...node.dirs].sort((a,b) => a[0].localeCompare(b[0]))) {
        while (!child.files.length && child.dirs.size === 1) { const [[n,c]] = child.dirs; name += "/" + n; child = c; }
        const li = element("li"), folder = element("details");
        folder.open = true;
        folder.append(element("summary",name + "/"),render(child));
        li.append(folder); ul.append(li);
      }
      for (const {name,change} of node.files.sort((a,b) => a.name.localeCompare(b.name))) {
        order.push(change);
        const li = element("li"), button = element("button",null,"treefile");
        button.type = "button";
        button.dataset.path = change.item.path;
        const status = reviewStatus(change);
        button.append(element("span",changeLetter(change),"badge badge" + changeLetter(change)),element("span",name,"treename"),element("span",{reviewed:"✓",changed:"●"}[status] || "","treemark " + status));
        button.title = change.item.path + (status === "changed" ? " (changed since your review)" : status === "reviewed" ? " (reviewed)" : "");
        button.onclick = () => show(change);
        li.append(button); ul.append(li);
      }
      return ul;
    };
    tree.replaceChildren(order.length || rootNode.dirs.size ? render(rootNode) : element("p","No matching files.","muted"));
    markCurrent();
  }
  function refreshStatus() {
    for (const card of cards.values()) {
      const status = reviewStatus(card.change);
      card.reviewBox.checked = status === "reviewed";
      card.flag.textContent = status === "changed" ? "Changed since your review" : "";
      card.classList.toggle("isreviewed",status === "reviewed");
    }
    const done = changes.filter(c => reviewStatus(c) === "reviewed").length, changed = changes.filter(c => reviewStatus(c) === "changed").length;
    summary.textContent = changes.length + " files changed · " + done + " reviewed" + (changed ? " · " + changed + " changed since your review" : "") + " · keys: j/k next/previous file, r mark reviewed, hover a line and click + to comment";
    drawTree();
  }
  let current = null;
  function markCurrent() {
    for (const button of tree.querySelectorAll(".treefile")) {
      const on = button.dataset.path === current?.item.path;
      button.setAttribute("aria-current",String(on));
      // Scroll only the tree, never the page.
      if (on && (button.offsetTop < tree.scrollTop || button.offsetTop > tree.scrollTop + tree.clientHeight - 30)) tree.scrollTop = button.offsetTop - tree.clientHeight / 2;
    }
  }
  function show(change) {
    if (!change) return;
    current = change;
    const path = change.item.path;
    if (!cards.has(path)) cards.set(path,makeCard(change));
    const card = cards.get(path);
    openForm = null;
    viewer.replaceChildren(card);
    history.replaceState(null,"",prPage(prId,"Files",{base,target,path}));
    shareBar({base,target,path},{path});
    refreshStatus();
    if (layout.getBoundingClientRect().top < 0) layout.scrollIntoView({block:"start"});
    loadCard(card);
  }
  for (const input of [filter,typeFilter,extFilter,hideReviewed]) input.addEventListener("input",refreshStatus);
  document.addEventListener("keydown",event => {
    if (event.target.closest("input,textarea,select") || event.altKey || event.ctrlKey || event.metaKey) return;
    const index = order.indexOf(current);
    if (event.key === "j") show(order[Math.min(order.length - 1,index + 1)]);
    else if (event.key === "k") show(order[Math.max(0,index - 1)]);
    else if (event.key === "r" && current) cards.get(current.item.path)?.reviewBox.click();
  });

  refreshStatus();
  show(changes.find(c => c.item.path === params.get("path")) || order[0] || changes[0]);
}
function threadLocation(thread) {
  const c = thread.threadContext;
  if (!c?.filePath) return "General discussion";
  const side = c.rightFileStart ? "right" : "left";
  const start = c.rightFileStart?.line ?? c.leftFileStart?.line, end = c.rightFileEnd?.line ?? c.leftFileEnd?.line;
  return c.filePath + (start ? " · line " + start + (end && end !== start ? "–" + end : "") + (side === "left" ? " (original)" : "") : "");
}
// ---------- Commits ----------
async function commits(pr) {
  const list = await api.commits(prId);
  shareBar();
  const prefs = {split:false,ignoreWhitespace:false,...readStore("diffPrefs",{}),collapse:true}; // always start collapsed; the checkbox expands for this visit only
  for (const c of list) {
    const [subject,...rest] = String(c.comment || "").split("\n");
    const row = entry(root,subject,c.commitId.slice(0,10) + " · " + (c.author?.name || "") + " · " + displayDate(c.author?.date,true));
    if (rest.join("").trim()) row.append(element("p",rest.join("\n").trim(),"desc"));
    const tools = element("div",null,"prtools");
    const toggle = element("button","Show changes","small");
    tools.append(copyButton(c.commitId,"Copy SHA"),toggle,link(providerNames[provider]+" ↗",commitLink + c.commitId,true));
    const panel = element("div",null,"commitpanel"); panel.hidden = true;
    row.append(tools,panel);
    toggle.onclick = async () => {
      panel.hidden = !panel.hidden;
      toggle.textContent = panel.hidden ? "Show changes" : "Hide changes";
      if (panel.hidden || panel.dataset.loaded) return;
      panel.dataset.loaded = "1";
      panel.replaceChildren(loader("Loading changes…"));
      try {
        const detail = await api.commit(c.commitId);
        panel.replaceChildren();
        const view = element("div");
        for (const change of detail.changes) {
          const button = element("button",change.item.path + " · " + change.changeType,"filebutton");
          button.onclick = async () => {
            view.replaceChildren(element("h3",change.item.path),loader("Loading comparison…"));
            try {
              const holder = element("div");
              await compareFile(holder,change.item.path,change.originalPath || change.sourceServerItem,String(change.changeType).toLowerCase(),detail.parent,c.commitId,prefs);
              view.replaceChildren(element("h3",change.item.path),holder);
            } catch (error) { view.replaceChildren(element("p",error.message)); }
          };
          panel.append(button);
        }
        if (!detail.changes.length) panel.append(element("p","No file changes.","muted"));
        panel.append(view);
      } catch (error) { panel.replaceChildren(element("p",error.message)); }
    };
  }
}

// ---------- Updates ----------
// Vote history comes from the system "VoteUpdate" threads Azure DevOps writes on every vote.
function voteEvents(threads) {
  const value = v => v?.$value ?? v;
  return threads.filter(t => value(t.properties?.CodeReviewThreadType) === "VoteUpdate").map(t => {
    const voter = t.identities?.[value(t.properties.CodeReviewVotedByIdentity)] || t.comments?.[0]?.author;
    return {date:t.publishedDate || t.comments?.[0]?.publishedDate,id:voter?.id || voter?.displayName,name:voter?.displayName || "A reviewer",vote:Number(value(t.properties.CodeReviewVoteResult))};
  }).filter(e => e.date && Number.isFinite(e.vote)).sort((a,b) => Date.parse(a.date) - Date.parse(b.date));
}
// Approvals standing at `date`: each voter's latest vote before it, kept when positive.
function approvalsBefore(events, date) {
  const latest = new Map();
  for (const e of events) if (Date.parse(e.date) < Date.parse(date)) latest.set(e.id,e);
  return [...latest.values()].filter(e => e.vote > 0);
}
async function updates(pr) {
  const [unsorted,threads] = await Promise.all([api.iterations(prId),api.threads(prId).catch(() => null)]);
  const iterations = [...unsorted].sort((a,b) => b.id - a.id);
  const votes = threads ? voteEvents(threads) : [];
  shareBar();
  if (iterations.length > 1) {
    const form = element("form",null,"toolbar");
    const options = [[0,"Base"],...[...iterations].reverse().map(i => [i.id,"Iteration " + i.id])];
    const a = choice(form,"Compare",options,iterations.at(-1).id), b = choice(form,"with",options.slice(1),iterations[0].id);
    const go = element("button","Open comparison","small"); go.type = "submit"; form.append(go);
    form.onsubmit = event => {
      event.preventDefault();
      if (Number(a.value) >= Number(b.value)) { $("feedback").textContent = "Choose an earlier push on the left."; return; }
      location.href = prPage(prId,"Files",{base:a.value,target:b.value});
    };
    root.append(form);
  }
  for (const i of iterations) {
    const row = entry(root,"Iteration " + i.id + " · " + iterationReason(i) + (i.description ? " · " + i.description : ""),
      (i.author?.displayName || pr.createdBy?.displayName || "") + " · " + displayDate(i.createdDate,true) + " · " + (i.sourceRefCommit?.commitId || "").slice(0,10),isNew(i.createdDate));
    const standing = i.id > 1 ? approvalsBefore(votes,i.createdDate) : [];
    if (standing.length) row.append(element("p","Pushed after approval by " + standing.map(e => e.name + " (" + displayDate(e.date,true) + ")").join(", ") + ". Re-review this push.","warning"));
    if (i.reason === "forcePush") row.append(element("p","History was rewritten: earlier commits may no longer be on the source branch.","warning"));
    const tools = element("div",null,"prtools");
    if (i.id > 1) tools.append(link("Changes in this push",prPage(prId,"Files",{base:i.id - 1,target:i.id})));
    tools.append(link("All changes up to here",prPage(prId,"Files",{base:0,target:i.id})));
    if (i.sourceRefCommit?.commitId) tools.append(copyButton(i.sourceRefCommit.commitId,"Copy SHA"));
    row.append(tools);
  }
  if (!threads) root.append(element("p","Vote history unavailable, so pushes after approval cannot be marked.","muted"));
}

// ---------- Checks ----------
async function checks(pr) {
  shareBar();
  const settle = promise => promise.then(value => value,error => ({error}));
  const [evaluations,statuses,conflicts] = await Promise.all([settle(api.policies(pr)),settle(api.statuses(prId)),settle(api.conflicts(prId))]);
  root.append(element("h3","Branch policies"));
  if (evaluations.error) root.append(element("p",evaluations.error.message,"muted"));
  else {
    if (!evaluations.length) root.append(element("p","No branch policies apply.","muted"));
    for (const e of evaluations) {
      const expired = e.context?.isExpired;
      const row = entry(root,policyName(e),(isBlocking(e) ? "Required" : "Optional") + " · " + e.status + (expired ? " · expired" : "") + (e.context?.buildId ? " · build " + e.context.buildId : ""));
      const tools = element("div",null,"prtools");
      if (e.context?.buildId) tools.append(link("Build result ↗",project + "/_build/results?buildId=" + e.context.buildId,true),link("Logs ↗",project + "/_build/results?buildId=" + e.context.buildId + "&view=logs",true));
      const isBuild = /build/i.test(e.configuration?.type?.displayName || "");
      if (isBuild && pr.status === "active" && (["rejected","broken"].includes(e.status) || expired)) {
        const requeue = element("button","Re-queue build","small");
        requeue.onclick = async () => {
          setBusy(requeue,true); requeue.textContent = "Re-queuing…";
          try {
            await api.requeue(pr,e.evaluationId);
            const latest = (await api.policies(pr)).find(x => x.evaluationId === e.evaluationId);
            row.querySelector("p").textContent = (isBlocking(e) ? "Required" : "Optional") + " · now " + (latest?.status || "unknown") + " (server state after re-queue)";
            requeue.remove();
          } catch (error) { setBusy(requeue,false); requeue.textContent = "Re-queue build"; row.append(element("p",error.message,"warning")); }
        };
        tools.append(requeue);
      }
      if (tools.children.length) row.append(tools);
    }
    root.append(element("h3","Allowed merge types"),element("p",mergeTypes(evaluations).map(([,text]) => text).join(", ")));
  }
  root.append(element("h3","External statuses"));
  if (statuses.error) root.append(element("p",statuses.error.message,"muted"));
  else {
    if (!statuses.length) root.append(element("p","No external statuses posted.","muted"));
    for (const s of statuses) {
      const row = entry(root,(s.context?.genre ? s.context.genre + "/" : "") + (s.context?.name || "status"),s.state + (s.description ? " · " + s.description : "") + (s.iterationId ? " · iteration " + s.iterationId : ""));
      if (/^https?:/.test(s.targetUrl || "")) row.append(link("Details ↗",s.targetUrl,true));
    }
  }
  root.append(element("h3","Merge status"),element("p",pr.mergeFailureMessage || pr.mergeStatus || "Not evaluated"));
  if (conflicts.error) root.append(element("p",conflicts.error.message,"muted"));
  else if (conflicts.length) {
    for (const c of conflicts) entry(root,c.conflictPath || c.sourcePath || "Conflict " + c.conflictId,(c.conflictType || "") + " · " + (c.resolutionStatus || "unresolved"));
    const note = element("p","Resolve conflicts locally and push, or use the conflict editor on the repository host. ","meta");
    note.append(link("Open in "+providerNames[provider]+" ↗",azurePR(prId),true));
    root.append(note);
  }
}

// ---------- Create ----------
async function createPage() {
  document.title = "Create PR · Review Desk";
  $("title").textContent = "Create pull request";
  $("pageHeading").textContent = "Proposed changes";
  const form = element("form");
  const createLoader = loader("Loading branches…");
  root.append(createLoader);
  const [repository,branches,forks] = await Promise.all([api.repository(),api.branches().catch(() => []),api.forks().catch(() => [])]);
  createLoader.remove();
  const fillList = (list, names) => list.replaceChildren(...names.map(name => new Option(name)));
  const sourceList = element("datalist"), targetList = element("datalist");
  sourceList.id = "sourceBranches"; targetList.id = "targetBranches";
  fillList(sourceList,branches); fillList(targetList,branches);
  // Fork sources: only shown when the repository has forks the user can see.
  const sourceRepo = forks.length ? choice(form,"Source repository",[["",repoContext.r + " (this repository)"],...forks.map(f => [f.id,(f.project?.name ? f.project.name + " / " : "") + f.name])],params.get("fork") || "") : null;
  const source = field(form,"Source branch","input",params.get("source") || "");
  const target = field(form,"Target branch","input",params.get("target") ?? (branch(repository.defaultBranch) || "develop"));
  source.setAttribute("list",sourceList.id); target.setAttribute("list",targetList.id);
  for (const input of [source,target]) { input.required = true; input.autocomplete = "off"; offerAllOptions(input); }
  const forkId = () => sourceRepo?.value || null;
  if (sourceRepo) sourceRepo.onchange = async () => {
    duplicatesConfirmed = false; previewArea.replaceChildren();
    fillList(sourceList,await api.branches(forkId() || undefined).catch(() => []));
  };
  if (forkId()) fillList(sourceList,await api.branches(forkId()).catch(() => []));
  const previewButton = element("button","Preview changes","small"); previewButton.type = "button";
  const previewArea = element("div",null,"createpreview");
  form.append(sourceList,targetList,previewButton,previewArea);
  const title = field(form,"Title","input",params.get("title") || ""); title.required = true;
  const description = markdownField(form,"Description",params.get("description") || "");
  const state = choice(form,"Review state",[["active","Ready for review"],["draft","Draft"]]);
  const picker = identityPicker(form,"Reviewers",true);
  const labels = field(form,"Labels (comma separated)","input");
  const workItems = field(form,"Work items (comma separated IDs)","input");
  workItems.inputmode = "numeric";
  if (external) workItems.parentElement.hidden = true;
  const submit = element("button","Create pull request","submit"); submit.type = "submit";
  const status = element("p",null,"meta"); status.setAttribute("role","status");
  form.append(submit,status); root.append(form);
  const ref = input => "refs/heads/" + branch(input.value.trim());
  let duplicatesConfirmed = false;
  let templateFor = null;
  async function loadTemplate() {
    if (description.value.trim() || templateFor === target.value) return;
    templateFor = target.value;
    const text = await api.template(ref(target)).catch(() => "");
    if (text && !description.value.trim()) { description.value = text; status.textContent = "Loaded the repository's PR template."; }
  }
  async function showPreview() {
    previewArea.replaceChildren(loader("Comparing branches…"));
    try {
      const [compare,duplicates] = await Promise.all([forkId() ? null : api.compareBranches(ref(source),ref(target)),api.duplicates(ref(source),ref(target),forkId())]);
      previewArea.replaceChildren();
      for (const d of duplicates) {
        const warning = element("p","An active PR already uses these branches: ","warning");
        warning.append(link("#" + d.pullRequestId + " " + d.title,prPage(d.pullRequestId),true));
        previewArea.append(warning);
      }
      if (!compare) {
        previewArea.append(element("p","Review Desk cannot compare branches across repositories through this API. The changes appear in the Files tab once the PR exists.","meta"));
        return duplicates;
      }
      previewArea.append(element("p",compare.ahead + " commits ahead, " + compare.behind + " behind " + branch(target.value) + " · " + compare.changes.length + " changed files","meta"));
      if (!title.value && compare.commits.length) title.value = String(compare.commits.at(-1).comment || "").split("\n")[0];
      const commitsList = element("ul");
      for (const c of compare.commits.slice(0,20)) commitsList.append(element("li",c.commitId.slice(0,8) + " " + String(c.comment || "").split("\n")[0]));
      const fileList = element("ul");
      for (const c of compare.changes.slice(0,200)) fileList.append(element("li",c.item.path + " · " + c.changeType));
      previewArea.append(element("h3","Commits"),commitsList,element("h3","Files"),fileList);
      return duplicates;
    } catch (error) { previewArea.replaceChildren(element("p",error.message,"warning")); return []; }
  }
  previewButton.onclick = () => { if (source.value && target.value) showPreview(); };
  target.addEventListener("change",loadTemplate);
  for (const input of [source,target]) input.addEventListener("change",() => { duplicatesConfirmed = false; previewArea.replaceChildren(); });
  loadTemplate();
  if (source.value && target.value) showPreview();
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const body = {sourceRefName:ref(source),targetRefName:ref(target),title:title.value.trim(),description:description.value,isDraft:state.value === "draft",
      reviewers:[...picker.chosen.values()].map(p => ({id:p.id,isRequired:!!p.isRequired})),
      workItemRefs:workItems.value.split(/[,\s]+/).filter(Boolean).map(id => ({id:id.replace(/\D/g,"")})).filter(w => w.id),
      ...(forkId() && {forkSource:{repository:{id:forkId()}}})};
    if (!body.title || (!forkId() && body.sourceRefName === body.targetRefName) || [body.sourceRefName,body.targetRefName].includes("refs/heads/")) { status.textContent = "Enter a title and two different branch names."; return; }
    setBusy(submit,true); status.replaceChildren(loader("Checking for duplicates…"));
    try {
      if (!duplicatesConfirmed) {
        const duplicates = await showPreview();
        if (duplicates.length) { duplicatesConfirmed = true; status.textContent = "A PR already exists for these branches. Submit again to create another one anyway."; return; }
      }
      status.replaceChildren(loader("Creating pull request…"));
      const pr = await api.create(body);
      const failedLabels = [];
      for (const name of labels.value.split(",").map(l => l.trim()).filter(Boolean)) await api.addLabel(pr.pullRequestId,name).catch(() => failedLabels.push(name));
      sessionStorage.setItem("prNotice." + pr.pullRequestId,"Pull request created." + (failedLabels.length ? " Labels not added: " + failedLabels.join(", ") + "." : ""));
      location.replace(prPage(pr.pullRequestId));
    } catch (error) { status.textContent = error.message + " Check the inbox before retrying."; }
    finally { setBusy(submit,false); }
  };
}

// ---------- shell ----------
async function loadPage() {
  $("mode").textContent = live ? "Repository view" : "Sample data";
  $("inboxLink").href = repoLink("index.html");
  $("branchesLink").href = repoLink("branches.html");
  $("releasesLink").href = repoLink("release.html");
  $("context").textContent = repoContext.p + "  /  " + repoContext.r;
  repositoryPicker("index.html"); // A PR belongs to one repository, so switching opens the other one's inbox.
  if (params.has("create")) return createPage();
  if (!Number.isInteger(prId) || prId <= 0) throw Error("Invalid pull request number.");
  const pageLoader = loader("Loading pull request…");
  root.append(pageLoader);
  const pr = await api.pr(prId).finally(() => pageLoader.remove());
  // Some server versions leave labels out of the PR; read them separately so they show (with ticket links).
  if (!pr.labels) pr.labels = await api.labels(prId).catch(() => null);
  for (const r of pr.reviewers || []) mentionNames.set(String(r.id).toLowerCase(),r.displayName);
  await api.nameMentions([pr.description]).catch(() => {});
  $("context").textContent = repoContext.p + "  /  " + repoContext.r + "  /  PR #" + prId;
  $("title").replaceChildren(withTickets(pr.title));
  const copyTitle = copyButton(pr.title,"Copy title");
  copyTitle.id = "copyTitle";
  copyTitle.setAttribute("aria-live","polite");
  $("title").after(copyTitle);
  document.title = "#" + prId + " · " + view + " · Review Desk";
  $("byline").append(chip(pr),element("span",(pr.createdBy?.displayName || "Unknown") + " · " + displayDate(pr.creationDate),"meta"),
    prBranches(pr));
  if (pr.status === "active") $("byline").append(retargetForm(pr,true));
  if (pr.status === "active" && view !== "Vote") reviewControls(pr);
  for (const name of sections) {
    const a = link(name,prPage(prId,name));
    if (name === view) a.setAttribute("aria-current","page");
    $("tabs").append(a);
  }
  $("pageHeading").textContent = view;
  $("feedback").textContent = sessionStorage.getItem("prNotice." + prId) || "";
  sessionStorage.removeItem("prNotice." + prId);
  writeStore("visit." + prId,Date.now());
  shareBar();
  const views = {Overview:overview,Files:files,Commits:commits,Updates:updates,Checks:checks,Discussion:discussion,Reviewers:reviewersView,Vote:voteView,"Edit PR":editView,Lifecycle:lifecycleView};
  const viewLoader = loader("Loading " + view.toLowerCase() + "…");
  root.prepend(viewLoader);
  try { await views[view](pr); } finally { viewLoader.remove(); }
  if (!root.children.length) root.append(element("p","Nothing reported for this PR.","muted"));
}
loadPage().catch(error => {
  if ($("title").textContent === "Loading pull request…") $("title").textContent = "Pull request unavailable";
  $("feedback").textContent = error.message;
  const retry = element("button","Retry"); retry.onclick = () => location.reload();
  root.append(retry);
});
