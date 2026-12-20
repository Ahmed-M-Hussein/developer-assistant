"use strict";
// Header links keep the current repository; after saving a connection they point at the new default.
function navLinks(query) {
  for (const [id,page] of [["backInbox","index.html"],["branchesLink","branches.html"],["releasesLink","release.html"]]) {
    $(id).href = query ? page + "?" + query : repoLink(page);
  }
}
navLinks();
// Status line under each section: green for saved, red for problems.
function say(id, text, error = false) {
  const status = $(id);
  status.textContent = text;
  status.classList.toggle("error",error);
}
const selectProvider = $("provider");
selectProvider.value = settings.provider || "azure";
function connectionFields() {
  const kind = selectProvider.value, azure = kind === "azure", cloud = kind === "bitbucket";
  const saved = kind === (settings.provider || "azure") ? settings : {};
  $("serverUrl").value = saved.server || ({github:"https://github.com",gitlab:"https://gitlab.com",bitbucket:"https://bitbucket.org"})[kind] || "";
  $("serverUrl").readOnly = cloud;
  $("defaultCollection").parentElement.hidden = !azure;
  $("defaultCollection").value = azure ? saved.c || "DefaultCollection" : providerNames[kind];
  $("ownerLabel").textContent = ({azure:"Default project",github:"Owner or organization",gitlab:"Namespace (including subgroups)",bitbucket:"Workspace",datacenter:"Project key"})[kind];
  $("defaultProject").value = saved.p || "";
  $("defaultRepository").value = saved.r || "";
  $("accountLabel").textContent = cloud ? "Atlassian account email" : "Bitbucket username";
  $("account").parentElement.hidden = !cloud && kind !== "datacenter";
  $("account").required = cloud || kind === "datacenter";
  $("account").value = saved.account || "";
  $("token").parentElement.hidden = azure;
  $("token").required = !azure;
  $("token").value = "";
  $("authHint").textContent = azure ? "Sign in to Azure DevOps in this browser." :
    cloud ? "Use a scoped Bitbucket API token and your Atlassian email." :
    "Enter a personal access token for this HTTPS server. Grant only the repository access you need.";
}
connectionFields();
selectProvider.onchange = connectionFields;
$("serverUrl").oninput = () => { $("token").value = ""; };
$("serverForm").onsubmit = async event => {
  event.preventDefault();
  try {
    const kind = selectProvider.value, url = new URL($("serverUrl").value.trim());
    if ((url.protocol !== "https:" && !(kind === "azure" && url.protocol === "http:")) || url.username || url.password || url.search || url.hash)
      throw Error("Enter an HTTPS server URL without credentials, query, or fragment.");
    const next = {...(kind !== "azure" && {provider:kind}),server:url.href.replace(/\/+$/,""),c:$("defaultCollection").value.trim(),p:$("defaultProject").value.trim(),r:$("defaultRepository").value.trim()};
    if (kind === "bitbucket" && next.server !== "https://bitbucket.org") throw Error("Use bitbucket.org for Bitbucket Cloud.");
    if (kind !== "azure" && (!validRepo(next.p,next.r,kind) || !$("token").value.trim())) throw Error("Check the namespace, repository and access token.");
    const origin = new URL(apiBase(kind,next.server)).origin;
    if (live && !await (globalThis.browser || chrome).permissions.request({origins:[origin+"/*"]})) throw Error("Access to " + origin + " was not granted.");
    if (live) {
      if (kind === "azure") await (globalThis.browser || chrome).storage.session.remove("reviewAuth");
      else {
        if ($("account").required) next.account = $("account").value.trim();
        await (globalThis.browser || chrome).storage.session.set({reviewAuth:{kind,server:next.server,token:$("token").value.trim(),account:next.account || ""}});
      }
    }
    $("token").value = "";
    localStorage.setItem(settingsKey,JSON.stringify(next));
    localStorage.setItem("reviewDesk.repo",JSON.stringify({c:next.c,p:next.p,r:next.r}));
    navLinks(new URLSearchParams({c:next.c,p:next.p,r:next.r}));
    say("serverStatus","Saved. Open Pull requests to start.");
  } catch (error) {
    say("serverStatus",error.message,true);
  }
};
function addTicketRow(rule = {prefix:"",base:""}) {
  const row = element("div",null,"ticketRuleRow");
  const prefix = element("input"), base = element("input");
  prefix.value = rule.prefix; base.value = rule.base;
  prefix.required = base.required = true;
  prefix.placeholder = "AD"; base.placeholder = "https://tracker.example/browse/";
  prefix.setAttribute("aria-label","Prefix"); base.setAttribute("aria-label","Tracker base URL");
  prefix.autocapitalize = "characters"; prefix.spellcheck = false;
  base.type = "url";
  // Live example of the link this rule makes.
  const preview = element("small",null,"ticketPreview");
  const update = () => {
    const key = (prefix.value.trim().toUpperCase().replace(/-$/,"") || "KEY") + "-123";
    preview.textContent = base.value.trim() ? key + " → " + base.value.trim() + key : "";
  };
  prefix.oninput = base.oninput = update;
  update();
  const remove = element("button","×","ghost removerow");
  remove.type = "button";
  remove.title = "Remove pattern";
  remove.setAttribute("aria-label","Remove pattern");
  remove.onclick = () => { row.remove(); $("addPattern").focus(); };
  row.append(prefix,base,remove,preview);
  $("ticketRows").append(row);
  return prefix;
}
loadTicketRules().forEach(addTicketRow);
$("addPattern").onclick = () => addTicketRow().focus();
$("ticketForm").onsubmit = event => {
  event.preventDefault();
  try {
    const rules = [...$("ticketRows").children].map(row => {
      const [prefix,base] = row.querySelectorAll("input");
      return ticketRule(prefix.value,base.value);
    });
    if (new Set(rules.map(rule => rule.prefix)).size !== rules.length) throw Error("Each prefix can only appear once.");
    localStorage.setItem(ticketRulesKey,JSON.stringify(rules));
    say("ticketStatus","Saved. Refresh open PR or release pages to apply your changes.");
  } catch (error) {
    say("ticketStatus",error.message,true);
  }
};
$("descriptionFields").value = loadDescriptionFields().join("\n");
$("fieldsForm").onsubmit = event => {
  event.preventDefault();
  const names = [...new Set($("descriptionFields").value.split("\n").map(name => name.trim()).filter(Boolean))];
  localStorage.setItem(descriptionFieldsKey,JSON.stringify(names));
  say("fieldsStatus","Saved. Refresh open pages to apply your changes.");
};
// Export and import: the three saved sections above, as one JSON file.
$("exportSettings").onclick = () => {
  const data = {app:"Review Desk",version:1,connection:JSON.parse(localStorage.getItem(settingsKey) || "{}"),ticketRules:loadTicketRules(),descriptionFields:loadDescriptionFields()};
  const a = link("",URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"})));
  a.download = "review-desk-settings.json";
  a.click();
  URL.revokeObjectURL(a.href);
  say("backupStatus","Exported.");
};
$("importSettings").onclick = () => $("importFile").click();
$("importFile").onchange = async () => {
  const file = $("importFile").files[0];
  $("importFile").value = "";
  if (!file) return;
  try {
    let data;
    try { data = JSON.parse(await file.text()); } catch { throw Error("This file is not valid JSON."); }
    if (!["Review Desk","Azure Review Desk"].includes(data?.app)) throw Error("This is not a Review Desk settings file.");
    const {connection = {},ticketRules = [],descriptionFields = []} = data;
    if (typeof connection !== "object" || !Array.isArray(ticketRules) || !Array.isArray(descriptionFields)) throw Error("The settings file is damaged.");
    // Fill the forms and submit them, so imports go through the same checks as typing the values in.
    $("ticketRows").replaceChildren();
    ticketRules.forEach(rule => addTicketRow({prefix:String(rule?.prefix ?? ""),base:String(rule?.base ?? "")}));
    $("descriptionFields").value = descriptionFields.map(String).join("\n");
    selectProvider.value = connection.provider || "azure";
    if (!selectProvider.value) throw Error("Unknown provider.");
    connectionFields();
    for (const [id,key] of [["serverUrl","server"],["defaultCollection","c"],["defaultProject","p"],["defaultRepository","r"]]) if (connection[key]) $(id).value = String(connection[key]);
    $("ticketForm").requestSubmit(); $("fieldsForm").requestSubmit();
    if (connection.server && selectProvider.value === "azure") $("serverForm").requestSubmit();
    say("backupStatus","Imported. Check the message in each tab" + (live && connection.server ? "; verify the host, enter your token if needed and save the connection." : "."));
  } catch (error) {
    say("backupStatus",error.message,true);
  }
};
// Tabs: the side menu shows one section at a time; the address hash (#tickets) keeps the choice on reload.
function showTab() {
  const links = [...document.querySelectorAll(".settingsnav a")];
  const current = links.find(a => a.hash === location.hash) || links[0];
  for (const a of links) {
    const on = a === current;
    $(a.hash.slice(1)).hidden = !on;
    if (on) a.setAttribute("aria-current","page"); else a.removeAttribute("aria-current");
  }
  scrollTo(0,0);
}
addEventListener("hashchange",showTab);
showTab();
