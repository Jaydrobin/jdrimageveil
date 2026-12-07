// Synthetic pages and images served from memory. localhost and 127.0.0.1 reach the same server
// but are two sites, which gives cross-origin frames and exception hosts without external access.

export const HIDDEN_POSITION = "-100000px -100000px";

// First script of every page. Its ResizeObserver is created after the content script's, so its
// callbacks run after ours in the same rendering step, before paint: anything it records as large
// and not hidden would have been painted.
const INDICATOR = `<script>
window.__iv = { first: null, violations: [], seen: {}, limit: 48, blur: 20, check: !new URLSearchParams(location.search).has("nocheck") };
(() => {
  const HIDDEN = ${JSON.stringify(HIDDEN_POSITION)};
  // Blur counts as hidden at the radius the test expects or more, clipped to the box (task 4).
  const blurred = (cs) => {
    const m = /blur\\(([\\d.]+)px\\)/.exec(cs.filter);
    return m !== null && Number(m[1]) >= __iv.blur && cs.clipPath === "border-box";
  };
  const mediaHidden = (t, cs) => (cs.objectPosition === HIDDEN || blurred(cs)) && !t.hasAttribute("data-imageveil-shown");
  // The previewed element is shown on purpose; the preview scenarios check it on their own.
  const previewed = (t) => t.getAttribute("data-imageveil-preview") === "";
  const probe = document.createElement("img");
  probe.width = 10; probe.height = 10;
  document.documentElement.appendChild(probe);
  const firstStyle = getComputedStyle(probe);
  __iv.first = { hidden: firstStyle.objectPosition === HIDDEN, shown: probe.hasAttribute("data-imageveil-shown") };
  __iv.firstLook = {
    style: document.documentElement.getAttribute("data-imageveil-style"),
    icon: firstStyle.backgroundImage.startsWith('url("data:image/svg+xml'),
  };
  probe.remove();
  const ro = new ResizeObserver((entries) => {
    for (const e of entries) {
      const t = e.target, zoom = t.currentCSSZoom ?? 1, w = e.contentRect.width * zoom, h = e.contentRect.height * zoom;
      __iv.seen[t.id] = w + "x" + h;
      // A detached element paints nothing and has no computed style.
      if (!__iv.check || !t.isConnected) continue;
      const small = t.tagName !== "VIDEO" && w > 0 && h > 0 && w <= __iv.limit && h <= __iv.limit;
      if (!small && !previewed(t) && !mediaHidden(t, getComputedStyle(t))) __iv.violations.push({ id: t.id, w, h });
    }
  });
  const sel = 'img, input[type="image"], video';
  // Background images (elements marked data-bg): every part with a url() layer that is not small must
  // have all its layers sized 0 whenever this runs. Parts marked data-sprite that are small but still
  // hidden are logged as blinks.
  __iv.blinks = [];
  const px = (v) => (v.endsWith("px") ? parseFloat(v) : NaN);
  const cssBox = (cs) => cs.boxSizing === "border-box"
    ? [px(cs.width), px(cs.height)]
    : [px(cs.width) + px(cs.paddingLeft) + px(cs.paddingRight) + px(cs.borderLeftWidth) + px(cs.borderRightWidth),
       px(cs.height) + px(cs.paddingTop) + px(cs.paddingBottom) + px(cs.borderTopWidth) + px(cs.borderBottomWidth)];
  __iv.checkBg = (t, box, source) => {
    if (!__iv.check || !t.isConnected || previewed(t)) return;
    for (const part of ["", "::before", "::after"]) {
      const cs = getComputedStyle(t, part || null);
      if (part && (cs.content === "none" || cs.content === "normal")) continue;
      if (!cs.backgroundImage.includes("url(")) continue;
      let [w, h] = part ? cssBox(cs) : box ? [box.inlineSize, box.blockSize] : [t.getBoundingClientRect().width, t.getBoundingClientRect().height];
      if (Number.isNaN(w) || Number.isNaN(h)) w = h = Infinity;
      const small = w > 0 && h > 0 && w <= __iv.limit && h <= __iv.limit;
      const hidden = cs.backgroundSize.split(",").every((size) => size.trim() === "0px 0px") || blurred(cs);
      if (!small && !hidden) __iv.violations.push(source ? { id: t.id + part, w, h, source } : { id: t.id + part, w, h });
      if (small && hidden && t.hasAttribute("data-sprite")) __iv.blinks.push(t.id + part);
    }
  };
  const bro = new ResizeObserver((entries) => {
    for (const e of entries) {
      __iv.seen[e.target.id] = e.borderBoxSize[0].inlineSize + "x" + e.borderBoxSize[0].blockSize;
      __iv.checkBg(e.target, e.borderBoxSize[0]);
    }
  });
  // Hover changes no size; this listener runs after the extension's, which was added first.
  document.addEventListener("mouseover", (e) => {
    for (const n of e.composedPath()) if (n.nodeType === 1 && n.hasAttribute("data-bg")) __iv.checkBg(n);
  }, true);
  // Shadow roots: the page passes the roots it attaches to watch(); declarative roots are found on
  // their host, closed ones through ElementInternals the host keeps (x-dsd below).
  __iv.roots = [];
  const rootOf = (n) => n.shadowRoot || (n._internals && n._internals.shadowRoot) || null;
  const visit = (n) => {
    if (n.nodeType !== 1) return;
    for (const x of [n, ...n.querySelectorAll("*")]) {
      if (x.matches(sel)) ro.observe(x, { box: "device-pixel-content-box" });
      if (x.hasAttribute("data-bg")) bro.observe(x, { box: "border-box" });
      const root = rootOf(x);
      if (root) __iv.watch(root);
    }
  };
  const mo = new MutationObserver((records) => {
    for (const r of records) for (const n of r.addedNodes) visit(n);
  });
  mo.observe(document, { childList: true, subtree: true });
  __iv.watch = (root) => {
    if (__iv.roots.includes(root)) return;
    __iv.roots.push(root);
    mo.observe(root, { childList: true, subtree: true });
    for (const n of root.children) visit(n);
  };
  // Style changes change no size, so ResizeObserver says nothing about them. While sweeping, every
  // media and data-bg element is checked whenever the html element's attributes change (a microtask
  // after the extension's write, before paint) and in every animation frame.
  __iv.sweeping = false;
  __iv.sweep = (source) => {
    const scopes = [document, ...__iv.roots];
    for (const scope of scopes) {
      for (const t of scope.querySelectorAll(sel)) {
        const r = t.getBoundingClientRect(), w = r.width, h = r.height;
        const small = t.tagName !== "VIDEO" && w > 0 && h > 0 && w <= __iv.limit && h <= __iv.limit;
        if (!small && !previewed(t) && !mediaHidden(t, getComputedStyle(t))) __iv.violations.push({ id: t.id, w, h, source });
      }
      for (const t of scope.querySelectorAll("[data-bg]")) __iv.checkBg(t, undefined, source);
    }
  };
  new MutationObserver(() => { if (__iv.sweeping) __iv.sweep("attribute"); }).observe(document.documentElement, { attributes: true });
  const frame = () => {
    if (__iv.sweeping) __iv.sweep("frame");
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  __iv.find = (id) => {
    const found = document.getElementById(id);
    if (found) return found;
    for (const root of __iv.roots) {
      const inner = root.getElementById(id);
      if (inner) return inner;
    }
    return null;
  };
  // Attaches a root and fills it, recording whether its first img computes as hidden right away
  // (only for a connected host: a detached element has no computed style).
  __iv.sync = [];
  __iv.make = (host, mode, html) => {
    const root = host.attachShadow({ mode });
    root.innerHTML = html;
    __iv.watch(root);
    const first = root.querySelector("img");
    if (first && host.isConnected) __iv.sync.push(first.id + ":" + (getComputedStyle(first).objectPosition === HIDDEN));
    return root;
  };
})();
</script>`;

