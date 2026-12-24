"use strict";

function validRepo(owner, name, kind) {
  const parts = owner.split("/");
  return (kind === "gitlab" || parts.length === 1) &&
    [...parts,name].every(part => /^[\w.~@-]+$/.test(part) && part !== "." && part !== "..");
}

// The same UI consumes Azure-shaped records. Never follow provider-supplied URLs with a token.
function providerApi() {
  const gh = provider === "github", gl = provider === "gitlab", bb = provider === "bitbucket";
  const dc = provider === "datacenter";
  const base = apiBase(provider,server);
  const {p:owner,r:name} = repoContext;
  const full = enc(owner) + "/" + enc(name);
  const root = gh ? "/repos/" + full : gl ? "/projects/" + enc(owner + "/" + name) :
    bb ? "/repositories/" + full : "/projects/" + enc(owner) + "/repos/" + enc(name);
  const pulls = gh ? "/pulls" : gl ? "/merge_requests" : bb ? "/pullrequests" : "/pull-requests";
  const prPath = id => pulls + "/" + enc(id);
  const unsupported = feature => { throw Error("Open " + providerNames[provider] + " for " + feature + "."); };
  const ref = name => "refs/heads/" + name;
  const filePath = path => path.replace(/^\/+/,"").split("/").map(enc).join("/");
  async function request(path, method = "GET", body, raw = false) {
    if (!validRepo(owner,name,provider)) throw Error("Check the repository in Settings.");
    // One token per provider, server and account, so switching connections keeps each token for the session.
    const {reviewAuth} = await (globalThis.browser || chrome).storage.session.get("reviewAuth");
    const a = [].concat(reviewAuth || []).find(x => x.kind === provider && x.server === server && (x.account || "") === (settings.account || ""));
    if (!a?.token)
      throw Error("Open Settings and enter your access token for this browser session.");
    const url = new URL(base + path);
    if (url.protocol !== "https:" || url.origin !== new URL(base).origin || !url.pathname.startsWith(new URL(base).pathname.replace(/\/$/,"") + "/"))
      throw Error("Invalid API path.");
    const headers = gl ? {"PRIVATE-TOKEN":a.token} : {Authorization:bb ? "Basic " + btoa(a.account + ":" + a.token) : "Bearer " + a.token};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (gh && raw) headers.Accept = "application/vnd.github.raw+json";
    const res = await fetch(url,{method,headers,body:JSON.stringify(body),credentials:"omit",redirect:"error",signal:AbortSignal.timeout(30000)});
    if (!res.ok) {
      const error = await res.json().catch(() => ({}));
      throw Error(providerNames[provider] + " " + res.status + ": " + (error.error?.message || error.errors?.[0]?.message || error.message || res.statusText));
    }
    if (raw) return res.blob();
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }
  const call = (path,...args) => request(root + path,...args);
  async function list(path, query = {}, global = false, onPage) {
    const rows = [];
    for (let page=1,start=0;;page++) {
      const paging = dc ? {start,limit:100} : bb ? {page,pagelen:100} : {page,per_page:100};
      const data = await request((global ? "" : root) + path + "?" + new URLSearchParams({...query,...paging}));
      const items = Array.isArray(data) ? data : data.values;
      if (!Array.isArray(items)) throw Error("Unexpected list response from " + providerNames[provider]);
      rows.push(...items);
      if (dc ? data.isLastPage !== false : bb ? !data.next : items.length < 100) return rows;
      if (onPage?.(rows) === false) return rows;
      if (dc && !(data.nextPageStart > start)) throw Error("Invalid paging cursor.");
      start = data.nextPageStart;
    }
  }
  function user(u = {}) {
    u = u || {};
    const id = u.login || u.uuid || (dc ? u.slug || u.name : u.id) || u.username || "unknown";
    return {id:String(id),displayName:u.displayName || u.display_name || u.name || u.login || u.raw || String(id),uniqueName:u.username || u.login || String(id)};
  }
  const date = value => typeof value === "number" ? new Date(value).toISOString() : value;
  function commit(c) {
    const info = c.commit || c;
    return {commitId:c.sha || c.hash || c.id,comment:info.message || info.title || "",
      author:{name:info.author?.name || info.author?.raw || info.author_name || c.author?.login,
        date:date(info.author?.date || info.date || info.authored_date || info.authorTimestamp)}};
  }
  function normalize(p) {
    const source = p.head || p.source || p.fromRef, target = p.base || p.destination || p.toRef;
    const sha = r => r?.sha || r?.commit?.hash || r?.latestCommit;
    const branchName = r => r?.ref || r?.branch?.name || r?.displayId || branch(r?.id);
    const merged = p.merged_at || p.merged || p.state?.toLowerCase() === "merged";
    const active = ["open","opened"].includes(p.state?.toLowerCase());
    const reviewers = new Map();
    for (const r of [...(p.requested_reviewers || p.reviewers || []),...(p.participants || [])]) {
      if (r.role && r.role !== "REVIEWER" && !r.approved && !r.state) continue;
      const person = user(r.user || r);
      reviewers.set(person.id,{...person,vote:r.approved ? 10 : r.state === "changes_requested" || r.status === "NEEDS_WORK" ? -10 : 0});
    }
    return {pullRequestId:p.number ?? p.iid ?? p.id,title:p.title,description:p.body ?? p.description ?? "",
      status:merged ? "completed" : active ? "active" : "abandoned",isDraft:!!(p.draft || p.work_in_progress),
      createdBy:user(p.user || p.author?.user || p.author),creationDate:date(p.created_at || p.created_on || p.createdDate),
      closedDate:date(p.merged_at || p.closed_at || p.closedDate || (!active && (p.updated_on || p.updated_at))),
      sourceRefName:ref(p.source_branch || branchName(source)),targetRefName:ref(p.target_branch || branchName(target)),
      lastMergeSourceCommit:{commitId:p.sha || sha(source)},lastMergeTargetCommit:{commitId:p.diff_refs?.start_sha || sha(target)},
      lastMergeCommit:{commitId:p.merge_commit_sha || p.merge_commit?.hash || p.properties?.mergeCommit?.id},
      mergeStatus:p.mergeable === false || p.has_conflicts || p.mergeable_state === "dirty" ? "conflicts" : p.mergeable === true || p.detailed_merge_status === "mergeable" ? "succeeded" : "unknown",
      labels:bb || dc ? readStore("tags."+p.id,[]).map(name=>({name})) : (p.labels || []).map(l=>({name:l.name || l})),reviewers:[...reviewers.values()]};
  }
  async function pull(id) {
    const path = prPath(id), pr = normalize(await call(path));
    if (gh || gl) {
      const reviews = gh ? await list(path+"/reviews") : (await call(path+"/approvals")).approved_by || [];
      for (const r of reviews) {
        if (gh && !["APPROVED","CHANGES_REQUESTED","DISMISSED"].includes(r.state)) continue;
        const person = user(r.user);
        pr.reviewers = pr.reviewers.filter(old=>old.id !== person.id);
        pr.reviewers.push({...person,vote:!gh || r.state === "APPROVED" ? 10 : r.state === "CHANGES_REQUESTED" ? -10 : 0});
      }
    }
    return pr;
  }
  function change(f,i) {
    const prev = f.previous_filename || f.old_path || f.old?.path || f.srcPath?.toString;
    const path = f.filename || f.new_path || f.new?.path || f.old?.path || f.path?.toString;
    const status = (f.status || f.type || "").toLowerCase();
    const changeType = f.new_file || ["added","add","copy"].includes(status) ? "add" :
      f.deleted_file || ["removed","delete","deleted"].includes(status) ? "delete" :
      f.renamed_file || ["renamed","move"].includes(status) ? "rename, edit" : "edit";
    return {changeTrackingId:i+1,changeType,originalPath:prev && "/"+prev,item:{path:"/"+path}};
  }
  async function compare(from,to) {
    const pair = enc(from)+"..."+enc(to);
    if (gh) {
      const data = await call("/compare/"+pair);
      return {changes:data.files.map(change),ahead:data.ahead_by,behind:data.behind_by,commits:data.commits.map(commit),base:data.merge_base_commit.sha};
    }
    if (gl) {
      const data = await call("/repository/compare?"+new URLSearchParams({from,to}));
      return {changes:data.diffs.map(change),commits:data.commits.map(commit),ahead:data.commits.length,behind:"—"};
    }
    const files = bb ? await list("/diffstat/"+enc(to)+".."+enc(from)) : await list("/compare/changes",{from:to,to:from});
    return {changes:files.map(change),commits:[],ahead:"—",behind:"—"};
  }
  const rawFile = (path,sha) => call(gh ? "/contents/"+filePath(path)+"?ref="+enc(sha) :
    gl ? "/repository/files/"+enc(path.replace(/^\//,""))+"/raw?ref="+enc(sha) :
    bb ? "/src/"+enc(sha)+"/"+filePath(path) : "/raw/"+filePath(path)+"?at="+enc(sha),"GET",undefined,true);
  const branchesPath = gh ? "/branches" : gl ? "/repository/branches" : bb ? "/refs/branches" : "/branches";
  const branchRows = async () => (await list(branchesPath)).map(b=>({name:b.name || b.displayId,
    commit:commit(b.commit || b.target || {id:b.latestCommit}),aheadCount:"—",behindCount:"—"}));
  const me = async () => user(await request(dc ? "/users/"+enc(settings.account) : "/user"));

  const issue = id => "/issues/"+enc(id);
  const threadPath = (id,tid) => gl ? prPath(id)+"/discussions/"+enc(tid) : prPath(id)+"/comments/"+enc(tid);
  function comment(c) {
    return {id:c.id,content:c.body ?? c.content?.raw ?? c.text ?? "",author:user(c.author || c.user),
      publishedDate:date(c.created_at || c.created_on || c.createdDate),isDeleted:c.deleted,commentType:1,version:c.version};
  }
  function thread(id,comments,position,resolved=false) {
    const path = position?.path || position?.new_path || position?.old_path;
    const right = position?.to || position?.new_line || (position?.side !== "LEFT" && position?.line);
    const left = position?.from || position?.old_line || position?.line;
    return {id,comments:comments.map(comment),status:resolved?"fixed":"active",
      threadContext:path ? {filePath:"/"+path,...(right ? {rightFileStart:{line:right}} : {leftFileStart:{line:left}})} : null};
  }
  async function threads(id) {
    const path = prPath(id);
    if (gl) return (await list(path+"/discussions")).map(d=>thread(d.id,d.notes.filter(n=>!n.system),d.notes[0]?.position,d.notes[0]?.resolved));
    if (dc) {
      const flatten = c => [c,...(c.comments || []).flatMap(flatten)];
      return (await list(path+"/activities")).filter(a=>a.comment && a.action === "COMMENTED")
        .map(a=>thread(a.comment.id,flatten(a.comment),a.commentAnchor,a.comment.state === "RESOLVED"));
    }
    const comments = await list(path+"/comments");
    const roots = new Map();
    for (const c of comments) {
      const parent = c.in_reply_to_id || c.parent?.id;
      const key = roots.get(parent) || parent || c.id;
      roots.set(c.id,key);
    }
    const result = comments.filter(c=>roots.get(c.id) === c.id).map(c=>thread(c.id,
      comments.filter(r=>roots.get(r.id)===c.id),bb ? c.inline : c,!!c.resolution));
    if (gh) {
      const [general,reviews] = await Promise.all([list(issue(id)+"/comments"),list(path+"/reviews")]);
      result.push(...general.map(c=>thread("issue-"+c.id,[c])),...reviews.filter(r=>r.body).map(r=>thread("review-"+r.id,[{...r,created_at:r.submitted_at}])));
    }
    return result;
  }
  async function createThread(id,b) {
    const text = b.comments[0].content, ctx = b.threadContext, path = prPath(id);
    if (!ctx) return call(gh ? issue(id)+"/comments" : path+(gl?"/discussions":"/comments"),"POST",
      bb ? {content:{raw:text}} : dc ? {text} : {body:text});
    const file = ctx.filePath.slice(1), right = !!ctx.rightFileStart;
    const start = (ctx.rightFileStart || ctx.leftFileStart).line, line = (ctx.rightFileEnd || ctx.leftFileEnd).line;
    if (bb) return call(path+"/comments","POST",{content:{raw:text},inline:{path:file,[right?"to":"from"]:line}});
    const pr = await call(path);
    if (gh) {
      const side = right ? "RIGHT" : "LEFT";
      return call(path+"/comments","POST",{body:text,path:file,commit_id:pr.head.sha,line,side,...(start<line && {start_line:start,start_side:side})});
    }
    if (gl) return call(path+"/discussions","POST",{body:text,position:{...pr.diff_refs,position_type:"text",old_path:file,new_path:file,[right?"new_line":"old_line"]:line}});
    return call(path+"/comments","POST",{text,anchor:{path:file,line,lineType:right?"ADDED":"REMOVED",fileType:right?"TO":"FROM"}});
  }
  async function editComment(id,tid,cid,content) {
    const path = gh ? (String(tid).startsWith("issue-") ? "/issues" : "/pulls")+"/comments/"+cid :
      gl ? threadPath(id,tid)+"/notes/"+cid : threadPath(id,cid);
    const version = dc ? (await call(path)).version : undefined;
    if (content === undefined) return call(path+(dc?"?version="+version:""),"DELETE");
    return call(path,gh?"PATCH":"PUT",bb?{content:{raw:content}}:dc?{version,text:content}:{body:content});
  }
  async function reviewers(id,uid,remove) {
    const path = prPath(id);
    if (gh) return call(path+"/requested_reviewers",remove?"DELETE":"POST",{reviewers:[uid]});
    const p = await call(path);
    const ids = (p.reviewers || []).map(r=>user(r.user || r).id).filter(i=>i!==uid);
    if (!remove) ids.push(uid);
    return call(path,"PUT",gl ? {reviewer_ids:ids.map(Number)} :
      bb ? {reviewers:ids.map(uuid=>({uuid}))} : {version:p.version,title:p.title,reviewers:ids.map(name=>({user:{name}}))});
  }
  async function setReviewer(id,uid,b) {
    if ("isRequired" in b) return reviewers(id,uid,false);
    const path = prPath(id), approve = b.vote === 10;
    if (gh) return call(path+"/reviews","POST",{commit_id:b.sha,event:approve?"APPROVE":"REQUEST_CHANGES",body:approve?undefined:"Changes requested."});
    if (gl) return call(path+(approve?"/approve":"/unapprove"),"POST",approve && b.sha ? {sha:b.sha} : undefined);
    if (bb) {
      const withdrawChanges = b.vote===0 && (await pull(id)).reviewers.some(r=>r.id===uid && r.vote===-10);
      return call(path+(b.vote === -10 || withdrawChanges ? "/request-changes" : "/approve"),b.vote===0?"DELETE":"POST");
    }
    return call(path+"/participants/"+enc(uid),"PUT",{user:{slug:uid},lastReviewedCommit:b.sha,status:approve?"APPROVED":b.vote===0?"UNAPPROVED":"NEEDS_WORK"});
  }
  async function update(id,b) {
    const path = prPath(id);
    if (b.autoCompleteSetBy) return unsupported("auto-merge");
    const current = await call(path);
    if (b.status === "completed") {
      const o = b.completionOptions, sha = b.lastMergeSourceCommit.commitId;
      if (sha !== normalize(current).lastMergeSourceCommit.commitId) throw Error("Source changed. Reload before merging.");
      if (gh) {
        const data = await call(path+"/merge","PUT",{sha,merge_method:o.squashMerge?"squash":o.mergeStrategy==="rebase"?"rebase":"merge",commit_message:o.mergeCommitMessage});
        if (!data.merged) throw Error(data.message || "Merge declined.");
        return;
      }
      if (gl) return call(path+"/merge","PUT",{sha,squash:o.squashMerge,merge_commit_message:o.mergeCommitMessage,should_remove_source_branch:o.deleteSourceBranch});
      if (bb) return call(path+"/merge","POST",{merge_strategy:o.squashMerge?"squash":"merge_commit",message:o.mergeCommitMessage,close_source_branch:o.deleteSourceBranch});
      return call(path+"/merge?version="+current.version,"POST",{message:o.mergeCommitMessage,strategyId:o.squashMerge?"squash":"no-ff"});
    }
    const target = branch(b.targetRefName);
    const fields = {...(b.title && {title:b.title}),...(b.description !== undefined && {description:b.description})};
    if (gh) {
      if ("isDraft" in b) return unsupported("changing draft status");
      return call(path,"PATCH",{title:b.title,body:b.description,base:target || undefined,state:b.status && (b.status==="active"?"open":"closed")});
    }
    if (gl) return call(path,"PUT",{...fields,target_branch:target || undefined,state_event:b.status && (b.status==="active"?"reopen":"close"),
      ...("isDraft" in b && {title:(b.isDraft?"Draft: ":"")+current.title.replace(/^(Draft:|\[Draft\]|\(Draft\)|WIP:)\s*/i,"")})});
    if (b.status) {
      if (bb && b.status==="active") return unsupported("reopening declined pull requests");
      return call(path+(b.status==="active"?"/reopen":"/decline")+(dc?"?version="+current.version:""),"POST");
    }
    if (bb) return call(path,"PUT",{...fields,draft:b.isDraft,...(target && {destination:{branch:{name:target}}})});
    // Data Center replaces these fields on PUT, so send back what this edit does not change.
    return call(path,"PUT",{version:current.version,title:current.title,description:current.description,
      reviewers:(current.reviewers || []).map(r=>({user:{name:r.user.name}})),...fields,draft:b.isDraft,
      ...(target && {toRef:{id:ref(target),repository:current.toRef.repository}})});
  }
  async function create(b) {
    const from = branch(b.sourceRefName), to = branch(b.targetRefName), ids = b.reviewers.map(r=>r.id);
    const fields = {title:b.title,description:b.description};
    const data = gh ? {title:b.title,body:b.description,head:from,base:to,draft:b.isDraft} :
      gl ? {...fields,title:(b.isDraft?"Draft: ":"")+b.title,source_branch:from,target_branch:to,reviewer_ids:ids.map(Number)} :
      bb ? {...fields,draft:b.isDraft,source:{branch:{name:from}},destination:{branch:{name:to}},reviewers:ids.map(uuid=>({uuid}))} :
      {...fields,draft:b.isDraft,fromRef:{id:ref(from)},toRef:{id:ref(to)},reviewers:ids.map(name=>({user:{name}}))};
    const result = normalize(await call(pulls,"POST",data));
    if (gh && ids.length) await call(prPath(result.pullRequestId)+"/requested_reviewers","POST",{reviewers:ids})
      .catch(()=>{throw Error("Created #"+result.pullRequestId+" but could not assign reviewers. Open it in the inbox.");});
    return result;
  }

  async function statuses(id) {
    const sha = normalize(await call(prPath(id))).lastMergeSourceCommit.commitId;
    const data = gh ? [...await list("/commits/"+enc(sha)+"/statuses"),...(await call("/commits/"+enc(sha)+"/check-runs")).check_runs] :
      gl ? await list(prPath(id)+"/pipelines") : bb ? await list(prPath(id)+"/statuses") :
      await list("/commits/"+enc(sha)+"/builds");
    const seen = new Set();
    return data.map(s=>({context:{name:s.name || s.context || s.key || "Pipeline"},state:s.conclusion || s.state || s.status,
      description:s.description,targetUrl:s.details_url || s.target_url || s.web_url || s.url}))
      .filter(s=>!seen.has(s.context.name) && seen.add(s.context.name));
  }
  const states = {active:gh?"open":gl?"opened":"OPEN",completed:gh?"closed":gl?"merged":"MERGED",abandoned:gh?"closed":gl?"closed":"DECLINED"};
  async function inbox(status, onPage) {
    const found = new Map();
    let done = 0;
    const read = rows => {
      for (; done < rows.length; done++) {
        const pr = normalize(rows[done]);
        if (pr.status === status) found.set(pr.pullRequestId,pr);
      }
      return [...found.values()];
    };
    return read(await list(pulls,{state:states[status],...(gl && {scope:"all"})},false,onPage && (rows=>onPage(read(rows)))));
  }
  async function labels(id) {
    if (!gh && !gl) return readStore("tags."+id,[]).map(name=>({name}));
    return normalize(await call(prPath(id))).labels;
  }
  async function label(id,value,remove) {
    if (gh) return call(issue(id)+"/labels"+(remove?"/"+enc(value):""),remove?"DELETE":"POST",remove?undefined:{labels:[value]});
    if (gl) return call(prPath(id),"PUT",{[remove?"remove_labels":"add_labels"]:value});
    const tags = new Set(readStore("tags."+id,[]));
    if (remove) tags.delete(value); else tags.add(value);
    writeStore("tags."+id,[...tags]);
  }
  async function history(path,sha,top=50,skip=0) {
    const page = 1+Math.floor(skip/top);
    const file = path ? path.slice(1) : "";
    const data = await call(gh ? "/commits?"+new URLSearchParams({sha,page,per_page:top,...(file && {path:file})}) :
      gl ? "/repository/commits?"+new URLSearchParams({ref_name:sha,page,per_page:top,...(file && {path:file})}) :
      bb ? "/commits/"+enc(sha)+"?"+new URLSearchParams({page,pagelen:top,...(file && {path:file})}) :
      "/commits?"+new URLSearchParams({until:sha,start:skip,limit:top,...(file && {path:file})}));
    return (Array.isArray(data)?data:data.values).map(commit);
  }
  async function branchFiles(sha,folder) {
    const path = filePath(folder);
    const items = gh ? await call("/contents/"+path+"?ref="+enc(sha)) :
      gl ? await list("/repository/tree",{ref:sha,path:folder.slice(1)}) :
      bb ? await list("/src/"+enc(sha)+"/"+path) :
      (await call("/browse/"+path+"?at="+enc(sha)+"&limit=1000")).children.values;
    return items.map(f=>({path:"/"+(dc?f.path.toString:f.path),isFolder:["dir","tree","commit_directory","DIRECTORY"].includes(f.type)}));
  }
  const branchTip = async name => (await branchRows()).find(b=>b.name===name)?.commit.commitId;
  async function createBranch(name,source) {
    const sha = await branchTip(source);
    if (!sha) throw Error("Source branch not found.");
    return call(gh?"/git/refs":branchesPath,"POST",gh?{ref:ref(name),sha}:gl?{branch:name,ref:sha}:bb?{name,target:{hash:sha}}:{name,startPoint:sha});
  }
  async function repository() {
    const r = await call("");
    const name = dc ? (await call("/branches/default")).displayId : r.default_branch || r.mainbranch?.name;
    return {id:r.id || r.uuid,name:r.name,defaultBranch:name && ref(name)};
  }
  async function repositories() {
    const rows = gh ? await list("/user/repos",{},true) : gl ? await list("/projects",{membership:true},true) :
      bb ? await list("/repositories/"+enc(owner),{},true) : await list("/projects/"+enc(owner)+"/repos",{},true);
    return rows.map(r=>({name:r.slug || r.path || r.name,project:r.owner?.login || r.namespace?.full_path || owner}));
  }
  async function identities(text) {
    const people = gh ? await list("/collaborators") : gl ? await list("/members/all",{query:text}) :
      bb ? (await list("/workspaces/"+enc(owner)+"/members",{},true)).map(m=>m.user) : await list("/users",{filter:text},true);
    return people.map(user).filter(u=>(u.displayName+" "+u.uniqueName).toLowerCase().includes(text.trim().toLowerCase()));
  }
  async function bitbucketChanges(id) {
    // The pull request diffstat URL redirects. Request the repository endpoint directly.
    const p = normalize(await call(prPath(id)));
    return list("/diffstat/"+enc(p.lastMergeSourceCommit.commitId)+".."+enc(p.lastMergeTargetCommit.commitId),{topic:true});
  }
  const mapped = {...api};
  // Never fall through to an Azure endpoint for an unsupported operation.
  for (const key of Object.keys(mapped)) mapped[key] = async () => unsupported(key);
  return Object.assign(mapped,{
    me,myGroups:async()=>[],collections:async()=>[providerNames[provider]],repositories,identities,
    nameMentions:async()=>{},workItems:async()=>[],forks:async()=>[],template:async()=>"",
    list:inbox,pr:pull,create,update,labels,addLabel:(id,n)=>label(id,n,false),removeLabel:(id,n)=>label(id,n,true),
    setReviewer,removeReviewer:(id,uid)=>reviewers(id,uid,true),
    threads,createThread,editComment,deleteComment:(id,tid,cid)=>editComment(id,tid,cid),
    async reply(id,tid,b) {
      if (gl) return call(threadPath(id,tid)+"/notes","POST",{body:b.content});
      if (gh) return String(tid).includes("-") ? call(issue(id)+"/comments","POST",{body:b.content}) :
        call(threadPath(id,tid)+"/replies","POST",{body:b.content});
      return call(prPath(id)+"/comments","POST",{parent:{id:tid},...(dc?{text:b.content}:{content:{raw:b.content}})});
    },
    async threadStatus(id,tid,status) {
      if (gl) return call(threadPath(id,tid),"PUT",{resolved:status==="fixed"});
      if (bb) return call(threadPath(id,tid)+"/resolve",status==="fixed"?"POST":"DELETE");
      return unsupported("thread resolution");
    },
    statuses,async policies(pr) {
      const checks = await statuses(pr.pullRequestId);
      return checks.map(s=>({configuration:{type:{displayName:s.context.name},isBlocking:false},status:s.state}));
    },
    async conflicts(id) {
      const p = await call(prPath(id));
      return p.has_conflicts || p.mergeable_state==="dirty" ? [{message:"Merge conflicts"}] : [];
    },
    async iterations(id) {
      const p = await call(prPath(id)), pr = normalize(p);
      let base = p.diff_refs?.base_sha || pr.lastMergeTargetCommit.commitId;
      if (gh) base = (await compare(base,pr.lastMergeSourceCommit.commitId)).base;
      if (bb) base = (await call("/merge-base/"+enc(pr.lastMergeSourceCommit.commitId)+".."+enc(base))).hash;
      return [{id:1,createdDate:date(p.updated_at || p.updated_on || p.updatedDate),author:pr.createdBy,
        sourceRefCommit:pr.lastMergeSourceCommit,targetRefCommit:pr.lastMergeTargetCommit,commonRefCommit:{commitId:base}}];
    },
    async changes(id) {
      const path = prPath(id);
      const files = gh ? await list(path+"/files") : gl ? await list(path+"/diffs") :
        bb ? await bitbucketChanges(id) : await list(path+"/changes");
      return files.map(change);
    },
    async content(path,sha) {
      const blob = await rawFile(path,sha);
      if (blob.size > 2_000_000) return {large:true};
      const text = await blob.text();
      return text.includes("\0") ? {binary:true} : {text};
    },
    async image(path,sha) { return URL.createObjectURL(await rawFile(path,sha)); },
    async commits(id) { return (await list(prPath(id)+"/commits")).map(commit); },
    async commit(sha) {
      const c = await call((gl?"/repository/commits/":bb?"/commit/":"/commits/")+enc(sha));
      const parent = c.parents?.[0]?.sha || c.parents?.[0]?.id || c.parents?.[0]?.hash || c.parent_ids?.[0];
      const changes = gh ? c.files.map(change) : gl ? (await list("/repository/commits/"+enc(sha)+"/diff")).map(change) :
        bb ? (await list("/diffstat/"+enc(sha))).map(change) : (await list("/commits/"+enc(sha)+"/changes")).map(change);
      return {parent,changes};
    },
    repository,branchTip,branchFiles,branchStats:branchRows,createBranch,history,
    branches:async()=> (await branchRows()).map(b=>b.name),
    branchHistory:(sha,skip)=>history("",sha,50,skip),branchChanges:compare,
    compareBranches:(source,target)=>compare(branch(target),branch(source)),
    duplicates:async(source,target)=>(await inbox("active")).filter(p=>p.sourceRefName===source && p.targetRefName===target),
    async containsCommit(tip,sha) {
      if (tip===sha) return true;
      if (gh) return (await compare(sha,tip)).behind === 0;
      if (gl) return (await call("/repository/merge_base?refs[]="+enc(tip)+"&refs[]="+enc(sha))).id === sha;
      if (bb) return (await call("/merge-base/"+enc(tip)+".."+enc(sha))).hash === sha;
      return unsupported("branch ancestry");
    },
    async deleteBranch(name,expectedTip) {
      const current = await branchTip(name);
      if (!expectedTip || current !== expectedTip) throw Error("Branch changed. Refresh before deleting.");
      if (gh) return call("/git/refs/heads/"+filePath(name),"DELETE");
      if (gl || bb) return call(branchesPath+"/"+enc(name),"DELETE");
      return unsupported("deleting branches");
    },
    async setDefaultBranch(name) {
      if (gh) return call("","PATCH",{default_branch:name});
      if (gl) return call("","PUT",{default_branch:name});
      if (dc) return call("/branches/default","PUT",{id:ref(name)});
      return call("","PUT",{mainbranch:{name}});
    }
  });
}
if (external) Object.assign(api,providerApi());
