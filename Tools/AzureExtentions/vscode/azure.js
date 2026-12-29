"use strict";
const https = require("node:https");

const methods = ["GET","POST","PUT","PATCH","DELETE"];
const failure = (status, message) => Object.assign(Error(message),{status});
const parse = value => URL.canParse(String(value)) ? new URL(value) : null; // URL.parse needs a newer Node.js than VS Code 1.96 has.

function serverUrl(value) {
  const url = parse(value);
  if (url?.protocol !== "https:" || url.username || url.password || url.search || url.hash)
    throw failure(400,"Enter an HTTPS server URL. Access tokens are not sent over HTTP.");
  return url.origin + url.pathname.replace(/\/+$/,"");
}
// node:https follows no redirects, and VS Code adds the user's proxy and the system's certificates to it.
function send(url, {method, headers, body}) {
  return new Promise((resolve, reject) => {
    const request = https.request(url,{method,headers,signal:AbortSignal.timeout(30000)},async response => {
      try {
        const chunks = [];
        for await (const chunk of response) chunks.push(chunk);
        resolve({status:response.statusCode,type:response.headers["content-type"] || "application/octet-stream",body:Buffer.concat(chunks)});
      } catch (error) { reject(error); }
    });
    request.on("error",reject);
    request.end(body);
  });
}
// Answers the page's requests. A token only goes to the HTTPS server it was saved for, and never back to the page.
function azureClient(tokens, transport = send) {
  // Walks up the path: /tfs/Collection/_apis, /tfs/Collection, /tfs, then the origin itself.
  async function tokenFor(url) {
    for (let base = url.pathname.replace(/\/+$/,"");; base = base.slice(0,base.lastIndexOf("/"))) {
      const token = await tokens.get(url.origin + base);
      if (token || !base) return token;
    }
  }
  return {
    async connect({server, token}) {
      const url = serverUrl(server), value = String(token || "").trim();
      if (value) await tokens.set(url,value);
      else if (!await tokens.get(url)) throw failure(400,"Enter an Azure DevOps personal access token.");
    },
    async forget({server}) { await tokens.set(serverUrl(server),null); },
    async request({url:address, method = "GET", accept, contentType, body}) {
      const url = parse(address);
      if (url?.protocol !== "https:" || url.username || url.password) throw failure(400,"Only HTTPS Azure DevOps servers are supported.");
      if (!methods.includes(method)) throw failure(400,"Unsupported method.");
      const token = await tokenFor(url);
      if (!token) throw failure(401,"Open Settings and enter an access token for this Azure DevOps server.");
      const headers = {Accept:accept || "*/*",Authorization:"Basic " + Buffer.from(":" + token).toString("base64")};
      if (contentType) headers["Content-Type"] = contentType;
      if (body != null) headers["Content-Length"] = Buffer.byteLength(body);
      let reply;
      try { reply = await transport(url,{method,headers,body}); }
      catch (error) {
        throw ["AbortError","TimeoutError"].includes(error.name) ? failure(504,"Azure DevOps did not respond within 30 seconds.")
          : failure(502,"Could not reach Azure DevOps: " + (error.message || error.code));
      }
      // Azure answers a bad token with 401, a sign-in page (203) or a redirect to one.
      if (reply.status === 401 || reply.status === 203 || (reply.status >= 300 && reply.status < 400))
        throw failure(401,"Azure DevOps did not accept the access token. Check that it has not expired, then save it again in Settings.");
      return reply;
    }
  };
}
module.exports = {azureClient};
