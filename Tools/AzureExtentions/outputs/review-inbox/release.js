"use strict";
// Release view: every PR carrying one tag (for example release/2026-12-30), how ready each one is,
// and bulk review/merge actions for the ones you select.
const params = new URLSearchParams(location.search);
$("mode").textContent = live ? "Repository view" : "Sample data";
$("prsLink").href = repoLink("index.html");
$("branchesLink").href = repoLink("branches.html");
$("releasesLink").href = repoLink("release.html");
$("crumb").textContent = repoContext.c + " / " + repoContext.p + " / " + repoContext.r;
$("repoName").textContent = repoContext.r;
$("tag").value = params.get("tag") || "";
$("show").value = params.get("show") || "all";

let prs = [], allPRs = [], details = new Map(), me = null;
const picked = new Set();
const tag = () => $("tag").value.trim();
function updateInboxLink() {
  $("addPRs").href = tag() ? repoLink("index.html",{releaseTag:tag()}) : "#tag";
}
$("tag").addEventListener("input",updateInboxLink);
$("addPRs").onclick = event => {
  updateInboxLink();
  if (tag()) return;
  event.preventDefault();
  $("feedback").textContent = "Enter or choose a release tag before adding pull requests.";
  $("tag").focus();
};
updateInboxLink();
// A release often spans repositories, so the tag stays.
repositoryPicker("release.html",() => tag() ? {tag:tag()} : {});
const hasTag = (pr, name) => (pr.labels || []).some(l => l.name.toLowerCase() === name.toLowerCase());
let loadedTag = "", refreshNumber = 0;
let branchRun = 0, snapshot = null;
const branchInput = $("releaseBranch");
const branchKey = () => "releaseBranch." + loadedTag.toLowerCase();

function resetBranchCheck() {
  branchRun++;
  snapshot = null;
  $("branchHeading").hidden = true;
  $("branchReport").textContent = "";
  document.querySelectorAll(".branchResult,.branchCell").forEach(node => node.remove());
  const empty = $("rows").querySelector(".empty");
  if (empty) empty.colSpan = 7;
}

function branchBadge(id) {
  const result = snapshot.results.get(id);
  const badge = element("span",result?.label || "Checking…","branchResult chip " + (result?.style || "draft"));
  badge.dataset.pr = id;
  if (result) {
    badge.title = result.reason;
    badge.setAttribute("aria-label",result.label + ". " + result.reason);
  }
  return badge;
}

async function checkBranch(name, matches) {
  resetBranchCheck();
  if (!name) return;
  const run = branchRun;
  const report = $("branchReport");
  const ids = [...new Set([...prs,...matches].map(pr => pr.pullRequestId))];
  if (!ids.length) { report.textContent = "No matching PRs to check."; return; }
  report.textContent = "Looking up " + name + "…";
  try {
    const tip = await api.branchTip(name);
    if (run !== branchRun) return;
    if (!tip) throw Error("Branch “" + name + "” was not found. Check the spelling and case.");
    writeStore(branchKey(),name);
    const results = new Map();
    snapshot = {results};
    $("branchHeading").hidden = false;
    $("branchHeading").textContent = "In " + name + "?";
    draw();
    for (const line of $("checkRows").querySelectorAll("[data-match]")) {
      line.append(branchBadge(Number(line.dataset.match)));
    }
    const prefix = name + " @ " + tip.slice(0,8) + " · ";
    report.textContent = prefix + "Checking " + ids.length + " PRs…";
    await runAll(ids,async id => {
      if (run !== branchRun) return;
      let result;
      try {
        const pr = await api.pr(id);
        if (run !== branchRun) return;
        const completed = pr.status === "completed";
        if (!completed && pr.status !== "active") throw Error("PR state changed. Refresh this release.");
        // An active PR's lastMergeCommit can be a temporary test merge.
        const commit = completed ? pr.lastMergeCommit?.commitId : pr.lastMergeSourceCommit?.commitId;
        if (!commit || (!completed && pr.mergeStatus === "queued")) throw Error("PR revision unavailable. Refresh and retry.");
        const included = await api.containsCommit(tip,commit);
        const reason = (completed ? "Completion" : "Source") + " commit " + commit.slice(0,8) +
          (included ? " is in " : " is absent from ") + name + " at " + tip.slice(0,8) + ".";
        if (included) result = {label:completed ? "Merged" : "Source present",style:completed ? "positive" : "attention",reason};
        else result = {label:"Not in branch",style:"negative",reason};
      } catch (error) {
        result = {label:"Unknown",style:"draft",reason:error.message};
      }
      if (run !== branchRun) return;
      results.set(id,result);
      for (const badge of document.querySelectorAll('.branchResult[data-pr="' + id + '"]')) badge.replaceWith(branchBadge(id));
      report.textContent = prefix + "Checked " + results.size + " of " + ids.length + " PRs…";
    });
    if (run !== branchRun) return;
    const totals = new Map();
    for (const {label} of results.values()) totals.set(label,(totals.get(label) || 0) + 1);
    report.textContent = prefix + ids.length + (ids.length === 1 ? " PR checked · " : " PRs checked · ") + [...totals].map(([label,n]) => n + " " + label.toLowerCase()).join(" · ");
  } catch (error) {
    if (run === branchRun) report.textContent = error.message;
  }
}

