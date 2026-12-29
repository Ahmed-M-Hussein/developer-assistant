"use strict";
// Runs before the page scripts inside VS Code. Requests go to the extension, which adds the token; the page never reads it back.
(() => {
  const pageFetch = fetch.bind(globalThis);
  const post = (command, data, signal) => pageFetch("_" + command,{method:"POST",body:JSON.stringify(data),signal});
  // Waits for the answer, for browser features that return a value directly.
  const ask = (command, data = {}) => {
    const request = new XMLHttpRequest();
    request.open("POST","_" + command,false);
    request.send(JSON.stringify(data));
    const answer = JSON.parse(request.responseText);
    if (request.status !== 200) throw Error(answer.message);
    return answer;
  };
  const command = async (name, data) => {
    const response = await post(name,data), answer = await response.json();
    if (!response.ok) throw Error(answer.message);
    return answer;
  };
  const browse = url => { command("browse",{url:String(url)}).catch(() => {}); };
  globalThis.fetch = (url, {method = "GET",headers = {},body,signal} = {}) =>
    post("request",{url:new URL(url).href,method,accept:headers.Accept,contentType:headers["Content-Type"],body},signal);
  globalThis.reviewDeskIde = {
    connect:(server, token) => command("connect",{server,token}),
    forget:server => command("forget",{server}),
    open:file => command("open",file),
    save:file => command("save",file),
    browse
  };

  // The extension keeps the saved settings, because this page's address changes every session.
  localStorage.clear();
  for (const [key,value] of Object.entries(ask("state"))) localStorage.setItem(key,value);
  const {setItem,removeItem} = Storage.prototype;
  Storage.prototype.setItem = function (key, value) {
    setItem.call(this,key,value);
    if (this === localStorage) ask("store",{key:String(key),value:String(value)});
  };
  Storage.prototype.removeItem = function (key) {
    removeItem.call(this,key);
    if (this === localStorage) ask("store",{key:String(key),value:null});
  };

  // VS Code blocks dialogs and new windows in its web pages.
  globalThis.confirm = text => ask("confirm",{text});
  globalThis.prompt = text => ask("prompt",{text});
  const go = url => { if (url.origin === location.origin) location.href = url.href; else browse(url); };
  globalThis.open = url => { go(new URL(url,location.href)); return null; };
  const follow = event => {
    const link = event.target.closest?.("a[href]");
    if (!link || event.defaultPrevented || event.button > 1) return;
    const url = new URL(link.href);
    if (!["http:","https:","mailto:"].includes(url.protocol)) return;
    if (url.origin === location.origin && !link.target && !event.button && !event.metaKey && !event.ctrlKey && !event.shiftKey) return;
    event.preventDefault();
    go(url);
  };
  addEventListener("click",follow);
  addEventListener("auxclick",follow);

  // VS Code does not let its web pages read the clipboard, so the extension does it.
  navigator.clipboard.writeText = text => command("copy",{text});
  // On a Mac, VS Code's Edit menu takes these shortcuts and does not pass them on to a page inside a web view.
  if (navigator.platform.startsWith("Mac")) addEventListener("keydown",event => {
    if (!event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key.toLowerCase();
    const edit = key === "z" ? (event.shiftKey ? "redo" : "undo") : !event.shiftKey && {c:"copy",x:"cut",a:"selectAll",v:"paste"}[key];
    if (!edit) return;
    event.preventDefault();
    if (edit === "paste") document.execCommand("insertText",false,ask("paste"));
    else document.execCommand(edit);
  });
})();
