import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const { azureClient } = require("../../vscode/azure.js");
const { findLocalFile } = require("../../vscode/files.js");
const { startServer } = require("../../vscode/server.js");

function client(reply = {status:200,type:"application/json",body:Buffer.from("{}")}) {
  const saved = new Map(), sent = [];
  const azure = azureClient({get:async server => saved.get(server),set:async (server,token) => { token ? saved.set(server,token) : saved.delete(server); }},
    async (url,options) => { sent.push([url.href,options.headers.Authorization]); if (reply instanceof Error) throw reply; return reply; });
  return {azure,saved,sent};
}
test("the token goes only to the server it was saved for",async () => {
  const {azure,sent} = client();
  await azure.connect({server:"https://Azure.example/tfs/",token:" secret "});
  await azure.request({url:"https://azure.example/tfs/Main/_apis/x?a=1"});
  assert.deepEqual(sent,[["https://azure.example/tfs/Main/_apis/x?a=1","Basic " + btoa(":secret")]]);
  for (const url of ["https://azure.example/other","https://azure.example/tfsx/a","https://azure.example/tfs/../other","https://azure.example/tfs/%2e%2e/other","https://azure.example:444/tfs/a","https://evil.example/tfs/a"])
    await assert.rejects(azure.request({url}),{status:401});
  for (const url of ["http://azure.example/tfs/a","https://u:p@azure.example/tfs/a","file:///etc/hosts",undefined]) await assert.rejects(azure.request({url}),{status:400});
  await assert.rejects(azure.request({url:"https://azure.example/tfs/a",method:"TRACE"}),{status:400});
  assert.equal(sent.length,1);
  await azure.forget({server:"https://azure.example/tfs"});
  await assert.rejects(azure.request({url:"https://azure.example/tfs/a"}),{status:401});
});
test("connecting needs HTTPS and a token",async () => {
  const {azure,saved} = client();
  await assert.rejects(azure.connect({server:"http://azure.example",token:"x"}),/HTTPS/);
  await assert.rejects(azure.connect({server:"https://azure.example",token:""}),/access token/);
  await azure.connect({server:"https://azure.example",token:"x"});
  await azure.connect({server:"https://azure.example",token:""});
  assert.equal(saved.get("https://azure.example"),"x");
});
test("sign-in pages and network failures are explained",async () => {
  for (const [reply,status] of [[{status:203},401],[{status:302},401],[{status:401},401],[Error("refused"),502],[Object.assign(Error(),{name:"AbortError"}),504]]) {
    const {azure} = client(reply);
    await azure.connect({server:"https://azure.example",token:"x"});
    await assert.rejects(azure.request({url:"https://azure.example/a"}),{status});
  }
});
test("the page server answers only its own page",async t => {
  const pages = mkdtempSync(join(tmpdir(),"review-desk-pages-"));
  t.after(() => rmSync(pages,{recursive:true}));
  writeFileSync(join(pages,"index.html"),"hello");
  const server = await startServer(pages,{echo:async data => data,fail:async () => { throw Object.assign(Error("no"),{status:418}); }});
  t.after(() => server.close());
  const post = (path,body) => fetch(server.url + path,{method:"POST",body});
  assert.equal(await (await fetch(server.url + "index.html?a=1")).text(),"hello");
  assert.deepEqual(await (await post("_echo",'{"text":"ملف"}')).json(),{text:"ملف"});
  assert.equal((await post("_fail","{}")).status,418);
  assert.equal((await post("_echo","{")).status,400);
  assert.equal((await fetch(server.origin + "/index.html")).status,404);
  for (const path of ["_constructor","echo","_missing"]) assert.equal((await post(path,"{}")).status,404,path);
  for (const path of ["..%2fazure.js","package.json","_echo"]) assert.equal((await fetch(server.url + path)).status,404,path);
  // A website that points its own name at this computer sends that name as the host.
  const status = await new Promise((resolve,reject) => httpRequest(server.url + "index.html",{headers:{Host:"evil.example"}},r => { r.resume(); resolve(r.statusCode); }).on("error",reject).end());
  assert.equal(status,404);
});
// Stands in for a VS Code file URI and workspace.fs.
const uri = path => ({path,with:next => uri(next.path),toString:() => path});
const fs = {stat:async u => ({type:statSync(u.path).isDirectory() ? 2 : 1}),readFile:async u => readFileSync(u.path)};
test("Open in IDE finds the local copy",async t => {
  const root = mkdtempSync(join(tmpdir(),"review-desk-clone-"));
  t.after(() => rmSync(root,{recursive:true}));
  const write = (path,text = "") => { mkdirSync(dirname(join(root,path)),{recursive:true}); writeFileSync(join(root,path),text); };
  write("app/.git/config",'[remote "origin"]\n\turl = https://azure.example/tfs/Main/Team/_git/Mobile%20App\n');
  write("app/src/a.js"); write("app/src/ملف+ 100%.js"); write("secret.txt");
  write("app/.git/worktrees/tree/commondir","../..\n");
  write("tree/.git","gitdir: " + join(root,"app/.git/worktrees/tree") + "\n"); write("tree/src/only.js");
  const find = (folder,repository,...paths) => findLocalFile([uri(join(root,folder))],repository,paths,fs).then(file => file.path.slice(root.length));
  assert.equal(await find("app/src","mobile app","/src/a.js"),"/app/src/a.js");
  assert.equal(await find("app","Mobile App","/src/new.js","/src/a.js"),"/app/src/a.js");
  assert.equal(await find("app","Mobile App","/src/ملف+ 100%.js"),"/app/src/ملف+ 100%.js");
  assert.equal(await find("tree","Mobile App","/src/only.js"),"/tree/src/only.js");
  await assert.rejects(find("app","Other","/src/a.js"),/not a clone of Other/);
  await assert.rejects(find("app","Mobile App","/src/gone.js"),/not in your local copy/);
  await assert.rejects(find("app","Mobile App","/../secret.txt"),/Invalid file path/);
  await assert.rejects(findLocalFile([],"x",["/a"],fs),/not a clone/);
});
