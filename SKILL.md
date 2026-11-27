---
name: web-liquid-glass
description: Build real refractive liquid glass UI for the WEB (HTML/JS, WebGL2) — glass buttons, pills, search bars, frosted cards, draggable glass drops that melt together, plus a ray-traced 3D glass body (disc, pill, sphere, drop, lens). Includes spring physics (hover lift, press squish, drag with velocity stretch, jelly snap-back), 7 look presets, colour-fringe dispersion, frost, rim light. Use when the user asks for liquid glass, glass buttons, glassmorphism that actually refracts, 3D glass lens/orb, or "make it look like real glass" on a website or web app. Not for SwiftUI/UIKit (use the liquid-glass skill for native iOS/macOS).
---

# Web Liquid Glass

A drop-in WebGL2 library in `lib/` (no dependencies, ES modules). Two engines:

| Engine | What it draws | Use for |
|---|---|---|
| `LiquidGlass` | Flat glass shapes over a backdrop, bound to DOM elements or free blobs | Buttons, pills, toolbars, search bars, cards, draggable drops |
| `LiquidGlass3D` | One ray-traced glass body with real Snell refraction, dispersion, total internal reflection | Hero objects, orbs, lenses, product visuals |

## Hard facts to design around

- **WebGL cannot read live DOM pixels.** The glass refracts a *backdrop* the engine draws itself: a procedural scene (`'ember'`, `'neon'`, `'aurora'`), an image URL, `<img>`, `<video>`, `<canvas>`, or `ImageBitmap`. Put the glass container where that backdrop is the page background. Text/HTML inside the container sits *on top of* the glass, it is not refracted.
- Cross-origin images need CORS headers, otherwise the engine warns and falls back to `'ember'`.
- Max **12** flat shapes per mount (buttons + blobs). Mount another container for more.
- ES modules: the page must be served over http(s), not opened as `file://`.
- No WebGL2: `LiquidGlass` adds `.lg-fallback` and uses CSS `backdrop-filter`; `LiquidGlass3D` throws — wrap in `try/catch` and show a static image.

## Install into a project

Copy the library folder, then import it:

```bash
cp -R ~/.claude/skills/web-liquid-glass/lib ./src/liquid-glass
```

```js
import { LiquidGlass, LiquidGlass3D } from './liquid-glass/index.js';
```

## Flat glass: buttons, pills, cards

1. Make a container. It becomes the backdrop (a canvas is inserted behind its children).
2. Mark elements with `data-glass`. Give them **no background** (the engine clears it), readable text, padding, and a `border-radius`.
3. Mount.

```html
<main class="scene">
  <button class="glass-btn" data-glass="pill">Get started →</button>
  <button class="glass-btn round" data-glass="circle" aria-label="Play">▶</button>
  <label class="search" data-glass="pill">Search</label>
  <article class="card" data-glass="rect" data-glass-frost="16">…</article>
  <button class="glass-btn round" data-glass="circle" data-glass-drag>✛</button>
</main>
<script type="module">
  import { LiquidGlass } from './liquid-glass/index.js';
  const glass = LiquidGlass.mount(document.querySelector('.scene'), { preset: 'signature', backdrop: 'ember' });
</script>
```

### `data-` attributes (or pass the same keys to `glass.bind(el, options)`)

| Attribute | Option | Default | Meaning |
|---|---|---|---|
| `data-glass="pill\|circle\|rect\|auto"` | `shape` | `auto` | `auto` = pill if fully rounded, else rect |
| `data-glass-radius="20"` | `radius` | element `border-radius` | Corner radius for `rect` |
| `data-glass-drag` | `draggable` | `false` | Drag with velocity stretch |
| `data-glass-snap="false"` | `snapBack` | `true` | Spring back to its slot after drag |
| `data-glass-frost="16"` | `frost` | preset | Per-shape frost (px), e.g. frosted card among clear buttons |
| — | `hover` / `press` | `true` | Hover lift, press squish |
| — | `padding` | `0` | Glass extends past the element box (px) |
| — | `moveElement` | `true` | Also apply the spring transform to the element so its label squishes with the glass. It overwrites the element's inline `transform`. |

