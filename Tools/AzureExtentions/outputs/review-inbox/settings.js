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
$("serverUrl").value = settings.server || "";
$("defaultCollection").value = settings.c || "DefaultCollection";
$("defaultProject").value = settings.p || "";
$("defaultRepository").value = settings.r || "";
$("serverForm").onsubmit = async event => {
  event.preventDefault();
  try {
    const url = new URL($("serverUrl").value.trim());
    if (!["https:","http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw Error("Use an HTTP or HTTPS URL without credentials, query, or fragment.");
    }
    // Ask for access to this host only. Must run before any other await so the click still counts as a user gesture.
    if (live && !await chrome.permissions.request({origins:[url.origin + "/*"]})) throw Error("Access to " + url.origin + " was not granted.");
    const next = {server:url.href.replace(/\/+$/,""),c:$("defaultCollection").value.trim(),p:$("defaultProject").value.trim(),r:$("defaultRepository").value.trim()};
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
  const data = {app:"Azure Review Desk",version:1,connection:JSON.parse(localStorage.getItem(settingsKey) || "{}"),ticketRules:loadTicketRules(),descriptionFields:loadDescriptionFields()};
  const a = link("",URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"})));
  a.download = "azure-review-desk-settings.json";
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
    if (data?.app !== "Azure Review Desk") throw Error("This is not an Azure Review Desk settings file.");
    const {connection = {},ticketRules = [],descriptionFields = []} = data;
    if (typeof connection !== "object" || !Array.isArray(ticketRules) || !Array.isArray(descriptionFields)) throw Error("The settings file is damaged.");
    // Fill the forms and submit them, so imports go through the same checks as typing the values in.
    $("ticketRows").replaceChildren();
    ticketRules.forEach(rule => addTicketRow({prefix:String(rule?.prefix ?? ""),base:String(rule?.base ?? "")}));
    $("descriptionFields").value = descriptionFields.map(String).join("\n");
    for (const [id,key] of [["serverUrl","server"],["defaultCollection","c"],["defaultProject","p"],["defaultRepository","r"]]) if (connection[key]) $(id).value = String(connection[key]);
    $("ticketForm").requestSubmit(); $("fieldsForm").requestSubmit();
    if (connection.server) $("serverForm").requestSubmit();
    say("backupStatus","Imported. Check the message in each tab" + (live && connection.server ? "; if the connection asks for access, click Save connection." : "."));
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
