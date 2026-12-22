"use client";

import React, { useEffect, useRef, useState } from "react";
import RetroButton from "./RetroButton";
import PixelAvatar from "./PixelAvatar";

/*
 * Walk-in hero: scrolling walks the visitor from a night street, through the
 * doors of "ESHITA.DEV", down a hall of stat signs, to a desk with a CRT.
 *
 * Built on the walk-in skill's scroll engine (Gym Flythrough reference):
 * scroll → eased progress p → one reel time T (0–REEL s); the camera and every
 * label read that same T, so scrolling up plays everything backwards.
 * There is no film: the scene is pixel art drawn live at low resolution
 * (raycast floor/walls/ceiling per pixel, front-facing sprites as rects) and
 * scaled up with `image-rendering: pixelated`. Text stays HTML so it is crisp
 * and accessible.
 */

// ─── Reel and world layout (world units: eye height 1 above the floor) ───

/** Reel length in seconds. Scroll progress 0–1 maps onto it. */
const REEL = 10;
const DOOR_Z = 10;
const END_Z = 30;
const HALL_W = 2;
const FLOOR_Y = -1;
const CEIL_Y = 1.4;
/** Door opening half-width and top, in world units. */
const DOOR_X = 0.8;
const DOOR_TOP = 1.15;
/** Monitor screen, used for the CRT text overlay and the final camera stop. */
const SCREEN = { x0: -0.45, x1: 0.45, y0: -0.08, y1: 0.56, z: 28.74 };

// ─── Helpers (same names as the walk-in reference) ───

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lin = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const easeOut = (x: number) => 1 - Math.pow(1 - x, 3);
const easeIO = (x: number) =>
  x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;

type TRgb = readonly [number, number, number];
const hex = (h: string): TRgb => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
];

/** Stable 0–1 noise for stars and lit windows, so they never shimmer. */
const hash = (x: number, y: number) => {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};

/** 2×2 ordered dither offsets: light falls off in visible pixel steps. */
const BAYER = [0, 0.5, 0.75, 0.25];
const LEVELS = 6;

const C = {
  skyTop: hex("#070b18"),
  skyLow: hex("#18283f"),
  haze: hex("#1c2538"),
  star: hex("#f8f8f2"),
  starCool: hex("#8be9fd"),
  moon: hex("#e9edc8"),
  crater: hex("#c4c8a4"),
  walkA: hex("#363c58"),
  walkB: hex("#2f3550"),
  curb: hex("#4c5374"),
  asphalt: hex("#1b1e2e"),
  stripe: hex("#c9ccd8"),
  dash: hex("#f1fa8c"),
  skyline: hex("#0e1426"),
  sideA: hex("#161c33"),
  sideB: hex("#1b2240"),
  lit: hex("#f1d27a"),
  unlit: hex("#232b49"),
  facade: hex("#263056"),
  cornice: hex("#3a4680"),
  trim: hex("#8be9fd"),
  plate: hex("#12142a"),
  doorFrame: hex("#1b2138"),
  glass: hex("#3c6e8f"),
  handle: hex("#f1fa8c"),
  lamp: hex("#f1fa8c"),
  pole: hex("#3a3f5c"),
  floorA: hex("#2a2f4d"),
  floorB: hex("#20243c"),
  wall: hex("#1f2a44"),
  wallSeam: hex("#18213a"),
  wainscot: hex("#263354"),
  stripeL: hex("#8be9fd"),
  stripeR: hex("#ff79c6"),
  base: hex("#12162a"),
  ceil: hex("#141a2c"),
  panel: hex("#f8f2c0"),
  endWall: hex("#24304f"),
  night: hex("#0b1330"),
  posterA: hex("#41fa75"),
  posterB: hex("#1d3b2c"),
  posterFrame: hex("#ff79c6"),
  deskTop: hex("#8a6246"),
  deskFront: hex("#4d3526"),
  beige: hex("#c9c3a8"),
  screen: hex("#0d2418"),
  pot: hex("#b5653a"),
  leaf: hex("#41b06a"),
  board: hex("#12162a"),
  chain: hex("#555c7a"),
} as const;

/** Lamp posts on the street: the camera walks past them for parallax. */
const LAMPS = [
  { x: -3.1, z: 6.2 },
  { x: 3.3, z: 4.0 },
];

