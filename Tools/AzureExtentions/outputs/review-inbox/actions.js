"use strict";
// Write views of the PR workspace. Every write re-reads or reloads server state afterwards; a failed or ambiguous
// write tells the reviewer to check the PR before retrying instead of retrying automatically.
let busy = false;
function reloadWithNotice(message, url) {
  sessionStorage.setItem("prNotice." + prId,message);
  if (url) location.href = url; else location.reload();
}
function submitter(form, label, perform, url) {
  const button = element("button",label,"submit");
  button.type = "submit";
  const status = element("p",null,"meta");
  status.setAttribute("role","status");
  form.append(button,status);
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    busy = true; setBusy(button,true); status.replaceChildren(loader("Submitting…"));
    try {
      const message = await perform(status);
      reloadWithNotice((live ? "" : "Sample · ") + (message || label + " submitted."),url);
    } catch (error) { status.textContent = error.message + " Check the PR before retrying."; }
    finally { busy = false; setBusy(button,false); }
  };
  return status;
}
function actionButton(label, perform, url, confirmText) {
  const button = element("button",label,"small");
  button.type = "button";
  button.onclick = async () => {
    if (busy || (confirmText && !confirm(confirmText))) return;
    busy = true; setBusy(button,true);
    try { reloadWithNotice((live ? "" : "Sample · ") + ((await perform()) || label + " done."),url); }
    catch (error) { $("feedback").textContent = error.message + " Check the PR before retrying."; }
    finally { busy = false; setBusy(button,false); }
  };
  return button;
}
// Update only the labels so unsaved title and description edits survive.
function labelEditor(pr, compact = false) {
  const box = element("div",null,"prLabels");
  const labels = element("div",null,"labels");
  const form = element("form",null,"toolbar labelform");
  const input = field(form,"Label name","input");
  input.required = true;
  const save = element("button","Add label","submit");
  const cancel = element("button","Cancel");
  const add = element("button","+ Add label","small ghost");
  const status = element("p",null,"meta");
  status.setAttribute("role","status");
  cancel.type = add.type = "button";
  form.append(save,cancel);
  if (provider === "bitbucket" || provider === "datacenter") box.append(element("p","Bitbucket release labels are saved in this browser only.","meta"));
  box.append(labels,form,status);
  let editing = null, opener = null;

  function render() {
    labels.replaceChildren();
    for (const label of pr.labels || []) {
      const chip = element("span",null,"chip label");
      const edit = element("button","Edit");
      const remove = element("button","×","removeLabel");
      edit.type = remove.type = "button";
      edit.setAttribute("aria-label","Edit label " + label.name);
      if (editing?.name === label.name) opener = edit;
      remove.setAttribute("aria-label","Remove label " + label.name);
      edit.onclick = () => openForm(edit,label);
      remove.onclick = () => change(label,"",remove);
      chip.append(ticketText("span",label.name),edit,remove);
      labels.append(chip);
    }
    if (!pr.labels) labels.append(element("span","Labels unavailable. Refresh to try again.","muted"));
    else if (!pr.labels.length && !compact) labels.append(element("span","No labels.","muted"));
    if (compact) labels.append(add);
  }
  function openForm(button, label = null) {
    editing = label;
    opener = button;
    status.textContent = "";
    input.value = label?.name || "";
    save.textContent = label ? "Save" : compact ? "Add" : "Add label";
    form.hidden = compact && !button;
    add.hidden = !!button;
    cancel.hidden = !button;
    input.parentElement.firstChild.textContent = label ? "Edit “" + label.name + "”" : "Label name";
    if (button) input.select();
  }
  add.onclick = () => openForm(add);
  cancel.onclick = () => { const previous = opener; openForm(); previous?.focus(); };
  form.onkeydown = event => { if (event.key === "Escape" && opener) cancel.click(); };
  form.onsubmit = event => {
    event.preventDefault();
    const name = input.value.trim();
    if (!name) {
      status.classList.add("error");
      status.textContent = "Enter a label name.";
      input.focus();
      return;
    }
    change(editing,name,save);
  };
  async function change(old, name, button) {
    if (busy) return;
    busy = true;
    setBusy(button,true);
    box.inert = true;
    status.classList.remove("error");
    status.replaceChildren(loader("Updating labels…"));
    let added = false;
    try {
      const current = await api.labels(prId);
      const original = old && current.find(l => l.name === old.name);
      if (old && !original) throw Error("This label has already changed. Check the current labels.");
      const matches = l => l.name.toLowerCase() === name.toLowerCase();
      if (original && matches(original)) throw Error("Choose a different name. Capitalization alone does not change a label.");
      if (name && current.some(matches)) throw Error("This PR already has that label.");
      if (name) {
        await api.addLabel(prId,name);
        // Azure exposes separate add and remove operations. Verify the replacement before removing anything.
        pr.labels = await api.labels(prId);
        if (!pr.labels.some(matches)) throw Error("Could not verify the new label. Check the PR before retrying.");
        added = true;
      }
      if (original) {
        await api.removeLabel(prId,(live && original.id) || original.name);
        pr.labels = await api.labels(prId);
        if (pr.labels.some(l => l.name === old.name)) throw Error("The original label is still on this PR.");
      }
      openForm();
      status.textContent = !old ? "Label added." : !name ? "Label removed." : "Label updated on this PR.";
    } catch (error) {
      pr.labels = await api.labels(prId).catch(() => null);
      if (added || (old && !pr.labels?.some(l => l.name === old.name))) openForm();
      status.classList.add("error");
      status.textContent = (added ? "Added “" + name + "”. Could not confirm removal of “" + old.name + "”. " : "") + error.message;
    } finally {
      render();
      box.inert = false;
      busy = false;
      setBusy(button,false);
      (form.hidden ? add : input).focus({preventScroll:true});
    }
  }
  render();
  openForm();
  return box;
}
function closedNotice(pr) {
  if (pr.status === "active") return false;
  root.append(element("p","This PR is " + pr.status + ". Use Lifecycle to reactivate or recover it.","muted"));
  return true;
}
// Directory search for people and groups. `chosen` maps id -> identity (with isRequired when allowRequired).
function identityPicker(form, title, allowRequired) {
  const box = element("fieldset",null,"picker");
  box.append(element("legend",title));
  const row = element("div",null,"toolbar");
  const search = element("input"); search.type = "search"; search.placeholder = "Search name, email or group"; search.setAttribute("aria-label",title + ": search the directory");
  const find = element("button","Search","small"); find.type = "button";
  const results = element("select"); results.setAttribute("aria-label","Search results"); results.hidden = true;
  const add = element("button","Add","small"); add.type = "button"; add.hidden = true;
  row.append(search,find,results,add);
  const chosenList = element("ul",null,"chosen");
  const chosen = new Map();
  let found = [];
  function drawChosen() {
    chosenList.replaceChildren();
    for (const [id,p] of chosen) {
      const item = element("li",p.displayName + (p.isContainer ? " (group)" : "") + " ");
      if (allowRequired && !external) {
        const label = element("label",null,"check"), required = element("input");
        required.type = "checkbox"; required.checked = !!p.isRequired;
        required.onchange = () => { p.isRequired = required.checked; };
        label.append(required," required"); item.append(label);
      }
      const remove = element("button","Remove","small"); remove.type = "button";
      remove.onclick = () => { chosen.delete(id); drawChosen(); };
      item.append(remove); chosenList.append(item);
    }
  }
  async function run() {
    if (search.value.trim().length < 2) { results.hidden = add.hidden = true; return; }
    find.disabled = true;
    try {
      found = await api.identities(search.value);
      results.replaceChildren(...(found.length ? found.map(p => new Option(p.displayName + (p.isContainer ? " (group)" : "") + (p.uniqueName ? " · " + p.uniqueName : ""),p.id)) : [new Option("No matches","")]));
      results.hidden = false; add.hidden = !found.length;
    } catch (error) { results.replaceChildren(new Option(error.message,"")); results.hidden = false; add.hidden = true; }
    finally { find.disabled = false; }
  }
  find.onclick = run;
  search.addEventListener("keydown",event => { if (event.key === "Enter") { event.preventDefault(); run(); } });
  add.onclick = () => { const p = found.find(x => x.id === results.value); if (p) { chosen.set(p.id,{...p}); drawChosen(); } };
  box.append(row,chosenList);
  form.append(box);
  return {chosen};
}