branchInput.oninput = () => {
  resetBranchCheck();
  $("checkItemsButton").textContent = branchInput.value.trim() ? "Check items & branch" : "Check items";
  if (!branchInput.value.trim() && loadedTag) writeStore(branchKey(),"");
};
$("checklist").addEventListener("toggle",async () => {
  if (!$("checklist").open || $("branchOptions").children.length) return;
  try {
    const names = await api.branches();
    $("branchOptions").replaceChildren(...names.map(name => new Option(name)));
  } catch { branchInput.placeholder = "Enter the exact branch name"; }
});

// One readiness verdict per PR, in the order a release manager cares about.
function readiness(pr) {
  const d = details.get(pr.pullRequestId);
  if (pr.status === "completed") return ["Completed","positive","merged"];
  if (pr.status === "abandoned") return ["Abandoned","draft","blocked"];
  if (pr.isDraft) return ["Draft","draft","blocked"];
  if ((pr.reviewers || []).some(r => r.vote === -10)) return ["Rejected","attention","blocked"];
  if (pr.mergeStatus === "conflicts" || d?.conflicts) return ["Conflicts","attention","blocked"];
  if ((pr.reviewers || []).some(r => r.vote === -5)) return ["Waiting for author","attention","blocked"];
  if (!d) return ["Checking…","draft","review"];
  if (d.policy === "failing") return ["Checks failing","attention","blocked"];
  if (d.policy === "pending") return ["Waiting for review","","review"];
  if (external) return ["Verify on "+providerNames[provider],"","review"];
  return ["Ready to merge","positive","ready"];
}

function drawSummary() {
  const box = $("summary");
  box.replaceChildren();
  if (!tag() || !prs.length) return;
  const count = key => prs.filter(pr => readiness(pr)[2] === key).length;
  const merged = count("merged"), total = prs.length;
  const targets = [...new Set(prs.filter(pr => pr.status === "active").map(pr => branch(pr.targetRefName)))];
  const head = element("div",null,"releasehead");
  const title = element("div");
  title.append(element("h2",tag()),element("p",merged + " of " + total + " PRs completed" + (targets.length ? " · Open PR targets: " + targets.join(", ") : ""),"meta"));
  const bar = element("div",null,"progress");
  bar.setAttribute("role","progressbar"); bar.setAttribute("aria-valuemin","0"); bar.setAttribute("aria-valuemax",String(total)); bar.setAttribute("aria-valuenow",String(merged));
  bar.style.setProperty("--done",(merged / total * 100) + "%");
  bar.style.setProperty("--ready",(count("ready") / total * 100) + "%");
  const stats = element("div",null,"metrics");
  for (const [key,label] of [["ready","Ready"],["review","Waiting for review"],["blocked","Blocked"],["merged","Completed"]]) {
    const button = element("button",label + " ","metric");
    button.append(element("strong",String(count(key))));
    button.setAttribute("aria-pressed",String($("show").value === key));
    button.onclick = () => { $("show").value = $("show").value === key ? "all" : key; draw(); };
    stats.append(button);
  }
  head.append(title,stats);
  box.append(head,bar);
  if (targets.length > 1) box.append(element("p","These PRs target different branches: " + targets.join(", ") + ". Check that this is intended.","warning"));
}

