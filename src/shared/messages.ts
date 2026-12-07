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
