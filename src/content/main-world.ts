// Runs in the page's own world at document_start, before any page script (D-027). It reports every
// shadow root made by attachShadow, and every assignment of a root's adoptedStyleSheets, to the
// isolated content script while the page's call is still running, so the hiding sheet is in a root
// before anything in it can paint. It holds no settings and no data, and adds no global.
import { ACK, OFFER, READY, ROOT_EVENT } from "./channel";
import { hidingTopUrl } from "./classify";

if (hidingTopUrl(window) !== null) install();

function install(): void {
  // Read once, so later page changes to these prototypes cannot cut the channel. The root check
  // compares prototypes rather than using instanceof, which a page can redefine.
  const dispatch = EventTarget.prototype.dispatchEvent;
  const listen = EventTarget.prototype.addEventListener;
  const rootNode = Node.prototype.getRootNode;
  const hostOf = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, "host")!.get!;
  const Mouse = MouseEvent;
  const Plain = Event;
  const rootPrototype = ShadowRoot.prototype;
  const prototypeOf = Object.getPrototypeOf;
  let channel: EventTarget | null = null;

  // The handshake happens before page scripts run. The isolated script offers a detached node as
  // relatedTarget; the first offer is kept and acknowledged on that node.
  listen.call(
    document,
    OFFER,
    (event: Event) => {
      const offered = (event as MouseEvent).relatedTarget;
      if (channel !== null || offered === null) return;
      channel = offered;
      dispatch.call(channel, new Plain(ACK));
    },
    { once: true },
  );
  dispatch.call(document, new Plain(READY));

  // relatedTarget is retargeted to the outermost host unless the listener is in the host's own tree,
  // so the event goes to the host's root when that is a shadow root (the isolated script listens on
  // every root it has registered), and to the channel otherwise. CustomEvent.detail does not cross
  // worlds, and getTargetRanges() drops ranges inside shadow trees.
  const notify = (host: Element): void => {
    if (channel === null) return;
    const where = rootNode.call(host);
    dispatch.call(prototypeOf(where) === rootPrototype ? where : channel, new Mouse(ROOT_EVENT, { relatedTarget: host }));
  };

  const attach = Element.prototype.attachShadow;
  const attachDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, "attachShadow")!;
  const wrappedAttach = {
    attachShadow(this: Element, init: ShadowRootInit): ShadowRoot {
      const root = attach.call(this, init);
      notify(this);
      return root;
    },
  }.attachShadow;
  Object.defineProperty(Element.prototype, "attachShadow", { ...attachDescriptor, value: wrappedAttach });

  // Pages assign their own list right after attachShadow (Lit, FAST), which drops the hiding sheet;
  // the isolated script puts it back before this setter returns.
  const sheets = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, "adoptedStyleSheets");
  const set = sheets?.set;
  if (sheets === undefined || set === undefined) return;
  const wrappedSet = Object.getOwnPropertyDescriptor(
    {
      set adoptedStyleSheets(value: CSSStyleSheet[]) {
        set.call(this, value);
        notify(hostOf.call(this) as Element);
      },
    },
    "adoptedStyleSheets",
  )!.set;
  Object.defineProperty(ShadowRoot.prototype, "adoptedStyleSheets", { ...sheets, set: wrappedSet });
}