/** Hanging stat signs in the hall; the camera passes under each one. */
const SIGNS = [
  { z: 15, x0: -1.7, x1: -0.1, border: hex("#ff79c6"), value: "4", label: "Internships", tone: "text-retro-pink" },
  { z: 19.5, x0: 0.1, x1: 1.7, border: hex("#8be9fd"), value: "300+", label: "LeetCode solved", tone: "text-retro-cyan" },
  { z: 24, x0: -1.7, x1: -0.1, border: hex("#41fa75"), value: "10K+", label: "Users served", tone: "text-retro-green" },
] as const;
const SIGN_Y0 = 0.3;
const SIGN_Y1 = 0.95;

/** Base pixel sizes of the projected HTML overlays; each is scaled to its rect. */
const SIGN_BASE_W = 320;
const NEON_BASE_W = 480;
const CRT_BASE_W = 360;

const STAGES = [
  { until: 2.0, label: "1-1 STREET" },
  { until: 4.4, label: "1-2 DOOR" },
  { until: 8.3, label: "1-3 HALL" },
  { until: Infinity, label: "1-4 DESK" },
];

/** Skyline blocks far behind the street, generated once. */
const SKYLINE = (() => {
  const blocks: { x0: number; x1: number; h: number }[] = [];
  let x = -70;
  let i = 0;
  while (x < 70) {
    const w = 4 + hash(i, 7) * 6;
    blocks.push({ x0: x, x1: x + w, h: 6 + hash(i, 13) * 18 });
    x += w + 0.6;
    i++;
  }
  return blocks;
})();

interface IView {
  W: number;
  H: number;
  f: number;
  cx: number;
  cy: number;
  /** CSS px per internal pixel, for placing HTML overlays. */
  sx: number;
  sy: number;
  /** Where the camera stops at the desk, pulled back on narrow screens so the CRT fits. */
  zEnd: number;
  img: ImageData;
  buf: Uint32Array;
}

interface ICamera {
  z: number;
  eye: number;
  open: number;
}

/** Where the walk starts: far enough back that the whole building sits under the intro text. */
const START_Z = -6;

/** Camera z over reel time: hold on the street, walk to the door, hold, walk to the desk, hold. */
const cameraZ = (T: number, zEnd: number) => {
  if (T < 1) return START_Z;
  if (T < 3) return mix(START_Z, 8.4, easeIO(lin(T, 1, 3)));
  if (T < 3.9) return 8.4;
  return mix(8.4, zEnd, easeIO(lin(T, 3.9, 9)));
};

const shadeOf = (t: number, far: number) => clamp(1.12 - t / far, 0.28, 1);

const pack = (c: TRgb, s: number, d: number) => {
  const q = Math.min(1, Math.floor(s * LEVELS + d) / LEVELS);
  return (
    ((255 << 24) |
      (((c[2] * q) | 0) << 16) |
      (((c[1] * q) | 0) << 8) |
      ((c[0] * q) | 0)) >>>
    0
  );
};

const groundColor = (x: number, z: number): TRgb => {
  const tile = (Math.floor(x) + Math.floor(z)) & 1 ? C.walkA : C.walkB;
  if (z < 2.6) return tile;
  if (z < 3.0) return C.curb;
  if (z < 7.0) {
    if (Math.abs(x) < 1.3 && z > 3.3 && z < 6.7) {
      return Math.floor(x * 2.6) & 1 ? C.stripe : C.asphalt;
    }
    if (Math.abs(z - 5) < 0.07 && Math.floor(x * 0.7) & 1) return C.dash;
    return C.asphalt;
  }
  if (z < 7.4) return C.curb;
  return tile;
};

/**
 * Sizes the low-res canvas for the viewport. `introBottom` is where the intro
 * text ends (CSS px): on short screens the horizon drops so the building's roof
 * sits under that text instead of behind it.
 */
const makeView = (
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  introBottom: number,
): IView => {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  // Chunky pixels everywhere: about 320 across on desktop, never finer than 3 CSS px.
  const px = Math.max(3, Math.min(6, vw / 320));
  const W = Math.ceil(vw / px);
  const H = Math.ceil(vh / px);
  canvas.width = W;
  canvas.height = H;
  // Portrait screens get a wider vertical view instead of a cropped door.
  const f = Math.min(0.92 * H, 1.15 * W);
  const screenW = SCREEN.x1 - SCREEN.x0;
  const stopDist = Math.max(1.6, (screenW * f) / (0.8 * W));
  const img = ctx.createImageData(W, H);
  const roofAboveHorizon = (2.7 * f) / (DOOR_Z - START_Z);
  const cy = clamp(introBottom / px + 3 + roofAboveHorizon, H * 0.64, H * 0.8);
  return {
    W,
    H,
    f,
    cx: W / 2,
    // Low horizon: the sky above the building holds the intro text.
    cy,
    sx: vw / W,
    sy: vh / H,
    zEnd: Math.min(27.1, SCREEN.z - stopDist),
    img,
    buf: new Uint32Array(img.data.buffer),
  };
};