### Glass text

`<h1 data-glass="text">GLASS</h1>`: the element's glyphs become glass (thick rounded letters that refract and melt into nearby shapes). The text stays in the DOM for screen readers; its colour is set transparent. It works with any font. The mask is redrawn only when the text, layout or fonts change. Glass text does not count toward the 12-shape limit.

### Free blobs (drops that merge)

```js
const drop = glass.addBlob({ x: 200, y: 160, width: 110 });            // circle, draggable
const bar  = glass.addBlob({ x: 400, y: 300, width: 180, height: 70, shape: 'pill' });
drop.moveTo(520, 180);                         // springs there
drop.moveTo(520, 180, { stiffness: 120, damping: 8 });  // custom spring
drop.resize(160, 160);
drop.kick({ sx: 4, sy: -4 });                  // jelly wobble impulse
drop.morph({ shape: 'pill', width: 220, height: 64 });   // springs size + corner radius
drop.morph({ shape: 'rect', width: 160, height: 160, radius: 28 });
drop.morph({ shape: 'circle', width: 110 });
drop.remove();
```

Shapes closer than `merge` px melt together with a smooth union. Drag a blob into a button and they fuse; pull it away and they separate.

Blob options:
- `dome` (default `false`): round blobs get a full-depth bevel, so they read as thick 3D lenses.
- `attract` (default `false`): surface tension, so nearby drops lean toward each other.
- `breathe` (default `false`): a slow idle wobble.

Mount option `followPointer` (default `false`): the rim light and glint track the cursor.

### Choreography (hero animations)

Sequence `moveTo` / `morph` / `kick` beats on a timer. Springs make every transition physical, so no keyframe easing is needed. Use a soft spring for glides (`{ stiffness: 38, damping: 9 }`). Skip the loop under `prefers-reduced-motion`. See `examples/hero.html`: the orb glides, dips and melts into the pill button, stretches into a pill, squares off, and pops back.

### Mount options and methods

```js
LiquidGlass.mount(container, {
  preset: 'signature',     // see presets below
  params: { refraction: 30 },// overrides on top of the preset
  backdrop: 'ember',       // 'ember' | 'neon' | 'aurora' | url | img | video | canvas
  drawBackdrop: true,      // false = transparent canvas, glass only (stack over your own identical bg)
  animateBackdrop: true,   // default false under prefers-reduced-motion
  autoBind: true,          // bind [data-glass] children on mount
});
glass.setPreset('frosted');          // animated transition
glass.set({ dispersion: 0.8, lightAngle: 90 });
glass.setBackdrop(videoElement);     // live sources re-upload every frame
glass.bind(el, { shape: 'pill', draggable: true });
glass.pause(); glass.play(); glass.destroy();
```

### Presets

`signature` (default: clear, strong rim, light top-left, visible colour fringes), `clear` (subtle UI), `frosted`, `frostCard`, `prism` (heavy dispersion), `droplet` (thick bevel, big refraction, soft merge), `neon` (cyan rim and tint).

### Parameters (`params` / `set()`)

All parameters animate when changed. Full comments are in `lib/presets.js`.

