// Synthetic pages and images served from memory. localhost and 127.0.0.1 reach the same server
// but are two sites, which gives cross-origin frames and exception hosts without external access.

export const HIDDEN_POSITION = "-100000px -100000px";

// First script of every page. Its ResizeObserver is created after the content script's, so its
// callbacks run after ours in the same rendering step, before paint: anything it records as large
// and not hidden would have been painted.
const INDICATOR = `<script>
window.__iv = { first: null, violations: [], seen: {}, limit: 48, check: !new URLSearchParams(location.search).has("nocheck") };
(() => {
  const HIDDEN = ${JSON.stringify(HIDDEN_POSITION)};
  const probe = document.createElement("img");
  probe.width = 10; probe.height = 10;
  document.documentElement.appendChild(probe);
  __iv.first = { hidden: getComputedStyle(probe).objectPosition === HIDDEN, shown: probe.hasAttribute("data-imageveil-shown") };
  probe.remove();
  const ro = new ResizeObserver((entries) => {
    for (const e of entries) {
      const t = e.target, zoom = t.currentCSSZoom ?? 1, w = e.contentRect.width * zoom, h = e.contentRect.height * zoom;
      __iv.seen[t.id] = w + "x" + h;
      // A detached element paints nothing and has no computed style.
      if (!__iv.check || !t.isConnected) continue;
      const small = t.tagName !== "VIDEO" && w > 0 && h > 0 && w <= __iv.limit && h <= __iv.limit;
      const hidden = getComputedStyle(t).objectPosition === HIDDEN && !t.hasAttribute("data-imageveil-shown");
      if (!small && !hidden) __iv.violations.push({ id: t.id, w, h });
    }
  });
  const sel = 'img, input[type="image"], video';
  // Shadow roots: the page passes the roots it attaches to watch(); declarative roots are found on
  // their host, closed ones through ElementInternals the host keeps (x-dsd below).
  __iv.roots = [];
  const rootOf = (n) => n.shadowRoot || (n._internals && n._internals.shadowRoot) || null;
  const visit = (n) => {
    if (n.nodeType !== 1) return;
    for (const x of [n, ...n.querySelectorAll("*")]) {
      if (x.matches(sel)) ro.observe(x, { box: "device-pixel-content-box" });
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
  if (pathname === "/stream/split-nested") return { status: 200, type: "text/html; charset=utf-8", body: "", parts: splitNested() };
  if (pathname === "/stream/split-declarative") return { status: 200, type: "text/html; charset=utf-8", body: "", parts: splitDeclarative(query) };
  const builder = pathname.startsWith("/page/") ? PAGES[pathname.slice("/page/".length)] : undefined;
  if (builder === undefined) return { status: 404, type: "text/plain", body: "" };
  return { status: 200, type: "text/html; charset=utf-8", body: builder(query, port) };
}
