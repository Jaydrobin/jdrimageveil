import { exceptionEntryForUrl, matchingExceptions } from "../storage/exceptions";
import type { Snapshot } from "../storage/schema";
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
  // The pause switch: checked while the tab is paused; offered while hiding runs in the tab.
  pause: { checked: boolean; disabled: boolean };
}

const t = (key: Text["key"], ...args: (string | number)[]): Text => ({ key, args });

// paused is undefined until the tab's record has been read.
export function popupView(snapshot: Snapshot | undefined, tab: TabInfo, paused?: boolean): PopupView {
  const locked = snapshot?.status === "newer";
  const enabled = snapshot?.settings.enabled ?? true;
  const view: PopupView = { locked, enabled, place: null, status: null, notes: [], action: { kind: "none" }, pause: { checked: paused === true, disabled: true } };
  if (snapshot === undefined || tab.kind === "loading") return view;
  if (tab.kind === "unavailable") {
    view.status = t("popupUnavailable");
    view.notes.push(t("popupUnavailableHint"));
    return view;
  }

  // A pause can always be ended; it is started only where hiding runs.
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
    if (wildcards[0] !== undefined) view.notes.push(t("popupStaysThroughWildcard", wildcards[0]));
    view.action = { kind: "remove", entry };
    view.pause = pausable(false);
  } else if (wildcards[0] !== undefined) {
    // Removing a wildcard would hide every subdomain again; that is done in the options page (D-048).
    view.status = enabled ? t("popupStatusWildcard", wildcards[0]) : t("popupGlobalOff");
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
