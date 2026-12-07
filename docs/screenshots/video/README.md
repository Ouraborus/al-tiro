# Video assets (#207)

Judge-facing visuals extracted from the low-poly comparison animation: one 1280×720 cover for
the submission video, one 6 s looping GIF for the README first screen, and four 16:9 stills for
the submission description and `docs/EVALUATION_MAP.md`.

Every image here is a frame of a **fictional 3D animation**: low-poly characters and a
fictional "Tienda Demo" store. There are no real people, no third-party brand names or logos,
and no numbers beyond the $248.50 total that the animation itself shows. The animation's own
Spanish captions are part of the frames.

## Provenance

| Item | Value |
|---|---|
| Source render | `/Users/estebancardona/Developer/al-tiro/video-studio/videos/hackaton-comparativo/renders/hackaton-comparativo-v6-audio.mp4` |
| Source specs | 1920×1080, 30 fps, 63.0 s, H.264 video + AAC audio (audio is never used) |
| Worktree | `/Users/estebancardona/Developer/al-tiro/.agents/worktrees/dsh-de6e8a1d-e027` |
| Base commit | `58edf23` |
| Output folder | `docs/screenshots/video/` |

The source video is a split-screen comparison. Left side: "Así compras hoy" (a queue at the
till). Right side: "Así compras Al Tiro" (a shopper scans, pays with CoDi on the phone, picks
up the receipt and leaves). The storyboard beats used here: scanning products around 14 s,
paying with CoDi around 23 to 29 s, showing the receipt at the exit around 34 s, and the queue
continuing around 36 s.

## Files

| File | Dimensions | Bytes | Source time |
|---|---|---|---|
| [cover-1280x720.png](./cover-1280x720.png) | 1280×720 | 466,235 | base frame 26.5 s, title band composed over it |
| [comparison.gif](./comparison.gif) | 960×540 | 3,001,871 | 23.0 s to 29.0 s |
| [still-problem.jpg](./still-problem.jpg) | 1440×810 | 154,433 | 36.5 s |
| [still-scan.jpg](./still-scan.jpg) | 1440×810 | 162,999 | 14.5 s |
| [still-pay-codi.jpg](./still-pay-codi.jpg) | 1440×810 | 164,673 | 26.5 s |
| [still-exit-pass.jpg](./still-exit-pass.jpg) | 1440×810 | 158,861 | 34.0 s |

`comparison.gif` is exactly 6.000 s long: 72 frames at 12 fps, GIF video stream only (no audio
track), and loops forever. The slice opens on the "Pagas Al Tiro, con CoDi" beat with the queue
still waiting on the left, shows the CoDi charge request for $248.50 in the phone app, and ends
on "¡Pago confirmado! Muestra este código al salir".

### Deviation: stills are JPEG, not PNG

The stills were exported as 1440×810 PNG first, but each one weighed 594 to 631 KB, over the
500 KB budget. They are therefore JPEG quality 90 (`-q:v 2`), which keeps the 1440×810 frame at
154 to 165 KB. The filenames keep the same `still-*` stem with a `.jpg` extension, matching the
references already in `docs/EVALUATION_MAP.md`.

## Alt text (Spanish)

| File | Alt text |
|---|---|
| `cover-1280x720.png` | Portada del video: comparativa en dos mitades de una tienda low poly; a la izquierda la fila espera en la caja y a la derecha una clienta revisa en su teléfono la solicitud de cobro CoDi por $248.50; franja verde inferior con el logotipo de Al Tiro, el nombre «Al Tiro», la frase «Escanea, paga y sal.» y el lema «Misma compra. Distinta espera.» |
| `comparison.gif` | Animación en bucle: a la izquierda la fila avanza despacio mientras a la derecha una clienta autoriza la solicitud de cobro CoDi de $248.50 y recibe la confirmación de pago con un código para salir |
| `still-problem.jpg` | Fila de compradores esperando en la caja de un supermercado |
| `still-scan.jpg` | Compradora escaneando productos con su teléfono en el pasillo |
| `still-pay-codi.jpg` | Compradora pagando con CoDi desde su teléfono: solicitud de cobro por $248.50 |
| `still-exit-pass.jpg` | Compradora mostrando su comprobante digital para salir de la tienda |

The four still alt texts mirror `docs/EVALUATION_MAP.md`; the cover and GIF alts add the
composition and the loop, because they are not plain full-frame stills.

## Regenerate

Set the source path once; every command below uses it.

```sh
SRC=/Users/estebancardona/Developer/al-tiro/video-studio/videos/hackaton-comparativo/renders/hackaton-comparativo-v6-audio.mp4
OUT=docs/screenshots/video
```

### GIF (two-pass palette)

