"use strict";
const { posix } = require("node:path");

// Finds the first of the paths (from the repository root) in the clone of the repository that contains one of the
// folders. Folders are VS Code URIs and fs is workspace.fs, so remote workspaces work too.
async function findLocalFile(folders, repository, paths, fs) {
  const type = uri => fs.stat(uri).then(stat => stat.type,() => 0); // 1 is a file, 2 a folder; links add 64.
  const isFile = async uri => (await type(uri) & 1) === 1;
  const read = async uri => Buffer.from(await fs.readFile(uri)).toString("utf8");
  const at = (uri, ...parts) => {
    const last = parts.at(-1).replaceAll("\\","/");
    return uri.with({path:posix.resolve(uri.path,...parts.slice(0,-1),/^[a-z]:\//i.test(last) ? "/" + last : last)});
  };
  async function cloneRoot(folder) {
    for (let uri = folder;; uri = at(uri,"..")) {
      if (await type(at(uri,".git"))) return uri;
      if (uri.path === "/" || uri.path === at(uri,"..").path) return folder;
    }
  }
  // Repository names in the clone's remote URLs. Empty when there is no Git configuration to read.
  async function remoteNames(root) {
    let git = at(root,".git");
    if (await isFile(git)) { // A worktree or submodule points to its Git folder; a worktree shares the main clone's configuration.
      git = at(root,(await read(git)).replace(/^gitdir:/,"").trim());
      if (await isFile(at(git,"commondir"))) git = at(git,(await read(at(git,"commondir"))).trim());
    }
    if (!await isFile(at(git,"config"))) return [];
    return [...(await read(at(git,"config"))).matchAll(/^\s*url\s*=\s*(\S.*?)\s*$/gm)].map(([,url]) => {
      const name = url.replace(/\/+$/,"").split(/[/:]/).pop().replace(/\.git$/,"");
      try { return decodeURIComponent(name); } catch { return name; }
    });
  }
  const roots = new Map();
  for (const folder of folders) { const root = await cloneRoot(folder); roots.set(root.toString(),root); }
  // Many repositories have the same file names, so do not open one from a clone of another repository.
  const clones = [];
  for (const root of roots.values()) {
    const names = await remoteNames(root);
    if (!names.length || names.some(name => name.toLowerCase() === repository.toLowerCase())) clones.push(root);
  }
  if (!clones.length) throw Error(`This window is not a clone of ${repository}. Open that repository's folder and try again.`);
  const relative = paths.map(path => path.replace(/^\/+/,"")).filter(Boolean);
  if (!relative.length) throw Error("No file was given.");
  for (const name of relative) for (const root of clones) {
    const file = root.with({path:posix.join(root.path,name)});
    if (name.includes("\\") || !file.path.startsWith(root.path.replace(/\/$/,"") + "/")) throw Error("Invalid file path.");
    if (await isFile(file)) return file;
  }
  throw Error(`${relative[0]} is not in your local copy. Check out the pull request's branch or pull the latest changes.`);
}
module.exports = {findLocalFile};
