"use strict";
// Data layer: every read and write goes through `api`. Live mode calls Azure DevOps Server (REST 5.0);
// sample mode serves a seeded dataset kept in localStorage so the inbox tab and PR tabs see the same writes.
const preview = "5.0-preview.1";
const apiUrl = (base, query = {}, version = "5.0") => base + "?" + new URLSearchParams({"api-version":version,...query});

async function ado(url, method = "GET", body, contentType = "application/json") {
  let response;
  try {
    response = await fetch(url,{
      method, credentials:"include", redirect:"error", cache:"no-store", signal:AbortSignal.timeout(30000),
      headers:{Accept:"application/json",...(body && {"Content-Type":contentType})},
      ...(body && {body:JSON.stringify(body)})
    });
  } catch (error) {
    throw Error(error.name === "TimeoutError" ? "Azure DevOps did not respond within 30 seconds." : "Network error or expired session. Sign in to Azure DevOps in this browser.");
  }
  const data = response.headers.get("content-type")?.includes("json") ? await response.json() : null;
  if (response.status === 401 || response.status === 403) throw Error("Permission denied: " + (data?.message || "your account cannot perform this action."));
  if (!response.ok) throw Error(data?.message || "Azure DevOps returned HTTP " + response.status + ".");
  if (!data && response.status !== 204) throw Error("Azure DevOps requested sign-in. Sign in to Azure DevOps in this browser, then retry.");
  return data;
}
// onPage receives every item read so far. Returning false stops the read.
async function pages(base, query, key = "value", top = 100, cap = Infinity, onPage) {
  const items = [];
  for (let skip = 0; items.length < cap; skip += top) {
    const page = (await ado(apiUrl(base,{...query,"$top":top,"$skip":skip})))[key] || [];
    items.push(...page);
    if (page.length < top || onPage?.(items) === false) break;
  }
  return items;
}