```sh
# Pass 1: build a palette from the exact 6 s slice.
ffmpeg -hide_banner -loglevel error -y -ss 23.0 -t 6.0 -i "$SRC" \
  -vf "fps=12,scale=960:540:flags=lanczos,palettegen=stats_mode=full:max_colors=256" \
  -frames:v 1 /tmp/al-tiro-assets/pal.png

# Pass 2: apply the palette, 72 frames, infinite loop, no audio.
ffmpeg -hide_banner -loglevel error -y -ss 23.0 -t 6.0 -i "$SRC" -i /tmp/al-tiro-assets/pal.png \
  -lavfi "fps=12,scale=960:540:flags=lanczos[x];[x][1:v]paletteuse=dither=sierra2_4a:diff_mode=rectangle" \
  -loop 0 "$OUT/comparison.gif"
```

Verify:

```sh
ffprobe -v error -count_frames -select_streams v:0 \
  -show_entries stream=width,height,nb_read_frames,r_frame_rate:format=duration,size \
  -of default=noprint_wrappers=1 "$OUT/comparison.gif"
# width=960 height=540 r_frame_rate=12/1 nb_read_frames=72 duration=6.000000 size=3001871
ls -l "$OUT/comparison.gif"   # 3001871 bytes
```

The GIF format stores frame delays in whole centiseconds, so the muxer writes 8 or 9 cs per frame
(48 frames at 8 cs + 24 frames at 9 cs). The loop is 72 frames spanning exactly 6.000 s, which is
12 fps on average; `ffprobe` may report `avg_frame_rate=25/2` for the same reason.

### Stills (JPEG quality 90)

```sh
ffmpeg -hide_banner -loglevel error -y -ss 36.5 -i "$SRC" -frames:v 1 \
  -vf "scale=1440:810:flags=lanczos" -q:v 2 "$OUT/still-problem.jpg"
ffmpeg -hide_banner -loglevel error -y -ss 14.5 -i "$SRC" -frames:v 1 \
  -vf "scale=1440:810:flags=lanczos" -q:v 2 "$OUT/still-scan.jpg"
ffmpeg -hide_banner -loglevel error -y -ss 26.5 -i "$SRC" -frames:v 1 \
  -vf "scale=1440:810:flags=lanczos" -q:v 2 "$OUT/still-pay-codi.jpg"
ffmpeg -hide_banner -loglevel error -y -ss 34.0 -i "$SRC" -frames:v 1 \
  -vf "scale=1440:810:flags=lanczos" -q:v 2 "$OUT/still-exit-pass.jpg"
```

To regenerate PNG instead, drop `-q:v 2` and write `.png`; expect roughly 600 KB per file.

### Cover (HTML + headless Chrome)

Chrome cannot start its own sandbox on this machine, so it runs through a wrapper:

```sh
printf '#!/bin/sh\nexec "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --no-sandbox "$@"\n' \
  > /tmp/al-tiro-assets/chrome-wrapper.sh && chmod +x /tmp/al-tiro-assets/chrome-wrapper.sh
```

The self-hosted fonts come from the PWA build. Run `npm run build` first, then use
`apps/pwa/dist/assets/bricolage-grotesque-latin-wght-normal-DLoelf7F.woff2` and
`apps/pwa/dist/assets/instrument-sans-latin-wght-normal-BbzFLZTg.woff2`.

1. Extract the 1280×720 base frame:

```sh
ffmpeg -hide_banner -loglevel error -y -ss 26.5 -i "$SRC" -frames:v 1 \
  -vf "scale=1280:720:flags=lanczos" /tmp/al-tiro-assets/cover-base.png
```

2. Save the HTML below as `/tmp/al-tiro-assets/cover.html` and load it in headless Chrome:

```sh
/tmp/al-tiro-assets/chrome-wrapper.sh --headless=new --no-first-run --hide-scrollbars \
  --force-device-scale-factor=1 --virtual-time-budget=4000 \
  --user-data-dir=/tmp/chrome-cover-profile --window-size=1280,720 \
  --screenshot="$OUT/cover-1280x720.png" file:///tmp/al-tiro-assets/cover.html
```

The band is 156 px tall on purpose: it starts below the phone's bottom edge (max y 553 in the
base frame) so the CoDi request stays fully visible, and it covers the animation's burned-in
lower-third caption. The mark is the Al Tiro scanner-check from
`apps/pwa/public/icons/favicon.svg`, recoloured with the on-band brand token.

### Cover HTML source

