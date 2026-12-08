// Messages between the extension's contexts (chrome.runtime and chrome.tabs messaging).

// Extension page or service worker -> the top frame's content script of a tab.
export interface WhereRequest {
  type: "where";
}
export interface WhereAnswer {
  url: string;
}

export function isWhereRequest(message: unknown): message is WhereRequest {
  return typeof message === "object" && message !== null && (message as { type?: unknown }).type === "where";
}

export function isWhereAnswer(message: unknown): message is WhereAnswer {
  return typeof message === "object" && message !== null && typeof (message as { url?: unknown }).url === "string";
}

// A hiding frame -> the service worker, at start: is this tab paused? (D-042)
export interface PauseQuery {
  type: "pause?";
  topUrl: string;
}
export interface PauseState {
  paused: boolean;
  // Frames keep the state with the highest seq, so answers and notices may cross.
  seq: number;
}
// The service worker -> every frame of a tab, when its pause changes. A pause names its site (the
// pauseSite of the address it was made for).
export type PauseNotice = { type: "pause"; seq: number } & ({ paused: true; site: string } | { paused: false });
// An extension page -> the service worker.
export interface SetPause {
  type: "set-pause";
  tabId: number;
  paused: boolean;
  url: string;
}

function hasType(message: unknown, type: string): message is Record<string, unknown> {
  return typeof message === "object" && message !== null && (message as { type?: unknown }).type === type;
}

export function isPauseQuery(message: unknown): message is PauseQuery {
  return hasType(message, "pause?") && typeof message.topUrl === "string";
}

export function isPauseState(message: unknown): message is PauseState {
  return typeof message === "object" && message !== null && typeof (message as PauseState).paused === "boolean" && Number.isSafeInteger((message as PauseState).seq);
}

export function isPauseNotice(message: unknown): message is PauseNotice {
  return hasType(message, "pause") && isPauseState(message) && (message.paused === false || typeof message.site === "string");
}

export function isSetPause(message: unknown): message is SetPause {
  return hasType(message, "set-pause") && Number.isSafeInteger(message.tabId) && typeof message.paused === "boolean" && typeof message.url === "string";
}
