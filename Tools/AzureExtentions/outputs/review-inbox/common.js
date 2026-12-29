"use strict";
// Shared constants and DOM helpers for the inbox (index.html) and the PR workspace (pr.html).
// Works with any Azure DevOps server. The server URL and default repository come from Settings.
// The repository comes from the page link (?c=collection&p=project&r=repo), then from the last one opened, then from Settings.
const settingsKey = "reviewDesk.settings";
// Inside the installed extension we talk to Azure DevOps; anywhere else (file://, localhost) we use sample data.
const live = location.protocol === "chrome-extension:";
const ide = globalThis.reviewDeskIde; // Set by the IntelliJ and VS Code plugins, which sign Azure requests with a saved token.
const settings = (() => {
  try { return JSON.parse(localStorage.getItem(settingsKey)) || {}; } catch { return {}; }
})();
const server = settings.server || (live ? "" : "https://azure.example");
const provider = live ? settings.provider || "azure" : "azure";
const external = provider !== "azure";
const providerNames = {azure:"Azure DevOps",github:"GitHub",gitlab:"GitLab",bitbucket:"Bitbucket Cloud",datacenter:"Bitbucket Data Center"};
const enc = encodeURIComponent;
function apiBase(kind, url) {
  if (kind === "github") return url === "https://github.com" ? "https://api.github.com" : url + "/api/v3";
  if (kind === "gitlab") return url + "/api/v4";
  if (kind === "bitbucket") return "https://api.bitbucket.org/2.0";
  if (kind === "datacenter") return url + "/rest/api/1.0";
  return url;
}
const defaultRepo = live ? {c:settings.c,p:settings.p,r:settings.r} : {c:"DefaultCollection",p:"Mobile",r:"mobile-app"};
const repoContext = (() => {
  const query = new URLSearchParams(location.search);
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem("reviewDesk.repo")) || {}; } catch {}
  const pick = key => query.get(key) || saved[key] || defaultRepo[key] || "";
  const context = {c:pick("c"),p:pick("p"),r:pick("r")};
  try { localStorage.setItem("reviewDesk.repo",JSON.stringify(context)); } catch {}
  return context;
})();
const collection = server + "/" + encodeURIComponent(repoContext.c);
const project = collection + "/" + encodeURIComponent(repoContext.p);
const namespace = repoContext.p.split("/").map(enc).join("/");
const repo = provider === "datacenter" ? server + "/projects/" + namespace + "/repos/" + enc(repoContext.r)
  : external ? server + "/" + namespace + "/" + enc(repoContext.r) : project + "/_git/" + encodeURIComponent(repoContext.r);