function visiblePRs() {
  const show = $("show").value;
  return show === "all" ? prs : prs.filter(pr => readiness(pr)[2] === show);
}

function updateBranchCopy() {
  $("branchList").hidden = true;
  $("copyBranches").disabled = $("toMerger").disabled = !loadedTag || loadedTag !== tag() || !visiblePRs().some(pr => branch(pr.sourceRefName));
  updateMove();
}
$("tag").addEventListener("input",updateBranchCopy);
const sourceBranches = () => [...new Set(visiblePRs().map(pr => branch(pr.sourceRefName)).filter(Boolean))];
// Hands the branches to the Release Merger desktop app through its release-merger:// link.
$("toMerger").onclick = () => {
  const names = sourceBranches();
  if (!loadedTag || loadedTag !== tag() || !names.length) return;
  const query = new URLSearchParams();
  const release = branch(branchInput.value.trim());
  if (release) query.set("release",release);
  for (const name of names) query.append("branch",name);
  const address = "release-merger://add?" + query;
  if (ide?.browse) ide.browse(address); else location.href = address;
  $("feedback").textContent = "Sent " + names.length + (names.length === 1 ? " branch" : " branches") + " to Release Merger. If nothing opens, install the app and open it once.";
};
$("copyBranches").onclick = async () => {
  const names = sourceBranches();
  if (!loadedTag || loadedTag !== tag() || !names.length) return;
  const text = names.join("\n");
  const list = $("branchList");
  try {
    await navigator.clipboard.writeText(text);
    list.hidden = true;
    $("feedback").textContent = "Copied " + names.length + (names.length === 1 ? " source branch." : " source branches.");
  } catch {
    $("feedback").textContent = "Clipboard unavailable. Copy the selected branch names below.";
    list.value = text;
    list.hidden = false;
    list.select();
  }
};

function draw() {
  history.replaceState(null,"",repoLink("release.html",Object.fromEntries([["tag",tag()],["show",$("show").value === "all" ? "" : $("show").value]].filter(([,v]) => v))));
  document.title = (tag() || "Releases") + " · Review Desk";
  updateInboxLink();
  drawSummary();
  const list = visiblePRs();
  updateBranchCopy();
  $("rows").replaceChildren(...list.map(pr => {
    const tr = element("tr");
    const [label,cls] = readiness(pr), d = details.get(pr.pullRequestId);
    const pick = element("input"); pick.type = "checkbox";
    pick.checked = picked.has(pr.pullRequestId);
    pick.disabled = pr.status !== "active";
    pick.setAttribute("aria-label","Select PR #" + pr.pullRequestId);
    pick.onchange = () => { pick.checked ? picked.add(pr.pullRequestId) : picked.delete(pr.pullRequestId); drawBulk(); };
    const title = element("td");
    const open = link(null,prPage(pr.pullRequestId),true);
    open.append(element("span","#" + pr.pullRequestId + " ","id"),ticketText("strong",pr.title,true));
    title.append(open,element("div",(pr.createdBy?.displayName || "Unknown") + " · " + branch(pr.sourceRefName),"meta"));
    const required = (pr.reviewers || []).filter(r => r.isRequired && !r.isContainer);
    const approved = (pr.reviewers || []).filter(r => r.vote >= 5).length;
    const mine = me && (pr.reviewers || []).find(r => r.id === me.id);
    const reviews = element("td",approved + " approved","meta");
    if (required.some(r => r.vote < 5)) reviews.append(element("div",required.filter(r => r.vote < 5).map(r => r.displayName).join(", ") + " pending","meta"));
    if (mine) reviews.append(element("div","You: " + (voteText.get(mine.vote) || "—"),"meta"));
    const checks = element("td",d ? {passing:"✓ Passing",pending:"● Pending",failing:"✕ Failing"}[d.policy] : "…","checks " + (d?.policy || ""));
    const status = element("td"); status.append(element("span",label,"chip " + cls));
    if (pr.autoCompleteSetBy) status.append(element("div","Auto-complete on","meta"));
    const actions = element("td",null,"rowactions");
    if (pr.status === "active") actions.append(link("Review",prPage(pr.pullRequestId,"Files"),true),link("Merge",prPage(pr.pullRequestId,"Lifecycle"),true));
    const pickCell = element("td"); pickCell.append(pick);
    const target = element("td"); target.append(element("code",branch(pr.targetRefName),"branch"));
    tr.append(pickCell,title,target,reviews,checks,status);
    if (snapshot) {
      const cell = element("td",null,"branchCell");
      cell.append(branchBadge(pr.pullRequestId));
      tr.append(cell);
    }
    tr.append(actions);
    return tr;
  }));
  if (!list.length) {
    const empty = element("td",!tag() ? "Type a release tag above, or pick one from the list." : prs.length ? "No PRs in this state." : "No pull requests have the tag “" + tag() + "”. Choose “+ Add PRs from inbox” to select pull requests.","empty");
    empty.colSpan = snapshot ? 8 : 7;
    const tr = element("tr"); tr.append(empty);
    $("rows").append(tr);
  }
  drawBulk();
}

