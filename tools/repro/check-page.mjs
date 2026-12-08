// Serves one synthetic page holding every case of docs/release-checklist.md that real sites do not
// show on demand, for checking a build by hand in desktop Chrome.
// Usage: node tools/repro/check-page.mjs [port]   (npm run check-page)
// Open http://localhost:<port>/ with the extension loaded. Each case says what should happen with the
// default settings. Images are generated here; the page loads nothing from other hosts. The
// cross-origin frame uses 127.0.0.1, which Chrome treats as another site than localhost.
import http from "node:http";

const port = Number(process.argv[2] ?? 8765);

const COLORS = ["#d33", "#36c", "#2a2", "#c80", "#a3c"];

function image(w, h, color) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<rect width="100%" height="100%" fill="${color}"/><circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) / 3}" fill="#fff" opacity="0.6"/>
<text x="50%" y="55%" font-size="${Math.max(8, Math.min(w, h) / 5)}" text-anchor="middle" font-family="sans-serif">${w}x${h}</text></svg>`;
}

const img = (w, h, c = 0, extra = "") => `/img?w=${w}&h=${h}&c=${c}${extra}`;

function shadowContent(label) {
  return `<style>.bg{width:220px;height:90px;background:url(${img(220, 90, 3)})}</style><p>${label}</p><img src="${img(200, 120, 1)}" alt=""><div class="bg"></div>`;
}

const CASE = (title, expect, body) => `<section><h2>${title}</h2><p class="expect">${expect}</p>${body}</section>`;

function mainPage() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Image Veil check page</title><style>
body { font: 14px/1.5 system-ui, sans-serif; margin: 24px; max-width: 980px; }
section { border-top: 1px solid #ccc; padding: 12px 0; }
h2 { font-size: 16px; margin: 0 0 4px; }
.expect { color: #555; margin: 0 0 8px; }
img, video, input, canvas, svg, iframe { vertical-align: top; margin: 4px; }
.hero { width: 480px; height: 160px; background: #234 url(${img(480, 160, 2)}) center / cover; color: #fff; padding: 12px; box-sizing: border-box; }
.card { position: relative; display: inline-block; width: 240px; height: 120px; color: #111; font-weight: 600; }
.card::before { content: ""; position: absolute; inset: 0; z-index: -1; background: url(${img(240, 120, 4)}); }
.sprite { display: inline-block; width: 24px; height: 24px; background: url(${img(24, 24, 0)}); }
.bar { width: 300px; height: 16px; background: linear-gradient(90deg, #d33, #36c); }
</style></head><body>
<h1>Image Veil check page</h1>
<p>Each case says what you should see with the default settings (broken-image style, small icons up to 48 px left shown). Reload the page to check that nothing large shows even for an instant.</p>
${CASE("1. Regular images and video", "Hidden: the img, the picture, the image button and the video with its poster.",
  `<img src="${img(320, 200, 0)}" alt=""><picture><source srcset="${img(240, 160, 1)}"><img src="${img(10, 10, 2)}" alt=""></picture>
<input type="image" src="${img(160, 120, 3)}" alt=""><video width="320" height="180" poster="${img(320, 180, 4)}" controls></video>`)}
${CASE("2. Slow image", "Hidden from the first frame, also while it is still loading (it arrives after 2 seconds).",
  `<img src="${img(320, 200, 1, "&delay=2000")}" alt="">`)}
${CASE("3. Small icons", "Shown: 16, 24 and 48 px. Hidden: 49 and 64 px. Change the size limit or turn the exemption off in the options and watch these change.",
  `<img src="${img(16, 16, 0)}" alt=""><img src="${img(24, 24, 1)}" alt=""><img src="${img(48, 48, 2)}" alt=""><img src="${img(49, 49, 3)}" alt=""><img src="${img(64, 64, 4)}" alt="">`)}
${CASE("4. Background images", "Hidden: the hero photo behind the text and the card photo (::before). Shown: the 24 px sprite and the gradient bar. The text stays readable.",
  `<div class="hero">Headline over a photo</div><p><span class="card">Card text</span> <span class="sprite"></span></p><div class="bar"></div>`)}
${CASE("5. Shadow roots", "Hidden: the image and the background in each of the four boxes (open, closed, declarative, attached late).",
  `<div id="open-host"></div><div id="closed-host"></div>
