// Run the ZIP against synthetic Azure responses, with external requests blocked.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";

const output = fileURLToPath(new URL("../../outputs/",import.meta.url));
const {version} = JSON.parse(readFileSync(join(output,"review-inbox","manifest.json")));
const archive = join(output,"private-distribution","Review-Desk-" + version + ".zip");
assert.equal(createHash("sha256").update(readFileSync(archive)).digest("hex"),readFileSync(archive+".sha256","utf8").split(" ")[0]);
const windows = process.platform === "win32";
const entries = execFileSync(windows ? "tar.exe" : "unzip",windows ? ["-tf",archive] : ["-Z1",archive],{encoding:"utf8"}).trim().split(/\r?\n/);
assert.deepEqual(entries,["app.js","branches.html","icon-128.png","icon-16.png","icon-32.png","icon-48.png","index.html","manifest.json","open.js","pr.html","release.html","settings.html","style.css","theme.js"]);
using temp = mkdtempDisposableSync(join(tmpdir(),"review-package-"));
const extension = join(temp.path,"extension");
if (windows) {
  mkdirSync(extension);
  execFileSync("tar.exe",["-xf",archive,"-C",extension]);
} else execFileSync("unzip",["-q",archive,"-d",extension]);
const chrome = spawn(process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",[
  "--headless=new","--user-data-dir="+join(temp.path,"profile"),"--no-first-run","--disable-sync",
  "--disable-background-networking","--host-resolver-rules=MAP * ~NOTFOUND",
  "--remote-debugging-pipe","--enable-unsafe-extension-debugging","about:blank"
],{stdio:["ignore","ignore","ignore","pipe","pipe"]});
let seq=0, buffer="", sessionId;
const requests = new Map(), errors=[];
chrome.stdio[4].setEncoding("utf8");
chrome.stdio[4].on("data",chunk=>{
  buffer+=chunk;
  while(buffer.includes("\0")){
    const end=buffer.indexOf("\0"), msg=JSON.parse(buffer.slice(0,end));
    buffer=buffer.slice(end+1);
    if(msg.method==="Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails.exception?.description);
    requests.get(msg.id)?.(msg);
    requests.delete(msg.id);
  }
});
function send(method,params={}) {
  return new Promise((resolve,reject)=>{
    const id=++seq;
    requests.set(id,m=>m.error ? reject(Error(method+" "+m.error.message)) : resolve(m.result));
    chrome.stdio[3].write(JSON.stringify({id,method,params,sessionId})+"\0");
  });
}
async function run(expression) {
  const response=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
  if(response.exceptionDetails) throw Error(response.exceptionDetails.exception.description);
  return response.result.value;
}
function fixtures() {
  const user={id:"sample",displayName:"Reviewer",providerDisplayName:"Reviewer"};
  const pr={pullRequestId:42,title:"Sample PR OPS-42 and DF-7",status:"active",createdBy:user,creationDate:"2026-01-01",
    sourceRefName:"refs/heads/feature/demo",targetRefName:"refs/heads/main",repository:{project:{id:"project"}},
    lastMergeSourceCommit:{commitId:"abc"},labels:[{name:"demo"}],reviewers:[{...user,vote:0}]};
  const tip = "a".repeat(40);
  const branches = new Set(JSON.parse(window.sessionStorage?.getItem("fixture.branches") || '["main","feature/demo"]'));
  if(window.chrome?.permissions) chrome.permissions.request=async()=>true;
  window.fetch=async (url,options={})=>{
    const {pathname:p,searchParams:q}=new URL(url);
    const kind = JSON.parse(localStorage.getItem("reviewDesk.settings") || "{}").provider;
    if (kind) {
      if (options.method !== "GET" || !options.headers || options.credentials !== "omit") throw Error("Invalid provider request");
      const gh=kind==="github", gl=kind==="gitlab", bb=kind==="bitbucket";
      const item={title:"Review "+kind,created_at:"2026-01-01",...(gh?
        {number:7,state:"open",head:{ref:"topic",sha:tip},base:{ref:"main",sha:tip},user:{login:"reviewer"}}:gl?
        {iid:7,state:"opened",source_branch:"topic",target_branch:"main",sha:tip,author:{id:1,name:"Reviewer"}}:bb?
        {id:7,state:"OPEN",source:{branch:{name:"topic"},commit:{hash:tip}},destination:{branch:{name:"main"}},author:{uuid:"reviewer"}}:
        {id:7,state:"OPEN",fromRef:{displayId:"topic",latestCommit:tip},toRef:{displayId:"main"},author:{user:{name:"reviewer"}}})};
      const path = gh?"/pulls":gl?"/merge_requests":bb?"/pullrequests":"/pull-requests";
      if(p.endsWith(path+"/7")) return Response.json(item);
      if(p.endsWith("/approvals")) return Response.json({approved_by:[]});
      if(p.includes("/compare/")) return Response.json({commits:[],files:[],merge_base_commit:{sha:tip}});
      if(p.endsWith("/check-runs")) return Response.json({check_runs:[]});
      if(p.includes("/merge-base/")) return Response.json({hash:tip});
      const change = gh ? {filename:"review.js",status:"modified"} : gl ? {old_path:"review.js",new_path:"review.js"} :
        bb ? {status:"modified",old:{path:"review.js"},new:{path:"review.js"}} : {type:"MODIFY",path:{toString:"review.js"}};
      const values=p.endsWith(path)?[item]:/\/(files|diffs|changes)$|\/diffstat\//.test(p)?[change]:[];
      return Response.json(gh||gl?values:{values,isLastPage:true});
    }
    if(options.method==="PUT" && p.endsWith("/reviewers/sample")){
      pr.reviewers[0].vote=JSON.parse(options.body).vote;
      return Response.json(pr.reviewers[0]);
    }
    if(options.method==="POST" && p.endsWith("/refs")){
      const [{name,oldObjectId,newObjectId}] = JSON.parse(options.body);
      if (oldObjectId !== "0".repeat(40) || newObjectId !== tip || name !== "refs/heads/feature/from-demo") throw Error("Unexpected branch creation");
      branches.add(name.slice("refs/heads/".length));
      window.sessionStorage?.setItem("fixture.branches",JSON.stringify([...branches]));
      return Response.json({value:[{name,success:true}]});
    }
    if(options.method==="POST" && /\/pullrequests\/\d+\/labels$/.test(p)) return Response.json({name:JSON.parse(options.body).name});
    if(options.method!=="GET") throw Error("Unexpected write to fixture");
    if(p.endsWith("/connectionData")) return Response.json({authenticatedUser:user});
    if(p.endsWith("/pullrequests/42")) return Response.json(pr);
    if(p.endsWith("/pullrequests") && q.get("searchCriteria.status")==="completed") {
      // A closed queue longer than the old 1000 limit. Each request after the first waits until the test allows it.
      const skip=Number(q.get("$skip"));
      while(skip && window.holdHistory) await new Promise(r=>setTimeout(r,20));
      if(skip===200 && window.failHistory) return Response.json({message:"History unavailable"},{status:500});
      return Response.json({value:Array.from({length:Math.max(0,Math.min(100,1130-skip))},(_,i)=>({...pr,pullRequestId:5000-skip-i,status:"completed",
        title:skip+i===1129?"Oldest needle":"Completed work",labels:[],creationDate:new Date(Date.UTC(2025,0,1)-(skip+i)*36e5).toISOString()}))});
    }
    if(p.endsWith("/pullrequests")) return Response.json({value:q.get("searchCriteria.status")==="active"?[pr]:[]});
    if(p.endsWith("/stats/branches")) return Response.json({value:[...branches].map(name => ({name,isBaseVersion:name === "main",
      aheadCount:name === "main" ? 0 : 2,behindCount:0,commit:{commitId:tip,comment:"Demo commit",author:{name:"Reviewer"}}}))});
    if(p.endsWith("/refs")) return Response.json({value:[...branches].map(name => ({name:"refs/heads/" + name,objectId:tip}))});
    if(p.endsWith("/mobile-app")) return Response.json({defaultBranch:"refs/heads/main"});
    return Response.json({value:[]});
  };
}
const timer=setTimeout(()=>{chrome.kill();process.exit(2)},50000);
try {
  const {id}=await send("Extensions.loadUnpacked",{path:extension});
  const {targetId}=await send("Target.createTarget",{url:"about:blank"});
  ({sessionId}=await send("Target.attachToTarget",{targetId,flatten:true}));
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Network.enable");
  await send("Network.setBlockedURLs",{urls:["http://*","https://*"]});
  await send("Page.addScriptToEvaluateOnNewDocument",{source:"("+fixtures.toString()+")()"});
  async function page(path,selector){
    const url="chrome-extension://"+id+"/"+path;
    const {errorText}=await send("Page.navigate",{url});
    assert.ok(!errorText,errorText);
    for(let i=0;i<60;i++){
      if(await run("location.pathname==="+JSON.stringify(new URL(url).pathname)+" && !!document.querySelector("+JSON.stringify(selector)+")")) return;
      await pause(50);
    }
    throw Error(path+" missing "+selector+" "+errors.join()+" "+await run("document.body.innerText.slice(-300)"));
  }
  // Without a server URL, every page sends the user to Settings before its scripts run, without logging an error.
  await send("Page.navigate",{url:"chrome-extension://"+id+"/index.html"});
  for(let i=0;i<60 && !await run("location.pathname==='/settings.html' && !!document.querySelector('#serverForm')");i++) await pause(50);
  assert.equal(await run("location.pathname"),"/settings.html");
  assert.deepEqual(errors,[]);
  // The first run has no button that clears the form, and saving names the field that is missing.
  assert.equal(await run("document.querySelector('#newConnection').hidden"),true);
  await run("document.querySelector('#serverUrl').value='https://azure.invalid/tfs/';document.querySelector('#defaultProject').value='Mobile';document.querySelector('#serverForm').requestSubmit()");
  assert.match(await run("document.querySelector('#serverStatus').textContent"),/^Default repository: /);
  await run("document.querySelector('#serverUrl').value='https://azure.invalid/tfs/';document.querySelector('#defaultProject').value='Mobile';document.querySelector('#defaultRepository').value='mobile-app';document.querySelector('#serverForm').requestSubmit()");
  for(let i=0;i<60 && !/Saved/.test(await run("document.querySelector('#serverStatus').textContent"));i++) await pause(50);
  assert.deepEqual(await run("JSON.parse(localStorage.getItem('reviewDesk.settings'))"),{server:"https://azure.invalid/tfs",c:"DefaultCollection",p:"Mobile",r:"mobile-app"});
  await page("index.html",".prsummary");
  assert.equal(await run("chrome.runtime.getManifest().version"),version);
  assert.equal(await run("document.querySelector('#mode').textContent"),"Repository view");
  assert.equal(await run("document.styleSheets.length"),1);
  const branchLinks = await run("Array.from(document.querySelectorAll('.inboxRowMain .prBranches a'),a=>new URL(a.href).searchParams.get('branch'))");
  assert.deepEqual(branchLinks,["feature/demo","main"]);
  await run("Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copiedBranch=text}}});document.querySelector('.inboxRowMain .prBranch button').click()");
  assert.equal(await run("window.copiedBranch"),"feature/demo");
  await page("settings.html","#addPattern");
  await run("document.querySelector('#addPattern').click();const fields=document.querySelectorAll('.ticketRuleRow:last-child input');fields[0].value='OPS-';fields[1].value='https://example.invalid/browse';document.querySelector('#ticketForm').requestSubmit()");
  assert.match(await run("document.querySelector('#ticketStatus').textContent"),/Saved/);
  await page("settings.html","#ticketRows input");
  assert.deepEqual(await run("Array.from(document.querySelectorAll('#ticketRows input'),i=>i.value).slice(-2)"),["OPS","https://example.invalid/browse/"]);
  await page("pr.html?id=42",".prLabels");
  assert.equal(await run("new URL(document.querySelector('#byline .prBranches a').href).searchParams.get('branch')"),"feature/demo");
  assert.deepEqual(await run("Array.from(document.querySelectorAll('#title a'),a=>a.href)"),["https://example.invalid/browse/OPS-42"]);
  await page("pr.html?id=42&view=Edit+PR","#reviewBar button");
  await run("document.querySelector('#reviewBar input').click();document.querySelector('#reviewBar button').click()");
  await pause(100);
  assert.match(await run("document.querySelector('#reviewBar').innerText"),/Vote recorded/);
  await page("branches.html",".branchrow");
  await run("document.querySelector('#newBranch').click()");
  assert.equal(await run("document.querySelector('#branchSource').value"),"main");
  await run("document.querySelector('#cancelBranch').click();document.querySelector('[aria-label=\"Actions for feature/demo\"]').click();Array.from(document.querySelectorAll('[aria-label=\"Branch actions for feature/demo\"] button')).find(b=>b.textContent===\"New branch\").click()");
  assert.equal(await run("document.querySelector('#branchSource').value"),"feature/demo");
  await page("branches.html?branch=feature%2Fdemo&q=demo&sort=name","#branchDetail .historyRow");
  assert.equal(await run("document.querySelector('#branchesTitle').textContent"),"feature/demo");
  assert.equal(await run("document.querySelector('#branchList').hidden"),true);
  assert.match(await run("document.querySelector('#branchDetail').textContent"),/2 ahead.*Demo commit.*#42.*From this branch/);
  assert.equal(await run("new URL(document.querySelector('#allBranches').href).searchParams.get('q')"),"demo");
  await run("document.querySelector('#newBranch').click()");
  assert.equal(await run("document.querySelector('#branchSource').value"),"feature/demo");
  await run("document.querySelector('#branchName').value='feature/from-demo';document.querySelector('#branchForm').requestSubmit()");
  for(let i=0;i<60 && !await run("!!document.querySelector('#feedback a')");i++) await pause(50);
  assert.equal(await run("new URL(document.querySelector('#feedback a').href).searchParams.get('branch')"),"feature/from-demo");
  await page("branches.html?branch=feature%2Ffrom-demo","#branchDetail .prtools");
  assert.equal(await run("document.querySelector('#branchesTitle').textContent"),"feature/from-demo");
  await page("branches.html?branch=Feature%2Fdemo","#branchDetail .empty");
  for(let i=0;i<60 && !await run("document.querySelector('#branchDetail').textContent.includes('was not found')");i++) await pause(50);
  assert.match(await run("document.querySelector('#branchDetail').textContent"),/Branch “Feature\/demo” was not found/);
  assert.equal(await run("document.querySelector('#newBranch').disabled"),true);
  await page("release.html?tag=demo","#rows .rowactions");
  assert.equal(await run("document.querySelector('#copyBranches').disabled"),false);
  assert.equal(await run("document.querySelector('#moveAll').disabled"),false);
  await run("document.querySelector('#moveAll').click()");
  assert.match(await run("document.querySelector('#moveDialog[open] #moveMessage').textContent"),/1 open PR merges into: #42/);
  await run("document.querySelector('#cancelMove').click()");
  assert.deepEqual(errors,[]);
  // Pages of 50, with search and filters over the whole list.
  const ready=async (expression,message)=>{
    for(let i=0;i<100;i++){ if(await run(expression)) return; await pause(50); }
    throw Error((message || expression)+": "+await run("document.querySelector('#count').textContent+' | '+document.querySelector('#feedback').textContent"));
  };
  const count="document.querySelector('#count').textContent", rowCount="document.querySelectorAll('#rows .row').length";
  const type=(id,value)=>run(`(()=>{const e=document.getElementById(${JSON.stringify(id)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event("input"))})()`);
  const step=label=>run(`Array.from(document.querySelectorAll("#pager button")).find(b=>b.textContent===${JSON.stringify(label)}).click()`);
  await page("index.html",".prsummary");
  assert.equal(await run("document.querySelector('#pager').hidden"),true);
  await run("window.holdHistory=true;document.querySelector('#status').value='completed';document.querySelector('#status').dispatchEvent(new Event('change'))");
  await ready(count+".startsWith('100 pull requests so far')");
  assert.equal(await run(rowCount),50);
  await type("query","needle");
  assert.match(await run("document.querySelector('#rows').textContent"),/Searching older/);
  await run("window.holdHistory=false");
  await ready(count+"==='1 pull request · completed'");
  assert.match(await run("document.querySelector('#rows').textContent"),/Oldest needle/);
  await type("query","");
  assert.equal(await run(count),"1130 pull requests · completed · showing 1–50");
  await step("Next");
  assert.equal(await run(count),"1130 pull requests · completed · showing 51–100");
  assert.equal(await run("document.activeElement.id+document.querySelector('#rows .row').dataset.id"),"count4950");
  // Keyboard navigation crosses the page edge.
  await step("Previous");
  await run("document.querySelector('#rows .row:last-child .manage').click()");
  await run("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'j',bubbles:true}))");
  assert.match(await run("location.search"),/page=2/);
  // Selections stay across pages, and one button takes every match.
  await run("document.querySelector('#pickAll').click()");
  assert.equal(await run("document.querySelector('#pickedCount').textContent"),"50 selected");
  await type("query","needle"); await type("query","");
  assert.doesNotMatch(await run("location.search"),/page=/);
  assert.equal(await run("document.querySelector('#pickedCount').textContent"),"50 selected");
  await run("document.querySelector('#pickAll').click();document.querySelector('#pickMatches').click()");
  assert.equal(await run("document.querySelector('#pickedCount').textContent"),"1130 selected");
  await run("document.querySelector('#bulkClear').click()");
  // Tagging updates the rows without another read of the queue.
  await run("document.querySelector('.pick').click();document.querySelector('#bulkTag').value='paged';document.querySelector('#bulkAdd').click()");
  await ready("/Tagged 1 of 1/.test(document.querySelector('#feedback').textContent)");
  await type("label","paged");
  assert.equal(await run(rowCount),1);
  // A page in the URL is restored once that part has loaded.
  await page("index.html?status=completed&page=23",".prsummary");
  await ready(count+"==='1130 pull requests · completed · showing 1101–1130'");
  assert.equal(await run(rowCount),30);
  // If the history stops part way, the page says the results are partial.
  await run("window.failHistory=true;document.querySelector('#status').value='active';document.querySelector('#status').dispatchEvent(new Event('change'));document.querySelector('#status').value='completed';document.querySelector('#status').dispatchEvent(new Event('change'))");
  await ready("/cover only the 200 pull requests loaded.*History unavailable/.test(document.querySelector('#feedback').textContent)");
  assert.match(await run(count),/^200 pull requests so far/);
  await run("sessionStorage.setItem('fixture.branches',JSON.stringify(['main','feature/demo',...Array.from({length:118},(_,i)=>'topic/'+String(i).padStart(3,'0'))]))");
  await page("branches.html?sort=name",".branchrow");
  assert.equal(await run(rowCount),50);
  await run("document.querySelector('#pager select').value='3';document.querySelector('#pager select').dispatchEvent(new Event('change'))");
  assert.match(await run(count),/^120 branches .* showing 101–120$/);
  assert.match(await run("document.querySelector('.branchrow a').href+location.search"),/page=3.*page=3/);
  await page("branches.html?sort=name&page=3",".branchrow");
  assert.equal(await run(rowCount),20);
  await type("query","topic/001");
  assert.match(await run(count+"+document.querySelector('#rows').textContent"),/^1 branch .*topic\/001/);
  assert.equal(await run("document.querySelector('#pager').hidden"),true);
  await type("query",""); await run("document.querySelector('#show').value='pr';document.querySelector('#show').dispatchEvent(new Event('input'))");
  assert.equal(await run(rowCount),1);
  assert.deepEqual(errors,[]);
  console.log("Paging passed: whole-list search and filters, history past 1000, selection, keyboard, restored page, failed history, branches.");
  for (const kind of ["github","gitlab","bitbucket","datacenter"]) {
    await page("settings.html","#provider");
    await run(`(()=>{
      const field=id=>document.getElementById(id);
      field("provider").value="${kind}";
      field("provider").dispatchEvent(new Event("change"));
      if(!field("serverUrl").value) field("serverUrl").value="https://git.invalid/bitbucket";
      field("defaultProject").value="team";
      field("defaultRepository").value="app";
      field("account").value="reviewer@example.invalid";
      field("token").value="test-session-only";
      field("serverForm").requestSubmit();
    })()`);
    for(let i=0;i<60 && !await run("document.querySelector('#serverStatus').textContent.includes('Saved')");i++) await pause(50);
    assert.equal(await run("JSON.parse(localStorage.getItem('reviewDesk.settings')).provider"),kind);
    assert.equal(await run("JSON.stringify(localStorage).includes('test-session-only')"),false);
    await page("index.html",".prsummary");
    assert.match(await run("document.body.innerText"),new RegExp("Review "+kind));
    await page("pr.html?id=7",".prLabels");
    assert.match(await run("document.querySelector('#title').innerText"),new RegExp("Review "+kind));
    await page("pr.html?id=7&view=Files",".filecard");
    assert.match(await run("document.querySelector('.filecard').innerText"),/review.js/);
    await page("pr.html?id=7&view=Discussion","#pageBody textarea");
    await page("pr.html?id=7&view=Lifecycle","#pageBody form button.submit");
    assert.doesNotMatch(await run("document.querySelector('#pageBody').innerText"),/Override branch policies|Set auto-complete/);
    console.log(kind+" settings, inbox, overview, files, discussion and lifecycle passed");
  }
  assert.deepEqual(errors,[]);
  console.log("ZIP checksum and contents, Chrome installation, inbox branch controls, PR overview, simulated review, branch details and creation, and release passed.");
} finally {
  clearTimeout(timer);
  const exit=once(chrome,"exit");
  chrome.kill();
  await exit;
}