// ---------- Discussion ----------
async function discussion(pr) {
  const [threads,me,iterations] = await Promise.all([api.threads(prId),api.me().catch(() => null),api.iterations(prId).catch(() => [])]);
  const last = Math.max(0,...iterations.map(i => i.id));
  for (const t of threads) for (const c of t.comments || []) if (c.author) mentionNames.set(String(c.author.id).toLowerCase(),c.author.displayName);
  await api.nameMentions(threads.flatMap(t => (t.comments || []).map(c => c.content))).catch(() => {});
  const focus = params.get("thread");
  const here = extra => prPage(prId,"Discussion",extra);

  const newForm = element("form");
  const text = markdownField(newForm,"New comment");
  submitter(newForm,"Post comment",async () => {
    if (!text.value.trim()) throw Error("Enter a comment.");
    await api.createThread(prId,{comments:[{parentCommentId:0,content:text.value.trim(),commentType:1}],status:1});
  },here());
  const bar = element("div",null,"toolbar");
  const show = element("select"); show.setAttribute("aria-label","Show threads");
  for (const [value,label] of [["all","All threads"],["active","Active"],["resolved","Resolved"],["new","New since last visit"]]) show.add(new Option(label,value));
  bar.append(show);
  root.append(newForm,bar);

  const visible = threads.filter(t => !t.isDeleted && userComments(t).length);
  if (!visible.length) root.append(element("p","No discussion yet.","muted"));
  for (const t of visible) {
    const comments = userComments(t), fresh = comments.some(c => isNew(c.publishedDate));
    const block = element("section",null,"thread");
    block.id = "thread-" + t.id;
    block.dataset.state = isActiveThread(t) ? "active" : "resolved";
    block.dataset.fresh = String(fresh);
    const head = element("div",null,"itemtop");
    const where = element("strong",threadLocation(t));
    where.append(element("span",String(t.status),"chip"));
    if (fresh) where.append(element("span","New","chip newchip"));
    const tools = element("div",null,"prtools");
    tools.append(copyButton(absolute(here({thread:t.id})),"Copy link"));
    const context = t.pullRequestThreadContext?.iterationContext;
    if (t.threadContext?.filePath) {
      const target = context?.secondComparingIteration || last, base = context && context.firstComparingIteration !== context.secondComparingIteration ? context.firstComparingIteration : 0;
      tools.append(link("Open in comparison",prPage(prId,"Files",{base,target,path:t.threadContext.filePath})));
    }
    tools.append(link(providerNames[provider]+" ↗",azurePR(prId,"Overview",{discussionId:t.id}),true));
    head.append(where,tools);
    block.append(head);
    if (context?.secondComparingIteration && context.secondComparingIteration < last) block.append(element("p","Commented on iteration " + context.secondComparingIteration + "; latest is " + last + ". The anchored lines may have moved.","meta"));
    for (const c of comments) {
      const item = element("article",null,"comment");
      const meta = element("p",(c.author?.displayName || "Reviewer") + " · " + displayDate(c.publishedDate,true) + (c.lastContentUpdatedDate && c.lastContentUpdatedDate !== c.publishedDate ? " · edited" : ""),"meta");
      if (isNew(c.publishedDate)) meta.append(element("span","New","chip newchip"));
      const body = markdown(c.content);
      const actions = element("div",null,"prtools");
      const liked = (c.usersLiked || []).some(u => u.id === me?.id);
      const like = actionButton("👍 " + (c.usersLiked || []).length,() => api.like(prId,t.id,c.id,!liked).then(() => liked ? "Like removed." : "Liked."),here({thread:t.id}));
      like.setAttribute("aria-pressed",String(liked)); like.setAttribute("aria-label",(liked ? "Remove like" : "Like") + " (" + (c.usersLiked || []).length + ")");
      if (!external) actions.append(like);
      if (me && c.author?.id === me.id && !String(t.id).startsWith("review-")) {
        const edit = element("button","Edit","small"); edit.type = "button";
        edit.onclick = () => {
          const form = element("form");
          const input = markdownField(form,"Edit comment",c.content);
          submitter(form,"Save comment",async () => {
            if (!input.value.trim()) throw Error("Enter a comment, or delete it instead.");
            await api.editComment(prId,t.id,c.id,input.value.trim());
          },here({thread:t.id}));
          body.replaceWith(form); edit.remove();
        };
        actions.append(edit,actionButton("Delete",() => api.deleteComment(prId,t.id,c.id).then(() => "Comment deleted."),here({thread:t.id}),"Delete this comment?"));
      }
      item.append(meta,body,actions);
      block.append(item);
    }
    const replyForm = element("form",null,"replyform");
    const reply = markdownField(replyForm,"Reply");
    submitter(replyForm,"Post reply",async () => {
      if (!reply.value.trim()) throw Error("Enter a reply.");
      await api.reply(prId,t.id,{parentCommentId:comments[0].id,content:reply.value.trim(),commentType:1});
    },here({thread:t.id}));
    const stateForm = element("form",null,"toolbar");
    const status = choice(stateForm,"Thread status",[["active","Active"],["pending","Pending"],["fixed","Resolved"],["wontFix","Won't fix"],["byDesign","By design"],["closed","Closed"]],String(t.status));
    submitter(stateForm,"Update status",async () => {
      if (status.value === String(t.status)) throw Error("Choose a different status.");
      await api.threadStatus(prId,t.id,status.value);
    },here({thread:t.id}));
    block.append(replyForm);
    if (external) for (const opt of [...status.options]) if (!["active","fixed"].includes(opt.value)) opt.remove();
    if (!external || provider === "gitlab" || provider === "bitbucket") block.append(stateForm);
    root.append(block);
  }
  show.onchange = () => {
    for (const block of root.querySelectorAll(".thread")) block.hidden = !(show.value === "all" || (show.value === "new" ? block.dataset.fresh === "true" : block.dataset.state === show.value));
  };
  if (focus) {
    const target = $("thread-" + focus);
    if (target) { target.classList.add("focused"); target.scrollIntoView({block:"center"}); shareBar({thread:focus},{discussionId:focus}); }
    else $("feedback").textContent = "Thread " + focus + " was not found. It may have been deleted.";
  }
}
// Inline comment form under a file comparison. Supports right (new) or left (original/removed) side and line ranges.
// initial: {side:"R"|"L", line} when started from a clicked line number. Returns the form; appends it to parent if given.
function inlineCommentForm(parent, change, after, base, target, initial = {}) {
  const form = element("form",null,"inlineform");
  form.append(element("h3",initial.line ? "Comment on line " + initial.line + (initial.side === "L" ? " (original)" : "") : "Comment on this file"));
  const kind = String(change.changeType);
  const side = choice(form,"Side",kind.includes("delete") ? [["left","Original (removed lines)"]] : [["right","New version"],["left","Original (removed lines)"]],initial.side === "L" || kind.includes("delete") ? "left" : "right");
  const startLine = field(form,"From line","input",String(initial.line || 1)), endLine = field(form,"To line","input",String(initial.line || 1));
  for (const input of [startLine,endLine]) { input.type = "number"; input.min = 1; input.required = true; }
  // Started from a line's "+": a compact form (just the comment and an optional end line for a range).
  if (initial.line) {
    form.classList.add("compact");
    side.parentElement.hidden = true;
    startLine.parentElement.hidden = true;
    endLine.parentElement.firstChild.textContent = "Through line (for a range)";
  }
  const note = markdownField(form,"Comment");
  submitter(form,initial.line ? "Comment" : "Post inline comment",async () => {
    const start = Number(startLine.value), end = Number(endLine.value);
    if (!note.value.trim()) throw Error("Enter a comment.");
    if (end < start) throw Error("The end line must not be before the start line.");
    if (side.value === "right" && end > after.split("\n").length) throw Error("The new version has only " + after.split("\n").length + " lines.");
    const from = {line:start,offset:1}, to = {line:end,offset:1};
    const path = side.value === "left" && change.originalPath ? change.originalPath : change.item.path;
    const threadContext = side.value === "right" ? {filePath:path,rightFileStart:from,rightFileEnd:to} : {filePath:path,leftFileStart:from,leftFileEnd:to};
    await api.createThread(prId,{status:1,comments:[{parentCommentId:0,commentType:1,content:note.value.trim()}],threadContext,
      pullRequestThreadContext:{changeTrackingId:change.changeTrackingId,iterationContext:{firstComparingIteration:base || target,secondComparingIteration:target}}});
    return "Inline comment posted.";
  },prPage(prId,"Files",{base,target,path:change.item.path}));
  parent?.append(form);
  return form;
}

