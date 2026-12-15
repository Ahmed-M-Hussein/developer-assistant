"use strict";
$("backInbox").href = repoLink("index.html");
$("serverUrl").value = settings.server || "";
$("defaultCollection").value = settings.c || "DefaultCollection";
$("defaultProject").value = settings.p || "";
$("defaultRepository").value = settings.r || "";
$("serverForm").onsubmit = async event => {
  event.preventDefault();
  const status = $("serverStatus");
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
    $("backInbox").href = "index.html?" + new URLSearchParams({c:next.c,p:next.p,r:next.r});
    status.textContent = "Saved. Open Pull requests to start.";
  } catch (error) {
    status.textContent = error.message;
  }
};
function addTicketRow(rule = {prefix:"",base:""}) {
  const row = element("div",null,"ticketRuleRow");
  const prefix = field(row,"Prefix","input",rule.prefix);
  const base = field(row,"Base URL","input",rule.base);
  prefix.required = base.required = true;
  base.type = "url";
  const remove = element("button","Remove");
  remove.type = "button";
  remove.onclick = () => { row.remove(); $("addPattern").focus(); };
  row.append(remove);
  $("ticketRows").append(row);
  return prefix;
}
loadTicketRules().forEach(addTicketRow);
$("addPattern").onclick = () => addTicketRow().focus();
$("ticketForm").onsubmit = event => {
  event.preventDefault();
  const status = $("ticketStatus");
  try {
    const rules = [...$("ticketRows").children].map(row => {
      const [prefix,base] = row.querySelectorAll("input");
      return ticketRule(prefix.value,base.value);
    });
    if (new Set(rules.map(rule => rule.prefix)).size !== rules.length) throw Error("Each prefix can only appear once.");
    localStorage.setItem(ticketRulesKey,JSON.stringify(rules));
    status.textContent = "Saved. Refresh open PR or release pages to apply your changes.";
  } catch (error) {
    status.textContent = error.message;
  }
};
