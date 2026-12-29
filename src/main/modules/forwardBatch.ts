import { ipcMain, webContents, type IpcMainInvokeEvent } from "electron";
import { randomUUID } from "node:crypto";

type Contact = { chatType: number; peerUid: string; guildId: string };
type Batch = { id: string; targets: Contact[]; messageIds: string[]; allowSource: boolean; timer: NodeJS.Timeout; callbackId?: string; request?: Request; reply?: () => void; cleanup?: () => void };
type Request = { cmdName: string; cmdType: string; payload: [Record<string, unknown>, unknown] };
const batches = new Map<number, Batch>();
const commands: Record<string, true> = {
  "nodeIKernelMsgService/forwardMsgWithComment": true,
  "nodeIKernelMsgService/multiForwardMsgWithComment": true,
  "nodeIKernelMsgService/forwardSubMsgWithComment": true,
};
const timeoutMs = 30000;

function isContact(value: unknown): value is Contact {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (item.chatType === 1 || item.chatType === 2) && typeof item.peerUid === "string" && item.peerUid.length > 0 && typeof item.guildId === "string";
}
function sameContact(a: Contact, b: Contact) {
  return a.chatType === b.chatType && a.peerUid === b.peerUid && a.guildId === b.guildId;
}
function responseResult(value: unknown): number | undefined {
  if (!value || typeof value !== "object" || !("result" in value)) return undefined;
  return typeof value.result === "number" ? value.result : undefined;
}
function notify(id: number, payload: object) {
  const target = webContents.fromId(id);
  if (target && !target.isDestroyed()) target.send("lite_tools.forwardBatch.result", payload);
}
function release(id: number, batch: Batch) {
  clearTimeout(batch.timer);
  batch.cleanup?.();
  if (batches.get(id) === batch) batches.delete(id);
}
function submit(id: number, request: Request): Promise<unknown> {
  const target = webContents.fromId(id);
  if (!target || target.isDestroyed()) return Promise.reject(new Error("转发窗口已关闭"));
  const callbackId = randomUUID();
  const channel = `RM_IPCFROM_RENDERER${id}`;
  const responseChannel = `RM_IPCFROM_MAIN${id}`;
  const { promise, resolve, reject } = Promise.withResolvers<unknown>();
  let timer: NodeJS.Timeout;
  const unsubscribe = IpcInterceptor.interceptIpcSend((name: unknown, metadata: unknown, response: unknown) => {
    if (name !== responseChannel || !metadata || typeof metadata !== "object" || !("callbackId" in metadata) || metadata.callbackId !== callbackId) return;
    clearTimeout(timer);
    unsubscribe();
    resolve(response);
    return { action: "block" };
  });
  timer = setTimeout(() => {
    unsubscribe();
    reject(new Error("QQ 未返回转发结果，请确认目标群后再操作"));
  }, timeoutMs);
  const listeners = ipcMain.listeners(channel);
  if (!listeners.length) {
    clearTimeout(timer);
    unsubscribe();
    reject(new Error("QQ 转发接口不可用"));
    return promise;
  }
  try {
    const event = { sender: target, reply: (...args: unknown[]) => target.send(channel, ...args) };
    for (const listener of listeners) listener(event, { peerId: id, callbackId, type: "request", eventName: "ntApi" }, request);
  } catch (error) {
    clearTimeout(timer);
    unsubscribe();
    reject(error);
  }
  return promise;
}

