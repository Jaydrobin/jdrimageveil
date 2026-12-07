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
      if (!__iv.check) continue;
      const small = t.tagName !== "VIDEO" && w > 0 && h > 0 && w <= __iv.limit && h <= __iv.limit;
      const hidden = getComputedStyle(t).objectPosition === HIDDEN && !t.hasAttribute("data-imageveil-shown");
      if (!small && !hidden) __iv.violations.push({ id: t.id, w, h });
    }
  });
  const sel = 'img, input[type="image"], video';
  new MutationObserver((records) => {
    for (const r of records) for (const n of r.addedNodes) {
      if (n.nodeType !== 1) continue;
      if (n.matches(sel)) ro.observe(n, { box: "device-pixel-content-box" });
      n.querySelectorAll(sel).forEach((x) => ro.observe(x, { box: "device-pixel-content-box" }));
    }
  }).observe(document, { childList: true, subtree: true });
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
};

export interface Response {
  status: number;
  type: string;
  body: string;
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
  const builder = pathname.startsWith("/page/") ? PAGES[pathname.slice("/page/".length)] : undefined;
  if (builder === undefined) return { status: 404, type: "text/plain", body: "" };
  return { status: 200, type: "text/html; charset=utf-8", body: builder(query, port) };
}
