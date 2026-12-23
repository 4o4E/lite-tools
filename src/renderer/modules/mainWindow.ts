import type { PrivateChatTarget } from "@/common/privateChat";
import { waitForElement } from "@/renderer/utils/domWaitFor";
import { aioStore } from "@/renderer/modules/aioStore";
import { configStore } from "@/renderer/modules/configStore";
import { toastManager } from "@/renderer/modules/toastManager";

type Chat = Omit<PrivateChatTarget, "groupCode" | "memberName"> & { chatType: number; memberName?: string };

interface QQComponent {
  ctx: { handleKeyEscClose?: () => void; tempChatService?: object; contactStore?: object };
  vnode: { el: Node | null };
  subTree: QQVNode;
  props: { shortcutDisabled?: boolean };
  type: { mounted(): void; unmounted(): void };
  proxy: {
    contactStore?: { isBuddy(uid: string): boolean };
    tempChatService?: { prepareTempChat(type: number, uid: string, group: string): Promise<void> };
    recentContactService?: {
      changeAio(chat: Chat): Promise<void>;
      addAndJumpRecentContact(chat: Chat): Promise<void>;
    };
  };
}

interface QQVNode {
  children?: QQVNode[] | string;
  component?: QQComponent;
}

// 标题栏和搜索栏可能早于 LiteLoader 挂载，此时元素上没有 __VUE__，从 QQ 的根节点查找。
function findComponent(matches: (component: QQComponent) => boolean) {
  function visit(vnode: QQVNode | undefined): QQComponent | undefined {
    const component = vnode?.component;
    if (component) return matches(component) ? component : visit(component.subTree);
    if (Array.isArray(vnode?.children)) {
      for (const child of vnode.children) {
        const found = visit(child);
        if (found) return found;
      }
    }
  }
  return visit(document.querySelector("#app")?.__vue_app__?._container._vnode);
}

function preventSeparateChat(event: MouseEvent) {
  const settings = configStore.value.interface;
  const prevent = event.type === "dragstart" ? settings.preventChatDragOut : settings.preventChatDoubleClickWindow;
  if (!prevent || !(event.target instanceof Element) || !event.target.closest(".recent-contact-list .recent-contact-item")) return;
  event.preventDefault();
  event.stopImmediatePropagation();
}

let latestRequest = 0;

export async function setupMainWindow() {
  await configStore.ready;
  // 关闭后重新启用也不能让之前的临时会话请求继续跳转。
  configStore.onChange((config) => {
    if (!config.message.doubleClickAvatarChat) latestRequest++;
  });
  // 只截住从会话行开始的拖动和双击，文件拖入、单击选中和右键独立窗口仍由 QQ 处理。
  window.addEventListener("dragstart", preventSeparateChat, true);
  window.addEventListener("dblclick", preventSeparateChat, true);

  const titleBar = await waitForElement(".window-title-bar--app");
  const controls = findComponent((c) => typeof c.ctx?.handleKeyEscClose === "function" && c.vnode.el?.parentElement === titleBar);
  if (!controls) throw new Error("未找到 QQ 主窗口标题栏控件");
  if (controls.props.shortcutDisabled) return;

  // QQ 只在挂载时读取 shortcutDisabled。仅在开关变化时重新绑定，保留标题栏按钮和菜单的 Esc 行为。
  let disabled = false;
  const syncEscape = (config: Config) => {
    const next = config.interface.keepMainWindowOnEsc;
    if (disabled === next) return;
    controls.type.unmounted.call(controls.proxy);
    controls.props.shortcutDisabled = next;
    controls.type.mounted.call(controls.proxy);
    disabled = next;
  };
  syncEscape(configStore.value);
  configStore.onChange(syncEscape);
}

export async function openPrivateChat(target: PrivateChatTarget) {
  if (!configStore.value.message.doubleClickAvatarChat) return;
  const request = ++latestRequest;
  try {
    const search = findComponent((c) => !!c.ctx?.tempChatService && !!c.proxy.recentContactService)?.proxy;
    const contacts = findComponent((c) => !!c.ctx?.contactStore && !!c.proxy.contactStore?.isBuddy)?.proxy.contactStore;
    const recent = search?.recentContactService;
    if (!recent || !contacts || !search?.tempChatService) throw new Error("QQ 会话服务尚未就绪");

    const { uin, peerUid, peerName, groupCode, memberName } = target;
    const buddy = contacts.isBuddy(peerUid);
    const chat: Chat = { uin, peerUid, peerName, chatType: buddy ? 1 : 100 };
    if (!buddy) {
      const previous = aioStore.value;
      await search.tempChatService.prepareTempChat(100, peerUid, groupCode);
      if (request !== latestRequest || aioStore.value !== previous) return;
      chat.memberName = memberName;
    }
    // QQ 的 jumpNewAio 会判断是否另开窗口。这里只走当前页分支，分别切换消息区和左侧选中项。
    await recent.changeAio(chat);
    if (request === latestRequest) await recent.addAndJumpRecentContact(chat);
  } catch (error: unknown) {
    if (request !== latestRequest) return;
    const reason = error instanceof Error ? error.message : String(error);
    toastManager.show(`打开私聊失败：${reason}`, "error", 5000);
  }
}