// ---------- sample dataset ----------
const sampleKey = "reviewDesk.sample.db.v3";
const samplePeople = [
  {id:"sample-self",displayName:"You",uniqueName:"DIGITAL\\you"},
  {id:"u-dana",displayName:"Dana",uniqueName:"DIGITAL\\dana"},
  {id:"u-omar",displayName:"Omar",uniqueName:"DIGITAL\\omar"},
  {id:"u-sara",displayName:"Sara",uniqueName:"DIGITAL\\sara"},
  {id:"u-noor",displayName:"Noor",uniqueName:"DIGITAL\\noor"},
  {id:"u-ali",displayName:"Ali",uniqueName:"DIGITAL\\ali"},
  {id:"u-lina",displayName:"Lina",uniqueName:"DIGITAL\\lina"},
  {id:"u-faisal",displayName:"Faisal",uniqueName:"DIGITAL\\faisal"},
  {id:"g-mobile",displayName:"[Mobile]\\Reviewers",uniqueName:"[Mobile]\\Reviewers",isContainer:true}
];
const person = id => ({...samplePeople.find(p => p.id === id)});
function seedSample() {
  const day = 86400000, now = Date.now();
  const badge = color => '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="28" fill="' + color + '"/></svg>';
  const base = {
    "/src/transfer/Confirm.tsx":"import { Screen } from '../ui';\n\nexport function Confirm({ amount }) {\n  return <Screen title=\"Confirm\">\n    <Amount value={amount} />\n  </Screen>;\n}\n",
    "/src/session/expiry.ts":"export const TIMEOUT_SECONDS = 300;\n\nexport function isExpired(started: number) {\n  return Date.now() - started > TIMEOUT_SECONDS * 1000;\n}\n",
    "/src/cards/labels.ts":"export const labels = {\n  freeze: 'Freeze card',\n  unfreeze: 'Unfreeze card',\n};\n",
    "/src/old/util.ts":"export const formatAmount = (n: number) => n.toFixed(2);\n",
    "/assets/badge.svg":badge("#447e55"),
    "/assets/logo.png":"\u0000PNG-1"
  };
  const it1 = {...base,
    "/src/transfer/Confirm.tsx":base["/src/transfer/Confirm.tsx"].replace('title="Confirm"','title="Confirm transfer"').replace("    <Amount value={amount} />\n","    <Amount value={amount} />\n    <Fee />\n"),
    "/src/session/expiry.ts":base["/src/session/expiry.ts"].replace("300","600"),
    "/src/cards/labels.ts":"export const labels = {\n  freeze: 'Freeze card',\n  unfreeze: 'Unfreeze card',\n  freezeAr: 'تجميد البطاقة',\n};\n",
    "/src/receipt/Preview.tsx":"export function ReceiptPreview({ payment }) {\n  return <Receipt payment={payment} />;\n}\n",
    "/src/utils/format.ts":base["/src/old/util.ts"],
    "/assets/badge.svg":badge("#c4ec91"),
    "/assets/logo.png":"\u0000PNG-2"
  };
  delete it1["/src/old/util.ts"];
  const it2 = {...it1,"/src/cards/labels.ts":it1["/src/cards/labels.ts"].replace("};","  block: 'Block card',\n};")};
  const iterations = created => [
    {id:1,reason:"create",description:"Initial changes",createdDate:new Date(created).toISOString(),commonRefCommit:{commitId:"c0base"},sourceRefCommit:{commitId:"c1iter"}},
    {id:2,reason:"push",description:"Add block label",createdDate:new Date(created + day / 2).toISOString(),commonRefCommit:{commitId:"c0base"},sourceRefCommit:{commitId:"c2iter"}}
  ];
  const commitList = (author, created) => [
    {commitId:"c2iter",comment:"Add block label to card controls",author:{name:author,date:new Date(created + day / 2).toISOString()}},
    {commitId:"c1iter",comment:"Confirm screen, session timeout and receipt preview\n\nAlso moves the amount formatter into utils.",author:{name:author,date:new Date(created).toISOString()}}
  ];
  const policies = (buildStatus, reviewStatus) => [
    {evaluationId:"e-reviewers",status:reviewStatus,configuration:{isBlocking:true,isEnabled:true,type:{displayName:"Minimum number of reviewers"},settings:{minimumApproverCount:1,resetOnSourcePush:true}}},
    {evaluationId:"e-build",status:buildStatus,context:{buildId:7731,buildDefinitionName:"Mobile CI",isExpired:false},configuration:{isBlocking:true,isEnabled:true,type:{displayName:"Build"},settings:{displayName:"Mobile CI"}}},
    {evaluationId:"e-comments",status:"approved",configuration:{isBlocking:true,isEnabled:true,type:{displayName:"Comment requirements"}}},
    {evaluationId:"e-merge",status:"approved",configuration:{isBlocking:true,isEnabled:true,type:{displayName:"Require a merge strategy"},settings:{allowNoFastForward:true,allowSquash:true,allowRebase:false,allowRebaseMerge:false}}},
    {evaluationId:"e-sonar",status:"approved",configuration:{isBlocking:false,isEnabled:true,type:{displayName:"Status"},settings:{statusName:"sonar",displayName:"SonarQube quality gate"}}}
  ];
  const rows = [
    [1842,"Refine transfer confirmation screen","u-dana","feature/transfer-confirmation",[["sample-self",0,true],["u-omar",10,false]],{labels:["mobile","transfers"],workItems:[[4521,"Transfer confirmation redesign","Active"]]}],
    [1841,"Handle expired sessions during checkout","u-omar","fix/session-expiry",[["u-dana",-5,true]],{mergeStatus:"conflicts",build:"rejected",labels:["hotfix"]}],
    [1840,"Update Arabic labels for card controls","sample-self","fix/card-labels",[["u-omar",10,true],["g-mobile",10,false,["u-omar"]]],{labels:["i18n"]}],
    [1839,"Add a receipt preview for scheduled payments","u-noor","feature/receipt-preview",[["sample-self",0,true]],{isDraft:true}],
    [1838,"Improve account list accessibility","u-ali","fix/account-list",[["u-dana",5,true]],{workItems:[[4490,"Accessibility audit fixes","Resolved"]]}],
    [1837,"Restore payment filters after navigation","u-lina","fix/payment-filters",[["g-mobile",0,true]],{}],
    [1830,"Localize transfer limits screen","u-sara","feature/limits-l10n",[["u-dana",10,true]],{status:"completed",labels:["i18n"]}],
    [1828,"Experimental biometric fallback","u-faisal","spike/biometric-fallback",[["u-ali",-10,true]],{status:"abandoned"}]
  ];
  const prs = rows.map(([id,title,author,source,reviewers,extra],i) => {
    const created = now - (i + 1) * day;
    const allApproved = reviewers.every(([,vote]) => vote > 0);
    return {
      pullRequestId:id,title,status:extra.status || "active",isDraft:!!extra.isDraft,
      createdBy:person(author),creationDate:new Date(created).toISOString(),
      closedDate:extra.status ? new Date(created + day / 3).toISOString() : undefined,
      sourceRefName:"refs/heads/" + source,targetRefName:"refs/heads/develop",
      description:"## Summary\n" + title + ".\n\n- Updates the **mobile** flow\n- Adds tests where needed\n\nSee [the review guide](https://learn.microsoft.com/en-us/azure/devops/repos/git/review-pull-requests).",
      reviewers:reviewers.map(([rid,vote,isRequired,votedFor]) => ({...person(rid),vote,isRequired,...(votedFor && {votedFor:votedFor.map(person)})})),
      labels:(extra.labels || []).map(name => ({name,active:true})),
      workItems:(extra.workItems || []).map(([wid,wTitle,state]) => ({id:wid,title:wTitle,state})),
      mergeStatus:extra.mergeStatus || "succeeded",
      mergeFailureMessage:extra.mergeStatus === "conflicts" ? "Merge conflicts in 1 file." : undefined,
      conflicts:extra.mergeStatus === "conflicts" ? [{conflictId:1,conflictPath:"/src/session/expiry.ts",conflictType:"editEdit",resolutionStatus:"unresolved"}] : [],
      lastMergeSourceCommit:{commitId:"c2iter"},
      lastMergeCommit:extra.status === "completed" ? {commitId:"m1830merge"} : undefined,
      repository:{id:"sample-repo",project:{id:"sample-project"}},
      iterations:iterations(created),commits:commitList(person(author).displayName,created),
      policies:policies(extra.build || "approved",allApproved ? "approved" : "queued"),
      statuses:[{id:1,state:"succeeded",description:"Quality gate passed",context:{genre:"sonar",name:"quality-gate"},iterationId:2,targetUrl:"https://example.invalid/sonar"}],
      threads:[]
    };
  });
  const comment = (id, author, content, hoursAgo, extra = {}) => ({id,parentCommentId:id > 1 ? 1 : 0,author:person(author),content,commentType:"text",publishedDate:new Date(now - hoursAgo * 3600000).toISOString(),usersLiked:[],...extra});
  prs[0].threads = [
    {id:101,status:"active",publishedDate:new Date(now - 30 * 3600000).toISOString(),comments:[comment(1,"u-omar","Can we keep the **fee** row hidden for free transfers?",30),comment(2,"u-dana","Good point, I'll check with design.",20,{usersLiked:[person("u-omar")]})]},
    {id:102,status:"active",publishedDate:new Date(now - 26 * 3600000).toISOString(),threadContext:{filePath:"/src/cards/labels.ts",rightFileStart:{line:4,offset:1},rightFileEnd:{line:4,offset:1}},pullRequestThreadContext:{changeTrackingId:3,iterationContext:{firstComparingIteration:1,secondComparingIteration:1}},comments:[comment(1,"sample-self","Please confirm this Arabic string with the content team.",26)]},
    {id:103,status:"fixed",publishedDate:new Date(now - 40 * 3600000).toISOString(),threadContext:{filePath:"/src/old/util.ts",leftFileStart:{line:1,offset:1},leftFileEnd:{line:1,offset:1}},pullRequestThreadContext:{changeTrackingId:5,iterationContext:{firstComparingIteration:1,secondComparingIteration:1}},comments:[comment(1,"u-omar","Removed line: keep `toFixed` behaviour in the new helper.",40)]},
    {id:104,status:"active",publishedDate:new Date(now - 2 * 3600000).toISOString(),comments:[{...comment(1,"u-dana","Dana pushed iteration 2.",2),commentType:"system"}]},
    {id:105,status:"closed",publishedDate:new Date(now - 20 * 3600000).toISOString(),properties:{CodeReviewThreadType:{$value:"VoteUpdate"},CodeReviewVoteResult:{$value:"10"},CodeReviewVotedByIdentity:{$value:"1"}},identities:{1:person("u-omar")},comments:[{...comment(1,"u-omar","Omar approved the pull request",20),commentType:"system"}]}
  ];
  return {
    prs,
    files:{c0base:base,c1iter:it1,c2iter:it2},
    renames:{c1iter:{"/src/utils/format.ts":"/src/old/util.ts"}},
    parents:{c2iter:"c1iter",c1iter:"c0base",m1830merge:"c0base"},
    branches:{develop:"c0base",main:"c0base","release/demo":"m1830merge","feature/transfer-confirmation":"c2iter","fix/session-expiry":"c2iter","fix/card-labels":"c2iter","feature/receipt-preview":"c2iter","fix/account-list":"c2iter","fix/payment-filters":"c2iter","feature/new-onboarding":"c2iter"},
    forks:[{id:"fork-dana",name:"mobile-app",project:{name:"Dana (personal)"},branches:{"feature/offline-mode":"c2iter","develop":"c0base"}}],
    template:"## Summary\n\n## Testing\n- [ ] Unit tests\n- [ ] Tested on iOS and Android\n\n## Work items\n"
  };
}
let sampleDb = null;
function sampleData() {
  if (!sampleDb) { try { sampleDb = JSON.parse(localStorage.getItem(sampleKey)); } catch {} }
  return sampleDb ||= seedSample();
}
function saveSample() { localStorage.setItem(sampleKey,JSON.stringify(sampleDb)); }
function resetSample() { localStorage.removeItem(sampleKey); sampleDb = null; }
function samplePR(id) {
  sampleDb = null; // re-read: another tab may have written
  const pr = sampleData().prs.find(p => p.pullRequestId === Number(id));
  if (!pr) throw Error("Pull request not found.");
  return pr;
}
function sampleWrite(id, change) {
  const pr = samplePR(id);
  const result = change(pr);
  saveSample();
  return result;
}
const objectId = text => { let h = 0; for (const c of String(text)) h = (h * 31 + c.charCodeAt(0)) | 0; return "obj" + (h >>> 0).toString(16); };
const sampleFiles = commit => sampleData().files[commit === "m1830merge" ? "c0base" : commit] || {};
function sampleDiff(beforeCommit, afterCommit) {
  const db = sampleData(), before = sampleFiles(beforeCommit), after = sampleFiles(afterCommit);
  const renames = Object.fromEntries(Object.entries(db.renames).filter(([commit]) => commit === afterCommit || (beforeCommit === "c0base" && commit === "c1iter" && afterCommit !== "c0base")).flatMap(([,map]) => Object.entries(map)));
  const renamedFrom = new Set(Object.values(renames).filter(old => !(old in after)));
  const changes = [];
  let tracking = 0;
  for (const path of new Set([...Object.keys(before),...Object.keys(after)])) {
    tracking++;
    if (renamedFrom.has(path)) continue;
    const old = path in after && !(path in before) && renames[path] && renames[path] in before ? renames[path] : null;
    if (old) {
      const changeType = before[old] === after[path] ? "rename" : "rename, edit";
      changes.push({changeTrackingId:tracking,changeType,originalPath:old,item:{path,objectId:objectId(after[path]),originalObjectId:objectId(before[old])}});
    } else if (!(path in before)) changes.push({changeTrackingId:tracking,changeType:"add",item:{path,objectId:objectId(after[path])}});
    else if (!(path in after)) changes.push({changeTrackingId:tracking,changeType:"delete",item:{path,originalObjectId:objectId(before[path])}});
    else if (before[path] !== after[path]) changes.push({changeTrackingId:tracking,changeType:"edit",item:{path,objectId:objectId(after[path]),originalObjectId:objectId(before[path])}});
  }
  return changes;
}
async function pollUntil(read, done, attempts = 15, delay = 2000) {
  let latest;
  for (let i = 0; i < attempts; i++) {
    latest = await read();
    if (done(latest)) return latest;
    await new Promise(resolve => setTimeout(resolve,delay));
  }
  return latest;
}

