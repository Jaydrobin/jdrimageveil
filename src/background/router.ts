import { isPauseQuery, isSetPause, type PauseState } from "../shared/messages";
import type { PauseService } from "./pause";

export interface SenderLike {
  id?: string;
  url?: string;
  tab?: { id?: number };
  frameId?: number;
}

// The reply to a runtime message, or undefined for a message this worker does not answer.
export function routeMessage(message: unknown, sender: SenderLike, extensionId: string, pause: PauseService): Promise<PauseState | boolean | null> | undefined {
  if (sender.id !== extensionId) return undefined;
  // Content scripts send from the page's address; this extension's pages, the popup and the
  // options page (in a tab or not), from its own origin.
  const fromPage = sender.url?.startsWith(`chrome-extension://${extensionId}/`) === true;
  const tabId = sender.tab?.id;
  if (isPauseQuery(message) && tabId !== undefined && !fromPage) {
    return pause.answer(message, tabId, sender.frameId ?? 0).catch((error: unknown) => {
      console.error("Image Veil: answering a pause query failed", error);
      return null;
    });
  }
  // Only extension pages may pause a tab; a content script could otherwise reveal another tab.
  if (isSetPause(message) && fromPage) {
    return pause.set(message.tabId, message.paused, message.url).then(
      () => true,
      (error: unknown) => {
        console.error("Image Veil: changing a tab pause failed", error);
        return false;
      },
    );
  }
  return undefined;
}
