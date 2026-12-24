import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = ["common","data","providers"].map(name=>readFileSync(new URL("../../outputs/review-inbox/"+name+".js",import.meta.url),"utf8")).join("\n");
for (const [provider,server,base] of [
  ["github","https://github.com","https://api.github.com/repos/team/app/pulls"],
  ["github","https://git.example","https://git.example/api/v3/repos/team/app/pulls"],
  ["gitlab","https://gitlab.com","https://gitlab.com/api/v4/projects/team%2Fapp/merge_requests"],
  ["gitlab","https://git.example/lab","https://git.example/lab/api/v4/projects/team%2Fapp/merge_requests"],
  ["bitbucket","https://bitbucket.org","https://api.bitbucket.org/2.0/repositories/team/app/pullrequests"],
  ["datacenter","https://git.example/bitbucket","https://git.example/bitbucket/rest/api/1.0/projects/team/repos/app/pull-requests"]
]) test(provider+" "+server, async()=>{
  const gh = provider==="github", gl = provider==="gitlab", bb = provider==="bitbucket";
  const settings = {provider,server,p:"team",r:"app",account:"demo"};
  const auth = {kind:provider,server,token:"fixture",account:"demo"};
  const pr = {title:"Review this",...(
    gh ? {number:7,state:"open",head:{ref:"topic",sha:"abc"},base:{ref:"main",sha:"def"},user:{login:"user"}} :
    gl ? {iid:7,state:"opened",source_branch:"topic",target_branch:"main",sha:"abc",author:{id:1}} :
    bb ? {id:7,state:"OPEN",source:{branch:{name:"topic"},commit:{hash:"abc"}},destination:{branch:{name:"main"}},author:{uuid:"user"}} :
    {id:7,state:"OPEN",version:2,description:"Keep me",reviewers:[{user:{name:"rev"}}],fromRef:{displayId:"topic",latestCommit:"abc"},toRef:{displayId:"main"},author:{user:{name:"user"}}}
  )};
  const calls = [];
  let acceptTarget = false;
  const {api,retargetPR} = vm.runInNewContext(source+"\n({api,retargetPR})",{
    document:{querySelector:()=>null},URL,URLSearchParams,AbortSignal,btoa,location:{protocol:"chrome-extension:",search:""},
    localStorage:{getItem:key=>key==="reviewDesk.settings"?JSON.stringify(settings):null,setItem(){}},
    chrome:{storage:{session:{get:async()=>({reviewAuth:[{kind:provider,server:"https://other.example",token:"wrong"},auth]})}}},
    fetch:async(url,options)=>{
      assert.equal(options.redirect,"error");
      assert.equal(options.credentials,"omit");
      assert.equal(options.headers[gl?"PRIVATE-TOKEN":"Authorization"],gl?"fixture":bb?"Basic "+btoa("demo:fixture"):"Bearer fixture");
      const path=url.href.split("?")[0];
      calls.push({path,method:options.method,body:options.body && JSON.parse(options.body)});
      if (acceptTarget && options.method!=="GET" && path===base+"/7") {
        if (gh) pr.base.ref="stable"; else if (gl) pr.target_branch="stable"; else if (bb) pr.destination.branch.name="stable"; else pr.toRef.displayId="stable";
      }
      if (options.method!=="GET") return Response.json({merged:true});
      if (path===base) return Response.json(bb||provider==="datacenter"?{values:[pr],isLastPage:true}:[pr]);
      if (path===base+"/7") return Response.json(pr);
      if (gh && path===base+"/7/reviews") return Response.json([]);
      if (gl && path===base+"/7/approvals") return Response.json({approved_by:[]});
      throw Error("Unexpected "+url);
    }
  });
  const [item] = await api.list("active");
  assert.equal(item.pullRequestId,7);
  assert.equal(item.sourceRefName,"refs/heads/topic");
  assert.equal(item.targetRefName,"refs/heads/main");
  assert.equal(item.lastMergeSourceCommit.commitId,"abc");
  await api.createThread(7,{comments:[{content:"Note"}]});
  assert.equal(calls.at(-1).path,gh ? base.replace(/pulls$/,"issues/7/comments") : base+"/7/"+(gl?"discussions":"comments"));
  await api.setReviewer(7,"demo",{vote:10});
  assert.equal(calls.at(-1).path,base+"/7/"+(gh?"reviews":gl||bb?"approve":"participants/demo"));
  await api.update(7,{targetRefName:"refs/heads/stable"});
  assert.match(JSON.stringify(calls.at(-1).body),/stable/);
  if (provider==="datacenter") {
    assert.equal(calls.at(-1).body.description,"Keep me");
    assert.deepEqual(calls.at(-1).body.reviewers,[{user:{name:"rev"}}]);
  }
  // Used by the release view's "Move all" and the PR page: the server must confirm the new target.
  await assert.rejects(retargetPR(item,"main"),/different target/);
  await assert.rejects(retargetPR(item,"topic"),/source branch/);
  await assert.rejects(retargetPR(item,"stable"),/did not change the target/);
  acceptTarget = true;
  await retargetPR(item,"stable");
  acceptTarget = false;
  await assert.rejects(api.update(7,{status:"completed",lastMergeSourceCommit:{commitId:"old"},completionOptions:{}}),/Source changed/);
  assert.equal(calls.at(-1).method,"GET");
  await api.update(7,{status:"completed",lastMergeSourceCommit:item.lastMergeSourceCommit,completionOptions:{}});
  assert.equal(calls.at(-1).path,base+"/7/merge");
  assert.equal(calls.at(-1).method,gh||gl?"PUT":"POST");
  const count = calls.length;
  auth.server = "https://other.example";
  await assert.rejects(api.list("active"),/Settings/);
  assert.equal(calls.length,count);
});

