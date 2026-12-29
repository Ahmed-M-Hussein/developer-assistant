"use strict";
// Runs before the page scripts inside the IDE. Requests go to the plugin, which adds the token; the page never reads it back.
(() => {
  const pageFetch = fetch.bind(globalThis);
  // The data travels in a header: some IDE versions (2024.3 and 2025 builds) hand the plugin an empty request body.
  const post = (path, data, signal) => pageFetch(path,{method:"POST",headers:{"X-Review-Desk":encodeURIComponent(JSON.stringify(data))},signal});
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
})();
