import { configStore } from "@/renderer/modules/configStore";
import { onComponentMount } from "@/renderer/modules/vueComponentTracker";
import { getGroupsAvatar, getMembersAvatar } from "@/renderer/utils/nativeCall";

type Group = { id: string; name: string; groupIds: string[] };
type NativeGroup = { groupCode: string; groupName: string; remarkName?: string; [key: string]: unknown };
type NativeItem = { uid: string; type: number; name?: string; [key: string]: unknown };
type NativeStore = {
  groupList: NativeGroup[];
  recentContactList: { chatType: number; peerUid: string }[];
  selectedList: NativeItem[];
  disabledUinList: string[];
  setDisabledUinList(ids: string[]): void;
  addSelectedItem(item: NativeItem): void;
  removeSelectedItem(item: NativeItem): void;
};
type RecordInfo = { msgId: string; peerUid: string; chatType: number };
type Selector = {
  props: { type: string; msgRecords: RecordInfo[]; onConfirmed: (...args: unknown[]) => unknown };
  vnode: { props: { onConfirmed: (...args: unknown[]) => unknown } };
  proxy: { FriendsListStore: NativeStore };
  isUnmounted: boolean;
};
type BatchResult = { id: string; type: "result" | "done" | "error"; index?: number; result?: number; failed?: boolean; submitted?: boolean };
const attached = new WeakSet<object>();
function recordWindowSource() {
  if (!location.hash.startsWith("#/forward/")) return undefined;
  const payload: unknown = JSON.parse(decodeURIComponent(location.hash.slice("#/forward/".length)));
  if (!payload || typeof payload !== "object" || !("rootMsg" in payload)) throw new Error("无法确认聊天记录来源");
  const root = payload.rootMsg;
  if (!root || typeof root !== "object" || !("peerUid" in root) || typeof root.peerUid !== "string" || !("chatType" in root) || typeof root.chatType !== "number") throw new Error("无法确认聊天记录来源");
  return { peerUid: root.peerUid, chatType: root.chatType };
}


function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}
function button(text: string, action: () => void) {
  const node = element("button", "lt-forward-button", text);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}
function watchBatch(targets: NativeItem[], id: string) {
  const states = targets.map(() => "未发送");
  let failure: HTMLDialogElement | undefined;
  const stop = lite_tools.onForwardBatchResult((value) => {
    if (!value || typeof value !== "object" || !("id" in value) || value.id !== id) return;
    const event = value as BatchResult;
    if (event.type === "result" && typeof event.index === "number" && states[event.index] !== undefined) {
      states[event.index] = event.result === 0 ? "" : event.result === undefined ? "结果待确认" : "未完成";
    }
    if (event.type !== "done" && event.type !== "error") return;
    stop();
    if (event.type === "done" && !event.failed) {
      lite_tools.acknowledgeForwardBatch(id);
      return;
    }
    if (event.type === "error" && event.submitted !== false && !states.some((state) => state !== "未发送")) states[0] = "结果待确认";
    failure = element("dialog", "lt-forward-failure");
    failure.append(element("strong", "", "部分会话未完成转发"));
    failure.append(element("p", "", "请先检查结果待确认的会话，避免重复发送。"));
    const list = element("div", "lt-forward-failure-list");
    states.forEach((state, index) => {
      if (state) list.append(element("div", "", `${targets[index].name || targets[index].uid}：${state}`));
    });
    failure.append(list);
    const close = button("知道了", () => failure?.close());
    failure.append(close);
    failure.addEventListener("close", () => {
      failure?.remove();
      lite_tools.acknowledgeForwardBatch(id);
    }, { once: true });
    document.body.append(failure);
    failure.showModal();
  });
  return { stop: () => { stop(); failure?.remove(); } };
}