<div><template shadowrootmode="open">${shadowContent("declarative root")}</template></div>
<late-root></late-root>`)}
${CASE("6. Added after load", "Press the button: the new image, background and shadow-root image are hidden as they appear.",
  `<button id="add" type="button">Add images</button><div id="added"></div>`)}
${CASE("7. Frames", "Hidden: the image in the same-site frame. Shown: the image in the cross-site frame (127.0.0.1), which is never forced (D-019).",
  `<iframe src="/frame" width="300" height="190" title="same-site frame"></iframe><iframe src="http://127.0.0.1:${port}/frame" width="300" height="190" title="cross-site frame"></iframe>`)}
${CASE("8. Charts and drawings", "Shown: the canvas chart and the inline svg chart; they are work content, never hidden.",
  `<canvas id="chart" width="300" height="150"></canvas>
<svg width="300" height="150" viewBox="0 0 300 150"><rect width="300" height="150" fill="#f4f4f4"/><polyline fill="none" stroke="#36c" stroke-width="3" points="10,130 70,90 130,100 190,40 250,60 290,20"/></svg>`)}
${CASE("9. Preview", "Hold Alt (or the key chosen in the options) and point at the large image in case 1: only that image shows, until the key or the pointer leaves.", "")}
<script>
document.getElementById("open-host").attachShadow({ mode: "open" }).innerHTML = ${JSON.stringify(shadowContent("open root"))};
document.getElementById("closed-host").attachShadow({ mode: "closed" }).innerHTML = ${JSON.stringify(shadowContent("closed root"))};
customElements.define("late-root", class extends HTMLElement {
  connectedCallback() {
    setTimeout(() => (this.attachShadow({ mode: "open" }).innerHTML = ${JSON.stringify(shadowContent("root attached 1 s after insertion"))}), 1000);
  }
});
const chart = document.getElementById("chart").getContext("2d");
[40, 90, 65, 120, 80].forEach((value, i) => { chart.fillStyle = ${JSON.stringify(COLORS)}[i]; chart.fillRect(20 + i * 55, 140 - value, 40, value); });
let added = 0;
document.getElementById("add").addEventListener("click", () => {
  added++;
  const box = document.createElement("div");
  box.innerHTML = '<img src="${img(200, 120, 2)}&n=' + added + '" alt=""> <span style="display:inline-block;width:200px;height:90px;background:url(${img(200, 90, 3)}&n=' + added + ')"></span>';
  const host = document.createElement("div");
  host.attachShadow({ mode: "closed" }).innerHTML = '<img src="${img(180, 100, 4)}&n=' + added + '" alt="">';
  box.append(host);
  document.getElementById("added").append(box);
});
</script></body></html>`;
}

function framePage() {
  return `<!doctype html><html><body style="margin:8px;font:13px system-ui,sans-serif"><p style="margin:0">frame on this host</p><img src="${img(240, 140, 2)}" alt=""></body></html>`;
}

const server = http.createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://check-page");
  const send = (type, body) => {
    response.writeHead(200, { "content-type": type, "cache-control": "no-store" });
    response.end(body);
  };
  if (url.pathname === "/img") {
    const w = Number(url.searchParams.get("w") ?? 100);
    const h = Number(url.searchParams.get("h") ?? 100);
    const color = COLORS[Number(url.searchParams.get("c") ?? 0) % COLORS.length];
    setTimeout(() => send("image/svg+xml", image(w, h, color)), Number(url.searchParams.get("delay") ?? 0));
  } else if (url.pathname === "/frame") {
    send("text/html; charset=utf-8", framePage());
  } else if (url.pathname === "/") {
    send("text/html; charset=utf-8", mainPage());
  } else {
    response.writeHead(404).end();
  }
});

// Loopback only: the page is for this PC and nothing else on the network.
server.listen(port, "127.0.0.1", () => console.log(`Image Veil check page: http://localhost:${port}/  (Ctrl+C to stop)`));
