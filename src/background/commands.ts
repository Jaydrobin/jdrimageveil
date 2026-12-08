import type { Store } from "../storage/store";
import type { PauseService } from "./pause";

export const TOGGLE_HIDING = "toggle-hiding";
export const TOGGLE_TAB_PAUSE = "toggle-tab-pause";

export async function runCommand(command: string, tabId: number | undefined, store: Store, pause: PauseService): Promise<void> {
  if (command === TOGGLE_HIDING) {
    const snapshot = await store.read();
    await store.updateSettings({ enabled: !snapshot.settings.enabled });
  } else if (command === TOGGLE_TAB_PAUSE && tabId !== undefined) {
    await pause.toggle(tabId);
  }
}