| Group | Key | Range | Effect |
|---|---|---|---|
| Refraction | `refraction` | 0–100 px | How far the image shifts at the edge |
| | `ior` | 1–5 | Index of refraction, scales the bend (water 1.33, glass 1.5) |
| | `zone` | 0–400 % | Width of the refraction zone relative to shape size. ~300 = whole shape refracts like a ball lens. 0 = use `bevel` px |
| | `normalMix` | 0–100 | Bend direction: 0 = toward the shape centre (lens, arcs at pill ends), 100 = along the edge normal |
| | `dispersion` | 0–1.5 | Colour fringes (per-channel refraction) |
| | `frost` / `edgeBlur` | px | Blur behind the glass / only inside the edge band |
| | `quality` | 1–4 | Samples per pixel (1 realtime, 4 final) |
| Light | `rim`, `rimColor` | 0–3, rgb | Edge light intensity and colour |
| | `softness` / `edgeWidth` | 0–2 / px | Sharp fine line to broad sheen / band width |
| | `wrap` / `backLight` | 0–1 | How far light runs around / light on the far edge |
| | `rimLight` / `rimWidth` | 0–1 / px | Fine inner rim all around |
| | `glint` / `glintSize` | 0–1 / % | Hotspot inside on the light side |
| | `lightAngle` | degrees | 165 = left-top (default), 135 = top-left, 90 = top |
| Body | `brightness`, `tint`, `tintStrength`, `opacity`, `feather` | | Light through, colour, effect strength, soft edge |
| | `shadow`, `shadowDistance`, `shadowSoftness`, `shadowColor` | | Shadow cast away from the light |
| | `merge` | 0–80 px | Smooth-union radius between shapes |

Presets: `signature` (default all-rounder), `clear` (quiet UI), `frosted` (heavy blur), `frostCard` (readable text panels), `prism` (spectral edges), `droplet` (ball lens), `neon` (smoked glass over bright lines).

## 3D glass body

```html
<div id="lens" style="aspect-ratio: 1; border-radius: 24px; overflow: hidden"></div>
<script type="module">
  import { LiquidGlass3D } from './liquid-glass/index.js';
  const lens = LiquidGlass3D.mount(document.getElementById('lens'), {
    shape: 'disc',      // 'disc' | 'pill' | 'sphere' | 'drop' | 'lens'
    mode: 'calm',       // 'calm' | 'liquid' (animated wobbling surface) | 'rainbow' (strong dispersion + thin-film)
    backdrop: 'neon',   // same sources as flat glass
    ior: 1.48, scale: 0.66, renderScale: 1, interactive: true,
  });
  await lens.ready;     // resolves after the first frame is on the GPU (canvas fades in)
  lens.setShape('sphere');  // morphs smoothly + small wobble
  lens.setMode('rainbow');
  lens.kick(1);             // jelly wobble
</script>
```

Interaction: pointer move tilts (spring), drag spins with inertia, click wobbles. The 3D shader is heavy: keep the stage under ~800 px wide, or pass `renderScale: 0.75`. It pauses itself when off screen.

## Physics building blocks

`lib/physics.js` is pure and immutable. Use it for your own motion: `createSpring`, `stepSpring`, `createBody`, `stepBody`, `retargetBody(body, targets, config)`, `kickBody`, `snapBody`, `velocityStretch(vx, vy)`. Feel references: stiffness 520 / damping 26 = snappy press; 260 / 9 = jelly overshoot; 170 / 11 = bouncy snap-back.

## Workflow when the user asks for glass UI

1. Pick the engine: flat glass for controls, 3D for a hero object. Both can sit on one page in separate containers.
2. Pick the backdrop. Glass only reads as glass over contrast and detail (stripes, photos, video). It looks dead over a flat colour.
3. Copy `lib/`, write the HTML with `data-glass`, mount, pick a preset.
4. Serve over http, open it in the browser and check: shapes line up with their elements, rim light reads, labels stay readable (add `text-shadow`), drag and snap-back feel right, and there are no console errors.
5. Check the phone width and `prefers-reduced-motion`.

## Examples and tests

- `examples/hero.html`: glass text, a dome orb with choreographed morphs, glass play and pill buttons.
- `examples/buttons.html`: buttons, search pill, frosted card, draggable drops, preset and backdrop switcher.
- `examples/glass-3d.html`: shape, mode and backdrop switching.
- Serve: `python3 -m http.server 8765 --directory ~/.claude/skills/web-liquid-glass`, then open `/examples/buttons.html`.
- Unit tests (physics + presets): `node --test ~/.claude/skills/web-liquid-glass/tests/`.
