const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const vm = require("node:vm");
const { build } = require("esbuild");

const bundle = build({
  absWorkingDir: path.resolve(__dirname, ".."),
  entryPoints: ["src/renderer/modules/mainWindow.ts"],
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  external: ["@/renderer/modules/aioStore", "@/renderer/modules/configStore", "@/renderer/modules/toastManager"],
}).then((result) => result.outputFiles[0].text);

async function fixture() {
  const listeners = new Set();
  const config = { interface: { keepMainWindowOnEsc: false }, message: { doubleClickAvatarChat: true } };
  const configStore = { value: config, onChange: (fn) => listeners.add(fn) };
  const aioStore = { value: { chatType: 2 } };
  const pending = Promise.withResolvers();
  const actions = [];
  const titleBar = {};
  const services = {
    contactStore: { isBuddy: (uid) => uid === "friend" },
    tempChatService: { prepareTempChat: () => pending.promise },
    recentContactService: {
      changeAio: (chat) => actions.push(["chat", chat.peerUid, chat.chatType]),
      addAndJumpRecentContact: (chat) => actions.push(["list", chat.peerUid, chat.chatType]),
    },
  };
  const root = { children: [
    { component: { ctx: { handleKeyEscClose() {} }, props: {}, vnode: { el: { parentElement: titleBar } } } },
    { component: { ctx: services, proxy: services } },
  ] };
  const app = { __vue_app__: { _container: { _vnode: root } } };
  const context = {
    module: { exports: {} }, window: new EventTarget(),
    document: { querySelector: (selector) => selector === "#app" ? app : titleBar },
    require: () => ({ configStore, aioStore, toastManager: { show: (message) => actions.push(message) } }),
  };
  vm.runInNewContext(await bundle, context);
  const { setupMainWindow, openPrivateChat } = context.module.exports;
  await setupMainWindow();
  return {
    actions, aioStore, pending,
    open: (peerUid) => openPrivateChat({ peerUid, groupCode: "group", peerName: "member" }),
    toggle(enabled) {
      config.message.doubleClickAvatarChat = enabled;
      for (const notify of listeners) notify(config);
    },
  };
}

test("关闭再开启头像私聊，已取消的临时会话不再抢占当前页", async () => {
  const f = await fixture();
  const first = f.open("stranger");
  f.toggle(false);
  await f.open("friend");
  f.toggle(true);
  f.pending.resolve();
  await first;
  assert.deepEqual(f.actions, []);
  await f.open("friend");
  assert.deepEqual(f.actions, [["chat", "friend", 1], ["list", "friend", 1]]);
});

test("准备临时会话期间再次双击好友，只切换到最后选择的人", async () => {
  const f = await fixture();
  const first = f.open("stranger");
  await f.open("friend");
  f.pending.resolve();
  await first;
  assert.deepEqual(f.actions, [["chat", "friend", 1], ["list", "friend", 1]]);
});

test("准备临时会话期间手动切群，保留新群；重新双击才切换临时会话", async () => {
  const f = await fixture();
  const first = f.open("stranger");
  f.aioStore.value = { chatType: 2 };
  f.pending.resolve();
  await first;
  assert.deepEqual(f.actions, []);
  await f.open("stranger");
  assert.deepEqual(f.actions, [["chat", "stranger", 100], ["list", "stranger", 100]]);
});