test("Azure repository list falls back to the current project when the collection is refused",async () => {
  const dir = new URL("../../outputs/review-inbox/",import.meta.url);
  const source = ["common.js","data.js"].map(file => readFileSync(new URL(file,dir),"utf8").replace('"use strict";',"")).join("\n");
  const urls = [];
  const saved = {server:"https://azure.example.test",c:"Main",p:"Team One",r:"app"};
  const node = new Proxy(function(){},{get:(_,key) => key === Symbol.toPrimitive ? () => "" : node,apply:() => node,set:() => true});
  const run = projectAllowed => vm.runInNewContext(source + "\napi",{
    URL,URLSearchParams,AbortSignal,structuredClone,console,
    location:{protocol:"chrome-extension:",search:"",pathname:"/index.html",href:"chrome-extension://x/index.html"},
    localStorage:{getItem:key => key === "reviewDesk.settings" ? JSON.stringify(saved) : null,setItem(){}},
    sessionStorage:{getItem:() => null,setItem(){}},document:node,addEventListener(){},
    fetch:async url => {
      urls.push(String(url));
      const allowed = projectAllowed && String(url).includes("/Team%20One/");
      return {status:allowed ? 200 : 403,ok:allowed,headers:new Map([["content-type","application/json"]]),json:async () => allowed ? {value:[{name:"app",project:{name:"Team One"}}]} : {message:"no collection access"}};
    }
  });
  assert.deepEqual(JSON.parse(JSON.stringify(await run(true).repositories("Main"))),[{project:"Team One",name:"app"}]);
  assert.match(urls[0],/\/Main\/_apis\/git\/repositories\?/);
  assert.match(urls[1],/\/Main\/Team%20One\/_apis\/git\/repositories\?/);
  await assert.rejects(run(false).repositories("Main"),/no collection access/);
  await assert.rejects(run(true).repositories("Other"),/no collection access/);
});

for (const provider of ["azure","github"]) test(provider+" reads the whole closed queue in parts, past 1000 PRs, and can stop early",async () => {
  const total = 1250, azure = provider === "azure";
  const saved = {provider,server:azure?"https://azure.example.test":"https://github.com",c:"Main",p:"team",r:"app"};
  let requests = 0;
  const api = vm.runInNewContext(source+"\napi",{
    URL,URLSearchParams,AbortSignal,structuredClone,document:{querySelector:()=>null},location:{protocol:"chrome-extension:",search:""},
    localStorage:{getItem:key=>key==="reviewDesk.settings"?JSON.stringify(saved):null,setItem(){}},
    chrome:{storage:{session:{get:async()=>({reviewAuth:[{kind:provider,server:saved.server,token:"fixture"}]})}}},
    fetch:async url=>{
      requests++;
      const q = new URL(url).searchParams, skip = azure ? Number(q.get("$skip")) : (Number(q.get("page"))-1)*100;
      const rows = Array.from({length:Math.max(0,Math.min(100,total-skip))},(_,i)=>azure ? {pullRequestId:skip+i+1} :
        {number:skip+i+1,state:"closed",merged_at:"2026-01-01",head:{ref:"topic"},base:{ref:"main"},user:{login:"user"}});
      return Response.json(azure ? {value:rows} : rows);
    }
  });
  const sizes = [];
  assert.equal((await api.list("completed",found=>{ sizes.push(found.length); })).length,total);
  assert.deepEqual(sizes,Array.from({length:12},(_,i)=>(i+1)*100));
  requests = 0;
  await api.list("completed",()=>false);
  assert.equal(requests,1);
  if (azure) assert.equal((await api.list("completed")).length,1000);
});
