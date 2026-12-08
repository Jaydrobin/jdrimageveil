import { isWhereAnswer, type PauseNotice, type PauseQuery, type PauseState, type WhereRequest } from "../shared/messages";
import { pauseSite, type PauseStore } from "../storage/pause";

export interface PauseDeps {
  store: PauseStore;
  // Without frameId the message goes to every frame of the tab; rejects when no frame listens.
  sendToTab(tabId: number, message: unknown, frameId?: number): Promise<unknown>;
  showPaused(tabId: number, paused: boolean): void;
}

export interface PauseService {
  answer(query: PauseQuery, tabId: number, frameId: number): Promise<PauseState>;
  set(tabId: number, paused: boolean, url: string): Promise<void>;
  toggle(tabId: number): Promise<void>;
  // After a tab loads a page: a page with no content script never asks, so its pause would wait
  // for the tab's return to the site.
  check(tabId: number): Promise<void>;
  forget(tabId: number): Promise<void>;
}

export function createPauseService(deps: PauseDeps): PauseService {
  async function notify(tabId: number, notice: PauseNotice): Promise<void> {
    deps.showPaused(tabId, notice.paused);
    await deps.sendToTab(tabId, notice).catch(() => undefined);
  }

  async function set(tabId: number, paused: boolean, url: string): Promise<void> {
    if (paused) {
      const site = pauseSite(url);
      if (site === null) return;
      const record = await deps.store.pause(tabId, site);
      await notify(tabId, { type: "pause", paused: true, seq: record.seq, site });
    } else {
      const seq = await deps.store.resume(tabId);
      if (seq !== null) await notify(tabId, { type: "pause", paused: false, seq });
    }
  }

  return {
    async answer(query, tabId, frameId) {
      const { record, seq } = await deps.store.state(tabId);
      const site = pauseSite(query.topUrl);
      if (record !== undefined && record.site === site) {
        // Chrome clears a tab's badge when its top document changes.
        if (frameId === 0) deps.showPaused(tabId, true);
        return { paused: true, seq: record.seq };
      }
      // Only the top frame speaks for the tab's address; a child frame of a document being replaced
      // must not end the pause of the one replacing it.
      if (record !== undefined && frameId === 0) {
        const next = await deps.store.resume(tabId, site ?? undefined);
        if (next !== null) {
          deps.showPaused(tabId, false);
          return { paused: false, seq: next };
        }
        return answerAgain(tabId, site);
      }
      return { paused: false, seq };
    },
    set,
    async toggle(tabId) {
      if ((await deps.store.get(tabId)) !== undefined) return set(tabId, false, "");
      const request: WhereRequest = { type: "where" };
      const answer = await deps.sendToTab(tabId, request, 0).catch(() => undefined);
      // A tab with no content script has nothing to pause.
      if (isWhereAnswer(answer)) await set(tabId, true, answer.url);
    },
    async check(tabId) {
      if ((await deps.store.get(tabId)) === undefined) return;
      const request: WhereRequest = { type: "where" };
      const answer = await deps.sendToTab(tabId, request, 0).catch(() => undefined);
      const site = isWhereAnswer(answer) ? pauseSite(answer.url) : null;
      const seq = await deps.store.resume(tabId, site ?? undefined);
      if (seq !== null) await notify(tabId, { type: "pause", paused: false, seq });
    },
    async forget(tabId) {
      await deps.store.resume(tabId);
    },
  };

  // The record was replaced by a pause for this very site between the read and the lock.
  async function answerAgain(tabId: number, site: string | null): Promise<PauseState> {
    const { record, seq } = await deps.store.state(tabId);
    return record !== undefined && record.site === site ? { paused: true, seq: record.seq } : { paused: false, seq };
  }
}
