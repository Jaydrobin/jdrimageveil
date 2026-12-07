import type { SetPause } from "../shared/messages";
import { exceptionEntryForUrl, matchingExceptions } from "../storage/exceptions";
import type { Snapshot } from "../storage/schema";
import type { Store } from "../storage/store";
import type { Text } from "../ui/errors";

// What the popup knows about its tab: nothing yet, no content script answering, or the address
// its top frame reported (D-041).
export type TabInfo = { kind: "loading" } | { kind: "unavailable" } | { kind: "page"; url: string };

export type SiteAction = { kind: "add"; entry: string } | { kind: "remove"; entry: string } | { kind: "options" } | { kind: "none" };

export interface PopupView {
  // Writes are refused while the stored schema is newer (D-018).
  locked: boolean;
  enabled: boolean;
  // The host, or the scheme of a page that is not a website; null when there is none to show.
  place: string | null;
  status: Text | null;
  notes: Text[];
  action: SiteAction;
  // The pause switch: checked while the tab is paused; offered while hiding runs in the tab, and
  // always while it is paused.
  pause: { checked: boolean; disabled: boolean };
}

const t = (key: Text["key"], ...args: Text["args"]): Text => ({ key, args });

// paused is undefined until the tab's record has been read.
export function popupView(snapshot: Snapshot | undefined, tab: TabInfo, paused?: boolean): PopupView {
  const locked = snapshot?.status === "newer";
  const enabled = snapshot?.settings.enabled ?? true;
  const view: PopupView = { locked, enabled, place: null, status: null, notes: [], action: { kind: "none" }, pause: { checked: paused === true, disabled: true } };
  if (snapshot === undefined || tab.kind === "loading") return view;
  // A pause can always be ended; it is started only where hiding runs.
  if (tab.kind === "unavailable") {
    view.status = t("popupUnavailable");
    view.notes.push(t("popupUnavailableHint"));
    view.pause = { checked: paused === true, disabled: paused !== true };
    return view;
  }

  const pausable = (hidden: boolean) => ({ checked: paused === true, disabled: paused === undefined || (paused === false && !hidden) });
  const hiding = paused === true ? t("popupStatusPaused") : t("popupStatusHiding");

  const entry = exceptionEntryForUrl(tab.url);
  if (entry === null) {
    view.place = schemeOf(tab.url);
    view.status = enabled ? hiding : t("popupGlobalOff");
    view.pause = pausable(enabled);
    view.notes.push(t("popupNotWebsite"));
    return view;
  }

  view.place = entry;
  const matching = matchingExceptions(snapshot.exceptions, tab.url);
  const wildcards = matching.filter((match) => match !== entry);
  if (matching.includes(entry)) {
    view.status = enabled ? t("popupStatusException") : t("popupGlobalOff");
    if (wildcards.length > 0) view.notes.push(t("popupStaysThroughWildcard", wildcards));
    view.action = { kind: "remove", entry };
    view.pause = pausable(false);
  } else if (wildcards.length > 0) {
    // Removing a wildcard would hide every subdomain again; that is done in the options page (D-048).
    view.status = enabled ? t("popupStatusWildcard", wildcards) : t("popupGlobalOff");
    view.action = { kind: "options" };
    view.pause = pausable(false);
  } else {
    view.status = enabled ? hiding : t("popupGlobalOff");
    view.action = { kind: "add", entry };
    view.pause = pausable(enabled);
  }
  return view;
}

function schemeOf(url: string): string | null {
  try {
    return new URL(url).protocol;
  } catch {
    return null;
  }
}

export type PopupControl = { kind: "global"; on: boolean } | { kind: "add" } | { kind: "remove" } | { kind: "pause"; on: boolean };

export interface PopupPorts {
  store: Pick<Store, "updateSettings" | "addException" | "removeException">;
  sendMessage(message: SetPause): Promise<unknown>;
}

export class PauseFailed extends Error {}

// A control acts only as the view it was shown in offers.
export async function runControl(control: PopupControl, view: PopupView, tab: TabInfo, tabId: number | undefined, ports: PopupPorts): Promise<void> {
  switch (control.kind) {
    case "global":
      await ports.store.updateSettings({ enabled: control.on });
      return;
    case "add":
    case "remove":
      if (view.action.kind === "add" && control.kind === "add") await ports.store.addException(view.action.entry);
      if (view.action.kind === "remove" && control.kind === "remove") await ports.store.removeException(view.action.entry);
      return;
    case "pause": {
      if (tabId === undefined || view.pause.disabled || control.on === view.pause.checked) return;
      if (control.on && tab.kind !== "page") return;
      // The service worker owns pauses (D-042); a resume needs no address.
      const request: SetPause = { type: "set-pause", tabId, paused: control.on, url: tab.kind === "page" ? tab.url : "" };
      if ((await ports.sendMessage(request)) !== true) throw new PauseFailed();
    }
  }
}