// ---------- api ----------
function branchNameError(name, existing) {
  if (!name) return "Enter a branch name.";
  if (name.startsWith("refs/")) return "Use a short branch name, such as feature/login.";
  if (name === "HEAD" || name === "@" || name.startsWith("-") || name.endsWith(".") ||
      name.includes("..") || name.includes("@{") || /[\s\x00-\x1f\x7f~^:?*\[\\]/.test(name) ||
      name.split("/").some(part => !part || part.startsWith(".") || part.endsWith(".lock"))) {
    return "Invalid Git branch name. Try a name like feature/login without spaces or special characters.";
  }
  if (existing.includes(name)) return "This branch already exists. Choose a different name.";
  const conflict = existing.find(other => name.startsWith(other + "/") || other.startsWith(name + "/"));
  return conflict ? "This name conflicts with the branch “" + conflict + "”. Choose a different path." : "";
}

const prUrl = (id, path = "", query, version) => apiUrl(endpoint + "/" + id + path,query,version);
let meCache;
const api = {
  async me() {
    if (!live) return person("sample-self");
    if (!meCache) {
      const data = await ado(collection + "/_apis/connectionData");
      if (!data.authenticatedUser?.id) throw Error("Cannot identify your Azure DevOps account.");
      meCache = {id:data.authenticatedUser.id,displayName:data.authenticatedUser.providerDisplayName || "You",instanceId:data.instanceId};
    }
    return meCache;
  },
  // Group ids the user belongs to, nested groups included. API 5.0 returns memberships as descriptors,
  // so a second call resolves them to the identity ids that appear on PR reviewers.
  async myGroups() {
    if (!live) return new Set(["g-mobile"]);
    if (!meCache?.groups) {
      const me = await api.me();
      const [self] = (await ado(apiUrl(collection + "/_apis/identities",{identityIds:me.id,queryMembership:"Expanded"}))).value || [];
      const descriptors = (self?.memberOf || []).map(d => typeof d === "string" ? d : d.identityType + ";" + d.identifier);
      const ids = new Set();
      for (let i = 0; i < descriptors.length; i += 40) {
        const found = (await ado(apiUrl(collection + "/_apis/identities",{descriptors:descriptors.slice(i,i + 40).join(","),queryMembership:"None"}))).value || [];
        found.forEach(g => g?.id && ids.add(g.id));
      }
      me.groups = ids;
    }
    return meCache.groups;
  },
  // With onPage, reads the whole queue and reports the PRs found so far after each request.
  // ponytail: without it, completed/abandoned queues stop at the 1000 most recent; the release view relies on that to stay quick.
  async list(status, onPage) {
    if (!live) { sampleDb = null; return structuredClone(sampleData().prs.filter(p => p.status === status)); }
    const unique = items => [...new Map(items.map(pr => [pr.pullRequestId,pr])).values()];
    return unique(await pages(endpoint,{"searchCriteria.status":status},"value",100,status === "active" || onPage ? Infinity : 1000,
      onPage && (items => onPage(unique(items)))));
  },
  async pr(id) { return live ? ado(prUrl(id)) : structuredClone(samplePR(id)); },
  async threads(id) { return live ? (await ado(prUrl(id,"/threads"))).value : samplePR(id).threads; },
  async iterations(id) { return live ? (await ado(prUrl(id,"/iterations"))).value : samplePR(id).iterations; },
  async changes(id, target, base) {
    if (!live) {
      const iterations = samplePR(id).iterations, find = n => iterations.find(i => i.id === n);
      return sampleDiff(base ? find(base).sourceRefCommit.commitId : find(target).commonRefCommit.commitId,find(target).sourceRefCommit.commitId);
    }
    const changes = [];
    for (let skip = 0;;) {
      const page = await ado(prUrl(id,"/iterations/" + target + "/changes",{"$top":500,"$skip":skip,...(base && {"$compareTo":base})}));
      changes.push(...page.changeEntries);
      if (!page.nextSkip) break;
      if (page.nextSkip <= skip) throw Error("Azure DevOps repeated a file page.");
      skip = page.nextSkip;
    }
    return changes;
  },
  // Returns {text} or {binary:true} or {large:true}.
  async content(path, commit) {
    if (!commit) throw Error("Revision unavailable for this file.");
    if (!live) {
      const text = sampleFiles(commit)[path];
      if (text == null) throw Error("File not found at " + commit + ".");
      return text.includes("\u0000") ? {binary:true} : {text};
    }
    const item = await ado(apiUrl(repositoryApi + "/items",{path,"versionDescriptor.versionType":"commit","versionDescriptor.version":commit,includeContent:true,includeContentMetadata:true,"$format":"json"}));
    if (item.contentMetadata?.isBinary || typeof item.content !== "string" || item.content.includes("\u0000")) return {binary:true};
    if (item.content.length > 1500000) return {large:true};
    return {text:item.content};
  },
  // Commits that touched path, newest first, starting at commit. Renames are not followed.
  async history(path, commit, top) {
    if (!live) {
      const db = sampleData(), known = db.prs.flatMap(p => p.commits), list = [];
      for (let sha = commit; sha && list.length < top; sha = db.parents[sha]) {
        const text = sampleFiles(sha)[path], parent = db.parents[sha];
        if (text == null) break;
        if (!parent || sampleFiles(parent)[path] !== text) list.push(known.find(c => c.commitId === sha) || {commitId:sha,comment:"Initial import",author:{name:"Sara",date:new Date(Date.now() - 30 * 86400000).toISOString()}});
      }
      return list;
    }
    return (await ado(apiUrl(repositoryApi + "/commits",{"searchCriteria.itemPath":path,"searchCriteria.itemVersion.versionType":"commit","searchCriteria.itemVersion.version":commit,"searchCriteria.$top":top}))).value;
  },
  async image(path, commit) {
    if (!commit) return null;
    if (!live) {
      const text = sampleData().files[commit]?.[path];
      return text && path.endsWith(".svg") ? URL.createObjectURL(new Blob([text],{type:"image/svg+xml"})) : null;
    }
    const response = await fetch(apiUrl(repositoryApi + "/items",{path,"versionDescriptor.versionType":"commit","versionDescriptor.version":commit,"$format":"octetStream",download:false}),{credentials:"include",redirect:"error",signal:AbortSignal.timeout(30000)});
    if (!response.ok) return null;
    const blob = await response.blob();
    // An <img> never executes SVG scripts, so a blob URL is safe to display.
    return URL.createObjectURL(path.endsWith(".svg") ? new Blob([blob],{type:"image/svg+xml"}) : blob);
  },
  async commits(id) { return live ? (await ado(prUrl(id,"/commits"))).value : samplePR(id).commits; },
  async commit(sha) {
    if (!live) {
      const db = sampleData(), parent = db.parents[sha];
      return {parent,changes:sampleDiff(parent,sha).map(c => ({...c,item:{...c.item}}))};
    }
    const [detail,changes] = await Promise.all([ado(apiUrl(repositoryApi + "/commits/" + sha)),ado(apiUrl(repositoryApi + "/commits/" + sha + "/changes"))]);
    return {parent:detail.parents?.[0],changes:changes.changes.filter(c => !c.item?.isFolder)};
  },
  async policies(pr) {
    if (!live) return samplePR(pr.pullRequestId).policies;
    const artifactId = "vstfs:///CodeReview/CodeReviewId/" + pr.repository.project.id + "/" + pr.pullRequestId;
    return (await ado(apiUrl(project + "/_apis/policy/evaluations",{artifactId},preview))).value;
  },
  async statuses(id) { return live ? (await ado(prUrl(id,"/statuses",{},preview))).value : samplePR(id).statuses; },
  async conflicts(id) { return live ? (await ado(prUrl(id,"/conflicts",{},preview))).value : samplePR(id).conflicts; },
  async workItems(id) {
    if (!live) return samplePR(id).workItems;
    const refs = (await ado(prUrl(id,"/workitems"))).value;
    if (!refs.length) return [];
    const items = (await ado(apiUrl(collection + "/_apis/wit/workitems",{ids:refs.map(r => r.id).join(","),fields:"System.Title,System.State,System.WorkItemType"}))).value;
    return items.map(w => ({id:w.id,title:w.fields["System.Title"],state:w.fields["System.State"],type:w.fields["System.WorkItemType"]}));
  },
  async identities(text) {
    const term = text.trim().toLowerCase();
    if (!term) return [];
    if (!live) return samplePeople.filter(p => (p.displayName + " " + p.uniqueName).toLowerCase().includes(term));
    const found = (await ado(apiUrl(collection + "/_apis/identities",{searchFilter:"General",filterValue:text.trim(),queryMembership:"None"}))).value || [];
    return found.filter(i => i.isActive !== false).map(i => ({
      id:i.id,displayName:i.customDisplayName || i.providerDisplayName,isContainer:i.isContainer,
      uniqueName:i.properties?.Mail?.$value || i.properties?.Account?.$value || ""
    }));
  },
  // Fills mentionNames for ids that appear in "@<id>" mentions.
  async nameMentions(texts) {
    const ids = [...new Set(texts.flatMap(t => [...String(t || "").matchAll(/@<([^>\s]+)>/g)].map(m => m[1].toLowerCase())))].filter(id => !mentionNames.has(id));
    if (!ids.length) return;
    const found = live ? (await ado(apiUrl(collection + "/_apis/identities",{identityIds:ids.join(","),queryMembership:"None"}))).value || [] : samplePeople.filter(p => ids.includes(p.id));
    for (const i of found) if (i) mentionNames.set(String(i.id).toLowerCase(),i.customDisplayName || i.providerDisplayName || i.displayName);
  },
  async collections() {
    if (!live) return ["DefaultCollection"];
    try { return ((await ado(apiUrl(server + "/_apis/projectCollections"))).value || []).map(c => c.name); }
    catch { return [repoContext.c]; } // listing collections needs server-level rights; fall back to the current one
  },
  // Every repository the user can see in a collection, as {project, name}.
  async repositories(collectionName) {
    if (!live) return [{project:"Mobile",name:"mobile-app"},{project:"Web",name:"web-app"},{project:"Platform",name:"api-gateway"}];
    const read = async base => (await ado(apiUrl(base + "/_apis/git/repositories"))).value || [];
    // Some accounts cannot list a whole collection. Offer at least the current project's repositories.
    const list = await read(server + "/" + encodeURIComponent(collectionName)).catch(error => {
      if (collectionName !== repoContext.c) throw error;
      return read(project).catch(() => { throw error; });
    });
    return list.filter(r => !r.isDisabled).map(r => ({project:r.project.name,name:r.name})).sort((a,b) => (a.project + a.name).localeCompare(b.project + b.name));
  },
  async branches(repositoryId) {
    if (!live) return Object.keys(repositoryId ? sampleData().forks.find(f => f.id === repositoryId)?.branches || {} : sampleData().branches).sort();
    const base = repositoryId ? collection + "/_apis/git/repositories/" + repositoryId : repositoryApi;
    return (await ado(apiUrl(base + "/refs",{filter:"heads/"}))).value.map(r => branch(r.name)).sort();
  },
  async branchTip(name) {
    const ref = "refs/heads/" + name;
    if (!live) {
      const branches = sampleData().branches;
      return Object.hasOwn(branches,name) ? branches[name] : null;
    }
    const refs = await ado(apiUrl(repositoryApi + "/refs",{filter:"heads/" + name}));
    return refs.value.find(item => item.name === ref)?.objectId;
  },
  async branchFiles(commit, folder) {
    if (!live) {
      const prefix = folder === "/" ? "/" : folder + "/";
      const entries = new Map();
      for (const path of Object.keys(sampleFiles(commit))) {
        if (!path.startsWith(prefix)) continue;
        const [name,...rest] = path.slice(prefix.length).split("/");
        entries.set(name,{path:prefix + name,isFolder:rest.length > 0});
      }
      return [...entries.values()];
    }
    const items = await ado(apiUrl(repositoryApi + "/items",{scopePath:folder,recursionLevel:"oneLevel",
      "versionDescriptor.version":commit,"versionDescriptor.versionType":"commit"}));
    return (items.value || []).filter(item => item.path && item.path !== folder);
  },
  async branchHistory(commit, skip = 0) {
    if (!live) {
      const db = sampleData(), history = [];
      const metadata = db.prs.flatMap(pr => pr.commits).filter(c => c.commitId);
      for (let sha = commit; sha; sha = db.parents[sha]) {
        history.push(metadata.find(c => c.commitId === sha) || {commitId:sha,comment:sha === "c0base" ? "Initial commit" : "Merge pull request"});
      }
      return history.slice(skip,skip + 50);
    }
    const data = await ado(apiUrl(repositoryApi + "/commits",{"searchCriteria.itemVersion.version":commit,
      "searchCriteria.itemVersion.versionType":"commit","$top":50,"$skip":skip}));
    return data.value || [];
  },
  async branchChanges(base, head, skip = 0) {
    if (!live) {
      const db = sampleData();
      const ancestry = start => {
        const commits = new Set();
        for (let sha = start; sha; sha = db.parents[sha]) commits.add(sha);
        return commits;
      };
      const from = ancestry(base), to = ancestry(head);
      return {changes:sampleDiff(base,head),ahead:[...to].filter(sha => !from.has(sha)).length,
        behind:[...from].filter(sha => !to.has(sha)).length,next:null};
    }
    const diff = await ado(apiUrl(repositoryApi + "/diffs/commits",{baseVersion:base,baseVersionType:"commit",
      targetVersion:head,targetVersionType:"commit",diffCommonCommit:false,"$top":100,"$skip":skip}));
    const changes = diff.changes || [];
    return {changes:changes.filter(change => change.item?.path && !change.item.isFolder),ahead:diff.aheadCount,
      behind:diff.behindCount,next:(diff.allChangesIncluded === false ? changes.length > 0 : diff.allChangesIncluded == null && changes.length === 100) ? skip + changes.length : null};
  },
  // Pin the two commit IDs so every comparison in a release uses the same snapshot.
  async containsCommit(tip,commit) {
    if (!tip || !commit) throw Error("Missing commit ID.");
    if (tip === commit) return true;
    if (!live) {
      const {parents} = sampleData();
      for (let sha = tip; sha; sha = parents[sha]) if (sha === commit) return true;
      return false;
    }
    const diff = await ado(apiUrl(repositoryApi + "/diffs/commits",{
      baseVersionType:"commit",baseVersion:commit,targetVersionType:"commit",targetVersion:tip,"$top":1
    }));
    if (!diff.commonCommit) throw Error("Azure DevOps did not return a common commit.");
    return diff.commonCommit.toLowerCase() === commit.toLowerCase();
  },
  // Every branch with ahead/behind counts against the default branch and its latest commit (one request).
  async branchStats(baseBranch) {
    if (!live) {
      const db = sampleData(), ago = h => new Date(Date.now() - h * 36e5).toISOString();
      const names = Object.keys(db.branches);
      return names.map(name => {
        // A new branch shares the source's commit metadata and comparison counts.
        const sha = db.branches[name], source = db.branchSources?.[name];
        const original = typeof source === "string" && db.branches[source] === sha ? source : name;
        const i = names.indexOf(original);
        const pr = db.prs.find(p => branch(p.sourceRefName) === original);
        return {name,isBaseVersion:name === baseBranch,aheadCount:sha === db.branches[baseBranch] || sha === "c0base" ? 0 : 2 + (i % 3),behindCount:sha === db.branches[baseBranch] || sha === "c0base" ? 0 : i % 4,
          commit:{commitId:sha,author:{name:pr?.createdBy.displayName || "Dana",date:ago(5 + i * 9)},comment:pr ? pr.title : "Merge pull request into " + original}};
      });
    }
    return (await ado(apiUrl(repositoryApi + "/stats/branches",{"baseVersionDescriptor.version":baseBranch,"baseVersionDescriptor.versionType":"branch"}))).value || [];
  },
  async forks() {
    if (!live) return sampleData().forks;
    const me = await api.me();
    if (!me.instanceId) return [];
    return (await ado(apiUrl(repositoryApi + "/forks/" + me.instanceId,{},preview))).value || [];
  },
  async repository() {
    return live ? ado(apiUrl(repositoryApi)) : {id:"sample-repo",defaultBranch:sampleData().defaultBranch || "refs/heads/develop",project:{id:"sample-project"}};
  },
  async template(target) {
    if (!live) return sampleData().template;
    for (const path of ["/.azuredevops/pull_request_template.md","/.vsts/pull_request_template.md","/docs/pull_request_template.md","/pull_request_template.md"]) {
      try {
        const item = await ado(apiUrl(repositoryApi + "/items",{path,"versionDescriptor.versionType":"branch","versionDescriptor.version":branch(target),includeContent:true,"$format":"json"}));
        if (typeof item.content === "string") return item.content;
      } catch {}
    }
    return "";
  },
  async duplicates(source, target, forkId) {
    if (!live) return sampleData().prs.filter(p => p.status === "active" && p.sourceRefName === source && p.targetRefName === target && (p.forkSource?.repository?.id || null) === (forkId || null));
    return (await ado(apiUrl(endpoint,{"searchCriteria.status":"active","searchCriteria.sourceRefName":source,"searchCriteria.targetRefName":target,...(forkId && {"searchCriteria.sourceRepositoryId":forkId})}))).value;
  },
  async compareBranches(source, target) {
    if (!live) {
      const db = sampleData(), from = db.branches[branch(target)], to = db.branches[branch(source)];
      if (!from || !to) throw Error("Branch not found.");
      const chain = []; for (let c = to; c && c !== from; c = db.parents[c]) chain.push(c);
      return {changes:sampleDiff(from,to),ahead:chain.length,behind:0,commits:samplePR(1842).commits.filter(c => chain.includes(c.commitId))};
    }
    const version = name => ({version:branch(name),versionType:"branch"});
    const [diff,commits] = await Promise.all([
      ado(apiUrl(repositoryApi + "/diffs/commits",{baseVersion:branch(target),baseVersionType:"branch",targetVersion:branch(source),targetVersionType:"branch","$top":500})),
      ado(apiUrl(repositoryApi + "/commitsbatch",{"$top":50}),"POST",{itemVersion:version(source),compareVersion:version(target)})
    ]);
    return {changes:diff.changes.filter(c => !c.item?.isFolder),ahead:diff.aheadCount,behind:diff.behindCount,commits:commits.value};
  },

  // ---------- writes ----------
  async createBranch(name,source) {
    if (!live) sampleDb = null; // Include any changes made in another tab.
    const problem = branchNameError(name,live ? [source] : Object.keys(sampleData().branches));
    if (problem) throw Error(problem);
    const tip = await api.branchTip(source);
    if (!tip || /^0{40}$/.test(tip)) throw Error("Source branch not found. Check the spelling and capitalization.");
    if (!live) {
      const db = sampleData();
      const origin = db.branchSources?.[source];
      db.branchSources = {...db.branchSources,[name]:typeof origin === "string" ? origin : source};
      db.branches = {...db.branches,[name]:tip};
      saveSample();
      return;
    }
    // A zero oldObjectId requires the destination to be absent, even if another user just created it.
    const ref = "refs/heads/" + name;
    const response = await ado(apiUrl(repositoryApi + "/refs"),"POST",[
      {name:ref,oldObjectId:"0".repeat(40),newObjectId:tip}
    ]);
    const result = (response?.value || response)?.[0];
    if (result?.updateStatus === "staleOldObjectId") throw Error("This branch already exists. Choose a different name.");
    if (!result?.success || result.name !== ref) {
      throw Error(result?.customMessage || (result?.updateStatus ? "Azure DevOps rejected the branch (" + result.updateStatus + ")." :
        "Azure DevOps did not confirm creation. Refresh the branch list before retrying."));
    }
  },
  async deleteBranch(name, expectedTip) {
    if (!live) sampleDb = null;
    const ref = "refs/heads/" + name;
    if ((await api.repository()).defaultBranch === ref) throw Error("The repository’s default branch cannot be deleted.");
    const tip = await api.branchTip(name);
    if (!tip || tip !== expectedTip || /^0{40}$/.test(tip)) throw Error("This branch changed or was deleted. Refresh before trying again.");
    if (!live) {
      const db = sampleData();
      delete db.branches[name];
      if (db.branchSources) delete db.branchSources[name];
      saveSample();
      return;
    }
    const response = await ado(apiUrl(repositoryApi + "/refs"),"POST",[{name:ref,oldObjectId:tip,newObjectId:"0".repeat(40)}]);
    const result = (response?.value || response)?.[0];
    if (result?.updateStatus === "staleOldObjectId") throw Error("This branch changed or was deleted. Refresh before trying again.");
    if (!result?.success || result.name !== ref) {
      throw Error(result?.customMessage || (result?.updateStatus ? "Azure DevOps rejected deletion (" + result.updateStatus + ")." :
        "Azure DevOps did not confirm deletion. Refresh before trying again."));
    }
  },
  async setDefaultBranch(name, repositoryId) {
    if (!live) sampleDb = null;
    if (!await api.branchTip(name)) throw Error("Branch not found. Refresh the branch list before trying again.");
    const ref = "refs/heads/" + name;
    if (!live) {
      sampleData().defaultBranch = ref;
      saveSample();
      return;
    }
    const url = repositoryId ? project + "/_apis/git/repositories/" + encodeURIComponent(repositoryId) : repositoryApi;
    const updated = await ado(apiUrl(url),"PATCH",{defaultBranch:ref});
    if (updated?.defaultBranch !== ref) throw Error("Azure DevOps did not confirm the default branch change. Refresh before trying again.");
  },
  async update(id, body) {
    if (live) return ado(prUrl(id),"PATCH",body);
    return sampleWrite(id,pr => {
      if (body.isDraft === true) pr.reviewers.forEach(r => { r.vote = 0; });
      if (body.autoCompleteSetBy) body = {...body,autoCompleteSetBy:body.autoCompleteSetBy.id.startsWith("0000") ? null : person("sample-self")};
      if (body.status === "completed") {
        if (pr.mergeStatus === "conflicts") throw Error("The pull request has merge conflicts.");
        const blocked = pr.policies.filter(isBlocking).filter(e => e.status !== "approved");
        if (blocked.length && !body.completionOptions?.bypassPolicy) throw Error("Blocked by policy: " + blocked.map(policyName).join(", ") + ".");
        Object.assign(pr,{closedDate:new Date().toISOString(),lastMergeCommit:{commitId:"m" + pr.pullRequestId + "merge"}});
        sampleData().parents["m" + pr.pullRequestId + "merge"] = "c2iter";
      }
      if (body.targetRefName) pr.threads.push({id:Date.now(),status:"active",publishedDate:new Date().toISOString(),comments:[{id:1,commentType:"system",author:person("sample-self"),content:"You updated the target branch to " + branch(body.targetRefName) + ".",publishedDate:new Date().toISOString()}]});
      Object.assign(pr,body);
      return structuredClone(pr);
    });
  },
  async setReviewer(id, reviewerId, body) {
    if (live) return ado(prUrl(id,"/reviewers/" + encodeURIComponent(reviewerId)),"PUT",body);
    sampleWrite(id,pr => {
      const existing = pr.reviewers.find(r => r.id === reviewerId);
      if (existing) Object.assign(existing,body);
      else pr.reviewers.push({...person(reviewerId),vote:0,isRequired:false,...body});
      pr.policies[0].status = pr.reviewers.every(r => r.vote > 0) ? "approved" : "queued";
    });
  },
  async removeReviewer(id, reviewerId) {
    if (live) return ado(prUrl(id,"/reviewers/" + encodeURIComponent(reviewerId)),"DELETE");
    sampleWrite(id,pr => { pr.reviewers = pr.reviewers.filter(r => r.id !== reviewerId); });
  },
  async createThread(id, body) {
    if (live) return ado(prUrl(id,"/threads"),"POST",body);
    sampleWrite(id,pr => {
      const now = new Date().toISOString();
      pr.threads.push({...body,id:Date.now(),status:"active",publishedDate:now,comments:body.comments.map((c,i) => ({...c,id:i + 1,author:person("sample-self"),publishedDate:now,usersLiked:[]}))});
    });
  },
  async reply(id, threadId, body) {
    if (live) return ado(prUrl(id,"/threads/" + threadId + "/comments"),"POST",body);
    sampleWrite(id,pr => {
      const thread = pr.threads.find(t => t.id === threadId);
      thread.comments.push({...body,id:Math.max(...thread.comments.map(c => c.id)) + 1,author:person("sample-self"),publishedDate:new Date().toISOString(),usersLiked:[]});
    });
  },
  async editComment(id, threadId, commentId, content) {
    if (live) return ado(prUrl(id,"/threads/" + threadId + "/comments/" + commentId),"PATCH",{content});
    sampleWrite(id,pr => Object.assign(pr.threads.find(t => t.id === threadId).comments.find(c => c.id === commentId),{content,lastContentUpdatedDate:new Date().toISOString()}));
  },
  async deleteComment(id, threadId, commentId) {
    if (live) return ado(prUrl(id,"/threads/" + threadId + "/comments/" + commentId),"DELETE");
    sampleWrite(id,pr => { pr.threads.find(t => t.id === threadId).comments.find(c => c.id === commentId).isDeleted = true; });
  },
  async threadStatus(id, threadId, status) {
    if (live) return ado(prUrl(id,"/threads/" + threadId),"PATCH",{status});
    sampleWrite(id,pr => { pr.threads.find(t => t.id === threadId).status = status; });
  },
  async like(id, threadId, commentId, on) {
    if (live) return ado(prUrl(id,"/threads/" + threadId + "/comments/" + commentId + "/likes",{},preview),on ? "POST" : "DELETE");
    sampleWrite(id,pr => {
      const c = pr.threads.find(t => t.id === threadId).comments.find(x => x.id === commentId);
      c.usersLiked = (c.usersLiked || []).filter(u => u.id !== "sample-self");
      if (on) c.usersLiked.push(person("sample-self"));
    });
  },
  async labels(id) { return live ? (await ado(prUrl(id,"/labels",{},preview))).value || [] : structuredClone(samplePR(id).labels); },
  async addLabel(id, name) {
    if (live) return ado(prUrl(id,"/labels",{},preview),"POST",{name});
    sampleWrite(id,pr => { if (!pr.labels.some(l => l.name.toLowerCase() === name.toLowerCase())) pr.labels.push({name,active:true}); });
  },
  async removeLabel(id, name) {
    if (live) return ado(prUrl(id,"/labels/" + encodeURIComponent(name),{},preview),"DELETE");
    sampleWrite(id,pr => { pr.labels = pr.labels.filter(l => l.name !== name); });
  },
  async linkWorkItem(pr, workItemId) {
    if (!live) return sampleWrite(pr.pullRequestId,p => { if (!p.workItems.some(w => w.id === workItemId)) p.workItems.push({id:workItemId,title:"Work item " + workItemId,state:"Active"}); });
    const artifact = "vstfs:///Git/PullRequestId/" + pr.repository.project.id + "%2F" + pr.repository.id + "%2F" + pr.pullRequestId;
    return ado(apiUrl(collection + "/_apis/wit/workitems/" + workItemId),"PATCH",[{op:"add",path:"/relations/-",value:{rel:"ArtifactLink",url:artifact,attributes:{name:"Pull Request"}}}],"application/json-patch+json");
  },
  async create(body) {
    if (live) return ado(apiUrl(endpoint),"POST",body);
    const db = sampleData();
    const fork = body.forkSource && db.forks.find(f => f.id === body.forkSource.repository.id);
    if (!(branch(body.sourceRefName) in (fork ? fork.branches : db.branches)) || !(branch(body.targetRefName) in db.branches)) throw Error("Branch not found.");
    if (fork) body = {...body,forkSource:{repository:{id:fork.id,name:fork.name,project:fork.project}}};
    const id = Math.max(...db.prs.map(p => p.pullRequestId)) + 1, now = new Date().toISOString(), template = db.prs[0];
    const pr = {...structuredClone(template),...body,pullRequestId:id,status:"active",createdBy:person("sample-self"),creationDate:now,closedDate:undefined,mergeStatus:"succeeded",conflicts:[],threads:[],
      reviewers:(body.reviewers || []).map(r => ({...person(r.id),vote:0,isRequired:!!r.isRequired})),
      workItems:(body.workItemRefs || []).map(w => ({id:Number(w.id),title:"Work item " + w.id,state:"Active"})),labels:[]};
    pr.iterations = pr.iterations.slice(0,1).map(i => ({...i,createdDate:now}));
    db.prs.unshift(pr); saveSample();
    return structuredClone(pr);
  },
  async requeue(pr, evaluationId) {
    if (live) return ado(apiUrl(project + "/_apis/policy/evaluations/" + evaluationId,{},preview),"PATCH");
    sampleWrite(pr.pullRequestId,p => { p.policies.find(e => e.evaluationId === evaluationId).status = "queued"; });
  },
  // kind: "reverts" or "cherryPicks". Resolves once the server reports a terminal state.
  async recover(kind, pr, onto, generatedRefName) {
    if (!live) {
      const db = sampleData();
      if (generatedRefName in db.branches) throw Error("Branch " + generatedRefName + " already exists.");
      db.branches[generatedRefName] = "c2iter"; saveSample();
      return {status:"completed",generatedRefName};
    }
    const started = await ado(apiUrl(repositoryApi + "/" + kind,{},preview),"POST",{generatedRefName:"refs/heads/" + generatedRefName,ontoRefName:"refs/heads/" + branch(onto),source:{pullRequestId:pr.pullRequestId}});
    const id = started.revertId || started.cherryPickId;
    const done = await pollUntil(() => ado(apiUrl(repositoryApi + "/" + kind + "/" + id,{},preview)),r => ["completed","failed","abandoned"].includes(r.status));
    if (done.status !== "completed") throw Error((done.detailedStatus?.failureMessage || "Server reports " + done.status + ".") + (done.status === "failed" ? "" : " Check Azure DevOps before retrying."));
    return {...done,generatedRefName};
  }
};
// Change the branch a PR merges into, verified by reading the PR back: older servers ignore the change without an error.
// Not an `api` method, so it works with every provider through its own `update` and `pr`.
async function retargetPR(pr, name) {
  const ref = "refs/heads/" + name;
  if (ref === pr.targetRefName) throw Error("Choose a different target branch.");
  if (ref === pr.sourceRefName && !pr.forkSource?.repository) throw Error("The target cannot be the source branch.");
  await api.update(pr.pullRequestId,{targetRefName:ref});
  const latest = await api.pr(pr.pullRequestId);
  if (latest.targetRefName !== ref) throw Error("The server did not change the target. Your server may not support retargeting.");
}
// Complete a PR and wait for the server to finish the merge. Refuses commits pushed after `openedSource` was shown.
// Returns the last PR state read, which is still active when the server has not finished.
async function completePR(id, openedSource, completionOptions, onSubmitted = () => {}) {
  const latest = await api.pr(id);
  if (latest.status !== "active") throw Error("The PR is now " + latest.status + ". Reload.");
  if (!latest.lastMergeSourceCommit?.commitId) throw Error("Source revision unavailable. Open the PR on the repository host.");
  if (latest.lastMergeSourceCommit.commitId !== openedSource) throw Error("A new push arrived after you opened this page. Review the latest iteration and reload before completing.");
  await api.update(id,{status:"completed",lastMergeSourceCommit:latest.lastMergeSourceCommit,completionOptions});
  onSubmitted();
  const final = await pollUntil(() => api.pr(id),p => p.status !== "active" || ["conflicts","failure","rejectedByPolicy"].includes(p.mergeStatus),live ? 15 : 1);
  if (final.status === "active" && final.mergeStatus !== "succeeded" && final.mergeStatus !== "queued") throw Error("The merge did not complete: " + (final.mergeFailureMessage || final.mergeStatus) + ".");
  return final;
}