function setupForwardBatch() {
  ipcMain.on("record-columns:forward-complete", (event, requestId: string) => {
    event.sender.send("lite_tools.recordForwardDone", requestId);
  });
  ipcMain.handle("lite_tools.forwardBatch.arm", (event: IpcMainInvokeEvent, id: string, targets: unknown, messageIds: unknown, allowSource: boolean) => {
    if (typeof id !== "string" || !Array.isArray(targets) || targets.length < 1 || !targets.every(isContact)) throw new Error("转发目标无效");
    if (!Array.isArray(messageIds) || !messageIds.length || !messageIds.every((value) => typeof value === "string" && value.length > 0)) throw new Error("转发消息无效");
    const unique = new Set(targets.map((target) => `${target.chatType}:${target.peerUid}:${target.guildId}`));
    if (unique.size !== targets.length) throw new Error("转发目标重复");
    const sender = event.sender.id;
    if (batches.has(sender)) throw new Error("已有转发任务正在进行");
    const batch: Batch = { id, targets, messageIds, allowSource, timer: setTimeout(() => {
      release(sender, batch);
      notify(sender, { id, type: "error", message: "QQ 未发起转发，请重新操作", submitted: false });
    }, timeoutMs) };
    const closed = () => release(sender, batch);
    event.sender.once("destroyed", closed);
    batch.cleanup = () => event.sender.removeListener("destroyed", closed);
    batches.set(sender, batch);
  });
  ipcMain.on("lite_tools.forwardBatch.cancel", (event, id: string) => {
    const batch = batches.get(event.sender.id);
    if (batch?.id === id && !batch.callbackId) release(event.sender.id, batch);
  });
  ipcMain.on("lite_tools.forwardBatch.ack", (event, id: string) => {
    const batch = batches.get(event.sender.id);
    if (batch?.id !== id || !batch.reply) return;
    const reply = batch.reply;
    release(event.sender.id, batch);
    reply();
  });
  IpcInterceptor.interceptIpcReceive((...args: unknown[]) => {
    if (!batches.size) return;
    const event = args[0];
    const packet = args[3];
    if (!event || typeof event !== "object" || !("sender" in event) || !event.sender || typeof event.sender !== "object" || !("id" in event.sender) || typeof event.sender.id !== "number" || !Array.isArray(packet)) return;
    const senderId = event.sender.id;
    const [metadata, request] = packet;
    const batch = batches.get(senderId);
    if (!batch || batch.callbackId || !request || typeof request !== "object" || typeof request.cmdName !== "string" || !Array.isArray(request.payload)) return;
    const data = request.payload[0];
    if (!commands[request.cmdName] && !(request.cmdName.toLowerCase().includes("forward") && (data?.dstContact || data?.dstContacts))) return;
    const abort = (message: string) => {
      release(senderId, batch);
      notify(senderId, { id: batch.id, type: "error", message, submitted: false });
      const target = webContents.fromId(senderId);
      if (target && !target.isDestroyed()) target.send(`RM_IPCFROM_MAIN${senderId}`, metadata, { result: -1, errMsg: message });
      return { action: "block" as const };
    };
    if (commands[request.cmdName] !== true) return abort("QQ 转发接口已变化，已停止");
    const first = data?.dstContact ?? data?.dstContacts?.[0];
    if (!isContact(first) || !sameContact(first, batch.targets[0]) || (Array.isArray(data?.dstContacts) && data.dstContacts.length !== 1)) {
      return abort("QQ 转发目标与当前选择不一致，已停止");
    }
    const actualIds = Array.isArray(data?.msgIds) ? data.msgIds : Array.isArray(data?.subMsgIds) ? data.subMsgIds : Array.isArray(data?.msgInfos) ? data.msgInfos.map((item: { msgId?: unknown }) => item.msgId) : [];
    if (!batch.messageIds.every((id) => actualIds.includes(id))) return abort("QQ 转发消息与当前选择不一致，已停止");
    const source = data?.srcContact;
    if (!isContact(source) || (!batch.allowSource && source.chatType === 2 && batch.targets.some((target) => sameContact(source, target)))) {
      return abort(!isContact(source) ? "无法确认消息来源" : "来源群不能作为转发目标");
    }
    if (typeof metadata?.callbackId !== "string") return abort("QQ 未提供转发请求标识");
    clearTimeout(batch.timer);
    batch.callbackId = metadata.callbackId;
    batch.request = request;
    batch.timer = setTimeout(() => {
      release(senderId, batch);
      notify(senderId, { id: batch.id, type: "error", message: "QQ 未返回转发结果，请先确认目标群再操作" });
      const target = webContents.fromId(senderId);
      if (target && !target.isDestroyed()) target.send(`RM_IPCFROM_MAIN${senderId}`, metadata, { result: -1, errMsg: "转发结果未确认，请检查目标会话" });
    }, timeoutMs);
  });
  IpcInterceptor.interceptIpcSend((channel: unknown, metadata: unknown, response: unknown) => {
    if (!batches.size) return;
    if (typeof channel !== "string" || !channel.startsWith("RM_IPCFROM_MAIN") || !metadata || typeof metadata !== "object" || !("callbackId" in metadata)) return;
    const sender = Number(channel.slice("RM_IPCFROM_MAIN".length));
    const batch = batches.get(sender);
    if (!batch || batch.callbackId !== metadata.callbackId || !batch.request) return;
    const request = batch.request;
    clearTimeout(batch.timer);
    const firstResult = responseResult(response);
    notify(sender, { id: batch.id, type: "result", index: 0, result: firstResult });
    void (async () => {
      let failed = firstResult !== 0;
      let errorMessage = firstResult === undefined ? "QQ 未返回可识别的转发结果" : "";
      for (let index = 1; index < batch.targets.length && !failed; index++) {
        if (batches.get(sender) !== batch) return;
        try {
          const copy = structuredClone(request);
          const target = batch.targets[index];
          if ("dstContact" in copy.payload[0]) copy.payload[0].dstContact = target;
          else copy.payload[0].dstContacts = [target];
          const result = responseResult(await submit(sender, copy));
          notify(sender, { id: batch.id, type: "result", index, result });
          if (result !== 0) {
            failed = true;
            if (result === undefined) errorMessage = "QQ 未返回可识别的转发结果";
          }
        } catch (error) {
          failed = true;
          errorMessage = error instanceof Error ? error.message : String(error);
          notify(sender, { id: batch.id, type: "result", index, error: errorMessage });
        }
      }
      if (batches.get(sender) !== batch) return;
      const finalResponse = failed && firstResult === 0 && response && typeof response === "object"
        ? { ...response, result: -1, errMsg: "部分转发未完成，请检查目标会话" }
        : response;
      batch.reply = () => {
        const target = webContents.fromId(sender);
        if (target && !target.isDestroyed()) target.send(channel, metadata, finalResponse);
      };
      notify(sender, { id: batch.id, type: "done", failed, message: errorMessage });
    })();
    return { action: "block" };
  });
}
export { setupForwardBatch };
