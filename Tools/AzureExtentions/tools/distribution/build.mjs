import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempDisposableSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "esbuild";
import sharp from "sharp";
import { minify } from "terser";

const target = process.argv[2] ?? "chrome";
assert.ok(["chrome","firefox","intellij","vscode"].includes(target),"Build target must be chrome, firefox, intellij or vscode");
const firefox = target === "firefox", intellij = target === "intellij", vscode = target === "vscode", editor = intellij || vscode;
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
  entries.push('case "' + page + '.html": (()=>{\n' + body + '\n})();break;');
  html = html.replace(deferred,"").replace("</head>",'<script defer src="app.js"></script></head>')
    .replace('<link rel="stylesheet" href="desk.css">',"")
    .replace(/<details id="setup"[^>]*>[\s\S]*?<\/details>/,"");
  if (editor) {
    html = html.replace('<script src="theme.js">','<script src="ide.js"></script><script src="theme.js">');
    assert.ok(html.includes("ide.js"),page);
    if (page === "settings") {
      // Azure DevOps only for now.
      html = html.replace(/<option value="(?!azure")[a-z]+">[^<]*<\/option>\s*/g,"");
      assert.equal(html.match(/<option /g).length,1);
    }
  }
  emit(page + ".html",html);
}
const mode = 'const live = location.protocol === "chrome-extension:";';
const common = read("common.js");
assert.ok(common.includes(mode),"Check the production mode switch in common.js");
// Refuse to contact Azure if someone opens the extracted HTML as a local file.
const installMessage = editor ? "Open Review Desk from your editor." : `Install Review Desk as a ${browserName} extension to open this page.`;
const installed = editor ? "globalThis.reviewDeskIde" : `location.protocol === ${JSON.stringify(extensionProtocol)}`;
const app = [
  '"use strict";',
  `if (!(${installed})) {document.body.textContent=${JSON.stringify(installMessage)};return;}`,
  common.replace(mode,"const live = true;"),
  read("data.js"),read("providers.js"),
  read("diff.js"),
  "switch (location.pathname.split(\"/\").pop()) {",...entries,"}"
].join("\n");
const host = editor ? ["ide.js",readFileSync(new URL(`../../${target}/ide.js`,import.meta.url),"utf8")] : ["open.js",read("open.js")];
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
const dest = join(output,"private-distribution");
mkdirSync(dest,{recursive:true});

// A VSIX is a ZIP with the extension in a folder and two files that describe it.
if (vscode) {
  const source = new URL("../../vscode/",import.meta.url), info = JSON.parse(readFileSync(new URL("package.json",source),"utf8"));
  const pages = files.splice(0);
  mkdirSync(join(stage,"extension/pages"),{recursive:true});
  for (const file of pages) { renameSync(join(stage,file),join(stage,"extension/pages",file)); files.push("extension/pages/" + file); }
  for (const file of ["package.json","extension.js","server.js","azure.js","files.js"]) emit("extension/" + file,readFileSync(new URL(file,source),"utf8"));
  emit("extension/readme.md",readFileSync(new URL("INSTALL.md",source),"utf8"));
  emit("extension/icon.png",await sharp(icon).resize(128,128).png().toBuffer());
  emit("[Content_Types].xml",'<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    Object.entries({json:"application/json",js:"application/javascript",html:"text/html",css:"text/css",md:"text/markdown",png:"image/png",vsixmanifest:"text/xml"})
      .map(([extension,type]) => `<Default Extension=".${extension}" ContentType="${type}"/>`).join("") + "</Types>");
  emit("extension.vsixmanifest",`<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
<Metadata><Identity Language="en-US" Id="${info.name}" Version="${info.version}" Publisher="${info.publisher}"/><DisplayName>${info.displayName}</DisplayName>
<Description xml:space="preserve">${info.description}</Description><Tags>${info.keywords}</Tags><Categories>${info.categories}</Categories><GalleryFlags>Public Preview</GalleryFlags><Icon>extension/icon.png</Icon>
<Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="${info.engines.vscode}"/><Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="${info.extensionKind}"/>
<Property Id="Microsoft.VisualStudio.Services.Links.Source" Value="${info.repository.url}"/><Property Id="Microsoft.VisualStudio.Services.Links.Support" Value="${info.repository.url}/issues"/></Properties></Metadata>
<Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation><Dependencies/>
<Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
<Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/readme.md" Addressable="true"/>
<Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/icon.png" Addressable="true"/></Assets></PackageManifest>
`);
  const file = join(dest,"Review-Desk-" + info.version + "-VSCode.vsix");
  writeFileSync(file,zip());
  console.log(file);
  staging.remove();
  process.exit();
}

manifest.icons = {};
for (const size of [16,32,48,128]) {
  const name = "icon-" + size + ".png";
  emit(name,await sharp(icon).resize(size,size).png().toBuffer());
  manifest.icons[size] = name;
}
manifest.action.default_icon = manifest.icons;
emit("manifest.json",JSON.stringify(manifest,null,2) + "\n");

// Zip only the explicit output files. Never include the workspace or a previous build.
function zip() {
  return process.platform === "win32" ? execFileSync("tar.exe",["--format","zip","-cf","-",...files.sort()],{cwd:stage}) : execFileSync("zip",["-X","-q","-9","-",...files.sort()],{
    cwd:stage,env:{PATH:process.env.PATH,TZ:"UTC"}
  });
}
const archive = zip();
const filename = "Review-Desk-" + manifest.version + (firefox ? "-Firefox" : "") + ".zip";
writeFileSync(join(dest,filename),archive);
const hash = createHash("sha256").update(archive).digest("hex");
writeFileSync(join(dest,filename + ".sha256"),hash + "  " + filename + "\n");
if (process.argv.includes("--catalog")) {
  const catalog = join(output,"../downloads");
  mkdirSync(catalog,{recursive:true});
  writeFileSync(join(catalog,filename),archive);
}
console.log(join(dest,filename),archive.length,"bytes",hash);
