import { spawn } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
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

const base = pathToFileURL(resolve("outputs/review-inbox/index.html"));
const label = process.argv[2] || "after";
const errors = [];
proc.stdio[4].on("data",chunk => { if(chunk.includes('"method":"Runtime.exceptionThrown"')) errors.push("runtime exception"); });
async function page(href,ready) {
  const url = new URL(href,base).href;
  await send("Page.navigate",{url});
  await waitForPage(href,ready);
}
async function waitForPage(href,ready) {
  const url = new URL(href,base).href;
  for(let i=0;i<80;i++) {
    if(await run("location.pathname==="+JSON.stringify(new URL(url).pathname)+" && !!document.querySelector("+JSON.stringify(ready)+")")) return;
    await new Promise(r=>setTimeout(r,55));
  }
  throw Error(href+" missing "+ready);
}
async function screen(name) {
  const {data} = await send("Page.captureScreenshot",{format:"png"});
  await writeFile(resolve("work/"+label+"-"+name+".png"),Buffer.from(data,"base64"));
}
async function size(width,height) {
  await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});
}
const timeout=setTimeout(()=>{proc.kill();process.exit(2)},50000);
try {
  const {targetId}=await send("Target.createTarget",{url:"about:blank"});
  ({sessionId}=await send("Target.attachToTarget",{targetId,flatten:true}));
  await send("Runtime.enable"); await size(1440,960);
  await page("index.html",".row .prsummary");
  await run("localStorage.setItem(ticketRulesKey,JSON.stringify([{prefix:'AD',base:'https://tickets.example.com/browse/'}]))");
  await page("index.html",".row .prsummary");
  await screen("inbox");
  // Repository picker, with real clicks: opens on click with every repository, search narrows it, choosing one opens it.
  const option="#repoList [role=option]";
  const clickOn=async selector=>{
    const [x,y]=await run("(()=>{const r=document.querySelector("+JSON.stringify(selector)+").getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()");
    for(const type of ["mousePressed","mouseReleased"]) await send("Input.dispatchMouseEvent",{type,x,y,button:"left",clickCount:1});
  };
  const listed=()=>run("[...document.querySelectorAll('#repoList [role=option]')].filter(o=>o.checkVisibility()).map(o=>o.textContent)");
  const pressKey=async key=>{for(const type of ["keyDown","keyUp"]) await send("Input.dispatchKeyEvent",{type,key,code:key,windowsVirtualKeyCode:{ArrowDown:40,Enter:13,Escape:27}[key],...(key==="Enter"&&type==="keyDown"&&{text:"\r"})});};
  const repoIs=async name=>{for(let i=0;i<40 && await run("repoContext.r").catch(()=>"")!==name;i++) await new Promise(r=>setTimeout(r,50));assert.equal(await run("repoContext.r"),name);};
  await waitForPage("index.html",option+":nth-child(3)");
  assert.deepEqual(await listed(),[]);
  await clickOn("#repoButton");
  assert.deepEqual(await listed(),["Mobile / mobile-app","Web / web-app","Platform / api-gateway"]);
  await screen("repo-picker");
  await send("Input.insertText",{text:"web"});
  assert.deepEqual(await listed(),["Web / web-app"]);
  assert.equal(await run("repoContext.r"),"mobile-app");
  await pressKey("Escape");
  assert.deepEqual(await listed(),[]);
  await clickOn("#repoButton"); await clickOn(option);
  await repoIs("web-app"); await waitForPage("index.html",option+":nth-child(3)");
  await clickOn("#repoButton"); await pressKey("ArrowDown"); await pressKey("Enter");
  await repoIs("mobile-app"); await waitForPage("index.html",option+":nth-child(3)");
  // A refused or empty listing says so inside the open list.
  await clickOn("#repoButton");
  await run("api.repositories=async()=>{throw Error('Access denied')};collectionPick.onchange()");
  await new Promise(r=>setTimeout(r,50));
  assert.match(await run("document.querySelector('#repoButtonPanel p').checkVisibility()&&document.querySelector('#repoButtonPanel p').textContent"),/Access denied/);
  await run("api.repositories=async()=>[];collectionPick.onchange()");
  await new Promise(r=>setTimeout(r,50));
  assert.match(await run("document.querySelector('#repoButtonPanel p').textContent"),/returned no repositories/);
  await page("index.html",".row .prsummary");
  // Every page can switch repository. A PR opens the other repository's inbox; a release keeps its tag.
  const prUrl=await run("document.querySelector('.prsummary').href");
  for(const [from,to,tag] of [[prUrl,"index.html",null],["branches.html","branches.html",null],["branches.html?branch=main","branches.html",null],["release.html?tag=hotfix","release.html","hotfix"],["pr.html?create=1","index.html",null]]) {
    await page(from,option+":nth-child(3)");
    await clickOn("#repoButton"); await clickOn(option+":nth-child(2)");
    await repoIs("web-app");
    await waitForPage(to,option+":nth-child(3)");
    assert.deepEqual(await run("[repoContext.r,new URLSearchParams(location.search).get('tag'),new URLSearchParams(location.search).get('branch')]"),["web-app",tag,null]);
  }
  await page("index.html",".row .prsummary");
  console.log("Repository picker passed: opens on click, search, keyboard, refused and empty lists, every page.");
  const count=await run("document.querySelectorAll('.row').length");
  assert.ok(count>=2);
  await run("query.value='#1842, #1841';query.dispatchEvent(new Event('input'))");
  assert.equal(await run("document.querySelectorAll('.row').length"),2);
  await run("document.querySelector('.row .pick').click()");
  assert.equal(await run("document.querySelector('#bulkbar').hidden"),false);
  await run("document.querySelector('#bulkClear').click();document.querySelector('.manage').click();document.querySelector('#filters summary').click()");
  assert.equal(await run("document.querySelector('#filters').open"),true);
  const pr=await run("document.querySelector('.prsummary').href");
  await page(pr,".prLabels");
  assert.equal(await run("live"),false);
  // Capture the clipboard payload without touching the user's clipboard.
  await run("let copiedTitle;Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{copiedTitle=text}}});$('copyTitle').click()");
  assert.equal(await run("copiedTitle"),"Refine transfer confirmation screen");
  assert.equal(await run("$('copyTitle').textContent"),"Copied");
  await run("const branchButtons=document.querySelectorAll('#byline .prBranch button');branchButtons[0].click()");
  assert.equal(await run("copiedTitle"),"feature/transfer-confirmation");
  assert.equal(await run("branchButtons[0].textContent"),"Copied");
  await run("branchButtons[1].click()");
  assert.equal(await run("copiedTitle"),"develop");
  await run("branchControl('refs/heads/Feature/AD-64371','source',{project:{name:'Team'},name:'fork'}).querySelector('button').click()");
  assert.equal(await run("copiedTitle"),"Feature/AD-64371");
  await run("const labelPart=s=>document.querySelector('.prLabels '+s);const editFirst=()=>labelPart('[aria-label^=\"Edit label\"]').click();editFirst()");
  assert.equal(await run("document.activeElement.value"),"mobile");
  await run("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  assert.equal(await run("labelPart('form').hidden"),true);
  await run("editFirst()");
  const saveLabel = name=>run("labelPart('input').value="+JSON.stringify(name)+";labelPart('form').requestSubmit()");
  const labelsOf = id=>run("api.labels("+id+").then(items=>items.map(l=>l.name))");
  await saveLabel("  ");
  assert.match(await run("labelPart('.meta').textContent"),/Enter a label/);
  await saveLabel("TRANSFERS");
  assert.match(await run("labelPart('.meta').textContent"),/already has/);
  await run("const originalAdd=api.addLabel;api.addLabel=async()=>{throw Error('Access denied')}");
  await saveLabel("replacement");
  assert.deepEqual(await labelsOf(1842),["mobile","transfers"]);
  assert.match(await run("labelPart('.meta').textContent"),/Access denied/);
  await run("api.addLabel=originalAdd;const originalRemove=api.removeLabel;api.removeLabel=async()=>{throw Error('Cannot remove')}");
  await saveLabel("replacement");
  assert.deepEqual(await labelsOf(1842),["mobile","transfers","replacement"]);
  assert.match(await run("labelPart('.meta').textContent"),/Could not confirm removal/);
  await run("api.removeLabel=originalRemove;labelPart('[aria-label=\"Remove label replacement\"]').click()");
  await run("editFirst()");
  await saveLabel(" AD-64371 ");
  assert.deepEqual(await labelsOf(1842),["transfers","AD-64371"]);
  assert.match(await run("labelPart('a.ticket').href"),/browse\/AD-64371$/);
  assert.deepEqual(await labelsOf(1841),["hotfix"]);
  await run("labelPart('.ghost').click()");
  await saveLabel("mobile");
  assert.deepEqual(await labelsOf(1842),["transfers","AD-64371","mobile"]);
  console.log("PR title and labels passed: copy payload, edit, cancel, duplicates, add/remove failures, ticket links.");
  await screen("overview");
  const tabs=await run("Array.from(document.querySelectorAll('#tabs a'),a=>[a.textContent.trim(),a.href])");
  const pickVote = vote=>run("document.querySelector('#reviewBar input[value=\""+vote+"\"]').click()");
  const submitVote = ()=>run("$('reviewBar').requestSubmit()");
  const ownVote = ()=>run("api.pr(prId).then(p=>p.reviewers.find(r=>r.id==='sample-self')?.vote)");
  // Change target: focusing the prefilled field empties it so every branch is offered; leaving it untouched restores it.
  await run("document.querySelector('.retarget button').click();const retargetInput=document.querySelector('.retarget input')");
  assert.deepEqual(await run("[document.activeElement===retargetInput,retargetInput.value,retargetInput.placeholder]"),[true,"","develop"]);
  assert.ok(await run("retargetInput.list.options.length")>1);
  await run("retargetInput.blur()");
  assert.equal(await run("retargetInput.value"),"develop");
  await run("retargetInput.focus()"); await send("Input.insertText",{text:"main"});
  await run("retargetInput.form.requestSubmit()");
  for(let i=0;i<40 && await run("api.pr(prId).then(p=>branch(p.targetRefName))").catch(()=>"")!=="main";i++) await new Promise(r=>setTimeout(r,50));
  assert.equal(await run("api.pr(prId).then(p=>branch(p.targetRefName))"),"main");
  await run("api.update(prId,{targetRefName:'refs/heads/develop'})");
  await page(pr,".prLabels");
  console.log("Change target passed: all branches offered, untouched value restored, target changed.");
  await run("const labelPart=s=>document.querySelector('.prLabels '+s);const editFirst=()=>labelPart('[aria-label^=\"Edit label\"]').click()");
  await run("editFirst();labelPart('input').value='pending label';document.querySelector('.retarget button').click();document.querySelector('.retarget input').value='pending target'");
  await pickVote(10);await submitVote();
  assert.equal(await ownVote(),10);
  assert.equal(await run("labelPart('input').value"),"pending label");
  assert.equal(await run("document.querySelector('.retarget input').value"),"pending target");
  await pickVote(0);await submitVote();
  assert.equal(await ownVote(),0);
  for(const [name,url] of tabs) {
    await page(url,"#tabs [aria-current]");
    if (name==="Vote") assert.equal(await run("document.querySelectorAll('#pageBody select option').length"),6);
    else assert.equal(await run("document.querySelectorAll('#reviewBar input').length"),5);
    assert.ok(await run("!!$('copyTitle')"));
    assert.deepEqual(await run("Array.from(document.querySelectorAll('#byline .prBranch button'),b=>b.textContent)"),["Copy source","Copy target"]);
    if(name==="Edit PR"){
      await run("const draftTitle=document.querySelector('#pageBody form input');draftTitle.value='Unsaved title';const labelPart=s=>document.querySelector('.prLabels '+s);labelPart('[aria-label=\"Edit label AD-64371\"]').click()");
      await saveLabel("release/new");
      assert.equal(await run("draftTitle.value"),"Unsaved title");
      assert.deepEqual(await labelsOf(1842),["transfers","mobile","release/new"]);
      await run("labelPart('[aria-label=\"Remove label release/new\"]').click()");
      assert.deepEqual(await labelsOf(1842),["transfers","mobile"]);
      assert.equal(await run("document.querySelector('#reviewBar button').disabled"),true);
      for(const vote of [10,5,-5,-10,0]){
        const previous=await ownVote();
        await pickVote(vote);
        assert.equal(await ownVote(),previous);
        await submitVote();
        assert.equal(await ownVote(),vote);
        assert.equal(await run("draftTitle.value"),"Unsaved title");
        assert.equal(await run("document.querySelector('#reviewBar button').disabled"),true);
      }
      await run("let voteCalls=0;const oldSet=api.setReviewer;api.setReviewer=async()=>{voteCalls++;throw Error('Access denied')}");
      await pickVote(10); await submitVote();
      assert.match(await run("$('reviewBar').textContent"),/Access denied/);
      await run("sampleWrite(prId,p=>p.lastMergeSourceCommit.commitId='newcommit')");
      await submitVote();
      assert.match(await run("$('reviewBar').textContent"),/PR changed/);
      assert.equal(await run("voteCalls"),1);
      await run("sampleWrite(prId,p=>p.lastMergeSourceCommit.commitId='c2iter');let releaseVote;api.setReviewer=async(...args)=>{voteCalls++;await new Promise(r=>releaseVote=r);return oldSet(...args)}");
      await submitVote();await submitVote();
      assert.equal(await run("voteCalls"),2);
      await run("releaseVote()");
      assert.equal(await ownVote(),10);
      await run("api.setReviewer=oldSet");
      await pickVote(0);await submitVote();
    }
    if(name==="Files") {
      for(let i=0;i<60 && !await run("!!document.querySelector('.treefile')");i++) await new Promise(r=>setTimeout(r,50));
      await run("document.querySelector('.treefile[data-path*=Confirm]').click()");
      for(let i=0;i<60 && !await run("!!document.querySelector('.difftable')");i++) await new Promise(r=>setTimeout(r,50));assert.ok(await run("!!document.querySelector('.difftable')"));await screen("files");
    }
    assert.ok(!await run("document.title.includes('unavailable')"));
  }
  for (const id of [1830,1828]) {
    await page("pr.html?id="+id,".prLabels");
    assert.equal(await run("!!$('reviewBar')"),false);
  }
  await page("pr.html?id=1841",".prLabels");
  assert.match(await run("$('reviewBar').textContent"),/optional reviewer/);
  await pickVote(5);
  await submitVote();
  await waitForPage("pr.html","#feedback:not(:empty)");
  assert.equal(await ownVote(),5);
  assert.match(await run("$('reviewBar').textContent"),/Approved with suggestions/);
  console.log("Review bar passed: five votes, submit only, drafts, stale PR, permission failure, double submit, closed PRs, optional reviewer.");
  await page("branches.html?show=pr",".branchrow");
  assert.equal(await run("live"),false);
  await run("$('newBranch').click()");
  assert.equal(await run("document.activeElement.id"),"branchName");
  assert.equal(await run("$('branchSource').value"),"develop");
  assert.ok(await run("Array.from($('branchOptions').options).some(o=>o.value==='release/demo')"));
  await screen("branch-form");
  await run("$('cancelBranch').click()");
  assert.equal(await run("$('branchDialog').open"),false);
  await run("$('newBranch').click()");
  const submitBranch = (name,base="develop") => run("$('branchName').value="+JSON.stringify(name)+";$('branchSource').value="+JSON.stringify(base)+";$('createBranch').click()");
  for (const [name,from,reason] of [["bad..branch","main",/Invalid/],["main","develop",/already exists/],["fix","develop",/conflicts/],["feature/test","release/Demo",/not found/]]) {
    await submitBranch(name,from);
    assert.match(await run("$('branchError').textContent"),reason);
    assert.equal(await run("$('branchDialog').open"),true);
  }
  await run("const createOriginal=api.createBranch;let calls=0,proceed;api.createBranch=async(...args)=>{calls++;await new Promise(r=>proceed=r);return createOriginal(...args)}");
  await submitBranch("feature/AD-64371","refs/heads/release/demo");
  await run("$('createBranch').click();$('cancelBranch').click()");
  assert.equal(await run("calls"),1);
  assert.equal(await run("$('branchDialog').open"),true);
  await run("proceed()");
  assert.equal(await run("$('branchDialog').open"),false);
  assert.match(await run("$('feedback').textContent"),/Created .*feature\/AD-64371.*release\/demo/);
  assert.equal(await run("document.querySelector('.branchrow .branch').textContent"),"feature/AD-64371");
  const branchStats = await run("rows.filter(b=>['feature/AD-64371','release/demo'].includes(b.name)).map(({name,...stats})=>stats)");
  assert.equal(branchStats.length,2);
  assert.deepEqual(branchStats[0],branchStats[1]);
  assert.equal(await run("document.querySelector('.branchrow .branchMenuButton').click();new URL(document.querySelector('#branchMenu .ghostlink').href).searchParams.get('source')"),"feature/AD-64371");
  // New PR: both branch fields open with every branch, and keep their prefilled value when untouched.
  await page("pr.html?create=1&source=fix&target=develop","[list=targetBranches]");
  for(const [name,value] of [["sourceBranches","fix"],["targetBranches","develop"]]) {
    assert.deepEqual(await run("(()=>{const i=document.querySelector('[list="+name+"]');i.focus();const open=i.value;i.blur();return [open,i.value]})()"),["",value]);
  }
  await page("release.html","#checkForm");
  assert.equal(await run("api.branchTip('feature/AD-64371')"),"m1830merge");
  assert.equal(await run("api.branchTip('release/demo')"),"m1830merge");
  console.log("Branch creation passed: cancel, name checks, source, double submit, PR shortcut, persistence.");
  assert.equal(await run("$('copyBranches').disabled"),true);
  await run("document.querySelector('#tag').value='i18n';refresh()");
  await run("let copiedBranches;Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{copiedBranches=text}}});$('copyBranches').click()");
  const expectedBranches="fix/card-labels\nfeature/limits-l10n";
  assert.equal(await run("copiedBranches"),expectedBranches);
  assert.match(await run("$('feedback').textContent"),/2 source branches/);
  await run("const initialRows=prs;prs=[...prs,prs[0],{...prs[1],sourceRefName:null}];draw();copiedBranches=null;$('copyBranches').click()");
  assert.equal(await run("copiedBranches"),expectedBranches);
  await run("prs=initialRows;$('show').value='merged';$('show').oninput();$('copyBranches').click()");
  assert.equal(await run("copiedBranches"),"feature/limits-l10n");
  await run("$('show').value='blocked';$('show').oninput()");
  assert.equal(await run("$('copyBranches').disabled"),true);
  await run("$('show').value='all';$('show').oninput();$('tag').value='different';$('tag').dispatchEvent(new Event('input'))");
  assert.equal(await run("$('copyBranches').disabled"),true);
  await run("$('tag').value='i18n';$('tag').dispatchEvent(new Event('input'));navigator.clipboard.writeText=async()=>{throw Error('Denied')};$('copyBranches').click()");
  assert.equal(await run("$('branchList').hidden"),false);
  assert.equal(await run("$('branchList').value"),expectedBranches);
  await run("refresh()");
  console.log("Copy branches passed: source names, ordering, duplicates, filters, empty results, stale tag, clipboard fallback.");
  await run("document.querySelector('#checklist').open=true;document.querySelector('#items').value='i18n, #1842, #1830, AD-999'");
  const verifyBranch = name => run("branchInput.value="+JSON.stringify(name)+";branchInput.oninput();checkItems()");
  const branchLabels=()=>run("Array.from(document.querySelectorAll('#rows .branchResult'),b=>b.textContent)");
  await verifyBranch("refs/heads/release/demo");
  assert.deepEqual(await branchLabels(),["Not in branch","Merged"]);
  await verifyBranch("feature/AD-64371");
  assert.deepEqual(await branchLabels(),["Not in branch","Merged"]);
  assert.equal(await run("document.querySelectorAll('#checkRows .branchResult').length"),4);
  assert.match(await run("document.querySelector('#branchReport').textContent"),/3 PRs checked/);
  await screen("release");
  await verifyBranch("main");
  assert.deepEqual(await branchLabels(),["Not in branch","Not in branch"]);
  await verifyBranch("feature/transfer-confirmation");
  assert.deepEqual(await branchLabels(),["Source present","Not in branch"]);
  await verifyBranch("release/missing");
  assert.deepEqual(await branchLabels(),[]);
  assert.match(await run("document.querySelector('#branchReport').textContent"),/not found/);
  await run("const realContains = api.containsCommit;api.containsCommit = async()=>{throw Error('Access denied')};branchInput.value='main';checkItems()");
  assert.deepEqual(await branchLabels(),["Unknown","Unknown"]);
  await run("api.containsCommit=realContains; const realTip=api.branchTip;let resolveTip;api.branchTip=()=>new Promise(resolve=>resolveTip=resolve);const stale=checkItems();api.branchTip=realTip");
  await verifyBranch("main");
  await run("resolveTip('m1830merge');stale");
  assert.deepEqual(await branchLabels(),["Not in branch","Not in branch"]);
  await run("sampleData().branches['release/next']='newTip';sampleData().parents.newTip='m1830merge';saveSample()");
  await verifyBranch("release/next");
  assert.deepEqual(await branchLabels(),["Not in branch","Merged"]);
  console.log("Release checks passed: multiple matches, PR number, ancestry, wrong branch, open PR, unknown, stale result.");
  // Move all: validates the branch, skips completed PRs, reports failures, and respects the selection.
  await page("release.html?tag=i18n","#rows .rowactions");
  const settle=async expression=>{for(let i=0;i<60;i++){if(await run(expression))return;await new Promise(r=>setTimeout(r,50));}throw Error("Timed out: "+expression);};
  const moveTo=async name=>{await run("$('moveAll').click();$('moveTarget').value="+JSON.stringify(name)+";$('moveForm').requestSubmit()");await settle("!$('moveDialog').open&&!$('moveAll').classList.contains('busy')||!!$('moveError').textContent");};
  const targetOf=id=>run("api.pr("+id+").then(pr=>branch(pr.targetRefName))");
  await settle("!$('moveAll').disabled");
  const openId=await run("prs.find(pr=>pr.status==='active').pullRequestId");
  await moveTo("missing");
  assert.match(await run("$('moveError').textContent"),/not found/);
  await screen("release-move");
  await run("$('cancelMove').click()");
  await moveTo("develop");
  assert.match(await run("$('moveError').textContent"),/already target/);
  await run("$('cancelMove').click()");
  await moveTo("refs/heads/main");
  assert.match(await run("$('feedback').textContent"),/Done: moving to main: 1 of 1/);
  assert.equal(await targetOf(openId),"main");
  assert.equal(await targetOf(1830),"develop");
  await run("const realUpdate=api.update;api.update=async()=>{}");
  await moveTo("develop");
  assert.match(await run("$('feedback').textContent"),/0 of 1.*Failed: #\d+ .*did not change the target/);
  await run("api.update=realUpdate;$('pickAll').click()");
  assert.match(await run("$('moveAll').textContent"),/1 selected/);
  await moveTo("develop");
  assert.equal(await targetOf(openId),"develop");
  await run("$('show').value='merged';$('show').oninput()");
  assert.equal(await run("$('moveAll').disabled"),true);
  console.log("Move all passed: missing branch, same target, completed skipped, server ignores change, selection, no open PRs.");
  // Merge all: skips PRs that are not ready, moves then merges one at a time, and refuses unseen pushes.
  await page("release.html?tag=hotfix","#rows .rowactions");
  await settle("!$('refresh').classList.contains('busy')");
  assert.equal(await run("$('mergeAll').disabled"),true); // Only a conflicting PR.
  await run("sampleWrite(1838,p=>p.labels=[{name:'mergeall'}]);sampleWrite(1837,p=>p.labels=[{name:'mergeall'}]);sampleWrite(1840,p=>p.labels=[{name:'i18n'},{name:'mergeall'}])");
  await page("release.html?tag=mergeall","#rows .rowactions");
  await settle("!$('mergeAll').disabled");
  const mergeTo=async name=>{await run("$('mergeAll').click();$('moveTarget').value="+JSON.stringify(name)+";$('moveForm').requestSubmit()");await settle("!$('moveDialog').open&&!$('mergeAll').classList.contains('busy')&&!$('refresh').classList.contains('busy')||!!$('moveError').textContent");};
  await mergeTo("missing");
  assert.match(await run("$('moveError').textContent"),/not found/);
  assert.match(await run("$('moveMessage').textContent"),/#1838, #1840/);
  assert.match(await run("$('moveWarning').textContent"),/#1837 \(waiting for review\)/);
  await screen("release-merge");
  await run("$('cancelMove').click()");
  await run("sampleWrite(1840,p=>p.lastMergeSourceCommit={commitId:'c1iter'});let inFlight=0,maxInFlight=0;const mergeUpdate=api.update;api.update=async(...a)=>{maxInFlight=Math.max(maxInFlight,++inFlight);await new Promise(r=>setTimeout(r,20));try{return await mergeUpdate(...a)}finally{inFlight--}}");
  await mergeTo("release/demo");
  assert.match(await run("$('feedback').textContent"),/merging into release\/demo: 1 of 2.*Failed: #1840 \(A new push/);
  assert.equal(await targetOf(1840),"develop"); // Refused before it was moved.
  await settle("!$('mergeAll').disabled");
  await run("sampleWrite(1838,p=>{p.status='active'})");
  await run("$('refresh').click()");
  await settle("!$('refresh').classList.contains('busy')&&!$('mergeAll').disabled");
  await mergeTo("release/demo");
  assert.match(await run("$('feedback').textContent"),/merging into release\/demo: 2 of 2/);
  assert.equal(await run("maxInFlight"),1);
  for(const id of [1838,1840]) assert.deepEqual(await run("api.pr("+id+").then(p=>[p.status,branch(p.targetRefName)])"),["completed","release/demo"]);
  assert.equal(await run("api.pr(1837).then(p=>p.status)"),"active");
  await run("resetSample()");
  console.log("Merge all passed: not ready skipped, missing branch, new push refused, retarget and merge, one at a time.");
  await page("release.html?tag=hotfix","#rows .rowactions");
  await run("$('addPRs').click()");
  await waitForPage("index.html",".prsummary");
  assert.equal(await run("$('bulkTag').value"),"hotfix");
  assert.equal(await run("$('bulkbar').hidden"),false);
  assert.equal(await run("$('bulkAdd').disabled"),true);
  assert.equal(await run("document.querySelector('[data-id=\"1841\"] .pick').disabled"),true);
  await run("query.value='#1842, #1841, #1839';query.dispatchEvent(new Event('input'));$('pickAll').click()");
  assert.equal(await run("$('pickedCount').textContent"),"2 selected");
  await run("const addOriginal=api.addLabel;api.addLabel=(id,tag)=>{if(id===1839)throw Error('Access denied');return addOriginal(id,tag)};$('bulkAdd').click()");
  assert.match(await run("$('feedback').textContent"),/#1839.*Access denied/);
  assert.equal(await run("$('pickedCount').textContent"),"1 selected");
  await run("api.addLabel=addOriginal;$('bulkAdd').click()");
  await waitForPage("release.html","#rows .rowactions");
  assert.equal(await run("$('tag').value"),"hotfix");
  assert.deepEqual(await run("prs.map(pr=>pr.pullRequestId)"),[1839,1841,1842]);
  await run("$('tag').value='  ';$('addPRs').click()");
  assert.equal(await run("document.activeElement.id"),"tag");
  await run("$('tag').value='release/Dec + QA';$('tag').dispatchEvent(new Event('input'));$('addPRs').click()");
  await waitForPage("index.html",".prsummary");
  assert.equal(await run("document.querySelector('#releaseTarget code').textContent"),"release/Dec + QA");
  await run("$('status').value='completed';$('status').dispatchEvent(new Event('change'))");
  await waitForPage("index.html",'[data-id="1830"] .pick');
  await run("$('pickAll').click()");
  assert.equal(await run("$('pickedCount').textContent"),"1 selected");
  await run("$('bulkAdd').click()");
  await waitForPage("release.html","#rows .rowactions");
  assert.equal(await run("$('tag').value"),"release/Dec + QA");
  await run("const originalList=api.list;api.list=async status=>(await originalList(status)).map(pr=>{delete pr.labels;return pr});refresh()");
  assert.deepEqual(await run("prs.map(pr=>pr.pullRequestId)"),[1830]);
  console.log("Add PRs from inbox passed: release context, skip tagged, multi-select, partial failure, retry, return.");
  await page("index.html",".prsummary");await run("document.querySelector('#themeToggle').click()");
  await screen("dark");
  await size(390,844); await screen("mobile");
  if(label!=="before"){
    const measurements=[];
    for(const [name,url,selector] of [["Inbox","index.html",".prsummary"],["Add PRs","index.html?releaseTag=release%2F2026-12-30","#bulkbar:not([hidden])"],["Branches","branches.html",".branchrow"],["Release","release.html","#checkForm"],...tabs.map(([n,u])=>[n,u,"#tabs [aria-current]"])]) {
      await page(url,selector);await run("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
      if(name==="Overview"){
        await pickVote(-5);
        await screen("branches-mobile");
        await run("document.querySelector('.prLabels [aria-label^=\"Edit label\"]').click()");
        await run("document.querySelector('.prLabels').scrollIntoView({block:'center'})");
        await screen("labels-mobile");
      }
      if(name==="Branches"){
        await run("$('newBranch').click()");
        assert.ok(await run("$('branchDialog').scrollWidth <= $('branchDialog').clientWidth"));
        await screen("branch-mobile");
        await run("$('cancelBranch').click()");
      }
      const width=await run("document.documentElement.scrollWidth-document.documentElement.clientWidth");
      if(width>1)measurements.push({name,width,elements:await run("Array.from(document.querySelectorAll('main *')).filter(e=>e.getBoundingClientRect().right>document.documentElement.clientWidth+1 && e.offsetWidth).slice(0,6).map(e=>e.tagName+'.'+e.className)")});
    }
    console.log("Mobile overflow",measurements);assert.equal(measurements.length,0);
  }
  console.log(JSON.stringify({count,pages:tabs.map(it=>it[0]),overflow:await run("document.documentElement.scrollWidth-innerWidth"),errors}));
  assert.equal(errors.length,0);
}finally{clearTimeout(timeout);proc.kill();}