const repositoryApi = project + "/_apis/git/repositories/" + encodeURIComponent(repoContext.r);
const endpoint = repositoryApi + "/pullrequests";
// Saved PRs, review marks, visits and saved searches are kept per server and repository.
const storePrefix = "reviewDesk." + (live ? "live" : "sample") + "." + [server,repoContext.c,repoContext.p,repoContext.r].join("/").toLowerCase() + ".";
const repoLink = (page, extra = {}) => page + "?" + new URLSearchParams({...repoContext,...extra});
const $ = id => document.getElementById(id);
const voteText = new Map([[10,"Approved"],[5,"Approved with suggestions"],[0,"Awaiting vote"],[-5,"Waiting for author"],[-10,"Rejected"]]);
const groups = ["All","Needs review","Needs attention","Drafts"];
const branch = ref => (ref || "").replace(/^refs\/heads\//,"");
const azureViews = {Overview:"overview",Files:"files",Commits:"commits",Updates:"updates"};
const commitLink = repo + (provider === "gitlab" ? "/-/commit/" : provider === "bitbucket" || provider === "datacenter" ? "/commits/" : "/commit/");
const mentionNames = new Map();

function element(tag, text, cls) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function link(text, href, external) {
  const a = element("a",text);
  a.href = href;
  if (external) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
  return a;
}
function prPage(id, view = "Overview", extra = {}) {
  return repoLink("pr.html",{id,view,...extra});
}
function branchPage(name, extra = {}) {
  return repoLink("branches.html",{...extra,branch:name});
}
function azureBranch(name) {
  if (external) return repo + ({github:"/tree/",gitlab:"/-/tree/",bitbucket:"/src/",datacenter:"/browse?at=refs/heads/"})[provider] + enc(name);
  return repo + "?version=GB" + encodeURIComponent(name);
}
// Links to Review Desk pages only work inside the IDE plugins, so they have no copy button there.
function copyPageButton(relative, label = "Copy link") { return ide ? "" : copyButton(absolute(relative),label); }
function absolute(relative) { return new URL(relative,location.href).href; }
function azurePR(id, view = "Overview", extra = {}) {
  if (external) return repo + ({github:"/pull/",gitlab:"/-/merge_requests/",bitbucket:"/pull-requests/",datacenter:"/pull-requests/"})[provider] + id;
  return repo + "/pullrequest/" + id + "?" + new URLSearchParams({_a:azureViews[view] || "overview",...extra});
}
function readStore(key, fallback) {
  try { return JSON.parse(localStorage.getItem(storePrefix + key)) ?? fallback; } catch { return fallback; }
}
function writeStore(key, value) {
  try { localStorage.setItem(storePrefix + key,JSON.stringify(value)); return true; } catch { return false; }
}
function reviewState(pr) {
  if (pr.status && pr.status !== "active") return [pr.status[0].toUpperCase() + pr.status.slice(1),"draft",""];
  const votes = pr.reviewers || [];
  if (pr.isDraft) return ["Draft","draft",groups[3]];
  if (votes.some(r => r.vote < 0)) return ["Needs attention","attention",groups[2]];
  if (!votes.length || votes.some(r => !r.vote)) return ["Needs review","",groups[1]];
  return ["Positive votes","positive",""];
}
function chip(pr) {
  const [label,cls] = reviewState(pr);
  return element("span",label,"chip " + cls);
}
function displayDate(value, withTime) {
  if (!value) return "";
  const date = new Date(value);
  return withTime ? date.toLocaleString() : date.toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"});
}
// Spinner with a label, for anything that waits on the server. Inline, so it fits in <p role=status>.
function loader(text = "Loading…") {
  const box = element("span",null,"loader");
  box.append(element("span",null,"spinner"),element("span",text));
  return box;
}
function setBusy(button, busy) {
  button.disabled = busy;
  button.classList.toggle("busy",busy);
  button.setAttribute("aria-busy",String(busy));
}
// Page controls for a filtered list. Filters run on the whole list first; only the result is split into pages.
const pageSize = 50;
const pageCount = total => Math.max(1,Math.ceil(total / pageSize));
const pageNumber = value => Math.max(1,Math.floor(Number(value)) || 1);
function pageRange(page, total) {
  return total > pageSize ? " · showing " + ((page - 1) * pageSize + 1) + "–" + Math.min(page * pageSize,total) : "";
}
function pager(nav, go) {
  const button = (text, step) => {
    const control = element("button",text);
    control.type = "button";
    control.onclick = () => go(Number(select.value) + step);
    return control;
  };
  const select = element("select"), total = element("span"), label = element("label","Page ","inline");
  const previous = button("Previous",-1), next = button("Next",1);
  select.setAttribute("aria-label","Page");
  select.onchange = () => go(Number(select.value));
  label.append(select,total);
  nav.replaceChildren(previous,label,next);
  // Updated in place so the controls keep focus while more items load.
  return (page, items) => {
    const count = pageCount(items);
    nav.hidden = count === 1;
    if (select.options.length !== count) select.replaceChildren(...Array.from({length:count},(_,i) => new Option(i + 1)));
    select.value = String(page);
    total.textContent = " of " + count;
    previous.disabled = page === 1;
    next.disabled = page === count;
  };
}
// After a page change, start reading from the top of the list.
function showListTop(heading) {
  heading.scrollIntoView({block:"start"});
  heading.focus({preventScroll:true});
}
function mergeTypes(evaluations) {
  if (external) return [["noFastForward","Merge commit"],["squash","Squash"],...(provider === "github" ? [["rebase","Rebase"]] : [])];
  const all = [["noFastForward","Merge commit"],["squash","Squash"],["rebase","Rebase and fast-forward"],["rebaseMerge","Rebase with merge commit"]];
  const policy = evaluations.find(e => isBlocking(e) && /merge strategy/i.test(e.configuration?.type?.displayName || ""));
  const s = policy?.configuration?.settings;
  if (!s) return all;
  if (s.useSquashMerge && !("allowSquash" in s)) return all.filter(([k]) => k === "squash");
  const allowed = all.filter(([k]) => s["allow" + k[0].toUpperCase() + k.slice(1)]);
  return allowed.length ? allowed : all;
}
// Ticket keys in labels (e.g. AD-1234) link to the trackers configured in Settings.
const ticketRulesKey = "reviewDesk.ticketRules";
function ticketRule(prefix,base) {
  prefix = prefix.trim().toUpperCase().replace(/-$/,"");
  if (!/^[A-Z][A-Z0-9]*$/.test(prefix)) throw Error("Enter a prefix like AD or DF.");
  const url = new URL(base.trim());
  if (!["https:","http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw Error("Use an HTTP or HTTPS base URL without credentials, query, or fragment.");
  }
  return {prefix,base:url.href.replace(/\/$/,"") + "/"};
}
function loadTicketRules() {
  try {
    const saved = JSON.parse(localStorage.getItem(ticketRulesKey));
    if (Array.isArray(saved)) return saved.map(({prefix,base}) => ticketRule(prefix,base));
  } catch {}
  return [];
}
const ticketBases = new Map(loadTicketRules().map(({prefix,base}) => [prefix,base]));
const ticketPattern = /(^|[^a-z0-9])(([a-z][a-z0-9]*)-\d+)(?![a-z0-9])/gi;
// Description fields: names set in Settings (e.g. "Original Author") are read from lines like
// "- **Original Author:** Jane (jane@example.com)" or "Original Author: Jane" in the PR description.
const descriptionFieldsKey = "reviewDesk.descriptionFields";
function loadDescriptionFields() {
  try {
    const saved = JSON.parse(localStorage.getItem(descriptionFieldsKey));
    if (Array.isArray(saved)) return saved.filter(name => typeof name === "string" && name.trim()).map(name => name.trim());
  } catch {}
  return [];
}
const descriptionPatterns = loadDescriptionFields().map(name => [name,
  new RegExp("^[\\s>*_+-]*" + name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&") + "[*_\\s]*:[*_\\s]*(.+)$","im")]);
function descriptionValues(text) {
  return descriptionPatterns.map(([name,pattern]) => [name,(text || "").match(pattern)?.[1].replace(/\*\*|__/g,"").trim()]).filter(([,value]) => value);
}
// One line per found field, or null when none are configured or found.
function descriptionFacts(pr, insideLink, cls = "meta") {
  const found = descriptionValues(pr.description);
  if (!found.length) return null;
  const box = element("span",null,"descfacts " + cls);
  for (const [name,value] of found) {
    const line = element("span",null,"descfact");
    line.append(element("b",name + ": "),withTickets(value,insideLink));
    box.append(line);
  }
  return box;
}
// Saved connections. The active one is always a copy in settingsKey, so pages only ever read that.
const connectionsKey = "reviewDesk.connections";
function loadConnections() {
  let list;
  try { list = JSON.parse(localStorage.getItem(connectionsKey)); } catch {}
  if (Array.isArray(list) && list.length) return list;
  return settings.server ? [settings] : []; // a connection saved before this list existed
}
const connectionName = c => c.name || [providerNames[c.provider || "azure"],String(c.server || "").replace(/^https?:\/\//,""),c.p].filter(Boolean).join(" · ");
function useConnection(c) {
  localStorage.setItem(settingsKey,JSON.stringify(c));
  localStorage.setItem("reviewDesk.repo",JSON.stringify({c:c.c,p:c.p,r:c.r}));
}
// Header menus: an icon button that opens a panel under it. The panel is an "auto" popover, so Escape,
// a click outside or the button itself closes it. All menus sit together at the right of the bar.
const icons = {
  connection:"M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  repository:"M5 19V5a2 2 0 0 1 2-2h12v14H7a2 2 0 0 0-2 2zm0 0a2 2 0 0 0 2 2h12v-4M9 7h6",
  chevron:"m7 10 5 5 5-5"
};
function svgIcon(name, cls = "") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg","svg"), path = document.createElementNS(svg.namespaceURI,"path");
  svg.setAttribute("viewBox","0 0 24 24"); svg.setAttribute("aria-hidden","true");
  if (cls) svg.setAttribute("class",cls);
  path.setAttribute("d",icons[name]);
  svg.append(path);
  return svg;
}
function headerMenu(id, icon, text, title, first = false) {
  let slot = document.querySelector(".bar .barmenus");
  if (!slot) { slot = element("div",null,"barmenus"); ($("mode") || $("themeToggle")).before(slot); }
  const button = element("button",null,"barmenu"), panel = element("div",null,"barpanel");
  button.type = "button"; button.id = id; button.title = title;
  button.setAttribute("aria-label",title + ": " + text);
  button.append(svgIcon(icon),element("span",text,"barlabel"),svgIcon("chevron","chev"));
  panel.id = id + "Panel"; panel.popover = "auto";
  panel.setAttribute("aria-label",title);
  button.popoverTargetElement = panel;
  panel.addEventListener("toggle",event => {
    if (event.newState !== "open") return;
    const box = button.getBoundingClientRect(), width = panel.offsetWidth;
    panel.style.left = Math.max(8,Math.min(box.right - width,innerWidth - width - 8)) + "px";
    panel.style.top = box.bottom + 6 + "px";
  });
  addEventListener("resize",() => panel.hidePopover());
  const group = element("div",null,"barmenugroup");
  group.append(button,panel);
  if (first) slot.prepend(group); else slot.append(group);
  return panel;
}
// Connection menu: switch to another saved connection (opens its pull requests) or manage them in Settings.
function connectionPicker() {
  $("connectionMenu")?.parentElement.remove();
  const saved = loadConnections();
  if (!document.querySelector(".topnav") || !saved.length) return;
  const active = connectionName(JSON.parse(localStorage.getItem(settingsKey) || "{}"));
  const panel = headerMenu("connectionMenu","connection",active || "Connection","Connection",true);
  panel.append(element("h2","Connections"));
  for (const c of saved) {
    const option = element("button",connectionName(c),"option");
    option.type = "button";
    option.setAttribute("aria-current",String(connectionName(c) === active));
    option.onclick = () => {
      useConnection(c);
      location.href = location.pathname.endsWith("/settings.html") ? "settings.html" : "index.html";
    };
    panel.append(option);
  }
  const manage = link("Manage connections","settings.html#connection");
  manage.className = "option manage";
  panel.append(element("hr"),manage);
}
const settingsNav = document.querySelector(".topnav");
if (settingsNav) {
  const settingsLink = link("Settings",repoLink("settings.html"));
  if (location.pathname.endsWith("/settings.html")) settingsLink.setAttribute("aria-current","page");
  settingsNav.append(settingsLink);
  connectionPicker();
}
// Text with each ticket key turned into a link. Inside another link (inbox rows) a nested <a> is invalid,
// so the key becomes a span that opens the ticket on click or Enter.
function withTickets(text, insideLink = false) {
  const out = document.createDocumentFragment();
  let last = 0;
  for (const match of text.matchAll(ticketPattern)) {
    const base = ticketBases.get(match[3].toUpperCase());
    if (!base) continue;
    const key = match[2], at = match.index + match[1].length, url = base + key.toUpperCase();
    out.append(text.slice(last,at));
    let node;
    if (insideLink) {
      node = element("span",key,"ticket");
      node.setAttribute("role","link"); node.tabIndex = 0; node.title = "Open " + key.toUpperCase();
      const open = event => { event.preventDefault(); event.stopPropagation(); window.open(url,"_blank","noopener"); };
      node.onclick = open;
      node.onkeydown = event => { if (event.key === "Enter") open(event); };
    } else {
      node = link(key,url,true);
      node.className = "ticket"; node.title = "Open " + key.toUpperCase();
      node.onclick = event => event.stopPropagation();
    }
    out.append(node);
    last = at + key.length;
  }
  out.append(text.slice(last));
  return out;
}
function ticketText(tag, text, insideLink, cls) {
  const node = element(tag,null,cls);
  node.append(withTickets(text,insideLink));
  return node;
}
function labelChip(name, insideLink) {
  const chip = element("span",null,"chip label");
  chip.append(withTickets(name,insideLink));
  return chip;
}
// Run fn over items, a few at a time. Returns the items that failed, with their errors.
async function runAll(items, fn, limit = 4) {
  const queue = [...items], failed = [];
  await Promise.all(Array.from({length:limit},async () => {
    for (let item; (item = queue.shift()) !== undefined;) {
      try { await fn(item); } catch (error) { failed.push([item,error]); }
    }
  }));
  return failed;
}
function copyButton(text, label = "Copy") {
  const button = element("button",label,"small");
  button.type = "button";
  button.onclick = async () => {
    try { await navigator.clipboard.writeText(text); button.textContent = "Copied"; button.dataset.copied = "yes"; }
    catch { button.textContent = "Copy failed"; button.dataset.copied = "no"; }
    setTimeout(() => { button.textContent = label; delete button.dataset.copied; },1500);
  };
  return button;
}
// Opens the local copy of a repository file in the IDE. Returns "" outside the IDE plugins, so callers can append it as is.
function ideButton(paths, line = () => 1) {
  if (!ide) return "";
  const button = element("button","Open in IDE","small");
  button.type = "button";
  button.title = "Open your local copy. It can differ from this version if another branch is checked out.";
  button.onclick = async () => {
    // The plugin also explains a failure in the IDE.
    try { await ide.open({repository:repoContext.r,paths:paths.filter(Boolean),line:line()}); }
    catch { button.textContent = "Could not open"; setTimeout(() => { button.textContent = "Open in IDE"; },2500); }
  };
  return button;
}
function branchControl(ref, role, fork) {
  const name = branch(ref);
  if (!name) return null;
  const group = element("span",null,"prBranch");
  const forkLabel = fork ? [fork.project?.name,fork.name].filter(Boolean).join("/") : "";
  const text = (forkLabel ? "fork " + forkLabel + ": " : "") + name;
  const label = element("code",text,"branch");
  if (!fork || (live && fork.project?.name && fork.name)) {
    const url = branchPage(name,fork ? {p:fork.project.name,r:fork.name} : {});
    const open = link(null,url);
    open.title = "View " + role + " branch";
    open.setAttribute("aria-label","View " + role + " branch " + text);
    open.append(label);
    group.append(open);
  } else group.append(label);
  const copy = copyButton(name,"Copy " + role);
  copy.title = "Copy " + role + " branch name";
  copy.setAttribute("aria-label","Copy " + role + " branch name " + name);
  copy.setAttribute("aria-live","polite");
  group.append(copy);
  return group;
}
function prBranches(pr) {
  const group = element("div",null,"prBranches");
  const source = branchControl(pr.sourceRefName,"source",pr.forkSource?.repository);
  const target = branchControl(pr.targetRefName,"target");
  if (source) group.append(source);
  if (source && target) group.append(element("span","→","muted"));
  if (target) group.append(target);
  return group;
}
function policyName(evaluation) {
  return evaluation.configuration?.settings?.displayName || evaluation.context?.buildDefinitionName || evaluation.configuration?.type?.displayName || "Policy";
}
function isBlocking(evaluation) {
  return evaluation.configuration?.isBlocking && evaluation.configuration?.isEnabled !== false;
}
function policySummary(evaluations) {
  if (external) {
    if (!evaluations.length) return "unknown";
    const states = evaluations.map(e=>String(e.status).toLowerCase());
    if (states.some(s=>["failed","failure","error","stopped","canceled","cancelled"].includes(s))) return "failing";
    return states.every(s=>["success","successful","skipped","neutral"].includes(s)) ? "passing" : "pending";
  }
  const blocking = evaluations.filter(isBlocking);
  if (blocking.some(e => e.status === "rejected" || e.status === "broken")) return "failing";
  if (blocking.some(e => e.status !== "approved" && e.status !== "notApplicable")) return "pending";
  return "passing";
}

// Markdown: a safe subset rendered as DOM nodes (never innerHTML).
function inlineMarkdown(parent, text) {
  for (const part of String(text).split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*|\[[^\]]+\]\([^)\s]+\)|@<[^>\s]+>)/)) {
    let m;
    if (!part) continue;
    if (/^`[^`]+`$/.test(part)) parent.append(element("code",part.slice(1,-1)));
    else if ((m = part.match(/^\*\*([^*]+)\*\*$/))) parent.append(element("strong",m[1]));
    else if ((m = part.match(/^\*([^*]+)\*$/))) parent.append(element("em",m[1]));
    else if ((m = part.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/)) && /^https?:\/\//i.test(m[2])) parent.append(link(m[1],m[2],true));
    else if ((m = part.match(/^@<(.+)>$/))) parent.append(element("span","@" + (mentionNames.get(m[1].toLowerCase()) || "user"),"mention"));
    else parent.append(part);
  }
}
function markdown(text) {
  const root = element("div",null,"md");
  const lines = String(text || "").replace(/\r\n/g,"\n").split("\n");
  let list = null, para = null;
  const end = () => { list = null; para = null; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if (line.startsWith("```")) {
      const code = [];
      while (++i < lines.length && !lines[i].startsWith("```")) code.push(lines[i]);
      root.append(element("pre",code.join("\n"),"code")); end();
    } else if (!line.trim()) end();
    else if ((m = line.match(/^(#{1,6})\s+(.*)/))) {
      const heading = element("h" + Math.min(6,m[1].length + 2));
      inlineMarkdown(heading,m[2]); root.append(heading); end();
    } else if ((m = line.match(/^\s*([-*+]|\d+\.)\s+(.*)/))) {
      const tag = /\d/.test(m[1]) ? "OL" : "UL";
      if (list?.tagName !== tag) { list = element(tag); root.append(list); }
      para = null;
      const item = element("li");
      inlineMarkdown(item,m[2].replace(/^\[([ xX])\]\s*/,(_,mark) => mark === " " ? "☐ " : "☑ "));
      list.append(item);
    } else if ((m = line.match(/^>\s?(.*)/))) {
      const quote = element("blockquote");
      inlineMarkdown(quote,m[1]); root.append(quote); end();
    } else {
      if (para) para.append(" "); else { para = element("p"); root.append(para); list = null; }
      inlineMarkdown(para,line);
    }
  }
  if (!root.children.length) root.append(element("p","No description provided.","muted"));
  return root;
}
// Textarea with a Write / Preview toggle.
function markdownField(form, title, initial = "") {
  const label = element("label",title);
  const input = element("textarea");
  input.value = initial;
  const toggle = element("button","Preview","small");
  toggle.type = "button";
  const preview = element("div",null,"mdpreview");
  preview.hidden = true;
  toggle.onclick = () => {
    const showing = preview.hidden;
    preview.replaceChildren(markdown(input.value));
    preview.hidden = !showing; input.hidden = showing;
    toggle.textContent = showing ? "Write" : "Preview";
  };
  label.append(input,mentionPicker(input),preview);
  form.append(label,toggle);
  return input;
}
// Typing "@name" offers directory matches; choosing one inserts Azure DevOps' mention syntax "@<id>".
function mentionPicker(input) {
  const list = element("div",null,"mentions");
  list.hidden = true;
  list.setAttribute("role","group");
  list.setAttribute("aria-label","Mention suggestions");
  const typed = () => input.value.slice(0,input.selectionStart).match(/(?:^|\s)@([^\s@<>]{2,})$/);
  let timer, token = 0;
  input.placeholder = "Markdown supported. Type @ and a name to mention someone.";
  input.addEventListener("input",() => {
    clearTimeout(timer);
    const query = typed()?.[1];
    if (!query) { list.hidden = true; return; }
    timer = setTimeout(async () => {
      const mine = ++token;
      const found = await api.identities(query).catch(() => []);
      if (mine !== token) return;
      list.replaceChildren(...found.slice(0,8).map(person => {
        const button = element("button","@" + person.displayName + (person.uniqueName ? " · " + person.uniqueName : ""),"small");
        button.type = "button";
        button.onclick = () => {
          const match = typed(), end = input.selectionStart;
          if (match) input.setRangeText(external ? "@" + person.uniqueName + " " : "@<" + person.id + "> ",end - match[1].length - 1,end,"end");
          mentionNames.set(String(person.id).toLowerCase(),person.displayName);
          list.hidden = true; input.focus();
        };
        return button;
      }));
      list.hidden = !found.length;
    },250);
  });
  input.addEventListener("keydown",event => {
    if (event.key === "Escape") list.hidden = true;
    if (event.key === "ArrowDown" && !list.hidden) { event.preventDefault(); list.querySelector("button")?.focus(); }
  });
  list.addEventListener("keydown",event => {
    const buttons = [...list.querySelectorAll("button")], index = buttons.indexOf(document.activeElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); buttons[(index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus(); }
    if (event.key === "Escape") { list.hidden = true; input.focus(); }
  });
  return list;
}
function field(form, title, kind, initial = "") {
  const label = element("label",title);
  const input = element(kind);
  input.value = initial;
  label.append(input); form.append(label);
  return input;
}
// Repository menu for any collection and repository the account can see. Choosing one opens `page` for it, with `keep` added to the URL.
// The list is drawn here instead of with a datalist, so loading, empty and failed states are visible in it.
function repositoryPicker(page, keep = () => ({})) {
  const panel = headerMenu("repoButton","repository",repoContext.p + " / " + repoContext.r,"Repository");
  const form = element("form",null,"repoform");
  form.id = "repoForm"; form.setAttribute("aria-label","Repository");
  const collections = element("select"); collections.id = "collectionPick"; collections.setAttribute("aria-label","Collection");
  const input = element("input"); input.id = "repoPick"; input.autofocus = true; input.autocomplete = "off"; input.spellcheck = false;
  input.setAttribute("aria-label","Find a repository"); input.setAttribute("aria-controls","repoList");
  input.placeholder = "Find project / repository";
  const list = element("div"); list.id = "repoList"; list.setAttribute("role","listbox"); list.setAttribute("aria-label","Repositories");
  const note = element("p",null,"meta"); note.setAttribute("role","status");
  form.append(collections,input);
  panel.append(element("h2","Repositories"),form,note,list);

  const label = r => r.project + " / " + r.name;
  const query = () => input.value.trim().toLowerCase();
  const matching = () => choices.filter(r => query().split(/\s+/).every(word => label(r).toLowerCase().includes(word)));
  let choices = [], state = "loading", problem = "";
  const go = r => { location.href = page + "?" + new URLSearchParams({c:collections.value,p:r.project,r:r.name,...keep()}); };
  function draw() {
    const found = matching();
    list.replaceChildren(...found.map(r => {
      const option = element("button",label(r),"option"); option.type = "button"; option.tabIndex = -1;
      const current = collections.value === repoContext.c && r.project === repoContext.p && r.name === repoContext.r;
      option.setAttribute("role","option"); option.setAttribute("aria-selected",String(current));
      option.onclick = () => go(r);
      return option;
    }));
    note.hidden = state === "ready" && !!found.length;
    if (state === "loading") note.replaceChildren(loader("Loading repositories…"));
    else note.textContent = state === "failed" ? "Could not list repositories: " + problem + " Type “project / repository” and press Enter to open one." :
      choices.length ? "No repository matches “" + input.value.trim() + "”." : "The server returned no repositories for this account in " + collections.value + ".";
  }
  async function load() {
    const name = collections.value;
    choices = []; state = "loading"; draw();
    try {
      const found = await api.repositories(name);
      if (name !== collections.value) return; // Another collection was chosen meanwhile.
      choices = found; state = "ready";
    } catch (error) {
      if (name !== collections.value) return;
      state = "failed"; problem = error.message;
    }
    draw();
  }
  collections.add(new Option(repoContext.c));
  load();
  api.collections().then(names => collections.append(...[...new Set(names)].filter(name => name !== repoContext.c).map(name => new Option(name)))).catch(() => {});

  input.oninput = draw;
  panel.addEventListener("keydown",event => {
    if (event.target !== input && !list.contains(event.target)) return;
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const options = [...list.children], index = options.indexOf(document.activeElement), down = event.key === "ArrowDown";
    (index < 0 ? options.at(down ? 0 : -1) : options[index + (down ? 1 : -1)] || input)?.focus();
  });
  collections.onchange = () => { input.value = ""; load(); input.focus(); };
  form.onsubmit = event => {
    event.preventDefault();
    const found = matching(), exact = choices.find(r => label(r).toLowerCase() === query());
    if (query() && (exact || found.length === 1)) return go(exact || found[0]);
    // A repository missing from the list can still be opened by its full name.
    if (external || state === "failed") {
      const parts = input.value.split("/").map(v => v.trim()), name = parts.pop(), project = parts.join("/");
      if (external ? validRepo(project,name,provider) : project && name) return go({project,name});
    }
    input.focus();
  };
}
// Browsers filter datalist options by the field's value, so a prefilled field offers only its current branch.
// Show the value as a placeholder while focused, and put it back if nothing else was entered.
function offerAllOptions(input) {
  const placeholder = input.placeholder;
  let previous = "";
  input.addEventListener("focus",() => { previous = input.value; input.placeholder = previous || placeholder; input.value = ""; });
  input.addEventListener("blur",() => { if (!input.value) input.value = previous; input.placeholder = placeholder; });
}
function choice(form, title, entries, initial) {
  const select = field(form,title,"select");
  for (const [value,text] of entries) select.add(new Option(text,value));
  if (initial != null) select.value = initial;
  return select;
}
