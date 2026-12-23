import { aioStore } from "@/renderer/modules/aioStore";
import { configStore } from "@/renderer/modules/configStore";
import { openPrivateChat } from "@/renderer/modules/mainWindow";
import { privateChatChannel } from "@/common/privateChat";
import type { GetMessageRecord } from "./insertRepeatBtn";
import type { MessageElement } from "./type";

export function getMessageAvatar(target: EventTarget | null) {
  if (!(target instanceof Element)) return null;
  const surface = target.closest<HTMLElement>(".avatar-span,.message-container__avatar");
  const avatar = surface?.closest<HTMLElement>(".avatar-span") ?? surface;
  if (
    !avatar ||
    (avatar.classList.contains("avatar-span") && !avatar.querySelector(".message-container__avatar")) ||
    avatar.closest(".message-content__wrapper") ||
    !avatar.closest(".chat-msg-area__vlist .ml-item")
  ) return null;
  return avatar;
}

export function setupAvatarDoubleClick(getMessageRecord: GetMessageRecord) {
  window.addEventListener("dblclick", (event) => {
    if (event.button !== 0 || !configStore.value.message.doubleClickAvatarChat) return;
    const avatar = getMessageAvatar(event.target);
    if (!avatar) return;

    // 先截住 QQ 的双击戳一戳，即使没有可用的私聊入口也不能误发。
    event.preventDefault();
    event.stopImmediatePropagation();
    const message = avatar.closest<MessageElement>(".message");
    if (!message) return;
    const record = getMessageRecord(message);
    if (!record || record.chatType !== 2 || !record.senderUid || record.anonymousExtInfo?.anonymousNick) return;
    const peer = aioStore.getPeer();
    if (peer.chatType !== 2 || peer.peerUid !== record.peerUid) return;

    const target = {
      peerUid: record.senderUid,
      uin: record.senderUin,
      peerName: record.sendNickName,
      memberName: record.sendMemberName,
      groupCode: record.peerUid,
    };
    if (location.hash.startsWith("#/chat")) {
      lite_tools.sendBroadcast(privateChatChannel, target);
    } else {
      void openPrivateChat(target);
    }
  }, true);
}