// ---------- Reviewers ----------
async function reviewersView(pr) {
  const [me,evaluations] = await Promise.all([api.me().catch(() => null),api.policies(pr).catch(() => [])]);
  const reviewers = pr.reviewers || [];
  const missing = reviewers.filter(r => r.isRequired && !r.vote);
  root.append(element("p",missing.length ? "Missing required decisions: " + missing.map(r => r.displayName).join(", ") + "." : "Every required reviewer has voted.",missing.length ? "warning" : "meta"));
  for (const e of evaluations.filter(e => /minimum number of reviewers/i.test(e.configuration?.type?.displayName || ""))) {
    const s = e.configuration.settings || {};
    const lines = [policyName(e) + ": " + (s.minimumApproverCount || 1) + " approval(s) required · currently " + e.status + "."];
    if (s.resetOnSourcePush) lines.push("Votes reset to “Awaiting vote” whenever the source branch is updated, so re-review after each push.");
    if (s.resetRejectionsOnSourcePush) lines.push("Rejections and “waiting for author” votes reset on each push.");
    if (s.creatorVoteCounts === false) lines.push("The author's own vote does not count.");
    root.append(element("p",lines.join(" "),"meta"));
  }
  const table = element("table",null,"grid");
  table.append(Object.assign(element("thead"),{innerHTML:"<tr><th>Reviewer</th><th>Requirement</th><th>Vote</th><th></th></tr>"}));
  const body = element("tbody");
  for (const r of reviewers) {
    const tr = element("tr");
    const name = element("td",r.displayName + (r.isContainer ? " (group)" : "") + (r.id === me?.id ? " (you)" : ""));
    if (r.votedFor?.length) name.append(element("div","Voted on behalf of: " + r.votedFor.map(v => v.displayName).join(", "),"meta"));
    const actions = element("td");
    if (pr.status === "active") {
      actions.append(actionButton(r.isRequired ? "Make optional" : "Make required",() => api.setReviewer(prId,r.id,{isRequired:!r.isRequired}).then(() => r.displayName + " is now " + (r.isRequired ? "optional" : "required") + ".")),
        actionButton("Remove",() => api.removeReviewer(prId,r.id).then(() => r.displayName + " removed."),null,"Remove " + r.displayName + " from this PR?"));
    }
    if (external) actions.firstElementChild?.remove();
    tr.append(name,element("td",r.isRequired ? "Required" : "Optional"),element("td",voteText.get(r.vote) || "Awaiting vote"),actions);
    body.append(tr);
  }
  table.append(body);
  root.append(reviewers.length ? table : element("p","No reviewers assigned.","muted"));
  if (pr.status !== "active") return;
  const form = element("form");
  const picker = identityPicker(form,"Add people or groups",true);
  submitter(form,"Add reviewers",async () => {
    if (!picker.chosen.size) throw Error("Search and add at least one person or group.");
    for (const p of picker.chosen.values()) await api.setReviewer(prId,p.id,{vote:0,isRequired:!!p.isRequired});
    return picker.chosen.size + " reviewer(s) added.";
  });
  root.append(form);
}

