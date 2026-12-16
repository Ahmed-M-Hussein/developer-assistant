import { spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const profile = await mkdtemp("/private/tmp/reviewdesk-test-");
const proc = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",[
  "--headless=new","--disable-background-networking","--no-first-run","--disable-sync",
  "--remote-debugging-pipe","--user-data-dir="+profile,"about:blank"
],{stdio:["ignore","ignore","ignore","pipe","pipe"]});
let id = 0, buffer = "", sessionId;
const pending = new Map();
proc.stdio[4].setEncoding("utf8");
proc.stdio[4].on("data",chunk => {
  buffer += chunk;
  let end;
  while ((end = buffer.indexOf("\0")) >= 0) {
    const message = JSON.parse(buffer.slice(0,end));
    buffer = buffer.slice(end+1);
    pending.get(message.id)?.(message);
    pending.delete(message.id);
  }
});
function send(method, params={}) {
  return new Promise((yes,no) => {
    const n = ++id;
    pending.set(n,m => m.error ? no(Error(m.error.message)) : yes(m.result));
    proc.stdio[3].write(JSON.stringify({id:n,method,params,sessionId})+"\0");
  });
}
async function run(expression) {
  const value = await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
  if (value.exceptionDetails) throw Error(value.exceptionDetails.exception.description);
  return value.result.value;
}
const watchdog = setTimeout(() => {proc.kill(); process.exit(1);},20000);
try {
  const {targetId} = await send("Target.createTarget",{url:"about:blank"});
  ({sessionId} = await send("Target.attachToTarget",{targetId,flatten:true}));
  await send("Page.navigate",{url:pathToFileURL(resolve("outputs/review-inbox/index.html")).href});
  for(let i=0;i<50;i++){
    if(await run("document.querySelector('.row') !== null")) break;
    await new Promise(r=>setTimeout(r,100));
  }
  assert.equal(await run("document.querySelectorAll('.row').length"),6);
  assert.equal(await run("query.value='#1842, #1841'+String.fromCharCode(10)+'#1842';query.dispatchEvent(new Event('input'));document.querySelectorAll('.row').length"),2);
  assert.equal(await run("matchMode.value='all';matchMode.dispatchEvent(new Event('change'));document.querySelectorAll('.row').length"),0);
  assert.equal(await run("query.value='transfer، Omar';draw();document.querySelectorAll('.row').length"),1);
  assert.equal(await run("matchMode.value='any';query.value='#184';draw();document.querySelectorAll('.row').length"),0);
  assert.equal(await run("query.value='Omar transfer';query.dispatchEvent(new Event('input'));document.querySelectorAll('.row').length"),1);
  assert.equal(await run("document.querySelector('#detail h2').textContent"),"Refine transfer confirmation screen");
  assert.equal(await run("document.querySelector('#detail button').click();document.querySelector('#saved').click();query.value='';query.dispatchEvent(new Event('input'));document.querySelectorAll('.row').length"),1);
  assert.equal(await run("document.querySelector('#saved').click();document.querySelectorAll('.metric')[2].click();document.querySelector('#detail .reviewer').textContent.includes('Waiting for author')"),true);
  assert.equal(await run("document.querySelectorAll('.metric')[0].click();document.querySelector('#sort').selectedIndex=1;document.querySelector('#sort').dispatchEvent(new Event('change'));document.querySelector('.row .id').textContent"),"#1837");
  assert.equal(await run("query.value='zzzz';query.dispatchEvent(new Event('input'));document.querySelectorAll('.row').length"),0);
  console.log("Chrome passed: preview, search, reviewer votes, saved filter, queue filters, sort, empty results.");
  await run("query.value='';draw()");
  const openPanel = name => run("openControls(records.find(p=>p.pullRequestId===selected),"+JSON.stringify(name)+")");
  const submit = index => run("document.querySelectorAll('#dialogBody form')["+index+"].requestSubmit(); new Promise(r=>setTimeout(r,20))");
  await openPanel("Vote");
  await run("document.querySelector('dialog select').value=10");
  await submit(0);
  assert.equal(await run("records.find(p=>p.pullRequestId===selected).reviewers.at(-1).vote"),10);
  await openPanel("Discussion");
  await run("document.querySelector('dialog textarea').value='Sample comment'");
  await submit(0); await openPanel("Discussion");
  assert.match(await run("document.querySelector('.thread').textContent"),/Sample comment/);
  await run("document.querySelector('dialog textarea').value='Sample reply'");
  await submit(0); await openPanel("Discussion"); await submit(1); await openPanel("Discussion");
  assert.match(await run("document.querySelector('.thread').textContent"),/fixed.*Sample reply/);
  await run("prDialog.close()"); await openPanel("Edit PR");
  await run("document.querySelector('dialog input').value='Revised title'");
  await submit(0);
  assert.equal(await run("document.querySelector('#detail h2').textContent"),"Revised title");
  await openPanel("Reviewers");
  await run("document.querySelector('dialog select').selectedIndex=1");
  await submit(0);
  assert.equal(await run("records.find(p=>p.pullRequestId===selected).reviewers.length"),3);
  await openPanel("Lifecycle");
  await run("document.querySelector('dialog select').value='abandon'");
  await submit(0);
  assert.equal(await run("records.length"),5);
  console.log("Chrome passed: sample vote, discussion, reply, resolution, edit, reviewer addition, abandon.");
  const pageURL = await run("document.querySelector('.prsummary').href");
  async function visit(url,selector) {
    await send("Page.navigate",{url});
    for(let i=0;i<80;i++){
      if(await run("location.href === "+JSON.stringify(url)+" && !!document.querySelector("+JSON.stringify(selector)+")")) return;
      await new Promise(r=>setTimeout(r,50));
    }
    throw Error("Missing "+selector+" on "+url);
  }
  assert.ok(pageURL.includes("/pr.html?id="));
  await visit(pageURL,".overviewGrid");
  const nav = async (name,selector) => visit(await run("Array.from(document.querySelectorAll('#tabs a')).find(a=>a.textContent==="+JSON.stringify(name)+").href"),selector);
  await nav("Files",".added");
  assert.ok(await run("!!document.querySelector('.removed')"));
  await run("document.querySelector('textarea').value='Review line 1';document.querySelector('form').requestSubmit()");
  await nav("Discussion",".thread");
  assert.match(await run("document.querySelector('.thread').textContent"),/Review line 1/);
  await nav("Files",".treefile");
  await run("document.querySelector('.treefile[data-path=\"/src/session/expiry.ts\"]').click()");
  for(let i=0;i<40 && !(await run("!!document.querySelector('.cardhead button[aria-pressed]:not([hidden])')"));i++) await new Promise(r=>setTimeout(r,50));
  await run("document.querySelector('.cardhead button[aria-pressed]').click()");
  for(let i=0;i<40 && !(await run("!!document.querySelector('.blametable')"));i++) await new Promise(r=>setTimeout(r,50));
  assert.deepEqual(await run("Array.from(document.querySelectorAll('.blametable td.who strong'),e=>e.textContent+':'+e.closest('td').rowSpan)"),["Dana:1","Sara:4"]);
  await nav("Updates",".historyRow"); await nav("Policies",".historyRow"); await nav("Commits",".historyRow");
  for(const name of ["Reviewers","Lifecycle","Vote","Edit PR"]) await nav(name,"#dialogBody form");
  await visit(new URL("pr.html?create=1",pageURL).href,"form");
  await run("['feature/sample','develop','Sample creation'].forEach((s,i)=>document.querySelectorAll('form input')[i].value=s);document.querySelector('form').requestSubmit()");
  for(let i=0;i<30 && !(await run("!!document.querySelector('.overviewGrid')"));i++) await new Promise(r=>setTimeout(r,50));
  assert.equal(await run("document.querySelector('h1').textContent"),"Sample creation");
  console.log("Chrome passed: internal PR navigation, diffs, blame, inline discussion, history, policies, management pages and sample PR creation.");
} finally {clearTimeout(watchdog);proc.kill();}
