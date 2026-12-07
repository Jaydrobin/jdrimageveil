// Event names shared by the isolated content script (index.ts) and the main-world script
// (main-world.ts). The two worlds share only the DOM, so they talk by events (D-027).
export const OFFER = "imageveil-channel";
export const READY = "imageveil-ready";
export const ACK = "imageveil-ack";
export const ROOT_EVENT = "imageveil-root";