function attach(selector: Selector, dialog: HTMLElement) {
  if (attached.has(selector) || !configStore.value.forwardAssist.enabled) return;
  const records = selector.props.msgRecords;
  if (!Array.isArray(records) || !records.length || !records.every((record) => typeof record.msgId === "string" && typeof record.peerUid === "string")) return;
  const store = selector.proxy.FriendsListStore;
  const nativeList = dialog.querySelector<HTMLElement>(".selector-layout__friends_list");
  const nativeSearch = dialog.querySelector<HTMLElement>(".selector-layout__search");
  const nativeSelected = dialog.querySelector<HTMLElement>(".selector-layout__selected_list");
  const right = dialog.querySelector<HTMLElement>(".selector-layout__right-area");
  const confirm = Array.from(dialog.querySelectorAll<HTMLButtonElement>("button")).find((item) => item.textContent?.trim() === "确定");
  if (!store || !nativeList || !nativeSelected || !right || !confirm || !Array.isArray(store.groupList)) return;
  const recordSource = records.length === 1 ? lite_tools.getRecordForwardSource(records[0].msgId) : undefined;
  let windowSource: { peerUid: string; chatType: number } | undefined;
  try {
    windowSource = recordWindowSource();
    if (!windowSource && !recordSource && records.some((record) => record.chatType !== records[0].chatType || record.peerUid !== records[0].peerUid)) throw new Error("转发消息来源不一致");
  } catch {
    attached.add(selector);
    const notice = element("div", "lt-forward-error", "无法确认聊天记录来源，已停止转发");
    right.prepend(notice);
    const block = (event: Event) => { event.preventDefault(); event.stopImmediatePropagation(); };
    confirm.addEventListener("click", block, true);
    let original = selector.props.onConfirmed;
    const stop = () => { notice.textContent = "无法确认聊天记录来源，已停止转发"; };
    const ensureStop = () => {
      if (selector.props.onConfirmed === stop) return;
      original = selector.props.onConfirmed;
      selector.props.onConfirmed = stop;
      selector.vnode.props.onConfirmed = stop;
    };
    ensureStop();
    dialog.addEventListener("pointerdown", ensureStop, true);
    dialog.addEventListener("keydown", ensureStop, true);
    const cleanup = () => {
      observer.disconnect();
      unsubscribe();
      confirm.removeEventListener("click", block, true);
      dialog.removeEventListener("pointerdown", ensureStop, true);
      dialog.removeEventListener("keydown", ensureStop, true);
      if (selector.props.onConfirmed === stop) selector.props.onConfirmed = original;
      if (selector.vnode.props.onConfirmed === stop) selector.vnode.props.onConfirmed = original;
      notice.remove();
      attached.delete(selector);
    };
    const unsubscribe = configStore.onChange(() => { if (!configStore.value.forwardAssist.enabled) cleanup(); });
    const observer = new MutationObserver(() => { if (!dialog.isConnected) cleanup(); });
    observer.observe(document.body, { childList: true, subtree: true });
    return;
  }
  const sourcePeer = recordSource || windowSource || records[0];
  const allowSource = records.length > 1 && !recordSource && !windowSource;
  const source = !allowSource && sourcePeer.chatType === 2 ? sourcePeer.peerUid : "";
  const originalList = nativeList;
  const originalSelected = nativeSelected;
  const originalConfirm = confirm;
  attached.add(selector);
  const oldDisabled = [...store.disabledUinList];
  const disabled = allowSource && sourcePeer.chatType === 2 ? oldDisabled.filter((id) => id !== sourcePeer.peerUid) : oldDisabled;
  if (disabled !== oldDisabled) store.setDisabledUinList(disabled);
  if (source && !disabled.includes(source)) store.setDisabledUinList([...disabled, source]);
  if (source) {
    const selectedSource = store.selectedList.find((item) => item.type === 2 && item.uid === source);
    if (selectedSource) store.removeSelectedItem(selectedSource);
  }
  const extra = new Set<string>();
  let autoRepresentative = "";
  let editing: string | null = null;
  let newName = "";
  let draftIds = new Set<string>();
  let query = "";
  let bypass = false;
  let busy = false;
  let groupsBusy = false;
  let disposed = false;
  let scheduled = false;
  const panel = element("section", "lt-forward-groups");
  panel.addEventListener("keydown", (event) => event.stopPropagation());
  const selected = element("div", "lt-forward-selected");
  const error = element("div", "lt-forward-error");
  const groupAvatars = new Map<string, string>();
  let avatarsRequested = false;
  const groupAvatar = (id: string) => {
    const image = element("img", "lt-forward-avatar");
    image.alt = "";
    image.dataset.groupId = id;
    const path = groupAvatars.get(id);
    if (path) image.src = `appimg://${path.replaceAll("\\", "/")}`;
    return image;
  };
  const loadGroupAvatars = () => {
    if (avatarsRequested) return;
    const ids = store.groupList.map((group) => group.groupCode);
    if (!ids.length) return;
    avatarsRequested = true;
    void getGroupsAvatar(ids).then((result) => {
      if (!(result instanceof Map)) throw new Error("QQ 返回了无效的群头像数据");
      for (const [id, path] of result) {
        if (typeof id === "string" && typeof path === "string" && path) groupAvatars.set(id, path);
      }
      if (disposed) return;
      for (const image of Array.from(dialog.querySelectorAll<HTMLImageElement>(".lt-forward-avatar"))) {
        const path = groupAvatars.get(image.dataset.groupId || "");
        if (path) image.src = `appimg://${path.replaceAll("\\", "/")}`;
      }
      if (ids.some((id) => !groupAvatars.has(id))) error.textContent = "部分群头像加载失败";
    }).catch((caught: unknown) => {
      if (!disposed) error.textContent = `群头像加载失败：${caught instanceof Error ? caught.message : String(caught)}`;
    });
  };
  const memberAvatars = new Map<string, string>();
  const requestedMembers = new Set<string>();
  const memberAvatar = (uid: string) => {
    const image = element("img", "lt-forward-avatar");
    image.alt = "";
    image.dataset.memberId = uid;
    const path = memberAvatars.get(uid);
    if (path) image.src = `appimg://${path.replaceAll("\\", "/")}`;
    if (!requestedMembers.has(uid)) {
      requestedMembers.add(uid);
      void getMembersAvatar([uid]).then((result) => {
        if (!(result instanceof Map)) throw new Error("QQ 返回了无效的好友头像数据");
        const avatarPath = result.get(uid);
        if (typeof avatarPath !== "string" || !avatarPath) throw new Error("QQ 未返回好友头像");
        memberAvatars.set(uid, avatarPath);
        if (disposed) return;
        for (const current of Array.from(selected.querySelectorAll<HTMLImageElement>(".lt-forward-avatar"))) {
          if (current.dataset.memberId === uid) current.src = `appimg://${avatarPath.replaceAll("\\", "/")}`;
        }
      }).catch((caught: unknown) => {
        if (!disposed) error.textContent = `好友头像加载失败：${caught instanceof Error ? caught.message : String(caught)}`;
      });
    }
    return image;
  };
  let originalConfirmed = selector.props.onConfirmed;
  let batchAuthorized = false;
  let armedWrapper: ((...args: unknown[]) => unknown) | undefined;
  const guard = function (this: unknown, ...args: unknown[]) {
    if (extra.size && !batchAuthorized) {
      error.textContent = "请使用确定按钮完成分组转发";
      return;
    }
    return originalConfirmed.apply(this, args);
  };
  const ensureGuard = () => {
    const current = selector.props.onConfirmed;
    if (current === guard || current === armedWrapper) return;
    originalConfirmed = current;
    selector.props.onConfirmed = guard;
    selector.vnode.props.onConfirmed = guard;
  };
  ensureGuard();
  dialog.addEventListener("pointerdown", ensureGuard, true);
  const tabBar = element("div", "lt-forward-tabs");
  const nativeTab = button("QQ 联系人", () => {
    panel.hidden = true; nativeList.hidden = false; if (nativeSearch) nativeSearch.hidden = false;
    nativeTab.classList.add("is-active"); groupsTab.classList.remove("is-active");
    nativeTab.setAttribute("aria-pressed", "true"); groupsTab.setAttribute("aria-pressed", "false");
  });
  const groupsTab = button("我的分组", () => {
    panel.hidden = false; nativeList.hidden = true; if (nativeSearch) nativeSearch.hidden = true;
    nativeTab.classList.remove("is-active"); groupsTab.classList.add("is-active");
    nativeTab.setAttribute("aria-pressed", "false"); groupsTab.setAttribute("aria-pressed", "true");
    renderGroups();
  });
  nativeTab.classList.add("is-active");
  nativeTab.setAttribute("aria-pressed", "true"); groupsTab.setAttribute("aria-pressed", "false");
  tabBar.append(nativeTab, groupsTab);
  nativeList.before(tabBar, panel);
  nativeSelected.after(selected, error);
  panel.hidden = true;
  nativeSelected.hidden = true;
  const allGroups = () => configStore.value.forwardAssist.groups as Group[];
  const findGroup = (id: string) => store.groupList.find((group) => group.groupCode === id);
  const canChooseGroup = (id: string) => id !== source && !disabled.includes(id) && !!findGroup(id);
  const nameFor = (id: string) => { const group = findGroup(id); return group?.remarkName || group?.groupName || id; };
  const selectedNative = () => store.selectedList.filter((item) => !(source && item.type === 2 && item.uid === source));
  const isSelected = (id: string) => extra.has(id) || selectedNative().some((item) => item.type === 2 && item.uid === id);
  const removeGroup = (id: string) => {
    extra.delete(id);
    const existing = store.selectedList.find((item) => item.type === 2 && item.uid === id);
    if (existing) store.removeSelectedItem(existing);
    if (autoRepresentative === id) autoRepresentative = "";
  };
  const ensureRepresentative = () => {
    if (selectedNative().length || !extra.size) return;
    const id = [...extra].find(canChooseGroup);
    if (!id) return;
    const group = findGroup(id)!;
    store.addSelectedItem({ ...group, uid: id, type: 2, name: nameFor(id) });
    autoRepresentative = id;
  };
  const toggleGroup = (id: string, checked: boolean) => {
    if (!canChooseGroup(id)) return;
    if (checked) extra.add(id);
    else removeGroup(id);
    ensureRepresentative();
    render();
  };
  const changeGroups = async (action: () => Promise<Group[]>, onSuccess?: () => void) => {
    if (groupsBusy) return;
    groupsBusy = true;
    for (const control of Array.from(panel.querySelectorAll<HTMLButtonElement | HTMLInputElement>("button, input"))) control.disabled = true;
    try {
      const groups = await action();
      configStore.value.forwardAssist.groups = groups;
      error.textContent = "";
      onSuccess?.();
    } catch (caught) {
      error.textContent = caught instanceof Error ? caught.message : String(caught);
    } finally {
      groupsBusy = false;
      if (!disposed) render();
    }
  };
  function renderEditor(compare: (a: string, b: string) => number) {
    const isNew = editing === "new";
    const title = element("div", "lt-forward-heading", isNew ? "新建分组" : "编辑分组");
    const input = element("input", "lt-forward-input");
    input.placeholder = "分组名称";
    input.value = newName;
    input.addEventListener("input", () => { newName = input.value; });
    const search = element("input", "lt-forward-input");
    search.placeholder = "搜索群聊";
    search.value = query;
    search.addEventListener("input", () => {
      query = search.value;
      renderGroups();
      const next = panel.querySelectorAll<HTMLInputElement>(".lt-forward-input")[1];
      next?.focus();
      next?.setSelectionRange(query.length, query.length);
    });
    const list = element("div", "lt-forward-editor-list");
    for (const native of [...store.groupList].sort((a, b) => compare(a.groupCode, b.groupCode))) {
      const name = native.remarkName || native.groupName || native.groupCode;
      if (query && !name.includes(query) && !native.groupCode.includes(query)) continue;
      const label = element("label", "lt-forward-row");
      const check = element("input");
      check.type = "checkbox";
      check.checked = draftIds.has(native.groupCode);
      check.addEventListener("change", () => { if (check.checked) draftIds.add(native.groupCode); else draftIds.delete(native.groupCode); });
      label.append(check, groupAvatar(native.groupCode), element("span", "", name));
      list.append(label);
    }
    const actions = element("div", "lt-forward-actions");
    actions.append(button("取消", () => { editing = null; query = ""; renderGroups(); }), button("保存", () => {
      const name = newName.trim();
      if (!name) { error.textContent = "请输入分组名称"; return; }
      const entry: Group = { id: isNew ? crypto.randomUUID() : editing!, name, groupIds: [...draftIds] };
      void changeGroups(() => lite_tools.saveForwardGroup(entry, isNew), () => {
        editing = null; query = ""; newName = "";
      });
    }));
    panel.append(title, input, search, list, actions);
  }
  function renderGroups() {
    if (!panel.hidden) loadGroupAvatars();
    panel.replaceChildren();
    const ranks = new Map<string, number>();
    for (let index = 0; index < store.recentContactList.length; index++) {
      const contact = store.recentContactList[index];
      if (contact.chatType === 2 && !ranks.has(contact.peerUid)) ranks.set(contact.peerUid, index);
    }
    const compare = (a: string, b: string) => (ranks.get(a) ?? store.recentContactList.length) - (ranks.get(b) ?? store.recentContactList.length);
    if (editing) { renderEditor(compare); return; }
    const heading = element("div", "lt-forward-heading", "我的分组");
    heading.append(button("新建分组", () => { editing = "new"; newName = ""; draftIds = new Set(); query = ""; renderGroups(); }));
    panel.append(heading);
    const search = element("input", "lt-forward-input");
    search.placeholder = "搜索分组或群聊";
    search.value = query;
    search.addEventListener("input", () => {
      query = search.value;
      renderGroups();
      const next = panel.querySelector<HTMLInputElement>(".lt-forward-input");
      next?.focus();
      next?.setSelectionRange(query.length, query.length);
    });
    panel.append(search);
    const groups = allGroups();
    if (!groups.length) panel.append(element("div", "lt-forward-empty", "还没有分组"));
    for (const group of groups) {
      if (query && !group.name.includes(query) && !group.groupIds.some((id) => id.includes(query) || nameFor(id).includes(query))) continue;
      const box = element("div", "lt-forward-group");
      const title = element("div", "lt-forward-group-title");
      title.append(element("strong", "", group.name));
      const eligible = group.groupIds.filter(canChooseGroup).sort(compare);
      const all = eligible.length > 0 && eligible.every(isSelected);
      const selectAll = button(all ? "取消全选" : "全选", () => {
        for (const id of eligible) { if (all) removeGroup(id); else extra.add(id); }
        ensureRepresentative(); render();
      });
      selectAll.disabled = !eligible.length;
      title.append(selectAll, button("编辑", () => { editing = group.id; newName = group.name; draftIds = new Set(group.groupIds); query = ""; renderGroups(); }));
      let deleting = false;
      const del = button("删除", () => {
        if (!deleting) { deleting = true; del.textContent = "确认删除"; return; }
        void changeGroups(() => lite_tools.deleteForwardGroup(group.id));
      });
      title.append(del); box.append(title);
      for (const id of [...group.groupIds].sort(compare)) {
        const row = element("label", "lt-forward-row");
        const check = element("input");
        check.type = "checkbox";
        check.checked = canChooseGroup(id) && isSelected(id);
        check.disabled = !canChooseGroup(id);
        check.addEventListener("change", () => toggleGroup(id, check.checked));
        row.append(check, groupAvatar(id), element("span", "", nameFor(id)), element("small", "", id === source ? "消息来源" : canChooseGroup(id) ? "" : "不可用"));
        box.append(row);
      }
      panel.append(box);
    }
  }
  function targets() {
    const map = new Map<string, NativeItem>();
    for (const item of selectedNative()) map.set(`${item.type}:${item.uid}`, item);
    for (const id of extra) {
      const group = findGroup(id);
      if (group && canChooseGroup(id)) map.set(`2:${id}`, map.get(`2:${id}`) || { ...group, uid: id, type: 2, name: nameFor(id) });
    }
    return [...map.values()];
  }
  function renderSelected() {
    const items = targets();
    selected.replaceChildren(element("div", "lt-forward-selected-title", `已选择 ${items.length}`));
    for (const item of items) {
      const row = element("div", "lt-forward-selected-row");
      if (item.type === 2) {
        row.append(groupAvatar(item.uid));
        loadGroupAvatars();
      }
      if (item.type === 1) row.append(memberAvatar(item.uid));
      row.append(element("span", "", item.name || item.uid));
      row.append(button("移除", () => { if (item.type === 2) removeGroup(item.uid); else store.removeSelectedItem(item); ensureRepresentative(); render(); }));
      selected.append(row);
    }
  }
  function render() { if (!disposed) { renderGroups(); renderSelected(); } }
  function refreshSourceRows() {
    if (!source) return;
    for (const item of Array.from(dialog.querySelectorAll<HTMLElement>(".list-item"))) {
      type VueItem = { props?: { itemData?: { groupCode?: string; uid?: string; type?: number } } };
      const vue = item as HTMLElement & { __VUE__?: VueItem[]; __vueParentComponent?: VueItem };
      const data = vue.__vueParentComponent?.props?.itemData || vue.__VUE__?.find((component) => component.props?.itemData)?.props?.itemData;
      if (data?.groupCode !== source && !(data?.type === 2 && data.uid === source)) continue;
      const checkbox = item.querySelector<HTMLInputElement>("input[type=checkbox]");
      if (checkbox) checkbox.checked = false;
      item.querySelector(".q-checkbox.is-checked")?.classList.remove("is-checked");
    }
  }
  const observer = new MutationObserver((mutations) => {
    if (disposed || mutations.every((mutation) => panel.contains(mutation.target) || selected.contains(mutation.target) || error.contains(mutation.target))) return;
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (disposed) return;
      refreshSourceRows();
      if (autoRepresentative && !store.selectedList.some((item) => item.type === 2 && item.uid === autoRepresentative)) {
        extra.delete(autoRepresentative);
        autoRepresentative = "";
        ensureRepresentative();
      }
      renderSelected();
      if (!panel.hidden && !editing && !groupsBusy) renderGroups();
    });
  });
  refreshSourceRows();
  observer.observe(dialog, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "disabled", "checked"] });
  const onClick = (event: MouseEvent) => {
    ensureGuard();
    if (bypass || !extra.size) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (busy) return;
    const items = targets();
    if (!items.length || items.some((item) => (item.type !== 1 && item.type !== 2) || !item.uid)) { error.textContent = "所选目标中包含暂不支持批量转发的联系人"; return; }
    const native = selectedNative()[0];
    if (!native) { error.textContent = "请选择一个转发目标"; return; }
    const first = items.findIndex((item) => item.type === native.type && item.uid === native.uid);
    if (first > 0) items.unshift(...items.splice(first, 1));
    const contacts = items.map((item) => ({ chatType: item.type, peerUid: item.uid, guildId: "" }));
    const id = crypto.randomUUID();
    busy = true; error.textContent = "";
    void lite_tools.armForwardBatch(id, contacts, records.map((record) => record.msgId), allowSource).then(() => {
      if (disposed || selector.isUnmounted) { lite_tools.cancelForwardBatch(id); return; }
      const batch = watchBatch(items, id);
      const original = selector.props.onConfirmed;
      const wrapper = function (this: unknown, ...args: unknown[]) {
        selector.props.onConfirmed = original;
        selector.vnode.props.onConfirmed = original;
        const firstContact = Array.isArray(args[0]) ? args[0].slice(0, 1) : args[0];
        const firstPicked = Array.isArray(args[2]) ? args[2].slice(0, 1) : args[2];
        batchAuthorized = true;
        try { return original.apply(this, [firstContact, args[1], firstPicked, args[3]]); }
        catch (caught) { lite_tools.cancelForwardBatch(id); batch.stop(); throw caught; }
        finally { batchAuthorized = false; armedWrapper = undefined; }
      };
      armedWrapper = wrapper;
      selector.props.onConfirmed = wrapper;
      selector.vnode.props.onConfirmed = wrapper;
      bypass = true;
      try { confirm.click(); } finally { bypass = false; }
    }).catch((caught: unknown) => { error.textContent = caught instanceof Error ? caught.message : String(caught); }).finally(() => { busy = false; });
  };
  confirm.addEventListener("click", onClick, true);
  const onKeyDown = (event: KeyboardEvent) => {
    ensureGuard();
    if (!extra.size || event.key !== "Enter" || event.isComposing) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target && panel.contains(target)) return;
    if (target?.closest("input, textarea")) return;
    if (target?.closest("[contenteditable=true]") && !event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    confirm.click();
  };
  dialog.addEventListener("keydown", onKeyDown, true);
  const unsubscribe = configStore.onChange(() => { if (!configStore.value.forwardAssist.enabled) dispose(); else if (!groupsBusy) render(); });
  function dispose() {
    if (disposed) return;
    disposed = true; observer.disconnect(); unsubscribe(); originalConfirm.removeEventListener("click", onClick, true); dialog.removeEventListener("keydown", onKeyDown, true); dialog.removeEventListener("pointerdown", ensureGuard, true);
    if (selector.props.onConfirmed === guard) selector.props.onConfirmed = originalConfirmed;
    if (selector.vnode.props.onConfirmed === guard) selector.vnode.props.onConfirmed = originalConfirmed;
    store.setDisabledUinList(oldDisabled); originalList.hidden = false; originalSelected.hidden = false;
    if (nativeSearch) nativeSearch.hidden = false;
    tabBar.remove(); panel.remove(); selected.remove(); error.remove();
    attached.delete(selector);
  }
  const removal = new MutationObserver(() => { if (!dialog.isConnected) { removal.disconnect(); dispose(); } });
  removal.observe(document.body, { childList: true, subtree: true });
  render();
}

