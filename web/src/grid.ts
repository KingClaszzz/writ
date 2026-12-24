// The rounded-cell grid behind the hero and the security band. The outlines are a CSS background;
// this canvas erodes some cells, lights the cell under a mouse pointer and lets it fade,
// and in the dark band fills cells with green as the band scrolls through the window.
const FADE_MS = 650;
const FILL_MAX = 0.55; // share of the dark band's cells lit when it has scrolled all the way through

/** A stable pseudo-random number in [0, 1) for a cell index. */
const rnd = (i: number, salt = 0) => {
  const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

export function mountGrids(root: ParentNode) {
  const hover = matchMedia("(hover: hover) and (pointer: fine)").matches;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  root.querySelectorAll<HTMLElement>("[data-cells]:not([data-cells-ready])").forEach((el) => mount(el, hover, reduced));
}

function mount(el: HTMLElement, hover: boolean, reduced: boolean) {
  el.dataset.cellsReady = "1";
  const dark = el.dataset.cells === "dark";
  const host = (el.closest("section") as HTMLElement | null) ?? el;
  const canvas = document.createElement("canvas");
  canvas.className = "cells-canvas";
  canvas.setAttribute("aria-hidden", "true");
  el.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const lit = new Map<number, number>(); // cell index -> intensity 0..1
  let cell = 40, cols = 0, rows = 0, w = 0, h = 0, dpr = 1, last = 0, raf = 0, current = -1;
  let fill = reduced ? 0.3 : 0; // dark band: share of cells lit by scrolling
  let ground = "#FFFFFF";

  const size = () => {
    const r = el.getBoundingClientRect();
    dpr = Math.min(2, window.devicePixelRatio || 1);
    w = r.width;
    h = r.height;
    const cs = getComputedStyle(el);
    cell = parseFloat(cs.getPropertyValue("--cell")) || 40;
    ground = cs.getPropertyValue("--ground").trim() || ground;
    cols = Math.ceil(w / cell);
    rows = Math.ceil(h / cell);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    draw();
  };

  const rounded = (x: number, y: number, s: number, r: number) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + s, y, x + s, y + s, r);
    ctx.arcTo(x + s, y + s, x, y + s, r);
    ctx.arcTo(x, y + s, x, y, r);
    ctx.arcTo(x, y, x + s, y, r);
    ctx.closePath();
  };

  // The order in which the dark band's cells light: a wave from the lower left, loosened by noise.
  const rank = (i: number) => {
    const cx = (i % cols) / Math.max(1, cols - 1), cy = 1 - Math.floor(i / cols) / Math.max(1, rows - 1);
    return 0.55 * ((cx + cy) / 2) + 0.45 * rnd(i, 7);
  };

  function draw() {
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx!.clearRect(0, 0, w, h);
    const radius = cell * (10 / 45.7);
    const n = cols * rows;
    // Eroded cells: painted over in the ground colour, so the grid looks worn rather than ruled.
    ctx!.fillStyle = ground;
    for (let i = 0; i < n; i++) {
      if (rnd(i, dark ? 3 : 1) < (dark ? 0.3 : 0.24)) ctx!.fillRect((i % cols) * cell - 1, Math.floor(i / cols) * cell - 1, cell + 2, cell + 2);
    }
    if (dark && fill > 0) {
      for (let i = 0; i < n; i++) {
        if (rank(i) >= fill) continue;
        rounded((i % cols) * cell + 1, Math.floor(i / cols) * cell + 1, cell - 2, radius);
        ctx!.fillStyle = "rgba(127, 250, 183, 0.08)";
        ctx!.fill();
        ctx!.strokeStyle = "rgba(127, 250, 183, 0.55)";
        ctx!.lineWidth = 1;
        ctx!.stroke();
      }
    }
    for (const [i, a] of lit) {
      const x = (i % cols) * cell, y = Math.floor(i / cols) * cell;
      rounded(x + 1, y + 1, cell - 2, radius);
      if (dark) {
        ctx!.fillStyle = `rgba(18, 255, 128, ${0.12 * a})`;
        ctx!.fill();
      }
      ctx!.strokeStyle = `rgba(18, 255, 128, ${a})`;
      ctx!.lineWidth = 1.5;
      ctx!.stroke();
    }
  }

  function frame(t: number) {
    const dt = last ? t - last : 16;
    last = t;
    for (const [i, a] of lit) {
      if (i === current) continue;
      const n = a - dt / FADE_MS;
      if (n <= 0) lit.delete(i);
      else lit.set(i, n);
    }
    draw();
    raf = lit.size > (current >= 0 ? 1 : 0) && el.isConnected ? requestAnimationFrame(frame) : 0;
    if (!raf) last = 0;
  }

  const kick = () => {
    if (reduced) return draw();
    if (!raf) raf = requestAnimationFrame(frame);
  };

  if (hover) {
    host.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      if (x < 0 || y < 0 || x > w || y > h) return;
      const i = Math.floor(y / cell) * cols + Math.floor(x / cell);
      if (i === current) return;
      if (reduced) lit.clear();
      current = i;
      lit.set(i, 1);
      kick();
    });
    host.addEventListener("pointerleave", () => {
      current = -1;
      if (reduced) lit.clear();
      kick();
    });
  }

  if (dark && !reduced) {
    let pending = false, visible = false;
    const onScroll = () => {
      if (!el.isConnected) {
        removeEventListener("scroll", onScroll);
        io.disconnect();
        return;
      }
      if (!visible || pending) return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        const r = host.getBoundingClientRect();
        const p = Math.min(1, Math.max(0, (innerHeight - r.top) / (r.height + innerHeight * 0.5)));
        const next = Math.round(p * FILL_MAX * 100) / 100;
        if (next !== fill) {
          fill = next;
          if (!raf) draw();
        }
      });
    };
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      onScroll();
    });
    io.observe(host);
    addEventListener("scroll", onScroll, { passive: true });
  }

  const ro = new ResizeObserver(() => (el.isConnected ? size() : ro.disconnect()));
  ro.observe(el);
  size();
}
