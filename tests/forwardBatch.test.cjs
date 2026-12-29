const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const { build } = require("esbuild");

const bundle = build({
  absWorkingDir: path.resolve(__dirname, ".."),
  entryPoints: ["src/main/modules/forwardBatch.ts"],
  bundle: true, write: false, format: "cjs", platform: "node", external: ["electron"],
}).then((result) => result.outputFiles[0].text);
const contact = (peerUid) => ({ chatType: 2, peerUid, guildId: "" });

async function createRig(failureId = "", options = {}) {
  const handlers = new Map(), receivers = [], senders = [], sent = [], progress = [], replies = [];
  const timers = new Map();
  let timerId = 0;
  const schedule = options.fakeTimers ? (callback) => { const id = ++timerId; timers.set(id, callback); return id; } : setTimeout;
  const cancel = options.fakeTimers ? (id) => timers.delete(id) : clearTimeout;
  const done = Promise.withResolvers();
  const target = Object.assign(new EventEmitter(), {
    id: 11,
    isDestroyed: () => false,
    send(channel, ...args) {
      for (const handler of [...senders]) if (handler(channel, ...args)?.action === "block") return;
      if (channel === "lite_tools.forwardBatch.result") {
        progress.push(args[0]);
        if (args[0].type === "done" || args[0].type === "error") done.resolve();
      } else if (channel === "RM_IPCFROM_MAIN11") replies.push(args[1]);
    },
  });
  const nativeSend = (event, metadata, request) => {
    const data = request.payload[0], destination = data.dstContact || data.dstContacts[0];
    sent.push({ destination, data });
    setImmediate(() => target.send("RM_IPCFROM_MAIN11", metadata, { result: destination.peerUid === failureId ? 9 : 0 }));
  };
  const electron = {
    ipcMain: {
      handle: (name, handler) => handlers.set(name, handler),
      on: (name, handler) => handlers.set(name, handler),
      listeners: () => [nativeSend],
    },
    webContents: { fromId: (id) => id === 11 ? target : null },
  };
  const interceptor = {
    interceptIpcReceive(handler) { receivers.push(handler); return () => receivers.splice(receivers.indexOf(handler), 1); },
    interceptIpcSend(handler) { senders.push(handler); return () => senders.splice(senders.indexOf(handler), 1); },
  };
  const context = { module: { exports: {} }, require: (name) => name === "electron" ? electron : require(name), IpcInterceptor: interceptor, setTimeout: schedule, clearTimeout: cancel, structuredClone, Promise };
  vm.runInNewContext(await bundle, context);
  context.module.exports.setupForwardBatch();
  async function start(command, destinations, messageIds, source = contact("source"), allowSource = false) {
    await handlers.get("lite_tools.forwardBatch.arm")({ sender: target }, "batch", destinations, messageIds, allowSource);
    const metadata = { callbackId: "original" };
    const data = { srcContact: source, msgAttributeInfos: new Map([[1, "attribute"]]) };
    if (command.includes("multiForward")) {
      data.dstContact = destinations[0];
      data.msgInfos = messageIds.map((msgId) => ({ msgId }));
    } else {
      data.dstContacts = [destinations[0]];
      data[command.includes("SubMsg") ? "subMsgIds" : "msgIds"] = messageIds;
      if (command.includes("SubMsg")) data.rootMsgIds = ["root", "nested"];
    }
    const request = { cmdName: command, cmdType: "invoke", payload: [data, null] };
    const blocked = receivers.some((handler) => handler({ sender: target }, false, "RM_IPCFROM_RENDERER11", [metadata, request])?.action === "block");
    if (!blocked) {
      sent.push({ destination: destinations[0], data });
      if (options.missingFirstReply) {
        for (const callback of [...timers.values()]) callback();
      } else target.send("RM_IPCFROM_MAIN11", metadata, { result: 0 });
    }
    await done.promise;
    return { blocked, data };
  }
  return { start, sent, progress, replies, acknowledge: () => handlers.get("lite_tools.forwardBatch.ack")({ sender: target }, "batch") };
}

test("部分转发失败后停止后续目标并等待用户确认", async () => {
  const rig = await createRig("300");
  await rig.start("nodeIKernelMsgService/forwardMsgWithComment", [contact("200"), contact("300"), contact("400")], ["msg"]);
  assert.deepEqual(rig.sent.map((item) => item.destination.peerUid), ["200", "300"]);
  assert.deepEqual(rig.progress.filter((item) => item.type === "result").map((item) => item.result), [0, 9]);
  assert.equal(rig.replies.length, 0);
  rig.acknowledge();
  assert.equal(rig.replies[0].result, -1);
});

test("来源群即使出现在目标中也不会触发任何发送", async () => {
  const rig = await createRig();
  const result = await rig.start("nodeIKernelMsgService/forwardSubMsgWithComment", [contact("200"), contact("source")], ["msg"]);
  assert.equal(result.blocked, true);
  assert.equal(rig.sent.length, 0);
  assert.equal(rig.progress.at(-1).message, "来源群不能作为转发目标");
});

test("多选消息逐条及合并转发时允许将来源群作为目标", async () => {
  for (const command of ["nodeIKernelMsgService/forwardMsgWithComment", "nodeIKernelMsgService/multiForwardMsgWithComment"]) {
    const rig = await createRig();
    const result = await rig.start(command, [contact("200"), contact("source")], ["msg1", "msg2"], contact("source"), true);
    assert.equal(result.blocked, false);
    assert.deepEqual(rig.sent.map((item) => item.destination.peerUid), ["200", "source"]);
    rig.acknowledge();
    assert.equal(rig.replies[0].result, 0);
  }
});

test("合并和嵌套聊天记录保留原始消息上下文", async () => {
  for (const command of ["nodeIKernelMsgService/multiForwardMsgWithComment", "nodeIKernelMsgService/forwardSubMsgWithComment"]) {
    const rig = await createRig();
    await rig.start(command, [contact("200"), contact("300")], ["msg"]);
    assert.deepEqual(rig.sent.map((item) => item.destination.peerUid), ["200", "300"]);
    assert.equal(rig.sent[1].data.msgAttributeInfos.get(1), "attribute");
    if (command.includes("SubMsg")) assert.deepEqual(Array.from(rig.sent[1].data.rootMsgIds), ["root", "nested"]);
    else assert.equal(rig.sent[1].data.msgInfos[0].msgId, "msg");
    rig.acknowledge();
    assert.equal(rig.replies[0].result, 0);
  }
});

test("首个目标未返回结果时通知用户并结束原转发请求", async () => {
  const rig = await createRig("", { fakeTimers: true, missingFirstReply: true });
  await rig.start("nodeIKernelMsgService/forwardMsgWithComment", [contact("200"), contact("300")], ["msg"]);
  assert.deepEqual(rig.sent.map((item) => item.destination.peerUid), ["200"]);
  assert.equal(rig.progress.at(-1).type, "error");
  assert.equal(rig.replies[0].result, -1);
  assert.match(rig.replies[0].errMsg, /结果未确认/);
});
