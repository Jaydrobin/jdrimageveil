import { manifestLabel } from "../shared/manifest-label";

chrome.runtime.onInstalled.addListener(() => {
  console.info(`${manifestLabel(chrome.runtime.getManifest())} installed`);
});