const img = (id: string, w: number, h: number, extra = "") => `<img id="${id}" src="/img?w=${w}&h=${h}" ${extra}>`;

function page(head: string, body: string, dark = false, htmlAttributes = ""): string {
  const colors = dark ? "background:#121212;color:#ddd" : "background:#fff;color:#222";
  return `<!doctype html><html${htmlAttributes}><head>${INDICATOR}${head}<style>body{margin:16px;font:14px sans-serif;${colors}} img,video,input{margin:4px;vertical-align:top}</style></head><body>${body}</body></html>`;
}

const STREAM = `<script>
const canvas = document.createElement("canvas"); canvas.width = 160; canvas.height = 120;
const g = canvas.getContext("2d"); g.fillStyle = "#ff0000"; g.fillRect(0, 0, 160, 120);
const video = document.getElementById("stream"); video.srcObject = canvas.captureStream(); video.play();
</script>`;

type PageBuilder = (query: URLSearchParams, port: number) => string;

const PAGES: Record<string, PageBuilder> = {
  kinds: (q) =>
    page(
      "",
      `<p><img id="icon" src="/img?w=20&h=20&c=ffa500"></p>
<p>${img("img", 200, 150)}
<picture><source srcset="/img?w=200&h=150"><img id="pic" src="/img?w=10&h=10&c=0000ff"></picture>
<input id="input" type="image" src="/img?w=120&h=90" alt="">
<video id="poster" width="160" height="120" poster="/img?w=160&h=120"></video>
<video id="stream" width="160" height="120" muted></video></p>${STREAM}`,
      q.has("dark"),
    ),
  sizes: () =>
    page(
      "",
      `<p>${img("s24", 24, 24)} ${img("s48", 48, 48)} ${img("w49", 49, 48)} ${img("h49", 48, 49)} ${img("s60", 60, 60)}
<img id="zero"> <input id="input" type="image" src="/img?w=20&h=20" alt=""></p>
<p>${img("banner", 600, 30)}</p><p>${img("big", 300, 200)}</p>`,
    ),
  grow: (q) =>
    page(
      q.has("hostile")
        ? `<style>img { transition: all 1s; }
#box img { object-position: 1px 1px !important; object-fit: fill !important; background: red !important; overflow: visible !important; }
@layer page { img { object-position: 2px 2px !important; transition: all 1s !important; } }</style>`
        : "",
      `<div id="box">${img("g", 32, 32, 'style="width:32px;height:32px"')}</div>`,
    ),
  // object-view-box changes an image's intrinsic size; hiding must not touch it, or the size rule
  // would release the element at one size and see it at another.
  viewbox: () =>
    page(
      `<style>#vb { object-view-box: xywh(0 0 80px 80px); }</style>`,
      `<p><img id="vb" src="/img?w=40&h=40"></p>`,
    ),
  // The page's own markup carries the off attribute before any script runs.
  forgedoff: () => page("", `<p>${img("big", 120, 90)}</p>`, false, " data-imageveil-off"),
  zoom: () => page("", `<div style="zoom: 5">${img("zoomed", 40, 40, 'style="width:40px;height:40px"')}</div>`),
  frames: (_q, port) =>
    page(
      "",
      `<p>${img("icon", 20, 20)} ${img("big", 120, 90)}</p>
<iframe name="same" src="/page/inner" width="300" height="160"></iframe>
<iframe name="cross" src="http://127.0.0.1:${port}/page/inner" width="300" height="160"></iframe>
<iframe name="srcdoc" srcdoc='<img id="icon" src="/img?w=20&h=20"><img id="big" src="/img?w=120&h=90">' width="300" height="160"></iframe>
<iframe name="wrap" src="http://127.0.0.1:${port}/page/wrap" width="340" height="200"></iframe>`,
    ),
  wrap: (_q, port) => page("", `<iframe name="back" src="http://localhost:${port}/page/inner" width="300" height="160"></iframe>`),
  inner: () => page("", `${img("icon", 20, 20)} ${img("big", 120, 90)}`),

  // Shadow roots (task 7). Ids are unique across roots; __iv.find reaches every watched root.
  "shadow-kinds": () =>
    page(
      "",
      `<div id="open-host"></div><div id="closed-host"></div>
<div id="slot-host"><img id="slotted" src="/img?w=200&h=150"></div>
<script>
__iv.make(document.getElementById("open-host"), "open", ${JSON.stringify(shadowKinds("o-"))});
__iv.make(document.getElementById("closed-host"), "closed", ${JSON.stringify(shadowKinds("c-"))});
__iv.make(document.getElementById("slot-host"), "open", "<slot></slot>");
</script>`,
    ),
  // A root attached to a host already in the document, and custom elements upgraded by a later define.
  "shadow-late": () =>
    page(
      "",
      `<div id="late-host"></div><x-up id="up-open"></x-up><x-up id="up-closed" data-mode="closed"></x-up>
<script>
window.__defineUp = () => customElements.define("x-up", class extends HTMLElement {
  constructor() { super(); __iv.make(this, this.dataset.mode || "open", \`<img id="\${this.id}-img" src="/img?w=200&h=150">\`); }
});
</script>`,
    ),
  "shadow-decl": () =>
    page(
      DSD,
      // Scripts inside the roots run in the parser batch that adds the images, so the indicator
      // watches each root before a frame can paint it, wherever the parser happens to stop.
      `<div id="d-open"><template shadowrootmode="open"><img id="d-open-img" src="/img?w=200&h=150"><script>__iv.watch(document.getElementById("d-open").shadowRoot)</script><div id="d-nested"><template shadowrootmode="open"><img id="d-nested-img" src="/img?w=200&h=150"><script>__iv.watch(document.getElementById("d-open").shadowRoot.getElementById("d-nested").shadowRoot)</script></template></div></template></div>
<x-dsd id="d-closed"><template shadowrootmode="closed"><img id="d-closed-img" src="/img?w=200&h=150"><script>__iv.watch(document.getElementById("d-closed")._internals.shadowRoot)</script></template></x-dsd>`,
    ),
  // A root inside a closed root, and a host given its root while detached and inserted later.
  "shadow-nested": () =>
    page(
      "",
      `<div id="outer"></div>
<script>
const outerRoot = __iv.make(document.getElementById("outer"), "closed", '<div id="inner"></div>');
__iv.make(outerRoot.getElementById("inner"), "open", '<img id="inner-img" src="/img?w=200&h=150">');
window.__detached = document.createElement("div");
__detached.id = "det";
__iv.make(__detached, "closed", '<img id="det-img" src="/img?w=200&h=150">');
</script>`,
    ),
  "shadow-lit": () => page(LIT, `<x-lit id="lit-open"></x-lit><x-lit id="lit-closed" data-mode="closed"></x-lit>`),
  "shadow-grow": () =>
    page(
      "",
      `<div id="grow-host"></div>
<script>__iv.make(document.getElementById("grow-host"), "closed", '<img id="sg" src="/img?w=32&h=32" style="width:32px;height:32px">');</script>`,
    ),
  // Background images (task 3). Images are red; nothing red may show where a photo is hidden.
  bg: () =>
    page(
      `<style>
#hero { width: 600px; height: 300px; background: #123 url(/img?w=600&h=300); color: #fff; }
#sprite { display: inline-block; width: 24px; height: 24px; background: url(/img?w=48&h=24) 0 0; }
#bar { display: inline-block; width: 600px; height: 60px; background: linear-gradient(red, red); }
#hover { display: inline-block; width: 200px; height: 50px; background: linear-gradient(#ccc, #ddd); }
#hover:hover { background: url(/img?w=200&h=50); }
#card { display: inline-block; vertical-align: top; position: relative; width: 300px; height: 200px; }
#card::before { content: ""; position: absolute; inset: 0; background: url(/img?w=300&h=200); }
#more::after { content: ""; display: inline-block; width: 12px; height: 12px; background: url(/img?w=12&h=12); }
#tag { display: inline-block; vertical-align: top; position: relative; width: 100px; height: 40px; }
#tag::before { content: ""; position: absolute; left: 0; top: 0; width: 12px; height: 12px; background: url(/img?w=12&h=12); }
#tag.big::before { width: 200px; height: 150px; }
#later, #styled { display: inline-block; vertical-align: top; width: 400px; height: 120px; }
.photo { background: url(/img?w=400&h=120); }
#imgbg { background: red; }
#imgsmall { padding: 6px; background: red; }
</style>`,
      `<div id="hero" data-bg>Headline over a photo</div>
<p><span id="sprite" data-bg data-sprite></span> <a id="more" href="#" data-bg data-sprite>more</a>
<img id="imgbg" src="/img?w=200&h=150&c=0000ff"> <img id="imgsmall" src="/img?w=24&h=24&c=0000ff"> <span id="tag" data-bg></span></p>
<div id="bar" data-bg></div> <div id="hover" data-bg></div>
<div><div id="card" data-bg></div> <div id="later" data-bg></div> <div id="styled" data-bg></div></div>`,
    ),
  // A stylesheet added after load gives a hero and a sprite their backgrounds.
  "bg-late": () =>
    page(
      "",
      `<div id="late-hero" data-bg style="width:400px;height:200px"></div><span id="late-sprite" data-bg style="display:inline-block;width:16px;height:16px"></span>`,
    ),
  "bg-grow": () => page("", `<div id="bg-g" data-bg style="width:32px;height:32px;background:url(/img?w=32&h=32)"></div>`),
  // An element whose own background goes and comes back while its ::after keeps it tracked, and one
  // whose background a media query turns from a gradient into a photo.
  "bg-swap": () =>
    page(
      `<style>
#swap { position: relative; width: 24px; height: 24px; background: url(/img?w=24&h=24); }
#swap::after { content: ""; position: absolute; left: 0; top: 0; width: 4px; height: 4px; background: linear-gradient(#ccc, #ccc); }
#swap.wide { width: 400px; height: 120px; background: none; }
#swap.wide.photo { background: url(/img?w=400&h=120); }
#mq { width: 100px; height: 40px; background: linear-gradient(#ccc, #ddd); }
@media (max-width: 1000px) { #mq { width: 400px; height: 120px; background: url(/img?w=400&h=120); } }
</style>`,
      `<div id="swap" data-bg></div><div id="mq" data-bg></div>`,
    ),
  "bg-shadow": () =>
    page(
      "",
      `<div id="bo-host"></div><div id="bc-host"></div>
<script>
const shadowBg = (p) => \`<style>.hero { width: 300px; height: 200px; background: url(/img?w=300&h=200); } .over { position: relative; width: 300px; height: 100px; } .over::before { content: ""; position: absolute; inset: 0; background: url(/img?w=300&h=100); } .sprite { display: inline-block; width: 16px; height: 16px; background: url(/img?w=16&h=16); }</style><div id="\${p}hero" class="hero" data-bg></div><div id="\${p}over" class="over" data-bg></div><span id="\${p}sprite" class="sprite" data-bg></span>\`;
__iv.make(document.getElementById("bo-host"), "open", shadowBg("bo-"));
__iv.make(document.getElementById("bc-host"), "closed", shadowBg("bc-"));
</script>`,
    ),
  // Hiding styles (task 4): every kind once, and the same in an open and a closed root.
  styles: (q) =>
    page(
      `<style>${STYLE_CSS}</style>`,
      `<p><img id="icon" src="/img?w=20&h=20&c=ffa500"> ${img("photo", 200, 150)} <input id="input" type="image" src="/img?w=120&h=90" alt="">
<video id="poster" width="160" height="120" poster="/img?w=160&h=120"></video></p>
<p><div id="thumb" class="thumb" data-bg></div> <div id="card" class="card" data-bg>Card</div> <div id="hero" class="hero" data-bg>Headline over a photo</div></p>
<div id="so-host"></div><div id="sc-host"></div>
<script>
const shadowStyles = (p) => \`<style>${STYLE_CSS}</style><img id="\${p}photo" src="/img?w=200&h=150"><div id="\${p}thumb" class="thumb" data-bg></div>\`;
__iv.make(document.getElementById("so-host"), "open", shadowStyles("so-"));
__iv.make(document.getElementById("sc-host"), "closed", shadowStyles("sc-"));
</script>`,
      q.has("dark"),
    ),
  // Preview (task 4): neighbors, overlaps, a released icon over a photo, roots and a frame to focus.
  preview: () =>
    page(
      `<style>.box { position: relative; display: inline-block; vertical-align: top; margin: 4px; }
#bgphoto { width: 300px; height: 200px; background: url(/img?w=300&h=200); }
#hero2 { width: 300px; height: 150px; background: url(/img?w=300&h=150); }
#onbg, #icon2 { position: absolute; left: 20px; top: 20px; margin: 0; }
#overlay { position: absolute; inset: 0; }</style>`,
      `<p>${img("a", 200, 150)} ${img("b", 200, 150)} <a id="link" href="#">${img("linked", 200, 150)}</a>
<video id="vid" width="160" height="120" poster="/img?w=160&h=120"></video></p>
<p><span id="bgphoto" class="box" data-bg>${img("onbg", 100, 80)}</span>
<span id="wrap" class="box">${img("under", 200, 150)}<span id="overlay"></span></span>
<span id="hero2" class="box" data-bg><img id="icon2" src="/img?w=20&h=20&c=ffa500"></span></p>
<p><span id="po-host"></span> <span id="pc-host"></span> <input id="field"> <iframe id="frame" srcdoc="<input id=inner>" width="200" height="60"></iframe></p>
<script>
__iv.make(document.getElementById("po-host"), "open", '<img id="po-img" src="/img?w=200&h=150">');
__iv.make(document.getElementById("pc-host"), "closed", '<img id="pc-img" src="/img?w=200&h=150">');
</script>`,
    ),
  "shadow-frames": (_q, port) =>
    page(
      "",
      `<iframe name="same" src="/page/shadow-kinds" width="600" height="300"></iframe>
<iframe name="cross" src="http://127.0.0.1:${port}/page/shadow-kinds" width="600" height="300"></iframe>`,
    ),
};

