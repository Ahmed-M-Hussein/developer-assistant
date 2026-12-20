const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');

test('the queue button copies only the branch and opens a fixed NitroHub URL', async () => {
  const handlers = new Map();
  const events = [];
  const electron = {
    app: { requestSingleInstanceLock: () => false, quit() {} },
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    clipboard: { writeText: text => events.push(text) },
    shell: { openExternal: async url => events.push(url) },
  };
  const source = fs.readFileSync(require.resolve('../Tools/release-merger/main.js'), 'utf8');
  vm.runInNewContext('(function () {' + source + '\n})()', {
    process: { platform: 'win32' },
    require: name => name === 'electron' ? electron : name === './ai' ? {} : require(name),
  });
  const open = branch => handlers.get('openNitroHubQueue')(null, branch);
  assert.equal((await open('  ')).ok, false);
  assert.equal((await open('one\ntwo')).ok, false);
  assert.equal((await open(' release/2.4#rc1 ')).ok, true);
  assert.deepEqual(events, ['release/2.4#rc1', 'nitrohub://queue']);
  electron.shell.openExternal = async () => { throw Error('No handler'); };
  assert.match((await open('release/next')).error, /Branch copied/);
  assert.equal(events.at(-1), 'release/next');
});
