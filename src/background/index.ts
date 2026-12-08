import { manifestLabel } from "../shared/manifest-label";
import { defaultPauseStore } from "../storage/pause";
import { defaultStore } from "../storage/store";
import { msg } from "../ui/i18n";
import { runCommand } from "./commands";
import { createPauseService } from "./pause";
import { routeMessage } from "./router";

const OFF_COLOR = "#5f6368";
const PAUSED_COLOR = "#b06000";

const store = defaultStore();
const pause = createPauseService({
  store: defaultPauseStore(),
  sendToTab: (tabId, message, frameId) => (frameId === undefined ? chrome.tabs.sendMessage(tabId, message) : chrome.tabs.sendMessage(tabId, message, { frameId })),
  showPaused(tabId, paused) {
    // A null text drops the tab's own badge, so the global one shows again; @types/chrome 0.3.10 omits null.
    const text = (paused ? msg("badgePaused") : null) as string;
    void chrome.action.setBadgeText({ tabId, text }).catch(() => undefined);
    // The tab's color outlives its text, and the global off badge shows through it.
    void chrome.action.setBadgeBackgroundColor({ tabId, color: paused ? PAUSED_COLOR : OFF_COLOR }).catch(() => undefined);
  },
});

chrome.runtime.onInstalled.addListener(() => {
  console.info(`${manifestLabel(chrome.runtime.getManifest())} installed`);
});

// The global badge is not kept across browser restarts, so it is set again whenever the worker starts.
store.watch((snapshot) => {
  void chrome.action.setBadgeBackgroundColor({ color: OFF_COLOR });
  void chrome.action.setBadgeText({ text: snapshot.settings.enabled ? "" : msg("badgeOff") });
});

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse: (answer: unknown) => void) => {
  const reply = routeMessage(message, sender, chrome.runtime.id, pause);
  if (reply === undefined) return false;
  void reply.then(sendResponse);
  return true;
});

chrome.commands.onCommand.addListener((command, tab) => {
  runCommand(command, tab?.id, store, pause).catch((error: unknown) => console.error(`Image Veil: command ${command} failed`, error));
});

chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === "complete") void pause.check(tabId);
});
chrome.tabs.onRemoved.addListener((tabId) => void pause.forget(tabId));
chrome.tabs.onReplaced.addListener((_added, removed) => void pause.forget(removed));