/** Projects a front-facing world rect to internal pixels; null when behind or at the camera. */
const project = (
  v: IView,
  cam: ICamera,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  z: number,
) => {
  const d = z - cam.z;
  if (d < 0.12) return null;
  const k = v.f / d;
  return {
    x0: v.cx + x0 * k,
    x1: v.cx + x1 * k,
    y0: v.cy - (y1 - cam.eye) * k,
    y1: v.cy - (y0 - cam.eye) * k,
    d,
  };
};

const renderScene = (ctx: CanvasRenderingContext2D, v: IView, cam: ICamera) => {
  const { W, H, f, cx, cy, buf } = v;
  const outside = cam.z < DOOR_Z - 0.25;
  const hole = outside
    ? project(v, cam, -DOOR_X, FLOOR_Y, DOOR_X, DOOR_TOP, DOOR_Z)
    : null;
  const tEnd = END_Z - cam.z;
  const moonX = cx + Math.min(0.4 * W, 0.85 * f);
  const moonY = cy * 0.5;
  const moonR = Math.max(3, 0.055 * f);

  // ── Per-pixel pass: sky and street outside, raycast hall inside (or through the door) ──
  for (let py = 0; py < H; py++) {
    const dy = (cy - (py + 0.5)) / f;
    const tFloor = dy < 0 ? (FLOOR_Y - cam.eye) / dy : Infinity;
    const tCeil = dy > 0 ? (CEIL_Y - cam.eye) / dy : Infinity;
    const row = py * W;
    for (let px = 0; px < W; px++) {
      const dx = (px + 0.5 - cx) / f;
      const dither = BAYER[(px & 1) | ((py & 1) << 1)];
      const inHole =
        hole !== null && px >= hole.x0 && px < hole.x1 && py >= hole.y0 && py < hole.y1;

      if (outside && !inHole) {
        if (tFloor < 90) {
          const hz = cam.z + tFloor;
          const hx = dx * tFloor;
          let s = shadeOf(tFloor, 46);
          for (const l of LAMPS) {
            if (Math.hypot(hx - l.x, hz - l.z) < 1.5) s = Math.min(1, s * 1.3);
          }
          if (hz > 8.4 && hz < DOOR_Z && Math.abs(hx) < 1.2) s = Math.min(1, s * 1.25);
          buf[row + px] = pack(groundColor(hx, hz), s, dither);
          continue;
        }
        if (dy < 0) {
          buf[row + px] = pack(C.haze, 1, dither);
          continue;
        }
        const md = Math.hypot(px + 0.5 - moonX, py + 0.5 - moonY);
        if (md <= moonR) {
          const crater =
            Math.hypot(px - moonX + moonR * 0.35, py - moonY + moonR * 0.2) < moonR * 0.25 ||
            Math.hypot(px - moonX - moonR * 0.3, py - moonY - moonR * 0.35) < moonR * 0.18;
          buf[row + px] = pack(crater ? C.crater : C.moon, 1, 0.99);
          continue;
        }
        const band = Math.floor(clamp(py / cy) * 7) / 7;
        const n = hash(px - Math.floor(cx), py);
        if (band < 0.85 && n > 0.988) {
          buf[row + px] = pack(n > 0.995 ? C.starCool : C.star, 1, 0.99);
          continue;
        }
        const sky: TRgb = [
          mix(C.skyTop[0], C.skyLow[0], band),
          mix(C.skyTop[1], C.skyLow[1], band),
          mix(C.skyTop[2], C.skyLow[2], band),
        ];
        buf[row + px] = pack(sky, 1, 0.99);
        continue;
      }

      // Hall raycast: nearest of floor, ceiling, side wall and end wall.
      const adx = Math.abs(dx);
      const tWall = adx > 1e-6 ? HALL_W / adx : Infinity;
      const t = Math.min(tFloor, tCeil, tWall, tEnd);
      let color: TRgb;
      let s = shadeOf(t, 24);
      if (t === tEnd) {
        const hx = dx * t;
        const hy = cam.eye + dy * t;
        if (hx > -1.75 && hx < -0.75 && hy > 0.1 && hy < 0.95) {
          const edge = hx < -1.69 || hx > -0.81 || hy < 0.16 || hy > 0.89;
          color = edge
            ? C.trim
            : hash(Math.floor(hx * 40), Math.floor(hy * 40)) > 0.96
              ? C.star
              : C.night;
        } else if (hx > 0.8 && hx < 1.6 && hy > 0.15 && hy < 0.85) {
          const edge = hx < 0.86 || hx > 1.54 || hy < 0.21 || hy > 0.79;
          color = edge
            ? C.posterFrame
            : (Math.floor(hx * 10) + Math.floor(hy * 10)) & 1
              ? C.posterA
              : C.posterB;
        } else {
          color = C.endWall;
        }
      } else if (t === tFloor) {
        const hz = cam.z + t;
        const hx = dx * t;
        color = (Math.floor(hx * 1.25) + Math.floor(hz * 1.25)) & 1 ? C.floorA : C.floorB;
      } else if (t === tCeil) {
        const hz = cam.z + t;
        const hx = dx * t;
        const m = hz % 3;
        if (Math.abs(hx) < 0.5 && m > 1 && m < 1.8) {
          color = C.panel;
          s = 1;
        } else {
          color = C.ceil;
        }
      } else {
        const hz = cam.z + t;
        const hy = cam.eye + dy * t;
        if (hy < FLOOR_Y + 0.08) color = C.base;
        else if (hy < -0.45 && hy > -0.5) {
          color = dx < 0 ? C.stripeL : C.stripeR;
          s = Math.max(s, 0.85);
        } else if (hy < -0.5) color = C.wainscot;
        else color = hz % 2.5 < 0.06 ? C.wallSeam : C.wall;
      }
      buf[row + px] = pack(color, s, dither);
    }
  }
  ctx.putImageData(v.img, 0, 0);

  // ── Sprites: front-facing rects, drawn far to near ──
  const rect = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    z: number,
    c: TRgb,
    emissive = false,
  ) => {
    const r = project(v, cam, x0, y0, x1, y1, z);
    if (!r) return;
    const q = emissive ? 1 : Math.floor(shadeOf(r.d, outside ? 46 : 24) * LEVELS) / LEVELS;
    ctx.fillStyle = `rgb(${(c[0] * q) | 0},${(c[1] * q) | 0},${(c[2] * q) | 0})`;
    const ax = Math.round(r.x0);
    const ay = Math.round(r.y0);
    const w = Math.max(1, Math.round(r.x1) - ax);
    const h = Math.max(1, Math.round(r.y1) - ay);
    ctx.fillRect(ax, ay, w, h);
  };

  if (outside) {
    // The street's buildings must not paint over the open doorway (evenodd cuts the hole out).
    ctx.save();
    if (hole) {
      ctx.beginPath();
      ctx.rect(0, 0, W, H);
      ctx.rect(hole.x0, hole.y0, hole.x1 - hole.x0, hole.y1 - hole.y0);
      ctx.clip("evenodd");
    }
    for (const b of SKYLINE) {
      rect(b.x0, FLOOR_Y, b.x1, b.h, 70, C.skyline);
      for (let wy = 1; wy < b.h - 1; wy += 2.2) {
        for (let wx = b.x0 + 0.8; wx < b.x1 - 0.8; wx += 1.6) {
          if (hash(Math.floor(wx * 10), Math.floor(wy * 10)) > 0.86) {
            rect(wx, wy, wx + 0.45, wy + 0.6, 70, C.lit, true);
          }
        }
      }
    }
    // Neighbours either side of the main building.
    const sides = [
      { x0: -14, x1: -4.6, top: 4.2, c: C.sideA },
      { x0: 4.6, x1: 14, top: 3.4, c: C.sideB },
    ];
    for (const b of sides) {
      rect(b.x0, FLOOR_Y, b.x1, b.top, 12, b.c);
      for (let wy = -0.4; wy < b.top - 0.8; wy += 1.1) {
        for (let wx = b.x0 + 0.5; wx < b.x1 - 0.6; wx += 1.0) {
          const on = hash(Math.floor(wx * 7) + 99, Math.floor(wy * 7)) > 0.55;
          rect(wx, wy, wx + 0.5, wy + 0.6, 12, on ? C.lit : C.unlit, on);
        }
      }
    }
    ctx.restore();
  }

  // Hall contents, clipped to the door opening while still outside.
  ctx.save();
  if (hole) {
    ctx.beginPath();
    ctx.rect(hole.x0, hole.y0, hole.x1 - hole.x0, hole.y1 - hole.y0);
    ctx.clip();
  }
  // Desk set at the end of the hall.
  const deskBack = project(v, cam, -1.3, -0.25, 1.3, -0.25, 29.0);
  const deskFrontTop = project(v, cam, -1.3, -0.25, 1.3, -0.25, 28.3);
  if (deskBack && deskFrontTop) {
    const q = Math.floor(shadeOf(deskFrontTop.d, 24) * LEVELS) / LEVELS;
    ctx.fillStyle = `rgb(${(C.deskTop[0] * q) | 0},${(C.deskTop[1] * q) | 0},${(C.deskTop[2] * q) | 0})`;
    const ax = Math.round(deskFrontTop.x0);
    const ay = Math.round(deskBack.y0);
    ctx.fillRect(ax, ay, Math.round(deskFrontTop.x1) - ax, Math.max(1, Math.round(deskFrontTop.y0) - ay));
  }
  rect(-0.2, -0.25, 0.2, -0.17, 28.8, C.beige);
  rect(-0.55, -0.18, 0.55, 0.66, 28.75, C.beige);
  rect(SCREEN.x0, SCREEN.y0, SCREEN.x1, SCREEN.y1, SCREEN.z, C.screen, true);
  rect(0.72, -0.25, 0.88, -0.1, 28.6, C.pot);
  rect(0.68, -0.1, 0.92, 0.12, 28.6, C.leaf);
  rect(-0.45, -0.25, 0.45, -0.21, 28.45, C.beige);
  rect(-1.3, FLOOR_Y, 1.3, -0.25, 28.3, C.deskFront);
  // Stat signs, far to near.
  for (const sgn of [...SIGNS].reverse()) {
    rect(sgn.x0 + 0.15, SIGN_Y1, sgn.x0 + 0.19, CEIL_Y, sgn.z, C.chain);
    rect(sgn.x1 - 0.19, SIGN_Y1, sgn.x1 - 0.15, CEIL_Y, sgn.z, C.chain);
    rect(sgn.x0, SIGN_Y0, sgn.x1, SIGN_Y1, sgn.z, sgn.border, true);
    rect(sgn.x0 + 0.05, SIGN_Y0 + 0.05, sgn.x1 - 0.05, SIGN_Y1 - 0.05, sgn.z, C.board);
  }
  // Sliding doors: each panel slides into the wall and is clipped to the opening.
  if (hole) {
    const slide = cam.open * DOOR_X;
    const panels = [
      { a: -DOOR_X - slide, b: -slide },
      { a: slide, b: DOOR_X + slide },
    ];
    for (const pn of panels) {
      rect(pn.a, FLOOR_Y, pn.b, DOOR_TOP, DOOR_Z, C.doorFrame);
      rect(pn.a + 0.08, -0.85, pn.b - 0.08, DOOR_TOP - 0.1, DOOR_Z, C.glass);
      const hx = pn.a < 0 ? pn.b - 0.14 : pn.a + 0.08;
      rect(hx, -0.1, hx + 0.06, 0.25, DOOR_Z, C.handle, true);
    }
  }
  ctx.restore();

  if (outside) {
    // Facade around the door opening.
    rect(-4, FLOOR_Y, -DOOR_X, 2.6, DOOR_Z, C.facade);
    rect(DOOR_X, FLOOR_Y, 4, 2.6, DOOR_Z, C.facade);
    rect(-DOOR_X, DOOR_TOP, DOOR_X, 2.6, DOOR_Z, C.facade);
    rect(-4.1, 2.45, 4.1, 2.7, DOOR_Z, C.cornice);
    rect(-0.92, FLOOR_Y, -DOOR_X, DOOR_TOP + 0.12, DOOR_Z, C.trim, true);
    rect(DOOR_X, FLOOR_Y, 0.92, DOOR_TOP + 0.12, DOOR_Z, C.trim, true);
    rect(-0.92, DOOR_TOP, 0.92, DOOR_TOP + 0.12, DOOR_Z, C.trim, true);
    for (const side of [-1, 1]) {
      const a = side < 0 ? -3.4 : 1.6;
      rect(a, -0.3, a + 1.8, 1.1, DOOR_Z, C.lit, true);
      rect(a + 0.87, -0.3, a + 0.93, 1.1, DOOR_Z, C.doorFrame);
      rect(a, 0.37, a + 1.8, 0.43, DOOR_Z, C.doorFrame);
      rect(side * 1.15 - 0.08, 1.22, side * 1.15 + 0.08, 1.45, DOOR_Z, C.lamp, true);
    }
    rect(-2.4, 1.55, 2.4, 2.3, DOOR_Z, C.plate);
    // Street lamps, far to near.
    for (const l of [...LAMPS].sort((a, b) => b.z - a.z)) {
      rect(l.x - 0.06, FLOOR_Y, l.x + 0.06, 2.0, l.z, C.pole);
      rect(l.x - 0.32, 2.0, l.x + 0.32, 2.14, l.z, C.lamp, true);
    }
  }
};

