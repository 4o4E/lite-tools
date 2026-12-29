import { getHash } from "@/renderer/utils/getHash";
import { createLogger } from "@/renderer/utils/createLogger";
import { styleManager } from "@/renderer/modules/styleManager";
import { toastManager } from "@/renderer/modules/toastManager";
import { configStore } from "@/renderer/modules/configStore";
import { setupForwardAssist } from "@/renderer/modules/forwardAssist";
import { setupMainWindow } from "@/renderer/modules/mainWindow";

// pages
import { setupHideMoreGroups } from "@/renderer/modules/hideMoreGroups";
import { setupMainPage } from "@/renderer/pages/main";
import { setupChatPage } from "@/renderer/pages/chat";
import { setupImageViewer } from "@/renderer/pages/imageViewer";

const log = createLogger("renderer");

log("start");

export async function main() {
  const hash = await getHash();
  try {
    await styleManager.inject("global");
    await setupPage(hash);
  } catch (error) {
    console.error("[轻量工具箱] 页面初始化失败", hash, error);
    if (hash === "#/main/message" || hash === "#/chat") {
      await toastManager.setup();
      toastManager.show("轻量工具箱初始化失败，请检查插件文件并重启 QQ", "error", 5000);
    }
  }
}

async function setupPage(hash: unknown) {
  log("hash Update", hash);
  if (typeof hash === "string" && hash.startsWith("#/main/")) {
    void setupMainWindow().catch((error) => console.error("[轻量工具箱] 主窗口快捷键初始化失败", error));
    await setupHideMoreGroups();
  }
  if (typeof hash === "string" && hash.startsWith("#/forward/")) {
    await configStore.ready;
    setupForwardAssist();
    return;
  }
  switch (hash) {
    case "#/main/message":
      await toastManager.setup();
      await setupMainPage();
      break;
    case "#/chat":
      await toastManager.setup();
      await setupChatPage();
      break;
    case "#/forward":
      await configStore.ready;
      setupForwardAssist();
      break;
    case "#/blank":
    case "#/":
      // QQ 的图片查看器窗口来自池化的 #/blank 窗口：先以 #/blank 加载、随后原地导航到
      // #/image-viewer，getHash 已在 #/blank 解析完成，需要在查看器 DOM 出现后再初始化。
      setupImageViewer();
      break;
    case "#/image-viewer":
      setupImageViewer();
      break;
    case "#/setting/settings/common":
      break;
    default:
      console.warn(`Unknown Path: ${hash}`);
  }
}