// ---------- Vote ----------
const voteOptions = external ? [[10,"Approve"],...(provider === "gitlab"?[]:[[-10,"Request changes"]]),...(provider === "github"?[]:[[0,"Reset my review"]])] : [[10,"Approve"],[5,"Approve with suggestions"],[-5,"Wait for author"],[-10,"Reject"],[0,"Reset my vote"]];
const myReview = (pr,me) => pr.reviewers?.find(r => r.id === me.id);

async function recordVote(pr,me,vote) {
  const current = await api.pr(prId);
  if (current.status !== "active") throw Error("This pull request is no longer active.");
  if (current.lastMergeSourceCommit?.commitId !== pr.lastMergeSourceCommit?.commitId ||
      current.sourceRefName !== pr.sourceRefName || current.targetRefName !== pr.targetRefName) {
    throw Error("The PR changed. Reload and review the latest revision before voting.");
  }
  if (myReview(current,me)?.vote !== myReview(pr,me)?.vote) throw Error("Your vote changed elsewhere. Reload this PR.");
  await api.setReviewer(prId,me.id,{vote,sha:current.lastMergeSourceCommit?.commitId});
  const latest = await api.pr(prId);
  if ((myReview(latest,me)?.vote ?? 0) !== vote) throw Error("Could not confirm your vote. Reload to check its status.");
  return latest;
}

