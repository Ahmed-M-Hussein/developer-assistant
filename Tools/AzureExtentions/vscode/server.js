"use strict";
const { randomBytes } = require("node:crypto");
const { readFile } = require("node:fs/promises");
const { createServer } = require("node:http");
const { join } = require("node:path");

const types = {html:"text/html; charset=utf-8",js:"text/javascript; charset=utf-8",css:"text/css; charset=utf-8"};
const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; base-uri 'none'; form-action 'self'";

// Serves the pages to the webview, which cannot navigate between files by itself. Only this computer can connect, and
// only a page that knows the random folder name gets an answer, so other programs and websites cannot use the token.
async function startServer(pages, commands) {
  const root = "/" + randomBytes(32).toString("hex") + "/";
  let host;
  const server = createServer(async (request, response) => {
    const reply = (status, type, body) => {
      response.writeHead(status,{"Content-Type":type,"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Content-Security-Policy":csp});
      response.end(body);
    };
    const json = (status, value) => reply(status,"application/json",JSON.stringify(value ?? null));
    try {
      const path = request.url.split("?")[0];
      if (request.headers.host !== host || !path.startsWith(root)) return json(404,{message:"Not found."});
      const name = path.slice(root.length);
      if (request.method === "GET") {
        const type = /^[a-z]+\.(html|js|css)$/.exec(name)?.[1];
        const content = type && await readFile(join(pages,name)).catch(() => null);
        return content ? reply(200,types[type],content) : json(404,{message:"Not found."});
      }
      const command = name.startsWith("_") && Object.hasOwn(commands,name.slice(1)) && commands[name.slice(1)];
      if (request.method !== "POST" || !command) return json(404,{message:"Not found."});
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const result = await command(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      if (result?.body instanceof Uint8Array) reply(result.status,result.type,result.body); else json(200,result);
    } catch (error) { json(error.status || 400,{message:error.message}); }
  });
  await new Promise((resolve, reject) => server.once("error",reject).listen(0,"127.0.0.1",resolve));
  host = "127.0.0.1:" + server.address().port;
  return {origin:"http://" + host,url:"http://" + host + root,close:() => { server.close(); server.closeAllConnections(); }};
}
module.exports = {startServer};
