import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../../outputs/review-inbox/diff.js",import.meta.url),"utf8");
const {diffRows,markChanges} = vm.runInNewContext(source+"\n({diffRows,markChanges})");
// Each changed line as [type, changed parts], or [type, null] when the full line is highlighted.
const marked = (before, after) => {
  const rows = diffRows(before,after,false);
  markChanges(rows);
  return JSON.parse(JSON.stringify(rows.filter(r=>r.type!==" ").map(r=>[r.type,r.marks?r.marks.map(([from,to])=>r.text.slice(from,to)):null])));
};

test("import split over several lines marks only the new name",()=>{
  assert.deepEqual(marked("import { Text, Icon, Button, View } from 'lib';",
    "import {\n  Text,\n  Icon,\n  Button,\n  View,\n  useAppSafeAreaInsets,\n} from 'lib';"),
  [["-",[]],["+",[]],["+",[]],["+",[]],["+",[]],["+",[","]],["+",null],["+",[]]]);
});
test("one changed word on a line",()=>{
  assert.deepEqual(marked("const total = price + tax;","const total = price + fee;"),[["-",["tax"]],["+",["fee"]]]);
});
test("new and unrelated lines are highlighted in full",()=>{
  assert.deepEqual(marked("a\nb","a\nnew line\nb"),[["+",null]]);
  assert.deepEqual(marked("return cache.get(key);","throw new Error('missing');"),[["-",null],["+",null]]);
});
