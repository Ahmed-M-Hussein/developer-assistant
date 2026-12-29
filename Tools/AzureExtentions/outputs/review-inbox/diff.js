"use strict";
// ---------- diff ----------
function diffRows(before, after, ignoreWhitespace) {
  const a = before === "" ? [] : before.replace(/\r\n/g,"\n").replace(/\n$/,"").split("\n");
  const b = after === "" ? [] : after.replace(/\r\n/g,"\n").replace(/\n$/,"").split("\n");
  const key = ignoreWhitespace ? line => line.replace(/\s+/g,"") : line => line;
  const ka = a.map(key), kb = b.map(key);
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && start < endB && ka[start] === kb[start]) start++;
  while (endA > start && endB > start && ka[endA - 1] === kb[endB - 1]) { endA--; endB--; }
  const n = endA - start, m = endB - start;
  // Myers' O((N+M)·D) diff on the changed middle: fast when a big file has few changes.
  // Gives up (null, both versions shown in full) only when the files differ in more than 5000 lines.
  if (a.length + b.length > 200000) return null;
  const max = n + m, offset = max + 1, v = new Int32Array(2 * max + 3), trace = [];
  let done = n === 0 && m === 0;
  for (let d = 0; d <= max && !done; d++) {
    if (d > 5000) return null;
    trace.push(v.slice(offset - d - 1,offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && ka[start + x] === kb[start + y]) { x++; y++; }
      v[offset + k] = x;
      if (x >= n && y >= m) { done = true; break; }
    }
  }
  const middle = [];
  let x = n, y = m;
  for (let d = trace.length - 1; d >= 0; d--) {
    const prev = trace[d], get = k => prev[k + d + 1], k = x - y;
    const prevK = k === -d || (k !== d && get(k - 1) < get(k + 1)) ? k + 1 : k - 1;
    const prevX = get(prevK), prevY = prevX - prevK;
    while (x > prevX && y > prevY) { x--; y--; middle.push({type:" ",a:start + x + 1,b:start + y + 1,text:b[start + y]}); }
    if (d > 0) {
      if (x === prevX) { y--; middle.push({type:"+",b:start + y + 1,text:b[start + y]}); }
      else { x--; middle.push({type:"-",a:start + x + 1,text:a[start + x]}); }
    }
  }
  const rows = [];
  for (let i = 0; i < start; i++) rows.push({type:" ",a:i + 1,b:i + 1,text:b[i]});
  // Within a changed block, show removals before additions (like Git).
  middle.reverse();
  for (let i = 0; i < middle.length;) {
    if (middle[i].type === " ") { rows.push(middle[i++]); continue; }
    let j = i;
    while (j < middle.length && middle[j].type !== " ") j++;
    const block = middle.slice(i,j);
    rows.push(...block.filter(r => r.type === "-"),...block.filter(r => r.type === "+"));
    i = j;
  }
  for (let k = 0; k < a.length - endA; k++) rows.push({type:" ",a:endA + k + 1,b:endB + k + 1,text:b[endB + k]});
  return rows;
}
// Finds the changed parts of each changed block. The block is compared word by word across line breaks, so code that
// only moved to another line is not marked. Sets row.marks to the changed [start, end] ranges of row.text; rows without
// marks (new, deleted or mostly rewritten lines) are highlighted in full.
function markChanges(rows) {
  const tokens = side => side.flatMap(row => [...row.text.matchAll(/[\p{L}\p{N}_$]+|[^\s]/gu)]
    .map(m => ({row,text:m[0],start:m.index,end:m.index + m[0].length,changed:true})));
  const size = list => list.reduce((sum,t) => sum + t.text.length,0);
  for (let i = 0; i < rows.length;) {
    const removed = [], added = [];
    while (rows[i]?.type === "-") removed.push(rows[i++]);
    while (rows[i]?.type === "+") added.push(rows[i++]);
    if (!removed.length && !added.length) { i++; continue; }
    if (!removed.length || !added.length) continue;
    const a = tokens(removed), b = tokens(added);
    // Very large blocks stay fully highlighted: a word diff there is slow and hard to read.
    if (!a.length || !b.length || a.length + b.length > 4000) continue;
    for (const r of diffRows(a.map(t => t.text).join("\n"),b.map(t => t.text).join("\n"),false))
      if (r.type === " ") a[r.a - 1].changed = b[r.b - 1].changed = false;
    // Unrelated code shares only a few words by chance.
    if (size(a.filter(t => !t.changed)) * 2 < Math.min(size(a),size(b))) continue;
    const lines = new Map([...removed,...added].map(row => [row,[]]));
    for (const t of [...a,...b]) lines.get(t.row).push(t);
    for (const [row,list] of lines) {
      if (list.every(t => t.changed)) continue;
      row.marks = [];
      list.forEach((t,k) => {
        if (!t.changed) return;
        if (list[k - 1]?.changed) row.marks.at(-1)[1] = t.end;
        else row.marks.push([t.start,t.end]);
      });
    }
  }
}
// Diff table. Unified: old no. | new no. | line. Side by side: old no. | old line | new no. | new line.
// hooks.annotations maps "R:<line>" / "L:<line>" to nodes shown under that line (inline threads);
// hooks.onLine(side, line, rowElement) runs when a line number is clicked (start a comment there).
function renderDiff(rows, {split, collapse}, hooks = {}) {
  markChanges(rows);
  const items = [];
  if (split) {
    for (let i = 0; i < rows.length;) {
      if (rows[i].type === " ") { items.push({left:rows[i],right:rows[i],context:true}); i++; continue; }
      const removed = [], added = [];
      while (i < rows.length && rows[i].type === "-") removed.push(rows[i++]);
      while (i < rows.length && rows[i].type === "+") added.push(rows[i++]);
      for (let k = 0; k < Math.max(removed.length,added.length); k++) items.push({left:removed[k],right:added[k]});
    }
  } else rows.forEach(row => items.push({row,context:row.type === " "}));
  const columns = split ? 4 : 3;
  const table = element("table",null,"code difftable " + (split ? "split" : "unified"));
  // Fixed column widths, so a collapsed row at the top cannot stretch the line-number columns.
  const cols = element("colgroup");
  for (const kind of split ? ["num","","num",""] : ["num","num",""]) cols.append(element("col",null,kind));
  table.append(cols);
  const body = element("tbody");
  table.append(body);
  const annotations = hooks.annotations || new Map();
  const keysOf = item => split
    ? [item.left && "L:" + item.left.a,item.right && "R:" + item.right.b].filter(Boolean)
    : [item.row.type === "-" ? "L:" + item.row.a : "R:" + item.row.b];
  const num = (value, side, clickable = true) => {
    const td = element("td",value == null ? "" : String(value),"num");
    if (value != null && clickable && hooks.onLine) { td.dataset.side = side; td.dataset.line = value; td.title = "Add a comment on line " + value; }
    return td;
  };
  const cls = row => row?.type === "-" ? "removed" : row?.type === "+" ? "added" : null;
  const rowClass = row => [cls(row),row?.marks && "partial"].filter(Boolean).join(" ");
  const lineCell = (row, className, prefix = "") => {
    const td = element("td",prefix,className);
    let end = 0;
    for (const [from,to] of row.marks || []) { td.append(row.text.slice(end,from),element("mark",row.text.slice(from,to))); end = to; }
    td.append(row.text.slice(end));
    return td;
  };
  function draw(item) {
    const tr = element("tr");
    if (split) {
      tr.append(num(item.left?.a,"L"),item.left ? lineCell(item.left,rowClass(item.left)) : element("td","","empty"),
        num(item.right?.b,"R"),item.right ? lineCell(item.right,rowClass(item.right)) : element("td","","empty"));
    } else {
      const r = item.row;
      tr.className = rowClass(r);
      tr.append(num(r.type === "+" ? null : r.a,"L",r.type === "-"),num(r.type === "-" ? null : r.b,r.type === "-" ? "L" : "R"),
        lineCell(r,"text",r.type === " " ? "  " : r.type === "-" ? "− " : "+ "));
    }
    const nodes = [tr];
    for (const key of keysOf(item)) for (const note of annotations.get(key) || []) {
      const row = element("tr",null,"annotation"), td = element("td");
      td.colSpan = columns; td.append(note); row.append(td); nodes.push(row);
    }
    return nodes;
  }
  // A collapsed run of unchanged lines: a hunk header with buttons to reveal 20 lines above/below, or all of them.
  const step = 20;
  function gap(hidden, atStart, atEnd) {
    const holder = element("tr",null,"gap"), td = element("td");
    td.colSpan = columns; holder.append(td);
    const first = hidden[0], line = item => (item.row || item.right).b;
    const button = (label, title, reveal) => {
      const control = element("button",label,"expand"); control.type = "button"; control.title = title;
      control.onclick = () => holder.replaceWith(...reveal());
      return control;
    };
    const parts = [];
    if (hidden.length > step * 2) {
      if (!atStart) parts.push(button("↓ " + step,"Show " + step + " more lines below the change above",() => [...hidden.slice(0,step).flatMap(draw),gap(hidden.slice(step),false,atEnd)]));
      if (!atEnd) parts.push(button("↑ " + step,"Show " + step + " more lines above the change below",() => [gap(hidden.slice(0,-step),atStart,false),...hidden.slice(-step).flatMap(draw)]));
    }
    parts.push(button("⋯ Show " + hidden.length + " unchanged line" + (hidden.length > 1 ? "s" : ""),"Show all hidden lines",() => hidden.flatMap(draw)));
    const box = element("div",null,"gapbar");
    box.append(...parts,element("span","Lines " + line(first) + "–" + line(hidden[hidden.length - 1]),"gaplabel"));
    td.append(box);
    return holder;
  }
  const near = new Uint8Array(items.length);
  items.forEach((item,i) => {
    const keep = !item.context || keysOf(item).some(key => annotations.has(key));
    if (keep) for (let k = Math.max(0,i - 3); k <= Math.min(items.length - 1,i + 3); k++) near[k] = 1;
  });
  for (let i = 0; i < items.length;) {
    if (!collapse || near[i]) { body.append(...draw(items[i])); i++; continue; }
    let j = i;
    while (j < items.length && !near[j]) j++;
    body.append(gap(items.slice(i,j),i === 0,j === items.length));
    i = j;
  }
  if (hooks.onLine) table.addEventListener("click",event => {
    const cell = event.target.closest("td[data-line]");
    if (cell) hooks.onLine(cell.dataset.side,Number(cell.dataset.line),cell.closest("tr"));
  });
  return table;
}
// Returns {added, removed} line counts, or null for the large-file fallback.
function showComparison(target, before, after, prefs, hooks) {
  const rows = diffRows(before,after,prefs.ignoreWhitespace);
  if (!rows) {
    const grid = element("div",null,"versions");
    for (const [label,value] of [["Before",before],["After",after]]) {
      const column = element("section"); column.append(element("h3",label),element("pre",value || "(empty)","code")); grid.append(column);
    }
    target.append(element("p","Large change: showing both versions in full.","meta"),grid);
    return null;
  }
  if (!rows.some(r => r.type !== " ")) target.append(element("p",prefs.ignoreWhitespace && before !== after ? "Only whitespace changed." : "No text changes.","meta"));
  target.append(renderDiff(rows,prefs,hooks));
  const first = rows.findIndex(r => r.type !== " ");
  // line: where the first change is in the new file.
  return {line:rows.slice(Math.max(0,first)).find(r => r.b)?.b || 1,added:rows.filter(r => r.type === "+").length,removed:rows.filter(r => r.type === "-").length};
}
function diffPrefsBar(prefs, onChange) {
  const bar = element("div",null,"toolbar");
  const layout = element("select");
  layout.setAttribute("aria-label","Comparison layout");
  layout.add(new Option("Unified","unified")); layout.add(new Option("Side by side","split"));
  layout.value = prefs.split ? "split" : "unified";
  const box = (text, key) => {
    const label = element("label",null,"check"), input = element("input");
    input.type = "checkbox"; input.checked = !!prefs[key];
    input.onchange = () => { prefs[key] = input.checked; writeStore("diffPrefs",prefs); onChange(); };
    label.append(input," " + text); return label;
  };
  layout.onchange = () => { prefs.split = layout.value === "split"; writeStore("diffPrefs",prefs); onChange(); };
  bar.append(layout,box("Ignore whitespace","ignoreWhitespace"),box("Collapse unchanged lines","collapse"));
  return bar;
}
// ---------- blame ----------
const textLines = text => text === "" ? [] : text.replace(/\r\n/g,"\n").replace(/\n$/,"").split("\n");
// Origin of each line of versions[0].text, as an index into versions ([{text}] newest first, one per commit that
// touched the file). A line belongs to the newest version whose older neighbour lacks it; lines still present in the
// oldest version belong to it.
function blameLines(versions) {
  const owners = new Array(textLines(versions[0].text).length).fill(versions.length - 1);
  let pos = new Map(owners.map((_,i) => [i + 1,i])); // line number in versions[v] -> line index in versions[0]
  for (let v = 0; v < versions.length - 1 && pos.size; v++) {
    const rows = diffRows(versions[v + 1].text,versions[v].text,false);
    if (!rows) { for (const i of pos.values()) owners[i] = v; return owners; }
    const older = new Map();
    for (const row of rows) {
      if (!pos.has(row.b)) continue;
      if (row.type === "+") owners[pos.get(row.b)] = v;
      else if (row.type === " ") older.set(row.a,pos.get(row.b));
    }
    pos = older;
  }
  return owners;
}
// Bitbucket-style blame: commit author, date and message on the left of each block of lines from that commit.
function renderBlame(text, owners, commits, commitHref) {
  const table = element("table",null,"code blametable");
  const cols = element("colgroup");
  for (const kind of ["who","num",""]) cols.append(element("col",null,kind));
  const body = element("tbody");
  table.append(cols,body);
  textLines(text).forEach((line,i) => {
    const tr = element("tr");
    if (i === 0 || owners[i] !== owners[i - 1]) {
      let span = 1;
      while (owners[i + span] === owners[i]) span++;
      const c = commits[owners[i]], td = element("td",null,"who");
      td.rowSpan = span;
      tr.className = "blockstart";
      const top = element("div",null,"whotop");
      top.append(element("strong",c.author?.name || "Unknown"),element("span",displayDate(c.author?.date),"meta"));
      const sha = link(c.commitId.slice(0,8),commitHref(c.commitId),true); sha.className = "sha";
      const message = element("div",null,"whomsg");
      message.append(sha," " + (c.comment || "").split("\n")[0]);
      message.title = c.comment || "";
      td.append(top,message);
      tr.append(td);
    }
    tr.append(element("td",String(i + 1),"num"),element("td",line,"text"));
    body.append(tr);
  });
  return table;
}