```html
<!doctype html>
<html lang="es-MX">
<head>
<meta charset="utf-8">
<title>Al Tiro cover 1280x720</title>
<style>
  @font-face {
    font-family: "Bricolage Grotesque";
    src: url("file:///Users/estebancardona/Developer/al-tiro/apps/pwa/dist/assets/bricolage-grotesque-latin-wght-normal-DLoelf7F.woff2") format("woff2");
    font-weight: 200 800;
    font-display: block;
  }
  @font-face {
    font-family: "Instrument Sans";
    src: url("file:///Users/estebancardona/Developer/al-tiro/apps/pwa/dist/assets/instrument-sans-latin-wght-normal-BbzFLZTg.woff2") format("woff2");
    font-weight: 400 700;
    font-display: block;
  }

  :root {
    --brand: #12784A;
    --band: #0F3D29;
    --band-brand: #4BC98A;
    --on-band: #EEF7F1;
    --on-band-muted: #A9CDB8;
  }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: 1280px; height: 720px; overflow: hidden; }
  body {
    position: relative;
    background: var(--band);
    font-family: "Instrument Sans", system-ui, sans-serif;
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
  }

  .scene { position: absolute; inset: 0; display: block; width: 1280px; height: 720px; }

  .band {
    position: absolute; left: 0; right: 0; bottom: 0;
    height: 156px;
    background: var(--band);
    display: flex; align-items: center; justify-content: space-between;
    padding: 0 48px 0 44px;
    overflow: hidden;
  }
  /* Faint barcode texture on the monte band (DESIGN.md, monte band). */
  .band::before {
    content: "";
    position: absolute; inset: 0;
    background: repeating-linear-gradient(90deg,
      rgba(238, 247, 241, 0.055) 0 2px, transparent 2px 9px,
      rgba(238, 247, 241, 0.035) 9px 11px, transparent 11px 21px,
      rgba(238, 247, 241, 0.055) 21px 24px, transparent 24px 37px,
      rgba(238, 247, 241, 0.03) 37px 38px, transparent 38px 52px);
    pointer-events: none;
  }
  .band > * { position: relative; }

  .lockup { display: flex; align-items: center; gap: 18px; }
  .mark { width: 60px; height: 60px; flex: none; display: block; }
  .names { display: flex; flex-direction: column; gap: 5px; }
  .wordmark {
    font-family: "Bricolage Grotesque", "Instrument Sans", sans-serif;
    font-weight: 760;
    font-size: 42px;
    line-height: 1;
    letter-spacing: -0.015em;
    color: var(--on-band);
    font-variation-settings: "opsz" 40;
  }
  .tagline {
    font-family: "Instrument Sans", system-ui, sans-serif;
    font-weight: 500;
    font-size: 19px;
    line-height: 1.2;
    color: var(--on-band-muted);
  }

  .claim {
    font-family: "Bricolage Grotesque", "Instrument Sans", sans-serif;
    font-weight: 620;
    font-size: 25px;
    line-height: 1.2;
    letter-spacing: -0.005em;
    text-align: right;
    color: var(--on-band);
    max-width: 440px;
    text-wrap: balance;
  }
  .claim .soft { color: var(--on-band-muted); font-weight: 560; }
</style>
</head>
<body>
  <img class="scene" src="file:///tmp/al-tiro-assets/cover-base.png" width="1280" height="720" alt="">

  <header class="band">
    <div class="lockup">
      <svg class="mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
        <rect width="32" height="32" rx="9" fill="#4BC98A"/>
        <g fill="none" stroke="#0F3D29" stroke-linecap="round" stroke-linejoin="round">
          <path d="M8 12V9.5A1.5 1.5 0 0 1 9.5 8H12M20 8h2.5A1.5 1.5 0 0 1 24 9.5V12M24 20v2.5a1.5 1.5 0 0 1-1.5 1.5H20M12 24H9.5A1.5 1.5 0 0 1 8 22.5V20" stroke-width="2.4"/>
          <path d="M11.5 16.4l3.1 3.1 6-6.6" stroke-width="2.7"/>
        </g>
      </svg>
      <div class="names">
        <span class="wordmark">Al Tiro</span>
        <span class="tagline">Escanea, paga y sal.</span>
      </div>
    </div>
    <p class="claim"><span class="soft">Misma compra.</span> Distinta espera.</p>
  </header>
</body>
</html>
```

## Checks

```sh
# Dimensions and format of every asset.
ffprobe -v error -show_entries stream=width,height -of csv=p=0 "$OUT/cover-1280x720.png"
ffprobe -v error -show_entries stream=width,height -of csv=p=0 "$OUT/comparison.gif"
for f in "$OUT"/still-*.jpg; do ffprobe -v error -show_entries stream=width,height -of csv=p=0 "$f"; done
# Sizes, all below budget.
ls -l "$OUT"
```

Measured results: cover 1280×720 / 466,235 bytes; GIF 960×540 / 72 frames / 6.000 s / 3,001,871
bytes / no audio; stills 1440×810 / 154,433 to 164,673 bytes.
