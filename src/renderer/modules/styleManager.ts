import { pluginPath } from "@/renderer/utils/pluginPaths";
import { join, resolvePath } from "@/renderer/utils/pathUtils";
import { waitForElement } from "@/renderer/utils/domWaitFor";

class StyleManager {
  private readonly basePath = join(pluginPath, "dist", "css");
  private readonly styles = new Map<string, { ready: Promise<void>; remove: () => void }>();

  inject(cssName: string): Promise<void> {
    const existing = this.styles.get(cssName);
    if (existing) return existing.ready;

    const cssPath = resolvePath(join(this.basePath, `${cssName}.css`));
    const style = document.createElement("link");
    style.rel = "stylesheet";
    style.href = cssPath;
    style.dataset.ltCssName = cssName;
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const cleanup = () => {
      window.clearTimeout(timer);
      style.onload = style.onerror = null;
    };
    const remove = () => {
      style.remove();
      this.styles.delete(cssName);
    };
    const fail = (error: unknown) => {
      if (this.styles.get(cssName)?.ready !== promise) return;
      cleanup();
      remove();
      reject(error);
    };
    const timer = window.setTimeout(() => fail(new Error(`${cssName}.css 加载超时`)), 10000);
    style.onerror = () => fail(new Error(`${cssName}.css 加载失败`));
    style.onload = () => {
      cleanup();
      this.styles.set(cssName, { ready: promise, remove });
      resolve();
      if (__DEV__) void this.watch(style, cssPath);
    };
    this.styles.set(cssName, {
      ready: promise,
      remove: () => fail(new DOMException(`${cssName}.css 已移除`, "AbortError")),
    });
    if (document.head) document.head.appendChild(style);
    else {
      void waitForElement("head", 10000).then((head) => {
        if (this.styles.get(cssName)?.ready === promise) head.appendChild(style);
      }).catch(fail);
    }
    return promise;
  }

  remove(cssName: string) {
    this.styles.get(cssName)?.remove();
  }

  private async watch(style: HTMLLinkElement, cssPath: string, previous?: string) {
    if (!style.isConnected) return;
    const url = `${cssPath}?t=${Date.now()}`;
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`CSS ${response.status}: ${cssPath}`);
      const next = await response.text();
      if (!style.isConnected) return;
      if (previous !== undefined && previous !== next) style.href = url;
      previous = next;
    } catch (error) {
      console.error("[轻量工具箱] 样式热更新失败", error);
    }
    window.setTimeout(() => this.watch(style, cssPath, previous), 1000);
  }
}

const styleManager = new StyleManager();
export { styleManager };
