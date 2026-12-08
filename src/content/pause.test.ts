import { describe, expect, it } from "vitest";
import { createPauseTracker } from "./pause";

describe("pause tracker", () => {
  it("starts hiding and keeps the state with the highest seq, in either order of arrival", () => {
    const pause = createPauseTracker();
    expect(pause.paused).toBe(false);
    expect(pause.notice({ type: "pause", paused: true, seq: 3, site: "a.example" }, "a.example")).toBe("changed");
    expect(pause.answer({ paused: false, seq: 2 })).toBe(false);
    expect(pause.paused).toBe(true);
    expect(pause.notice({ type: "pause", paused: false, seq: 3 }, "a.example")).toBe("unchanged");
    expect(pause.paused).toBe(true);
    expect(pause.answer({ paused: false, seq: 4 })).toBe(true);
    expect(pause.paused).toBe(false);
  });

  it("ignores a pause meant for another site and asks again", () => {
    const pause = createPauseTracker();
    expect(pause.notice({ type: "pause", paused: true, seq: 5, site: "a.example" }, "b.example")).toBe("ask");
    expect(pause.paused).toBe(false);
    // The ignored notice leaves the order alone, so an answer with the same seq still counts.
    expect(pause.answer({ paused: true, seq: 5 })).toBe(true);
    expect(pause.notice({ type: "pause", paused: true, seq: 6, site: "a.example" }, null)).toBe("ask");
    expect(pause.paused).toBe(true);
  });

  it("takes a resume from any notice, since hiding again is always safe", () => {
    const pause = createPauseTracker();
    pause.answer({ paused: true, seq: 1 });
    expect(pause.notice({ type: "pause", paused: false, seq: 2 }, "b.example")).toBe("changed");
    expect(pause.paused).toBe(false);
  });

  it("forgets what it heard and hides until asked again", () => {
    const pause = createPauseTracker();
    pause.answer({ paused: true, seq: 7 });
    expect(pause.forget()).toBe(true);
    expect(pause.paused).toBe(false);
    expect(pause.forget()).toBe(false);
    // Order starts over, so an answer with a lower seq than before is taken.
    expect(pause.answer({ paused: true, seq: 1 })).toBe(true);
  });
});