// Keep the dedicated Vote page and offer the same decisions beside the PR on every other tab.
async function reviewControls(pr) {
  const form = element("form");
  form.id = "reviewBar";
  form.setAttribute("aria-label","Review pull request");
  $("byline").after(form);
  const summary = element("div",null,"reviewSummary");
  const current = element("span",null,"meta");
  summary.append(element("strong","Your review"),current);
  form.append(summary);
  current.textContent = "Loading vote…";
  let me;
  try { me = await api.me(); }
  catch {
    current.textContent = "Could not load your vote.";
    form.append(link("Open Vote",prPage(prId,"Vote")));
    return;
  }
  const options = element("div",null,"reviewOptions");
  options.setAttribute("role","radiogroup");
  options.setAttribute("aria-label","Choose your vote");
  const submit = element("button","Submit vote","primary");
  submit.type = "submit";
  const notice = element("span",null,"meta");
  notice.setAttribute("role","status");
  for (const [value,title] of voteOptions) {
    const label = element("label"), input = element("input");
    input.type = "radio";
    input.name = "decision";
    input.value = value;
    input.onchange = () => { submit.disabled = false; notice.textContent = ""; };
    label.append(input,element("span",title));
    options.append(label);
  }
  form.append(options,submit,notice);
  function sync() {
    const mine = myReview(pr,me);
    current.textContent = mine ? voteText.get(mine.vote) : "Voting adds you as an optional reviewer";
    submit.disabled = true;
    for (const input of options.querySelectorAll("input")) {
      input.checked = false;
      input.disabled = Number(input.value) === (mine?.vote || 0);
    }
  }
  sync();
  // A vote can refresh policy and reviewer data. Don't discard edits in other forms.
  let edited = false;
  root.addEventListener("input",event => { if (event.target.closest("form")) edited = true; });
  form.onsubmit = async event => {
    event.preventDefault();
    const choice = options.querySelector(":checked");
    if (!choice || busy || submit.disabled) return;
    const vote = Number(choice.value);
    busy = true;
    options.inert = true;
    setBusy(submit,true);
    notice.replaceChildren(loader("Submitting vote…"));
    try {
      const latest = await recordVote(pr,me,vote);
      const message = vote ? "Vote recorded. " + voteText.get(vote) + "." : "Your vote was reset.";
      const hasDraft = edited || document.querySelector(".retarget form:not([hidden]),.labelform:not([hidden]),.chosen li");
      const needsRefresh = latest.status !== "active" || !["Files","Discussion","Edit PR","Commits"].includes(view);
      if (needsRefresh && !hasDraft) {
        reloadWithNotice((live ? "" : "Sample · ") + message);
        return;
      }
      pr.reviewers = latest.reviewers;
      $("byline").firstElementChild.replaceWith(chip(latest));
      sync();
      if (latest.status !== "active") options.hidden = submit.hidden = true;
      notice.textContent = message + (needsRefresh ? " Reload after saving your edits to refresh the PR details." : "");
    } catch (error) {
      notice.textContent = error.message + " Check the PR before retrying.";
    } finally {
      busy = false;
      options.inert = false;
      setBusy(submit,false);
      submit.disabled = !options.querySelector(":checked");
    }
  };
}