// "Move" changes the PRs' target branch. It covers the selected PRs, or every open PR shown when none are selected.
const movablePRs = () => (picked.size ? prs.filter(pr => picked.has(pr.pullRequestId)) : visiblePRs()).filter(pr => pr.status === "active");
function updateMove() {
  const button = $("moveAll");
  button.textContent = picked.size ? "Move " + picked.size + " selected to branch…" : "Move all to branch…";
  button.disabled = button.classList.contains("busy") || !loadedTag || loadedTag !== tag() || !movablePRs().length;
  const merge = $("mergeAll");
  merge.textContent = picked.size ? "Merge " + picked.size + " selected to release…" : "Merge all to release…";
  // Wait for the policy and conflict checks, so "all" is not a partly checked list.
  merge.disabled = merge.classList.contains("busy") || $("refresh").classList.contains("busy") || !loadedTag || loadedTag !== tag() || !movablePRs().some(canMerge);
}
// Other hosts do not report every merge rule, so a PR with nothing known against it can be submitted; the host decides.
function canMerge(pr) {
  const [label,,group] = readiness(pr);
  return group === "ready" || (external && label.startsWith("Verify on"));
}

function drawBulk() {
  for (const id of picked) if (!prs.some(pr => pr.pullRequestId === id && pr.status === "active")) picked.delete(id);
  const boxes = [...$("rows").querySelectorAll("input:not(:disabled)")];
  $("bulkbar").hidden = !picked.size;
  $("pickedCount").textContent = picked.size + " selected";
  updateMove();
  $("pickAll").checked = boxes.length > 0 && boxes.every(box => box.checked);
  $("pickAll").indeterminate = !$("pickAll").checked && boxes.some(box => box.checked);
}

