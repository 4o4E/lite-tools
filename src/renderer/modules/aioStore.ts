import { createLogger } from "@/renderer/utils/createLogger";
import { waitForElement, waitForInstance, WaitTimeoutError } from "@/renderer/utils/domWaitFor";
import { updateComponentList } from "@/renderer/utils/updateComponentList";

const log = createLogger("captureAIO");

class AioStore {
  private listeners: Set<Function> = new Set();
  private readyPromise?: Promise<void>;
  private curAioData: any;

  get value() {
    return this.curAioData;
  }

  get ready() {
    return this.readyPromise ??= this.setupCaptureAIO();
  }

  getPeer() {
    return {
      chatType: this.curAioData?.chatType,
      guildId: "",
      peerUid: this.curAioData?.header?.uid,
    };
  }

  private async setupCaptureAIO() {
    // 尚未打开聊天不算初始化失败；聊天区域出现后才开始计时。
    await waitForElement(".aio");
    const capture = () => waitForInstance(".aio.vue-component", "proxy.commonAioStore", 5000);
    const { value } = await capture().catch((error) => {
      if (!(error instanceof WaitTimeoutError)) throw error;
      log("聊天组件注册超时，重新扫描已挂载的 Vue 组件");
      updateComponentList();
      return capture();
    });
    this.handleCurAioData(value);
    log("初始化完成", this.curAioData);
  }

  handleCurAioData(aioStore: any) {
    this.curAioData = aioStore?.curAioData;
    Object.defineProperty(aioStore, "curAioData", {
      enumerable: true,
      configurable: true,
      get: () => {
        return this.curAioData;
      },
      set: (newVal) => {
        log("curAioData更新", newVal);
        this.curAioData = newVal;
        this.notify();
      },
    });
  }

  notify() {
    for (const listener of this.listeners) {
      listener(this.curAioData);
    }
  }

  onChange(listener: (val: any) => void) {
    if (!this.listeners.has(listener)) {
      this.listeners.add(listener);
    }
    return () => this.offChange(listener);
  }

  offChange(listener: (val: any) => void) {
    this.listeners.delete(listener);
  }
}

const aioStore = new AioStore();

export { aioStore };