function shadowKinds(prefix: string): string {
  return `<img id="${prefix}img" src="/img?w=200&h=150"><picture><source srcset="/img?w=200&h=150"><img id="${prefix}pic" src="/img?w=10&h=10&c=0000ff"></picture><input id="${prefix}input" type="image" src="/img?w=120&h=90" alt=""><video id="${prefix}poster" width="160" height="120" poster="/img?w=160&h=120"></video>`;
}

// thumb: a bare element; card: a bare ::before over a card with text; hero: text over its own photo.
const STYLE_CSS = `.thumb, .card, .hero { display: inline-block; vertical-align: top; margin: 4px; }
.thumb { width: 200px; height: 150px; background: url(/img?w=200&h=150); }
.card { position: relative; width: 240px; height: 150px; }
.card::before { content: ""; position: absolute; inset: 0; background: url(/img?w=240&h=150); }
.hero { width: 300px; height: 150px; background: #112233 url(/img?w=300&h=150); color: #fff; }
.boxed::before { content: ""; position: absolute; }`;

// Keeps its ElementInternals, so the page and the indicator can reach a closed declarative root.
const DSD = `<script>customElements.define("x-dsd", class extends HTMLElement { constructor() { super(); this._internals = this.attachInternals(); } });</script>`;

// Assigns its own adoptedStyleSheets right after attachShadow, as Lit and FAST do, with unlayered
// !important rules that would show the image if they won.
const LIT = `<script>
window.__hostile = new CSSStyleSheet();
__hostile.replaceSync("img { object-position: 0 0 !important; object-fit: fill !important; background: none !important; overflow: visible !important; }");
window.__litRoots = {};
// Like Lit, the root is made on first connection, when the parser has set the attributes.
customElements.define("x-lit", class extends HTMLElement {
  connectedCallback() {
    if (__litRoots[this.id]) return;
    const root = this.attachShadow({ mode: this.dataset.mode || "open" });
    root.adoptedStyleSheets = [__hostile];
    root.innerHTML = \`<img id="\${this.id}-icon" src="/img?w=24&h=24"> <img id="\${this.id}-big" src="/img?w=200&h=150">\`;
    __iv.watch(root);
    __litRoots[this.id] = root;
  }
});
</script>`;

