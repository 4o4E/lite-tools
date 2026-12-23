const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const vm = require("node:vm");
const { build } = require("esbuild");

const bundle = build({
  absWorkingDir: path.resolve(__dirname, ".."),
  stdin: {
    contents: `export * from "./utils/domWaitFor";
      export * from "./modules/aioStore";
      export * from "./modules/styleManager";`,
    resolveDir: path.resolve(__dirname, "../src/renderer"),
  },
  external: ["@/renderer/utils/createLogger", "@/renderer/utils/pluginPaths", "@/renderer/utils/loaderInspector"],
  define: { __DEV__: "false" },
  bundle: true, write: false, platform: "node", format: "cjs",
}).then((result) => result.outputFiles[0].text);

async function fixture() {
  const nodes = new Map();
  const links = new Set();
  const timers = new Set();
  const intervals = new Set();
  const observers = new Set();
  const document = {
    querySelector: (selector) => nodes.get(selector),
    createElement: () => ({ dataset: {}, remove() { links.delete(this); } }),
    head: { appendChild: (link) => links.add(link) },
  };
  class HTMLElement {
    classList = {
      contains: (name) => nodes.has(`.aio.${name}`),
      add: (name) => nodes.set(`.aio.${name}`, this),
    };
  }
  class MutationObserver {
    constructor(callback) { this.callback = callback; }
    observe(target, options) {
      if (target === document && options.attributes && options.subtree) observers.add(this.callback);
    }
    disconnect() { observers.delete(this.callback); }
  }
  const window = {
    setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout: (fn) => timers.delete(fn),
    setInterval(fn) { intervals.add(fn); return fn; }, clearInterval: (fn) => intervals.delete(fn),
  };
  const context = {
    window, document, HTMLElement, MutationObserver, DOMException, module: { exports: {} },
    require: () => ({ createLogger: () => () => {}, pluginPath: "/plugin" }),
  };
  vm.runInNewContext(await bundle, context);
  return {
    ...context.module.exports, nodes, links, timers, intervals, observers, HTMLElement,
    change() { for (const notify of observers) notify(); },
    poll() { for (const fn of intervals) fn(); },
    expire() { for (const fn of [...timers]) fn(); },
  };
}

const flush = () => new Promise(setImmediate);

test("节点被替换后，捕获新节点上没有 DOM 变化的延迟 Vue 赋值", async () => {
  const f = await fixture();
  const old = {};
  f.nodes.set(".viewer", old);
  const ready = f.waitForInstance(".viewer", "proxy.visible", 5000);
  const current = {};
  f.nodes.set(".viewer", current);
  f.change();
  old.__VUE__ = [{ proxy: { visible: true } }];
  current.__VUE__ = [{ proxy: {} }, { proxy: { visible: false } }];
  f.poll();
  const result = await ready;
  assert.equal(result.element, current);
  assert.equal(result.value, false);
  assert.equal(f.intervals.size + f.observers.size + f.timers.size, 0);
});

test("一个组件的 getter 异常不阻塞其他等待，元素未出现时不轮询", async () => {
  const f = await fixture();
  const ready = f.waitForElement(".ready");
  const failed = f.waitForInstance(".bad", "proxy.store");
  assert.equal(f.intervals.size, 0);
  f.nodes.set(".bad", { __VUE__: [{ get proxy() { throw Error("getter"); } }] });
  f.nodes.set(".ready", {});
  f.change();
  await assert.rejects(failed, /getter/);
  assert.equal(await ready, f.nodes.get(".ready"));
  assert.equal(f.observers.size, 0);
});

test("聊天区迟到不消耗重试，扫描可找回异步子树中的组件且不重复注册", async () => {
  const f = await fixture();
  const ready = f.aioStore.ready;
  assert.equal(f.timers.size, 0);
  const el = new f.HTMLElement();
  const store = { curAioData: { header: { uid: "first" } } };
  const component = { vnode: { el: { parentNode: el } }, proxy: { commonAioStore: store } };
  const root = { suspense: { activeBranch: { dynamicChildren: [{ component }, { component }] } } };
  component.subTree = root;
  f.nodes.set("#app", { __vue_app__: { _container: { _vnode: root } } });
  f.nodes.set(".aio", el);
  f.change();
  await flush();
  f.expire();
  await ready;
  assert.equal(f.aioStore.getPeer().peerUid, "first");
  assert.equal(el.__VUE__.length, 1);
  store.curAioData = { header: { uid: "next" } };
  assert.equal(f.aioStore.getPeer().peerUid, "next");
  assert.equal(f.timers.size + f.observers.size, 0);
});

test("重新扫描仍找不到聊天组件时结束等待，所有调用者同时收到失败", async () => {
  const f = await fixture();
  f.nodes.set(".aio", {});
  const ready = f.aioStore.ready;
  assert.equal(f.aioStore.ready, ready);
  await flush();
  f.expire();
  await flush();
  f.expire();
  await assert.rejects(ready, f.WaitTimeoutError);
  assert.equal(f.intervals.size + f.observers.size + f.timers.size, 0);
});

test("并发注入等待同一份 CSS，失败、超时或中途关闭后可以重新加载", async () => {
  const f = await fixture();
  const load = () => f.styleManager.inject("wallpaper");
  const first = load();
  const second = load();
  assert.equal(f.links.size, 1);
  const failed = assert.rejects(Promise.all([first, second]), /加载失败/);
  await flush();
  [...f.links][0].onerror();
  await failed;
  await assert.rejects(second, /加载失败/);
  assert.equal(f.links.size, 0);
  const timed = load();
  f.expire();
  await assert.rejects(timed, /超时/);
  const cancelled = load();
  f.styleManager.remove("wallpaper");
  await assert.rejects(cancelled, { name: "AbortError" });
  const loaded = load();
  [...f.links][0].onload();
  await loaded;
  await load();
  assert.equal(f.links.size, 1);
  assert.equal(f.timers.size, 0);
  f.styleManager.remove("wallpaper");
  assert.equal(f.links.size, 0);
});
