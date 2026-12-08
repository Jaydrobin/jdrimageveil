import type { PauseNotice, PauseState } from "../shared/messages";

// A tab's pause as one frame hears it (D-042). Hiding stays on until a pause is heard (D-008).
export interface PauseTracker {
  readonly paused: boolean;
  // Each gives whether paused changed.
  answer(state: PauseState): boolean;
  // site is this frame's pauseSite now; "ask" means the notice was not meant for this document.
  notice(notice: PauseNotice, site: string | null): "changed" | "unchanged" | "ask";
  // For a page back from the back/forward cache, which may have missed notices.
  forget(): boolean;
}

export function createPauseTracker(): PauseTracker {
  let paused = false;
  let seq = -1;
  const take = (state: PauseState): boolean => {
    if (state.seq <= seq) return false;
    seq = state.seq;
    if (state.paused === paused) return false;
    paused = state.paused;
    return true;
  };
  return {
    get paused() {
      return paused;
    },
    answer: take,
    notice(notice, site) {
      // The document that was paused may have been replaced while the notice was on its way.
      if (notice.paused && notice.site !== site) return "ask";
      return take(notice) ? "changed" : "unchanged";
    },
    forget() {
      seq = -1;
      if (!paused) return false;
      paused = false;
      return true;
    },
  };
}
