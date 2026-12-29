const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { build } = require('esbuild');

test('聊天记录来源保留到对应请求完成或取消，不受启动耗时影响', async () => {
  const output = await build({ absWorkingDir: path.resolve(__dirname, '..'), entryPoints: ['src/preload/index.ts'], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['electron'] });
  const ipcRenderer = new EventEmitter();
  let api;
  const electron = { ipcRenderer, contextBridge: { executeInMainWorld() {}, exposeInMainWorld(_name, value) { api = value; } } };
  let now = 0;
  class Clock extends Date { static now() { return now; } }
  const context = { module: { exports: {} }, require: name => name === 'electron' ? electron : require(name), Date: Clock, globalThis: null };
  context.globalThis = context;
  vm.runInNewContext(output.outputFiles[0].text, context);
  const request = id => ({ requestId: id, record: { msgId: 'nested' }, root: { peerUid: 'outer', chatType: 2 } });
  ipcRenderer.emit('record-columns:forward-request', {}, request('first'));
  now = 60000;
  assert.equal(api.getRecordForwardSource('nested').peerUid, 'outer');
  assert.equal(api.getRecordForwardSource('nested').peerUid, 'outer');
  ipcRenderer.emit('record-columns:forward-cancel', {}, 'other');
  assert.equal(api.getRecordForwardSource('nested').peerUid, 'outer');
  ipcRenderer.emit('record-columns:forward-cancel', {}, 'first');
  assert.equal(api.getRecordForwardSource('nested'), undefined);
  ipcRenderer.emit('record-columns:forward-request', {}, request('second'));
  ipcRenderer.emit('lite_tools.recordForwardDone', {}, 'first');
  assert.equal(api.getRecordForwardSource('nested').peerUid, 'outer');
  ipcRenderer.emit('lite_tools.recordForwardDone', {}, 'second');
  assert.equal(api.getRecordForwardSource('nested'), undefined);
});
