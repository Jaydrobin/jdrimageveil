import { TOGGLE_HIDING, TOGGLE_TAB_PAUSE } from "../background/commands";
import { isWhereAnswer, type SetPause, type WhereRequest } from "../shared/messages";
import { defaultPauseStore } from "../storage/pause";
import type { Snapshot } from "../storage/schema";
import { defaultStore, StorageError } from "../storage/store";
import { errorText } from "../ui/errors";
import { localize, msg, text } from "../ui/i18n";
import { popupView, type TabInfo } from "./model";

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const global = byId<HTMLInputElement>("global");
const errorLine = byId<HTMLParagraphElement>("error");
const place = byId<HTMLParagraphElement>("place");
const status = byId<HTMLParagraphElement>("status");
const notes = byId<HTMLDivElement>("notes");
const add = byId<HTMLButtonElement>("add");
const remove = byId<HTMLButtonElement>("remove");
const edit = byId<HTMLButtonElement>("edit");
const pauseSwitch = byId<HTMLInputElement>("pause");

localize(document);
const store = defaultStore();
let snapshot: Snapshot | undefined;
let tab: TabInfo = { kind: "loading" };
class PauseFailed extends Error {}
let tabId: number | undefined;
let paused: boolean | undefined;

function render(): void {
  const view = popupView(snapshot, tab, paused);
  global.checked = view.enabled;
  global.disabled = snapshot === undefined || view.locked;
  place.hidden = view.place === null;
  place.textContent = view.place;
  status.textContent = view.status === null ? "" : text(view.status);
  notes.replaceChildren(
    ...view.notes.map((note) => {
      const line = document.createElement("p");
      line.className = "note";
      line.textContent = text(note);
      return line;
    }),
  );
  add.hidden = view.action.kind !== "add";
  remove.hidden = view.action.kind !== "remove";
  edit.hidden = view.action.kind !== "options";
  add.disabled = remove.disabled = view.locked;
  pauseSwitch.checked = view.pause.checked;
  pauseSwitch.disabled = view.pause.disabled;
  if (view.locked) showError(new StorageError("newer-schema"));
}

function showError(error: unknown): void {
  errorLine.hidden = false;
  errorLine.textContent = error instanceof PauseFailed ? msg("errorPauseFailed") : text(errorText(error));
}

async function run(write: () => Promise<unknown>): Promise<void> {
  errorLine.hidden = true;
  try {
    await write();
  } catch (error) {
    showError(error);
    render();
  }
}

async function findTab(): Promise<TabInfo> {
  const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (active?.id === undefined) return { kind: "unavailable" };
  tabId = active.id;
  defaultPauseStore().watch(active.id, (record) => {
    paused = record !== undefined;
    render();
  });
  const request: WhereRequest = { type: "where" };
  try {
    const answer: unknown = await chrome.tabs.sendMessage(active.id, request, { frameId: 0 });
    return isWhereAnswer(answer) ? { kind: "page", url: answer.url } : { kind: "unavailable" };
  } catch {
    // No content script in the tab: a browser page, or a page opened before the extension loaded.
    return { kind: "unavailable" };
  }
}

global.addEventListener("change", () => void run(() => store.updateSettings({ enabled: global.checked })));
add.addEventListener("click", () => {
  const action = popupView(snapshot, tab).action;
  if (action.kind === "add") void run(() => store.addException(action.entry));
});
remove.addEventListener("click", () => {
  const action = popupView(snapshot, tab).action;
  if (action.kind === "remove") void run(() => store.removeException(action.entry));
});
pauseSwitch.addEventListener("change", () => {
  if (tabId === undefined || tab.kind !== "page") return;
  const request: SetPause = { type: "set-pause", tabId, paused: pauseSwitch.checked, url: tab.url };
  void run(async () => {
    // The service worker owns pauses (D-042); the record's change event updates the switch.
    if ((await chrome.runtime.sendMessage(request)) !== true) throw new PauseFailed();
  }).then(() => render());
});
const openOptions = () => void chrome.runtime.openOptionsPage();
edit.addEventListener("click", openOptions);
byId<HTMLButtonElement>("open-options").addEventListener("click", openOptions);

store.watch((next) => {
  snapshot = next;
  render();
});
void chrome.commands.getAll().then((commands) => {
  const keys = (name: string) => commands.find((command) => command.name === name)?.shortcut || msg("shortcutNotSet");
  byId<HTMLParagraphElement>("shortcut-all").textContent = msg("popupShortcutAll", keys(TOGGLE_HIDING));
  byId<HTMLParagraphElement>("shortcut-tab").textContent = msg("popupShortcutTab", keys(TOGGLE_TAB_PAUSE));
});
void findTab().then((found) => {
  tab = found;
  render();
});
