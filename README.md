# web-liquid-glass

A Claude Code skill for building real refractive liquid glass UI on the web: glass buttons, pills, search bars, frosted cards, glass text, draggable drops that melt together, and a ray-traced 3D glass body. Pure WebGL2 and plain ES modules, no dependencies.

- **Refraction that bends the backdrop:** adjustable refraction zone, IOR, bend direction, and a ball-lens mode.
- **Colour dispersion:** a per-channel split that gives rainbow edges.
- **Edge light:** softness, width, wrap, back light, inner rim and glint.
- **Shadow** cast away from the light.
- **Spring physics:** hover lift, press squish, drag with velocity stretch, jelly snap-back, morphing between shapes, and liquid attraction between drops.
- **Seven presets:** `signature`, `clear`, `frosted`, `frostCard`, `prism`, `droplet`, `neon`.
- **3D glass:** disc, pill, sphere, drop and lens. It refracts in every direction, splits colour, and reflects off its own inner walls. Shapes morph into each other.

![Liquid glass hero: glass text, ball-lens orb and glass buttons](media/01-hero-signature.png)

| Droplet | Prism | Frosted |
|---|---|---|
| ![](media/02-hero-droplet.png) | ![](media/03-hero-prism.png) | ![](media/04-hero-frosted.png) |

| Neon | 3D rainbow sphere | 3D liquid disc |
|---|---|---|
| ![](media/05-hero-neon.png) | ![](media/06-3d-rainbow-sphere.png) | ![](media/07-3d-liquid-disc.png) |

## Install as a Claude Code skill

```bash
git clone https://github.com/shashankcsrao-byte/web-liquid-glass ~/.claude/skills/web-liquid-glass
```

Start a new Claude Code session and ask for it, for example: *"Build a landing page with liquid glass buttons and a frosted card, droplet preset."*

## Use the library directly

```bash
cp -R ~/.claude/skills/web-liquid-glass/lib ./src/liquid-glass
```

```html
<main class="scene">
  <button data-glass="pill">Get started</button>
  <h1 data-glass="text">GLASS</h1>
</main>
<script type="module">
  import { LiquidGlass } from './src/liquid-glass/index.js';
  const glass = LiquidGlass.mount(document.querySelector('.scene'), { preset: 'signature', backdrop: 'ember' });
  const drop = glass.addBlob({ x: 200, y: 160, width: 110, dome: true });
  drop.morph({ shape: 'pill', width: 220, height: 64 });
</script>
```

The full API, parameters and workflow are in [SKILL.md](SKILL.md).

## Try the examples

```bash
python3 -m http.server 8765 --directory ~/.claude/skills/web-liquid-glass
```

Then open `http://localhost:8765/examples/hero.html`, `buttons.html` or `glass-3d.html`.

## Notes

- WebGL cannot read live page pixels. The glass refracts a backdrop you give it: a built-in scene (`ember`, `neon`, `aurora`), an image, a video or a canvas.
- At most 12 flat shapes per mounted container. Without WebGL2, the library falls back to CSS `backdrop-filter`.
- Tests: `node --test tests/`

## License

MIT © shashankcsrao-byte