async function voteView(pr) {
  if (closedNotice(pr)) return;
  const me = await api.me();
  const mine = myReview(pr,me);
  root.append(element("p","Your current vote: " + (mine ? voteText.get(mine.vote) || "Unknown" : "not a reviewer yet (voting adds you as optional)"),"meta"));
  const groupsVoted = (pr.reviewers || []).filter(r => r.isContainer && r.votedFor?.some(v => v.id === me.id));
  if (groupsVoted.length) root.append(element("p","Your vote also counts for: " + groupsVoted.map(g => g.displayName).join(", "),"meta"));
  const form = element("form");
  const vote = choice(form,"Your review",[["","Choose a vote"],...voteOptions]);
  vote.required = true;
  submitter(form,"Submit vote",async () => {
    await recordVote(pr,me,Number(vote.value));
    return "Vote recorded: " + voteText.get(Number(vote.value)) + ".";
  });
  root.append(form);
}

// ---------- Edit PR ----------
async function editView(pr) {
  if (closedNotice(pr)) return;
  const form = element("form");
  const title = field(form,"Title","input",pr.title); title.required = true;
  const description = markdownField(form,"Description",pr.description || "");
  submitter(form,"Save changes",async () => {
    const changes = {};
    if (!title.value.trim()) throw Error("Enter a PR title.");
    if (title.value.trim() !== pr.title) changes.title = title.value.trim();
    if (description.value !== (pr.description || "")) changes.description = description.value;
    if (!Object.keys(changes).length) throw Error("No changes to save.");
    const latest = await api.pr(prId);
    if (Object.keys(changes).some(key => (latest[key] ?? "") !== (pr[key] ?? ""))) throw Error("Someone else edited this PR. Reload to see their changes.");
    await api.update(prId,changes);
  });
  root.append(element("h3","Title and description"),form);

  root.append(element("h3","Labels"),labelEditor(pr));

  if (external) { root.append(element("h3","Target branch"),retargetForm(pr)); return; }
  root.append(element("h3","Work items"));
  const items = await api.workItems(prId).catch(error => { root.append(element("p",error.message,"muted")); return []; });
  for (const w of items) { const p = element("p"); p.append(link("#" + w.id + " " + (w.title || ""),project + "/_workitems/edit/" + w.id,true),element("span"," · " + (w.state || ""),"meta")); root.append(p); }
  const workForm = element("form",null,"toolbar");
  const workId = field(workForm,"Link work item ID","input"); workId.inputMode = "numeric"; workId.required = true;
  submitter(workForm,"Link work item",async () => {
    const id = Number(workId.value.replace(/\D/g,""));
    if (!id) throw Error("Enter a work item number.");
    if (items.some(w => Number(w.id) === id)) throw Error("Work item " + id + " is already linked.");
    await api.linkWorkItem(pr,id);
    return "Work item " + id + " linked.";
  });
  root.append(workForm);

  root.append(element("h3","Target branch"),retargetForm(pr));
}
// Change the PR's target branch, verified by reading the PR back.
// Compact (PR header): a small Change target button next to the branch chip that reveals the form.
function retargetForm(pr, compact = false) {
  const box = element("div",null,"retarget");
  const retarget = element("form",null,"toolbar");
  const target = field(retarget,"Retarget to","input",branch(pr.targetRefName)); target.required = true;
  const list = element("datalist"); list.id = "retargetBranches"; target.setAttribute("list",list.id);
  api.branches().then(names => names.filter(n => n !== branch(pr.sourceRefName)).forEach(n => list.append(new Option(n)))).catch(() => {});
  retarget.append(list);
  submitter(retarget,"Change target",async () => {
    const ref = "refs/heads/" + branch(target.value.trim());
    if (ref === pr.targetRefName) throw Error("Choose a different target branch.");
    if (ref === pr.sourceRefName) throw Error("The target cannot be the source branch.");
    await api.update(prId,{targetRefName:ref});
    const latest = await api.pr(prId);
    if (latest.targetRefName !== ref) throw Error("The server did not change the target. Your server may not support retargeting.");
    return "Target changed to " + branch(ref) + ".";
  });
  if (!compact) { box.append(retarget,element("p","Retargeting needs a server version that supports it; otherwise the server keeps the current target.","meta")); return box; }
  box.classList.add("compact");
  const open = element("button","Change target","small");
  open.type = "button";
  open.title = "Change the branch this PR merges into";
  retarget.hidden = true;
  open.onclick = () => { retarget.hidden = false; open.hidden = true; target.select(); };
  target.onkeydown = event => { if (event.key === "Escape") { retarget.hidden = true; open.hidden = false; open.focus(); } };
  box.append(open,retarget);
  return box;
}