async function refresh() {
  const number = ++refreshNumber, requested = tag();
  resetBranchCheck();
  loadedTag = "";
  updateBranchCopy();
  $("checkItemsButton").disabled = true;
  $("checkTable").hidden = true;
  $("addMissing").hidden = true;
  $("checkSummary").textContent = "";
  setBusy($("refresh"),false);
  if (!tag()) { prs = []; branchInput.value = ""; draw(); return loadTags(); }
  setBusy($("refresh"),true);
  $("feedback").replaceChildren(loader("Loading pull requests tagged “" + tag() + "”…"));
  try {
    const [active,completed,user] = await Promise.all([api.list("active"),api.list("completed"),me || api.me().catch(() => null)]);
    if (number !== refreshNumber) return;
    me = user;
    fillTags([...active,...completed]);
    // Avoid fetching labels for up to 1,000 completed PRs. Recheck those added from this inbox.
    const added = new Set(readStore("releasePRs." + requested.toLowerCase(),[]));
    const unlabelled = [...active,...completed.filter(pr => added.has(pr.pullRequestId))].filter(pr => !pr.labels);
    if (unlabelled.length) {
      $("feedback").replaceChildren(loader("Reading labels for " + unlabelled.length + " pull requests…"));
      await runAll(unlabelled,async pr => { pr.labels = await api.labels(pr.pullRequestId); },6);
    }
    if (number !== refreshNumber) return;
    loadedTag = requested;
    $("checkItemsButton").disabled = false;
    allPRs = [...active,...completed];
    prs = allPRs.filter(pr => hasTag(pr,requested)).sort((a,b) => (a.status === "completed") - (b.status === "completed") || a.pullRequestId - b.pullRequestId);
    details = new Map();
    draw();
    loadChecklist();
    // Checks and conflicts need a request per PR; fill them in as they arrive.
    const open = prs.filter(pr => pr.status === "active");
    if (open.length) $("feedback").replaceChildren(loader("Checking policies and conflicts for " + open.length + " open pull requests…"));
    const failed = await runAll(open,async pr => {
      if (number !== refreshNumber) return;
      const [evaluations,conflicts] = await Promise.all([api.policies(pr),api.conflicts(pr.pullRequestId).catch(() => [])]);
      if (number !== refreshNumber) return;
      details.set(pr.pullRequestId,{policy:policySummary(evaluations),conflicts:conflicts.length});
      draw();
    },6);
    if (number === refreshNumber) $("feedback").textContent = (live ? "" : "Sample data · ") + "Updated at " + new Date().toLocaleTimeString() + "." + (failed.length ? " Could not check " + failed.map(([pr]) => "#" + pr.pullRequestId).join(", ") + "." : "");
  } catch (error) { if (number === refreshNumber) $("feedback").textContent = "Could not load the release: " + error.message; }
  finally { if (number === refreshNumber) { setBusy($("refresh"),false); updateMove(); } }
}

// Suggest existing tags, release-looking ones first.
function fillTags(list) {
  const names = [...new Set(list.flatMap(pr => (pr.labels || []).map(l => l.name)))];
  names.sort((a,b) => (/release/i.test(b) - /release/i.test(a)) || b.localeCompare(a));
  $("tagList").replaceChildren(...names.map(name => new Option(name)));
}
async function loadTags() {
  try { fillTags([...await api.list("active"),...await api.list("completed")]); } catch {}
}

