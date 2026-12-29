import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempDisposableSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "esbuild";
import sharp from "sharp";
import { minify } from "terser";

const target = process.argv[2] ?? "chrome";
assert.ok(["chrome","firefox","intellij"].includes(target),"Build target must be chrome, firefox or intellij");
const firefox = target === "firefox", intellij = target === "intellij";
const extensionProtocol = firefox ? "moz-extension:" : "chrome-extension:";
const browserName = firefox ? "Firefox" : "Chrome";
const firefoxMinimum = "140.0";

const output = fileURLToPath(new URL("../../outputs/",import.meta.url));
const read = file => readFileSync(join(output,"review-inbox",file),"utf8");
const manifest = JSON.parse(read("manifest.json"));
assert.equal(manifest.manifest_version,3);
assert.equal(manifest.host_permissions,undefined);
assert.deepEqual(manifest.optional_host_permissions,["https://*/*","http://*/*"]);
assert.match(manifest.version,/^\d+(?:\.\d+){0,3}$/);
if (firefox) {
  manifest.background = { scripts: [manifest.background.service_worker] };
  manifest.browser_specific_settings = {
    gecko: { id: "azure-review-desk@extension", strict_min_version: firefoxMinimum }
  };
}
using staging = mkdtempDisposableSync(join(tmpdir(),"azure-review-desk-"));
const stage = staging.path;
const files = [];
function emit(file,content) {
  if (typeof content === "string") {
    assert.doesNotMatch(content,/sourceMappingURL|sample-self|reviewDesk\.sample|resetSample|sample data|BEGIN .*PRIVATE KEY/i,file);
    assert.doesNotMatch(content,/\/Users\//,file);
  }
  const path = join(stage,file);
  writeFileSync(path,content,{mode:0o644,flag:"wx"});
  utimesSync(path,946684800,946684800);
  files.push(file);
}

// Each page has its own lexical scope. Share the data layer once in the archive.
const entries = [];
for (const page of ["index","pr","branches","release","settings"]) {
  let html = read(page + ".html");
  const deferred = /<script defer src="([a-z]+\.js)"><\/script>/g;
  const scripts = Array.from(html.matchAll(deferred),match=>match[1]);
  assert.deepEqual(scripts.slice(0,3),["common.js","data.js","providers.js"]);
  assert.ok(scripts.length > 2);
  const body = scripts.slice(3).filter(file => file !== "diff.js").map(read).join("\n;\n");
  entries.push('case "/' + page + '.html": (()=>{\n' + body + '\n})();break;');
  html = html.replace(deferred,"").replace("</head>",'<script defer src="app.js"></script></head>')
    .replace('<link rel="stylesheet" href="desk.css">',"")
    .replace(/<details id="setup"[^>]*>[\s\S]*?<\/details>/,"");
  if (intellij) {
    html = html.replace('<script src="theme.js">','<script src="ide.js"></script><script src="theme.js">');
    assert.ok(html.includes("ide.js"),page);
    if (page === "settings") {
      // Azure DevOps only for now. The embedded browser has no download handling, so export stays hidden.
      html = html.replace(/<option value="(?!azure")[a-z]+">[^<]*<\/option>\s*/g,"").replace('<button id="exportSettings"','<button hidden id="exportSettings"');
      assert.equal(html.match(/<option /g).length,1);
      assert.ok(html.includes("<button hidden"));
    }
  }
  emit(page + ".html",html);
}
const mode = 'const live = location.protocol === "chrome-extension:";';
const common = read("common.js");
assert.ok(common.includes(mode),"Check the production mode switch in common.js");
// Refuse to contact Azure if someone opens the extracted HTML as a local file.
const installMessage = intellij ? "Open Review Desk from its IDE tool window." : `Install Review Desk as a ${browserName} extension to open this page.`;
const installed = intellij ? "globalThis.reviewDeskIde" : `location.protocol === ${JSON.stringify(extensionProtocol)}`;
const app = [
  '"use strict";',
  `if (!(${installed})) {document.body.textContent=${JSON.stringify(installMessage)};return;}`,
  common.replace(mode,"const live = true;"),
  read("data.js"),read("providers.js"),
  read("diff.js"),
  "switch (location.pathname) {",...entries,"}"
].join("\n");
const host = intellij ? ["ide.js",readFileSync(new URL("../../intellij/ide.js",import.meta.url),"utf8")] : ["open.js",read("open.js")];
for (const [name,source] of [["app.js",app],["theme.js",read("theme.js")],host]) {
  const result = await minify("(()=>{\n" + source + "\n})();",{ecma:2022,compress:{passes:2},format:{comments:false}});
  emit(name,result.code);
}
const css = await transform(read("style.css") + "\n" + read("desk.css"),{
  loader:"css",minify:true,legalComments:"none",target:firefox ? `firefox${firefoxMinimum}` : "chrome105"
});
assert.deepEqual(css.warnings,[]);
emit("style.css",css.code);

// The IntelliJ plugin packs the pages as resources, so it needs a folder rather than an archive.
if (intellij) {
  const pages = fileURLToPath(new URL("../../intellij/build/pages/review-desk/",import.meta.url));
  rmSync(pages,{recursive:true,force:true});
  cpSync(stage,pages,{recursive:true});
  console.log(pages);
  staging.remove();
  process.exit();
}

const icon = readFileSync(new URL("./icon.svg",import.meta.url));
manifest.icons = {};
for (const size of [16,32,48,128]) {
  const name = "icon-" + size + ".png";
  emit(name,await sharp(icon).resize(size,size).png().toBuffer());
  manifest.icons[size] = name;
}
manifest.action.default_icon = manifest.icons;
emit("manifest.json",JSON.stringify(manifest,null,2) + "\n");

// Zip only the explicit output files. Never include the workspace or a previous build.
const archive = process.platform === "win32" ? execFileSync("tar.exe",["--format","zip","-cf","-",...files.sort()],{cwd:stage}) : execFileSync("zip",["-X","-q","-9","-",...files.sort()],{
  cwd:stage,env:{PATH:process.env.PATH,TZ:"UTC"}
});
const filename = "Review-Desk-" + manifest.version + (firefox ? "-Firefox" : "") + ".zip";
const dest = join(output,"private-distribution");
mkdirSync(dest,{recursive:true});
writeFileSync(join(dest,filename),archive);
const hash = createHash("sha256").update(archive).digest("hex");
writeFileSync(join(dest,filename + ".sha256"),hash + "  " + filename + "\n");
if (process.argv.includes("--catalog")) {
  const catalog = join(output,"../downloads");
  mkdirSync(catalog,{recursive:true});
  writeFileSync(join(catalog,filename),archive);
}
console.log(join(dest,filename),archive.length,"bytes",hash);