function setupForwardAssist() {
  const pending = new WeakSet<object>();
  const inspect = (value: unknown) => {
    if (!value || typeof value !== "object" || !("props" in value)) return;
    // QQ owns these Vue component instances; supported fields are checked at the boundary.
    const selector = value as Selector;
    if (!configStore.value.forwardAssist.enabled || !["messageForward", "messageCombineForward"].includes(selector.props?.type) || attached.has(selector) || pending.has(selector)) return;
    pending.add(selector);
    let observer: MutationObserver | undefined;
    let timer: number | undefined;
    const finish = () => { observer?.disconnect(); clearTimeout(timer); pending.delete(selector); };
    const locate = () => {
      if (selector.isUnmounted || !configStore.value.forwardAssist.enabled) { finish(); return; }
      for (const dialog of Array.from(document.querySelectorAll<HTMLElement>(".selector-dialog"))) {
        const anchor = dialog.querySelector<HTMLElement>(".list-item") || dialog.querySelector<HTMLElement>(".selector");
        const node = anchor as (HTMLElement & { __VUE__?: unknown[]; __vueParentComponent?: unknown }) | null;
        let component: unknown = node?.__vueParentComponent || node?.__VUE__?.[0];
        while (component && typeof component === "object" && "parent" in component && !Object.is(component, selector)) component = component.parent;
        if (Object.is(component, selector)) {
          attach(selector, dialog);
          if (attached.has(selector)) finish();
          return;
        }
      }
    };
    queueMicrotask(() => {
      locate();
      if (!pending.has(selector)) return;
      observer = new MutationObserver(locate);
      observer.observe(document.body, { childList: true, subtree: true });
      timer = window.setTimeout(finish, 10000);
    });
  };
  onComponentMount(inspect);
  for (const node of Array.from(document.querySelectorAll<HTMLElement>(".selector-dialog .list-item, .selector-dialog .selector"))) {
    const vue = node as HTMLElement & { __VUE__?: unknown[]; __vueParentComponent?: unknown };
    let component: unknown = vue.__vueParentComponent || vue.__VUE__?.[0];
    while (component && typeof component === "object" && "parent" in component) {
      inspect(component);
      component = component.parent;
    }
  }
}
export { setupForwardAssist };