async function bulk(button, verb, perform, confirmText, ids = [...picked], limit) {
  const byId = new Map(prs.map(pr => [pr.pullRequestId,pr]));
  if (confirmText && !confirm(confirmText.replaceAll("{n}",ids.length).replaceAll("{tag}",tag()))) return;
  setBusy(button,true);
  $("feedback").replaceChildren(loader(verb + " " + ids.length + " pull requests…"));
  const failed = await runAll(ids,id => perform(byId.get(id)),limit);
  setBusy(button,false);
  picked.clear();
  await refresh();
  $("feedback").textContent = (live ? "" : "Sample · ") + "Done: " + verb.toLowerCase() + " " + (ids.length - failed.length) + " of " + ids.length + " pull requests." +
    (failed.length ? " Failed: " + failed.map(([id,error]) => "#" + id + " (" + error.message + ")").join(", ") + "." : "");
}
$("approve").onclick = () => bulk($("approve"),"Approving",async pr => {
  me = me || await api.me();
  await api.setReviewer(pr.pullRequestId,me.id,{vote:10,sha:pr.lastMergeSourceCommit?.commitId});
},"Approve {n} pull requests with your vote?");
// Auto-complete merges each PR by itself once its policies pass, with the first merge type its branch policy allows.
if (external) $("autocomplete").hidden = true;
$("autocomplete").onclick = () => bulk($("autocomplete"),"Setting auto-complete on",async pr => {
  me = me || await api.me();
  const strategy = mergeTypes(await api.policies(pr))[0][0];
  await api.update(pr.pullRequestId,{autoCompleteSetBy:{id:me.id},completionOptions:{mergeStrategy:strategy,squashMerge:strategy === "squash",mergeCommitMessage:"Merged PR " + pr.pullRequestId + ": " + pr.title,deleteSourceBranch:false,transitionWorkItems:true}});
},"Set auto-complete on {n} pull requests? Each one merges by itself once its reviews and checks pass. The source branches are kept.");
$("untag").onclick = () => bulk($("untag"),"Removing from release",pr => api.removeLabel(pr.pullRequestId,tag()),"Remove the tag “{tag}” from {n} pull requests?");
// Move and merge share one dialog: both need a list of PRs and an existing branch.
let moving = [], merging = false;
async function openMoveDialog(merge, list, message, warning) {
  merging = merge;
  moving = list;
  $("moveForm").reset();
  $("moveError").textContent = "";
  $("moveTitle").textContent = merge ? "Merge to release" : "Move to branch";
  $("moveLabel").textContent = merge ? "Release branch" : "New target branch";
  $("submitMove").textContent = merge ? "Merge " + list.length + (list.length === 1 ? " PR" : " PRs") : "Move";
  if (merge) $("moveTarget").value = branch(branchInput.value.trim());
  $("moveMessage").textContent = message;
  $("moveWarning").hidden = !warning;
  $("moveWarning").textContent = warning;
  $("moveDialog").showModal();
  try { $("moveOptions").replaceChildren(...(await api.branches()).map(name => new Option(name))); }
  catch { $("moveTarget").placeholder = "Enter the exact branch name"; }
}
$("moveAll").onclick = () => {
  const open = movablePRs();
  const n = open.length, auto = open.filter(pr => pr.autoCompleteSetBy).length;
  if (!n) return;
  return openMoveDialog(false,open,"Changes the branch that " + (n === 1 ? "1 open PR merges" : n + " open PRs merge") + " into: " +
    open.map(pr => "#" + pr.pullRequestId).join(", ") + ". Source branches stay as they are. Completed PRs are not changed.",
    auto ? auto + (auto === 1 ? " PR has" : " PRs have") + " auto-complete on and may merge into the new branch as soon as its policies pass." : "");
};
$("mergeAll").onclick = () => {
  const open = movablePRs(), ready = open.filter(canMerge), skipped = open.filter(pr => !canMerge(pr));
  if (!ready.length) return;
  return openMoveDialog(true,ready,"Merges into the release branch, one at a time: " + ready.map(pr => "#" + pr.pullRequestId).join(", ") +
    ". PRs that target another branch are moved to this one first, and stay moved if the merge then fails. Source branches are kept.",
    skipped.length ? "Skipped, not ready: " + skipped.map(pr => "#" + pr.pullRequestId + " (" + readiness(pr)[0].toLowerCase() + ")").join(", ") + "." : "");
};
async function mergePR(pr, name) {
  const id = pr.pullRequestId, source = pr.lastMergeSourceCommit?.commitId;
  let latest = await api.pr(id);
  if (latest.status !== "active") throw Error("The PR is now " + latest.status + ".");
  if (latest.lastMergeSourceCommit?.commitId !== source) throw Error("A new push arrived. Review it and refresh.");
  if (branch(latest.targetRefName) !== name) await retargetPR(latest,name);
  // The server rechecks mergeability after a target change and after each merge into the same branch.
  const checking = ["queued","notSet",...(["github","gitlab"].includes(provider) ? ["unknown"] : [])];
  latest = await pollUntil(() => api.pr(id),p => p.status !== "active" || !checking.includes(p.mergeStatus),live ? 5 : 1);
  if (latest.status === "completed") return; // Auto-complete got there first.
  if (latest.mergeStatus === "conflicts") throw Error("Conflicts with " + name + ".");
  const strategy = mergeTypes(await api.policies(latest))[0][0];
  const final = await completePR(id,source,{mergeStrategy:strategy,squashMerge:strategy === "squash",mergeCommitMessage:"Merged PR " + id + ": " + pr.title,deleteSourceBranch:false,transitionWorkItems:true});
  if (final.status !== "completed") throw Error("Submitted, but the server has not finished. Refresh before trying again.");
}
$("cancelMove").onclick = () => $("moveDialog").close();
$("moveTarget").oninput = () => { $("moveError").textContent = ""; };
$("moveForm").onsubmit = async event => {
  event.preventDefault();
  const name = branch($("moveTarget").value.trim()), submit = $("submitMove");
  if (submit.disabled) return;
  const merge = merging, list = merge ? moving : moving.filter(pr => branch(pr.targetRefName) !== name);
  setBusy(submit,true);
  try {
    if (!name || !await api.branchTip(name)) throw Error("Branch “" + name + "” was not found. Check the spelling and case.");
    if (!list.length) throw Error("These PRs already target “" + name + "”.");
  } catch (error) { $("moveError").textContent = error.message; return; }
  finally { setBusy(submit,false); }
  if (!$("moveDialog").open) return; // Cancelled while the branch was being checked.
  $("moveDialog").close();
  // One at a time: each merge changes the branch the next PR merges into.
  if (merge) await bulk($("mergeAll"),"Merging into " + name + ":",pr => mergePR(pr,name),"",list.map(pr => pr.pullRequestId),1);
  else await bulk($("moveAll"),"Moving to " + name + ":",pr => retargetPR(pr,name),"",list.map(pr => pr.pullRequestId));
};
$("clear").onclick = () => { picked.clear(); draw(); };
$("pickAll").onchange = () => {
  for (const box of $("rows").querySelectorAll("input:not(:disabled)")) { box.checked = $("pickAll").checked; box.onchange(); }
};
$("tagForm").onsubmit = event => { event.preventDefault(); picked.clear(); refresh(); };
$("show").oninput = draw;
$("refresh").onclick = refresh;
$("notes").onclick = async () => {
  if (!prs.length) { $("feedback").textContent = "Open a release first."; return; }
  const lines = ["## " + tag(),"",...prs.map(pr => "- #" + pr.pullRequestId + " " + pr.title + " (" + (pr.createdBy?.displayName || "Unknown") + ")" + (pr.status === "completed" ? "" : " — " + readiness(pr)[0].toLowerCase()))];
  await navigator.clipboard.writeText(lines.join("\n"));
  $("feedback").textContent = "Release notes for " + prs.length + " pull requests copied.";
};
// Release checklist: the items (PR labels such as ad-112) that must ship, and whether a PR for each is in the release.
// Items are identifiers (ad-1234). An item is found when a PR's label, title or source branch contains it as a whole word,
// e.g. "AD-1234 Login fix" or "fix ad-1234 login" (but not "ad-12345").
const checklistKey = () => "checklist." + loadedTag.toLowerCase();
const parseItems = text => [...new Set(text.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean).map(s => s.toLowerCase()))];
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
const containsId = (text, item) => new RegExp("(^|[^a-z0-9])" + escapeRegExp(item) + "($|[^a-z0-9])","i").test(text);
const mentions = (pr, item) => containsId(pr.title + " " + pr.sourceRefName,item);
const labelFor = (pr, item) => (pr.labels || []).find(l => containsId(l.name,item));
let missing = [];
function loadChecklist() {
  const saved = readStore(checklistKey(),"");
  branchInput.value = readStore(branchKey(),/^release\//i.test(loadedTag) ? loadedTag : "");
  branchInput.oninput();
  if (document.activeElement !== $("items")) $("items").value = saved;
  if (saved || readStore(branchKey(),"")) { $("checklist").open = true; checkItems(); }
  else { $("checkTable").hidden = true; $("checkSummary").textContent = ""; $("addMissing").hidden = true; }
}
function checkItems() {
  const items = parseItems($("items").value);
  const matchedPRs = [];
  writeStore(checklistKey(),items.join(", "));
  missing = [];
  const counts = {found:0,inRelease:0,none:0};
  $("checkRows").replaceChildren(...items.map(item => {
    // Found when the identifier is in a label, the title or the source branch of a PR that is not abandoned.
    const byNumber = /^#\d+$/.test(item);
    const matches = allPRs.filter(pr => pr.status !== "abandoned" && (byNumber ? "#" + pr.pullRequestId === item : labelFor(pr,item) || mentions(pr,item)));
    const inRelease = matches.filter(pr => hasTag(pr,tag()));
    const outside = matches.filter(pr => !hasTag(pr,tag()) && pr.status === "active");
    const tr = element("tr",null,matches.length ? "found" : "notfound");
    const found = element("td"), release = element("td"), list = element("td"), action = element("td",null,"rowactions");
    if (matches.length) { counts.found++; found.append(element("span","✓ True","chip positive")); }
    else { counts.none++; found.append(element("span","✕ False","chip negative")); }
    if (inRelease.length) { counts.inRelease++; release.append(element("span","Tagged","chip positive")); }
    else if (matches.length) { release.append(element("span","Untagged","chip attention")); missing.push(...outside); }
    else release.append(element("span","—","meta"));
    for (const pr of matches) {
      matchedPRs.push(pr);
      const line = element("div");
      line.dataset.match = pr.pullRequestId;
      const label = labelFor(pr,item);
      const where = byNumber ? "PR number" : label ? "label" : containsId(pr.title,item) ? "title" : "branch " + branch(pr.sourceRefName);
      line.append(link("#" + pr.pullRequestId + " " + pr.title,prPage(pr.pullRequestId),true),
        element("span"," · found in " + where + " ","meta"));
      if (label) line.append(labelChip(label.name));
      line.append(element("span"," · " + (pr.status === "completed" ? "completed into " : "target ") + branch(pr.targetRefName),"meta"));
      list.append(line);
    }
    if (!matches.length) list.append(element("span","No match for " + item + " among loaded active and completed PRs.","meta"));
    if (outside.length) {
      const add = element("button","Add to release","small");
      add.type = "button";
      add.onclick = () => bulkAdd(add,outside,[tag()]);
      action.append(add);
    }
    const name = element("td"); name.append(element("code",item,"branch"));
    tr.append(name,found,release,list,action);
    return tr;
  }));
  $("checkTable").hidden = !items.length;
  $("checkSummary").textContent = items.length ? "· " + items.length + " items: " + counts.found + " found (" + counts.inRelease + " tagged), " + counts.none + " not found" : "";
  missing = [...new Set(missing)];
  $("addMissing").hidden = !missing.length;
  $("addMissing").textContent = missing.length === 1 ? "Add the missing PR to release" : "Add all " + missing.length + " missing PRs to release";
  return checkBranch(branch(branchInput.value.trim()),matchedPRs);
}
async function bulkAdd(button, list, labels) {
  setBusy(button,true);
  $("feedback").replaceChildren(loader("Tagging " + list.length + " pull requests…"));
  const failed = await runAll(list,async pr => { for (const name of labels) if (!hasTag(pr,name)) await api.addLabel(pr.pullRequestId,name); });
  setBusy(button,false);
  await refresh();
  $("feedback").textContent = (live ? "" : "Sample · ") + "Added " + (list.length - failed.length) + " of " + list.length + " pull requests to " + tag() + "." +
    (failed.length ? " Failed: " + failed.map(([pr,error]) => "#" + pr.pullRequestId + " (" + error.message + ")").join(", ") + "." : "");
}
$("checkForm").onsubmit = event => {
  event.preventDefault();
  if (!loadedTag || loadedTag !== tag()) { $("feedback").textContent = "Open the release first."; $("tag").focus(); return; }
  checkItems();
};
$("addMissing").onclick = () => bulkAdd($("addMissing"),missing,[tag()]);
refresh();
