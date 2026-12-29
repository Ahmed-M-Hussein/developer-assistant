"use strict";
// Runs before the page scripts inside the IDE. Requests go to the plugin, which adds the token; the page never reads it back.
(() => {
  const pageFetch = fetch.bind(globalThis);
  // The data travels in a header: some IDE versions (2024.3 and 2025 builds) hand the plugin an empty request body.
  const headers = data => ({"X-Review-Desk":encodeURIComponent(JSON.stringify(data))});
  const post = (path, data, signal) => pageFetch(path,{method:"POST",headers:headers(data),signal});
  globalThis.fetch = (url, {method = "GET",headers = {},body,signal} = {}) =>
    post("/_request",{url:new URL(url).href,method,accept:headers.Accept,contentType:headers["Content-Type"],body},signal);
  const command = async (path, body) => {
    const response = await post(path,body), {message} = await response.json();
    if (!response.ok) throw Error(message);
    return message;
  };
  globalThis.reviewDeskIde = {
    connect:(server, token) => command("/_connect",{server,token}),
    forget:server => command("/_forget",{server}),
    open:file => command("/_open",file),
    save:file => command("/_save",file) // An empty answer means the dialog was canceled.
  };

  // The IDE keeps the saved settings, because its embedded browser can lose localStorage when the IDE closes.
  const ask = (path, data) => { // Waits for the answer, so the settings are there before the page reads them.
    const request = new XMLHttpRequest();
    request.open("POST",path,false);
    request.setRequestHeader("X-Review-Desk",headers(data)["X-Review-Desk"]);
    request.send();
    if (request.status !== 200) throw Error("The IDE could not save the settings.");
    return JSON.parse(request.responseText);
  };
  const {setItem,removeItem} = Storage.prototype;
  const store = (key, value) => ask("/_store",{key:String(key),value});
  const saved = Object.entries(ask("/_state",{}));
  if (saved.length) {
    localStorage.clear();
    for (const [key,value] of saved) localStorage.setItem(key,value);
  } else for (const [key,value] of Object.entries(localStorage)) store(key,value); // Settings from version 2.4.1 or older.
  Storage.prototype.setItem = function (key, value) {
    setItem.call(this,key,value);
    if (this === localStorage) store(key,String(value));
  };
  Storage.prototype.removeItem = function (key) {
    removeItem.call(this,key);
    if (this === localStorage) store(key,null);
  };
})();