export interface Response {
  status: number;
  type: string;
  body: string;
  // Sent before body, with a pause between parts (node.mjs).
  parts?: string[];
}

// The parser stops between the host and its <template shadowrootmode>, so the root is attached in a
// later parser batch than the host's insertion. The script inside the root lets the indicator watch
// the image in the same batch that adds it, before any frame can paint it. Padding makes each part
// reach the parser on its own.
const PAD = " ".repeat(4096);

// inline: the host is an undefined custom element, display: inline, whose own box a ResizeObserver
// never reports. mutate: a timer inserts a node into head during the pause, as late page scripts do.
function splitDeclarative(query: URLSearchParams): string[] {
  const tag = query.has("inline") ? "x-split" : "div";
  const watch = `<script>__iv.watch(document.getElementById("split-host").shadowRoot)</script>`;
  const mutate = query.has("mutate") ? `<script>setTimeout(() => document.head.append(document.createElement("meta")), 150); /* fixed-wait: lands inside the server's pause */</script>` : "";
  const [head, tail] = page("", "@@").split("@@") as [string, string];
  return [
    `${head}<p>start</p>${mutate}${PAD}<${tag} id="split-host">`,
    `<template shadowrootmode="open"><img id="split-img" src="/img?w=200&h=150">${watch}${PAD}`,
    `</template></${tag}><p>end</p>${tail}`,
  ];
}