/** Sets an overlay's opacity and transform; hidden ones are taken out of the tab order. */
const show = (el: HTMLElement | null, op: number, transform?: string, blur = 0) => {
  if (!el) return;
  el.style.opacity = String(op);
  el.style.visibility = op < 0.01 ? "hidden" : "visible";
  if (transform !== undefined) el.style.transform = transform;
  el.style.filter = blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : "";
};

const WalkInHero: React.FC = () => {
  const trackRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const introRef = useRef<HTMLDivElement>(null);
  const cueRef = useRef<HTMLDivElement>(null);
  const doorRef = useRef<HTMLDivElement>(null);
  const ctaRef = useRef<HTMLDivElement>(null);
  const neonRef = useRef<HTMLDivElement>(null);
  const hallRef = useRef<HTMLDivElement>(null);
  const crtRef = useRef<HTMLDivElement>(null);
  const signRefs = useRef<(HTMLDivElement | null)[]>([]);
  const stageLabelRef = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  const fullText = "Full Stack Developer";
  const [typed, setTyped] = useState("");

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setTyped(fullText);
      return;
    }
    let index = 0;
    const id = setInterval(() => {
      index++;
      setTyped(fullText.slice(0, index));
      if (index >= fullText.length) clearInterval(id);
    }, 100);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const track = trackRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d", { alpha: false });
    if (!track || !canvas || !ctx) return;

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const introBottom = () => {
      const el = introRef.current;
      return el ? el.offsetTop + el.offsetHeight : 0;
    };
    let view = makeView(canvas, ctx, introBottom());
    /** Last drawn camera, so an unchanged frame is not re-rendered. */
    let lastKey = "";
    let lastStage = "";

    const progress = () => {
      const total = track.offsetHeight - window.innerHeight;
      return total > 0 ? clamp(-track.getBoundingClientRect().top / total) : 0;
    };

    const draw = (T: number) => {
      const z = cameraZ(T, view.zEnd);
      const cam: ICamera = {
        z,
        // A slight head bob while walking; none under reduced motion.
        eye: reduce.matches ? 0 : Math.sin(z * 4.2) * 0.025,
        open: easeIO(lin(T, 2.4, 3.4)),
      };
      const key = `${z.toFixed(4)}|${cam.open.toFixed(3)}|${view.W}x${view.H}`;
      if (key !== lastKey) {
        renderScene(ctx, view, cam);
        lastKey = key;
      }

      // Screen-space beats.
      const introOut = easeOut(lin(T, 0.55, 1.35));
      show(introRef.current, 1 - introOut, `translateY(${-introOut * 40}px)`, introOut * 6);
      show(cueRef.current, 1 - lin(T, 0.15, 0.6));
      const doorIn = easeOut(lin(T, 2.9, 3.4));
      const doorOut = lin(T, 4.4, 4.9);
      show(doorRef.current, doorIn * (1 - doorOut), `translateX(${(1 - doorIn) * -30 - doorOut * 30}px)`);
      const ctaIn = easeOut(lin(T, 8.6, 9.2));
      show(ctaRef.current, ctaIn, `translateY(${(1 - ctaIn) * 24}px)`);
      if (ctaRef.current) ctaRef.current.style.pointerEvents = ctaIn > 0.5 ? "auto" : "none";

      // Projected overlays: neon on the facade, signs and CRT in the hall.
      const place = (
        el: HTMLElement | null,
        r: ReturnType<typeof project>,
        baseW: number,
        op: number,
      ) => {
        if (!el) return;
        if (!r) return show(el, 0);
        const k = ((r.x1 - r.x0) * view.sx) / baseW;
        show(el, op, `translate(${r.x0 * view.sx}px, ${r.y0 * view.sy}px) scale(${k})`);
      };
      place(
        neonRef.current,
        project(view, cam, -2.4, 1.55, 2.4, 2.3, DOOR_Z),
        NEON_BASE_W,
        1 - lin(z, 8.8, 9.4),
      );
      SIGNS.forEach((sgn, i) => {
        const r = project(view, cam, sgn.x0, SIGN_Y0, sgn.x1, SIGN_Y1, sgn.z);
        const op = r ? lin(r.d, 13, 9) * (1 - lin(r.d, 1.0, 0.4)) : 0;
        place(signRefs.current[i], r, SIGN_BASE_W, op);
      });
      place(
        crtRef.current,
        project(view, cam, SCREEN.x0, SCREEN.y0, SCREEN.x1, SCREEN.y1, SCREEN.z),
        CRT_BASE_W,
        easeOut(lin(T, 8.5, 9.1)),
      );
      // While outside, hall overlays only show through the door opening.
      const hall = hallRef.current;
      if (hall) {
        const hole =
          z < DOOR_Z - 0.25
            ? project(view, cam, -DOOR_X, FLOOR_Y, DOOR_X, DOOR_TOP, DOOR_Z)
            : null;
        hall.style.clipPath = hole
          ? `inset(${hole.y0 * view.sy}px ${window.innerWidth - hole.x1 * view.sx}px ${
              window.innerHeight - hole.y1 * view.sy
            }px ${hole.x0 * view.sx}px)`
          : "none";
      }

      const stage = STAGES.find((s) => T < s.until)?.label ?? "";
      if (stage !== lastStage && stageLabelRef.current) {
        stageLabelRef.current.textContent = stage;
        lastStage = stage;
      }
      if (barRef.current) barRef.current.style.width = `${(T / REEL) * 100}%`;
    };

    let p = progress();
    let target = p;
    let last = performance.now();
    let raf = 0;
    let running = false;

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      p = reduce.matches ? target : p + (target - p) * (1 - Math.exp(-dt * 7));
      if (Math.abs(target - p) < 1e-4) p = target;
      draw(p * REEL);
      if (p === target) {
        running = false;
        return;
      }
      raf = requestAnimationFrame(frame);
    };
    const start = () => {
      if (running) return;
      running = true;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    const onScroll = () => {
      target = progress();
      start();
    };
    const onResize = () => {
      view = makeView(canvas, ctx, introBottom());
      lastKey = "";
      target = progress();
      draw(p * REEL);
      start();
    };

    draw(p * REEL);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const skipIntro = () => {
    document.querySelector("#experience")?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    // -mt-16 cancels main's navbar padding so the walk fills the screen from the top.
    <section id="hero" ref={trackRef} className="relative -mt-16 h-[520vh]">
      <div className="sticky top-0 h-svh w-full overflow-hidden bg-[linear-gradient(#070b18,#18283f_64%,#1b1e2e_64%)]">
        <canvas
          ref={canvasRef}
          aria-hidden
          className="absolute inset-0 h-full w-full [image-rendering:pixelated]"
        />
        {/* Darkens the sky under the intro text and the street under the buttons. */}
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(7,11,24,.7)_0%,transparent_34%,transparent_70%,rgba(7,11,24,.55)_100%)]" />

        {/* Neon sign, projected onto the facade's sign plate. */}
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div
            ref={neonRef}
            className="absolute left-0 top-0 flex h-[75px] origin-top-left items-center justify-center font-pixel text-[34px] text-retro-pink [text-shadow:0_0_6px_#ff79c6,0_0_18px_#ff79c6] motion-safe:animate-[neonFlicker_6s_steps(1)_infinite]"
            style={{ width: NEON_BASE_W }}
          >
            ESHITA.DEV
          </div>
        </div>

        {/* Hall overlays: stat signs and the CRT text. Clipped to the door while outside. */}
        <div ref={hallRef} className="pointer-events-none absolute inset-0">
          {SIGNS.map((sgn, i) => (
            <div
              key={sgn.label}
              ref={(el) => {
                signRefs.current[i] = el;
              }}
              className="invisible absolute left-0 top-0 flex h-[130px] origin-top-left flex-col items-center justify-center gap-3 opacity-0"
              style={{ width: SIGN_BASE_W }}
            >
              <span className={`font-pixel text-[40px] ${sgn.tone}`}>{sgn.value}</span>
              <span className="font-pixel text-[13px] uppercase tracking-widest text-white">
                {sgn.label}
              </span>
            </div>
          ))}
          <div
            ref={crtRef}
            className="invisible absolute left-0 top-0 flex h-[256px] origin-top-left flex-col justify-center gap-1 px-6 font-retro text-[26px] leading-tight text-retro-green opacity-0 [text-shadow:0_0_6px_rgba(65,250,117,.6)]"
            style={{ width: CRT_BASE_W }}
          >
            <span>C:\&gt; hire_eshita.exe</span>
            <span className="text-retro-green/70">Loading player...</span>
            <span>[##########] 100%</span>
            <span className="text-retro-yellow">READY: Full Stack Developer</span>
            <span className="text-retro-cyan">Open to new opportunities_</span>
          </div>
        </div>

        {/* Stop 1: the street. */}
        <div
          ref={introRef}
          className="absolute inset-x-0 top-[17vh] flex flex-col items-center px-4 text-center sm:top-[12vh]"
        >
          <h1 className="font-pixel text-xl leading-relaxed text-white [text-shadow:3px_3px_0_#000] sm:text-3xl md:text-4xl lg:text-5xl">
            PLAYER:
            <span className="mt-2 block text-retro-pink sm:mt-0 sm:inline"> ESHITA BHAWSAR</span>
          </h1>
          <p className="mt-3 flex min-h-[2.5rem] items-center gap-2 font-retro text-2xl text-retro-green [text-shadow:2px_2px_0_#000] sm:text-4xl">
            <i className="hn hn-programming" style={{ fontSize: "28px" }} aria-hidden></i>
            <span>{typed}</span>
            <span className="motion-safe:animate-ping" aria-hidden>
              _
            </span>
          </p>
          <p className="mt-2 max-w-2xl font-retro text-lg leading-snug text-white [text-shadow:2px_2px_0_#000] sm:text-2xl">
            Constructing scalable digital worlds. Specializing in component-driven
            architecture and high-performance React applications.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2 sm:gap-4">
            <span className="border-2 border-slate-600 bg-retro-bg px-3 py-2 font-pixel text-[10px] text-retro-yellow sm:text-xs">
              Level: 22
            </span>
            <span className="border-2 border-slate-600 bg-retro-bg px-3 py-2 font-pixel text-[10px] text-retro-cyan sm:text-xs">
              Class: Engineer
            </span>
            <span className="border-2 border-slate-600 bg-retro-bg px-3 py-2 font-pixel text-[10px] text-retro-green sm:text-xs">
              Status: Online
            </span>
          </div>
        </div>

        <div
          ref={cueRef}
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-8 flex flex-col items-center gap-2 font-pixel text-[10px] text-white sm:text-xs"
        >
          <span>SCROLL TO ENTER</span>
          <span className="motion-safe:animate-bounce text-retro-green">▼</span>
        </div>

        {/* Stop 2: at the door. */}
        <div
          ref={doorRef}
          className="invisible absolute bottom-[14vh] left-4 right-4 max-w-md border-4 border-white bg-retro-bg/85 p-5 opacity-0 shadow-pixel sm:left-10 sm:right-auto"
        >
          <p className="font-pixel text-[10px] text-retro-green">▶ NOW PLAYING</p>
          <p className="mt-3 font-pixel text-sm leading-relaxed text-white sm:text-base">
            Software Development Engineer
          </p>
          <p className="mt-1 font-retro text-2xl text-retro-cyan">@ HeyLevo</p>
          <p className="mt-1 font-pixel text-[10px] text-retro-yellow">AUG 2026 – PRESENT</p>
        </div>

        {/* Stop 4: the desk. The walk ends on real actions. */}
        <div
          ref={ctaRef}
          className="invisible absolute inset-x-0 bottom-[6vh] flex flex-col items-center gap-4 px-4 opacity-0 sm:flex-row sm:items-end sm:justify-center sm:gap-8"
          style={{ pointerEvents: "none" }}
        >
          {/* Phones show the avatar's speech bubble above it, which would cover the CRT text. */}
          <div className="hidden sm:block">
            <PixelAvatar />
          </div>
          <div className="flex flex-wrap justify-center gap-3">
          <a href="#projects">
            <RetroButton variant="primary" tabIndex={-1}>
              View projects
            </RetroButton>
          </a>
          <a href="/resume.pdf" target="_blank" rel="noopener noreferrer">
            <RetroButton variant="cyan_bg" tabIndex={-1}>
              Resume
            </RetroButton>
          </a>
          <a href="#contact">
            <RetroButton variant="danger" tabIndex={-1}>
              Contact
            </RetroButton>
          </a>
          </div>
        </div>

        {/* Game HUD: where you are, and a way out for anyone in a hurry. */}
        {/* Top right, clear of the site's scroll-to-top button in the bottom corner. */}
        <div className="absolute right-4 top-20 flex items-start gap-3">
          <div className="hidden flex-col items-end gap-1 pt-1 sm:flex" aria-hidden>
            <span ref={stageLabelRef} className="font-pixel text-[10px] text-white">
              1-1 STREET
            </span>
            <div className="h-1.5 w-24 border border-white/60 bg-black/40">
              <div ref={barRef} className="h-full w-0 bg-retro-green" />
            </div>
          </div>
          <button
            type="button"
            onClick={skipIntro}
            className="border-2 border-white bg-black/60 px-3 py-2 font-pixel text-[10px] text-white transition-colors hover:bg-white hover:text-black"
          >
            SKIP ▸▸
          </button>
        </div>
      </div>
    </section>
  );
};

export default WalkInHero;