// ---------- Lifecycle ----------
async function lifecycleView(pr) {
  const stamp = new Date().toISOString().slice(0,16).replace(/\D/g,"");
  if (pr.status === "abandoned" && provider === "bitbucket") { root.append(link("Open declined pull request ↗",azurePR(prId),true)); return; }
  if (pr.status === "abandoned") {
    root.append(element("p","Abandoned " + displayDate(pr.closedDate,true) + ".","meta"),
      actionButton("Reactivate PR",async () => {
        await api.update(prId,{status:"active"});
        const latest = await api.pr(prId);
        if (latest.status !== "active") throw Error("The server reports the PR as " + latest.status + ".");
        return "PR reactivated.";
      }));
    return;
  }
  if (pr.status === "completed") {
    root.append(element("p","Completed " + displayDate(pr.closedDate,true) + (pr.lastMergeCommit?.commitId ? " · merge commit " + pr.lastMergeCommit.commitId.slice(0,10) : "") + ".","meta"));
    if (pr.lastMergeCommit?.commitId) root.append(copyButton(pr.lastMergeCommit.commitId,"Copy merge SHA"));
    if (external) { root.append(link("Open merged request ↗",azurePR(prId),true)); return; }
    const recoverForm = (kind, label, ontoInitial, makeTitle) => {
      const form = element("form");
      form.append(element("h3",label));
      const onto = field(form,"Onto branch","input",ontoInitial); onto.required = true;
      const name = field(form,"New branch name","input",(kind === "reverts" ? "revert-" : "cherry-pick-") + prId + "-" + stamp); name.required = true;
      submitter(form,label,async status => {
        status.replaceChildren(loader("Asking the server to prepare the branch…"));
        const result = await api.recover(kind,pr,onto.value.trim(),name.value.trim().replace(/^refs\/heads\//,""));
        location.href = repoLink("pr.html",{create:1,source:result.generatedRefName.replace(/^refs\/heads\//,""),target:onto.value.trim(),title:makeTitle(),description:(kind === "reverts" ? "Reverts" : "Cherry-picks") + " PR " + prId + ": " + pr.title});
        return new Promise(() => {}); // navigating away
      });
      root.append(form);
    };
    recoverForm("reverts","Prepare revert",branch(pr.targetRefName),() => "Revert \"" + pr.title + "\"");
    recoverForm("cherryPicks","Prepare cherry-pick","",() => pr.title + " (cherry-pick)");
    return;
  }
  const evaluations = await api.policies(pr).catch(() => []);
  const blocked = evaluations.filter(isBlocking).filter(e => e.status !== "approved" && e.status !== "notApplicable");
  const ready = !pr.isDraft && pr.mergeStatus !== "conflicts" && !blocked.length && !(pr.reviewers || []).some(r => r.vote < 0);
  root.append(element("p",ready ? external ? "Verify merge requirements on "+providerNames[provider]+" before submitting." : "Ready to complete." : "Not ready: " + [pr.isDraft && "draft",pr.mergeStatus === "conflicts" && "merge conflicts",...blocked.map(e => policyName(e) + " " + e.status),...(pr.reviewers || []).filter(r => r.vote < 0).map(r => r.displayName + " " + voteText.get(r.vote))].filter(Boolean).join(", ") + ".",ready ? "meta" : "warning"));

  const stateTools = element("div",null,"prtools");
  stateTools.append(
    actionButton(pr.isDraft ? "Publish for review" : "Mark as draft",() => api.update(prId,{isDraft:!pr.isDraft}).then(() => pr.isDraft ? "Published for review." : "Marked as draft."),null,pr.isDraft ? null : "Marking as draft can reset votes. Continue?"),
    actionButton("Abandon PR",async () => {
      await api.update(prId,{status:"abandoned"});
      const latest = await api.pr(prId);
      if (latest.status !== "abandoned") throw Error("The server reports the PR as " + latest.status + ".");
      return "PR abandoned. Find it in the Abandoned queue.";
    },null,"Abandon PR #" + prId + "?"));
  if (provider === "github") stateTools.firstElementChild?.remove();
  if (pr.autoCompleteSetBy?.id) stateTools.append(actionButton("Cancel auto-complete",() => api.update(prId,{autoCompleteSetBy:{id:"00000000-0000-0000-0000-000000000000"}}).then(() => "Auto-complete cancelled.")));
  root.append(element("h3","State"),stateTools);
  if (pr.isDraft) return;

  const form = element("form");
  form.append(element("h3","Complete"));
  const strategy = choice(form,"Merge type",mergeTypes(evaluations));
  const message = field(form,"Merge commit message","textarea","Merged PR " + prId + ": " + pr.title);
  const box = (text, checked) => { const label = element("label",null,"check"), input = element("input"); input.type = "checkbox"; input.checked = checked; label.append(input," " + text); form.append(label); return input; };
  const deleteBranch = box("Delete " + branch(pr.sourceRefName) + " after merging",false);
  const transition = box("Complete linked work items after merging",true);
  const bypass = box("Override branch policies (requires the bypass permission)",false);
  const reason = field(form,"Reason for override","textarea");
  reason.parentElement.hidden = true;
  bypass.onchange = () => { reason.parentElement.hidden = !bypass.checked; reason.required = bypass.checked; };
  const mode = choice(form,"When",[["now","Complete now"],["auto","Set auto-complete (when policies pass)"]]);
  if (external) {
    transition.checked = false;
    for (const field of [transition,bypass,reason,mode]) field.parentElement.remove();
    if (provider === "github" || provider === "datacenter") deleteBranch.parentElement.remove();
  }
  const openedSource = pr.lastMergeSourceCommit?.commitId;
  submitter(form,"Submit",async status => {
    const completionOptions = {mergeStrategy:strategy.value,squashMerge:strategy.value === "squash",mergeCommitMessage:message.value,deleteSourceBranch:deleteBranch.checked,transitionWorkItems:transition.checked,
      bypassPolicy:bypass.checked,...(bypass.checked && {bypassReason:reason.value.trim()})};
    if (bypass.checked && !reason.value.trim()) throw Error("Enter a reason for overriding policies.");
    if (mode.value === "auto") {
      await api.update(prId,{autoCompleteSetBy:{id:(await api.me()).id},completionOptions});
      return "Auto-complete set.";
    }
    const latest = await api.pr(prId);
    if (latest.status !== "active") throw Error("The PR is now " + latest.status + ". Reload.");
    if (!latest.lastMergeSourceCommit?.commitId) throw Error("Source revision unavailable. Open the PR on the repository host.");
    if (latest.lastMergeSourceCommit.commitId !== openedSource) throw Error("A new push arrived after you opened this page. Review the latest iteration and reload before completing.");
    await api.update(prId,{status:"completed",lastMergeSourceCommit:latest.lastMergeSourceCommit,completionOptions});
    status.replaceChildren(loader("Submitted. Waiting for the server to finish the merge…"));
    const final = await pollUntil(() => api.pr(prId),p => p.status !== "active" || ["conflicts","failure","rejectedByPolicy"].includes(p.mergeStatus),live ? 15 : 1);
    if (final.status === "completed") return "Merged" + (final.lastMergeCommit?.commitId ? " as " + final.lastMergeCommit.commitId.slice(0,10) : "") + ". Find it in the Completed queue.";
    if (final.status === "active" && final.mergeStatus !== "succeeded" && final.mergeStatus !== "queued") throw Error("The merge did not complete: " + (final.mergeFailureMessage || final.mergeStatus) + ".");
    return "Completion submitted but the server has not finished. Reload to see the final state before trying again.";
  });
  root.append(form);
}