// The parser stops inside a declarative root between a nested host and its template, then adds a
// sibling after the nested host, so the nested root is not the root's last element when it appears.
function splitNested(): string[] {
  const watch = `<script>__iv.watch(document.getElementById("outer-host").shadowRoot.getElementById("nested-host").shadowRoot)</script>`;
  const [head, tail] = page("", "@@").split("@@") as [string, string];
  return [
    `${head}<div id="outer-host"><template shadowrootmode="open"><p>outer</p><div id="nested-host">${PAD}`,
    `<template shadowrootmode="open"><img id="nested-img" src="/img?w=200&h=150">${watch}</template></div><p>after</p>${PAD}`,
    `</template></div><p>end</p>${tail}`,
  ];
}

export function respond(pathname: string, query: URLSearchParams, port: number): Response {
  if (pathname === "/img") {
    const w = Number(query.get("w") ?? 10);
    const h = Number(query.get("h") ?? 10);
    const color = `#${query.get("c") ?? "ff0000"}`;
    return {
      status: 200,
      type: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${color}"/></svg>`,
    };
  }
  if (pathname === "/css/late") return { status: 200, type: "text/css", body: "#late-hero { background: url(/img?w=400&h=200); } #late-sprite { background: url(/img?w=16&h=16); }" };
  if (pathname === "/stream/split-nested") return { status: 200, type: "text/html; charset=utf-8", body: "", parts: splitNested() };
  if (pathname === "/stream/split-declarative") return { status: 200, type: "text/html; charset=utf-8", body: "", parts: splitDeclarative(query) };
  const builder = pathname.startsWith("/page/") ? PAGES[pathname.slice("/page/".length)] : undefined;
  if (builder === undefined) return { status: 404, type: "text/plain", body: "" };
  return { status: 200, type: "text/html; charset=utf-8", body: builder(query, port) };
}
