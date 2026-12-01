# Splice — Project Overview

> An in-depth look at what Splice is, how it works, how the code is organised,
> and where the UX/UI currently stands. Written as an onboarding / audit
> document; the user-facing README remains the short "how to use it" page.

---

## 1. What it is

**Splice is a client-only video splitter.** You open a local video, mark in/out
points while watching it, and cut the whole batch into numbered clips. ffmpeg is
compiled to WebAssembly and runs inside the browser tab, so:

- **Nothing is uploaded.** The video never leaves the machine.
- **There is no backend.** The build is plain static files deployed to GitHub
  Pages through a GitHub Actions workflow.
- It descends from `clipper.py`, a script that read `start end` pairs from a
  `cuts.txt` and shelled out to `ffmpeg -ss S -to E -i video -c copy out.mp4`.
  Splice runs the exact same command and *shows it* in the UI before running.

Target user: anyone who needs to chop a long recording (stream VOD, lecture,
podcast video, game capture, raw footage) into several clips quickly, without
installing an NLE or uploading to a web service.

---

## 2. Feature inventory

### Intake
| Feature | Notes |
|---|---|
| File picker + landing drop target | Animated `ElectricBorder` frame around the drop card |
| Drop anywhere on the page | Window-level `dragover`/`drop` listener; blocked while a slice runs |
| Accepted types | `video/*` plus extensions `mp4 mkv mov webm m4v avi ts mts m2ts` |
| Large-file warning | Above 1.2 GB a notice suggests the `.sh` fallback |
| Session restore | Cut list, base name, mode and container saved per `name::size` in `localStorage` (last 12 files) |

### Playback / navigation
| Feature | Notes |
|---|---|
| Custom transport | −10s, −1s, ◀frame, play/pause, frame▶, +1s, +10s |
| Measured frame rate | `requestVideoFrameCallback` samples 14 frame deltas, median → snapped to a common fps |
| Speed | 0.25× – 2× select |
| Volume | Slider + mute, keyboard ↑/↓/M |
| Time counter | `HH:MM:SS.mmm` / duration |

### Marking & editing
| Feature | Notes |
|---|---|
| `I` / `O` marking | `I` opens a draft clip; `O` closes it. `O` with nothing open creates a clip from the previous out point → tapping `O` tiles the video |
| Safe editing model | `I`/`O` never rewrite a finished clip; only grips, typed times, "head" buttons or `Shift+I/O` change it |
| Timeline rail | Clips as coloured segments, playhead, hover ghost line, film-perforation styling, ruler with adaptive tick steps |
| Trim by dragging | Grips on each edge, 4 px dead zone, grab offset, snapping to playhead/other clip edges/0/end (Alt disables), edges cannot cross |
| Zoom | Ctrl+wheel/pinch around cursor, `+`/`−`/`0`, buttons, minimap scrollbar when zoomed, auto-paging playhead |
| Hover frame preview | Second hidden `<video>` decoder draws to a canvas; seeks serialised so sweeping doesn't queue decodes |
| Clip list (ClipDeck) | Numbered cards, time fields, "head" buttons, per-clip name override, preview, delete, overlap flag, open/bad states |
| Time fields | Accept `94`, `1:34`, `01:02:33`, `7:13.5`; ↑/↓ nudge (Shift 10 s, Alt 0.1 s); Esc reverts |
| Undo / redo | `useUndoable` with 150-step stack and gesture coalescing (a drag or a typing burst = 1 step) |
| Sort | Renumber clips in timeline order |
| Import / export cut list | Plain text `start  end  [name]`, tolerant parser (spaces, tabs, commas, arrows, `#` comments) |
| Flash HUD | Brief "IN 0:05.00 · clip 03" overlay on the video for each mark |
| Toasts | One at a time, optional Undo action |

### Slicing / output
| Feature | Notes |
|---|---|
| Fast mode | `-c copy` stream copy, keyframe-accurate |
| Precise mode | `libx264 veryfast crf 20` + `aac 160k`, frame-accurate |
| Container | Source ext + mp4/mkv/webm/mov |
| Naming | `{base}01.ext`… with per-clip override, dedupe (`_2`), illegal chars sanitised; the list number is the file number even with drafts in between |
| Engine preload | ffmpeg core (~32 MB from unpkg) starts loading 1.2 s after the first ready clip exists |
| Source mounting | WORKERFS mount (lazy read from disk); falls back to copying into MEMFS |
| Progress | Per-clip progress folded into an overall bar; percentage in the tab title |
| Stop | Terminates the worker immediately, keeps finished clips |
| Results | Inline list + modal sheet on completion; watch each clip in place, save singly or as a stored (level 0) `.zip` |
| Command preview | Exact ffmpeg command for the first clip, copyable |
| `.sh` export | Same args as the in-browser run, for native ffmpeg |
| Leave guard | `beforeunload` warning during a run or with unsaved results |
| Error translation | OOM / network / non-zero exit mapped to actionable messages |

### Theming & accessibility
- Auto → Light → Dark cycle, live OS tracking, pre-paint inline script to avoid
  flashes, cross-tab sync via `storage` event.
- All colours are CSS custom properties; canvas components read back a
  `--scheme` token so CSS remains the single source of truth.
- Keyboard-first: full shortcut sheet (`?`), focus return on modal close,
  `aria-live` status line, `role="slider"` timeline, `role="radiogroup"` modes.
- WCAG AA contrast checked in both palettes (per README).

---

## 3. How it works (data flow)

```
                    ┌──────────────┐
  File (picker/drop)│   App.jsx    │  owns all state
 ──────────────────►│              │
                    │ file, videoUrl (object URL, ref-owned)
                    │ clips  ← useUndoable (past/present/future)
                    │ activeId, baseName, mode, ext
                    │ job {running, overall, stage, error, log}
                    │ results [{name, bytes, index, duration}]
                    └──┬───────┬────────┬────────────┬───────┘
                       │       │        │            │
              ┌────────▼─┐ ┌───▼─────┐ ┌▼────────┐ ┌─▼──────────┐
              │  Stage   │ │ClipDeck │ │RunPanel │ │Results(+Modal)
              │ video +  │ │ list,   │ │ mode,   │ │ watch/save/zip
              │ Timeline │ │ fields, │ │ run,    │ └────────────┘
              │ Rail +   │ │ import/ │ │ progress│
              │ transport│ │ export  │ │ .sh     │
              └──────────┘ └─────────┘ └────┬────┘
                                            │ run()
                                   ┌────────▼──────────┐
                                   │ lib/ffmpegRunner  │
                                   │ loadEngine()      │  ffmpeg.js (vendored, same-origin)
                                   │ prepareSource()   │  + core.js/wasm from unpkg → blob URLs
                                   │ sliceOne() × N    │  WORKERFS mount of the File
                                   └───────────────────┘
```

1. **Open** — `openFile` creates an object URL (owned by a ref so StrictMode
   effect re-runs cannot revoke it), resets job/results, and the restore effect
   pulls any saved session for `name::size`.
2. **Play** — while playing, a rAF loop syncs `currentTime`; a preview end point
   (`previewEndRef`) auto-pauses at a clip's out.
3. **Mark** — keyboard handler (single window listener reading a ref of the
   latest actions) calls `markIn`/`markOut`, which use `clipsRef` (synchronous
   mirror of the undo stack's present) so rapid key presses compound correctly.
4. **Edit** — rail drags call `adjustFromRail(id, edge, t, coalesceKey)`; the
   key makes the whole drag one undo step, `seal()` closes it on pointer-up.
5. **Persist** — every change to clips/baseName/mode/ext is written to
   `localStorage`.
6. **Slice** — `run()` loads the engine, mounts the source, loops over ready
   clips calling `sliceOne`, appends each result as it lands, then opens the
   results sheet. `cancel()` terminates the worker and bumps a generation
   counter so a half-loaded engine is discarded.

---

## 4. Tech stack

| Layer | Choice |
|---|---|
| UI | React 19 (function components, `memo`, `forwardRef`, `useSyncExternalStore`) |
| Build | Vite 6, `@vitejs/plugin-react`, `base: './'`, target `es2022` |
| Video engine | `@ffmpeg/ffmpeg` 0.12 loader (vendored to `public/ffmpeg/`), `@ffmpeg/core` 0.12.6 single-thread from unpkg |
| Zip | `fflate` (`zipSync`, store-only) |
| WebGL | `ogl` (for the `MoltenMetal` hero background) |
| Styling | One hand-written `styles.css` (~1.8k lines) with design tokens + component CSS for the React Bits pieces |
| Fonts | Syne (display), Space Grotesk (body), JetBrains Mono (numbers) via Google Fonts |
| Deploy | GitHub Actions → GitHub Pages |
| Language | Plain JavaScript/JSX — no TypeScript, no tests, no linter config |

Why single-threaded ffmpeg: the multi-thread core needs `SharedArrayBuffer`
→ COOP/COEP headers → not available on GitHub Pages.

Why ffmpeg.js is vendored: the loader spawns its worker relative to its own
URL and browsers refuse cross-origin workers; `classWorkerURL` doesn't help
because the library starts it as a module worker that then calls
`importScripts`.

---

## 5. Code organisation

```
repo/
├── index.html                 pre-paint theme script, fonts, favicon (inline SVG)
├── vite.config.js
├── scripts/vendor-ffmpeg.mjs  copies the ffmpeg loader into public/ (postinstall)
├── public/ffmpeg/             vendored loader + worker chunk (~7 KB)
├── .github/workflows/deploy.yml
└── src/
    ├── main.jsx               React root (StrictMode)
    ├── App.jsx        (819)   state owner: file, playback, clip editing, slicing, keyboard
    ├── styles.css    (1830)   tokens (dark + light), layout, every component's styles
    ├── components/
    │   ├── Hero.jsx           title (DepthText) over MoltenMetal field; shrinks when working
    │   ├── Dropzone.jsx       landing + compact picker; exports pickVideo()
    │   ├── Stage.jsx          video, flash HUD, TimelineRail, transport, mark buttons, status
    │   ├── TimelineRail.jsx   (436) segments, grips, snapping, zoom, ruler, minimap, +/-/0 keys
    │   ├── HoverThumb.jsx     second decoder → canvas frame preview
    │   ├── ClipDeck.jsx       clip cards, base name, undo/redo/sort, import/export
    │   ├── TimeField.jsx      tolerant time input with nudge keys
    │   ├── RunPanel.jsx       mode, container, command preview, run/stop, progress, log, .sh
    │   ├── Results.jsx        inline results + shared ResultList/ResultPlayer/helpers
    │   ├── ResultsModal.jsx   completion sheet (portal)
    │   ├── KeysSheet.jsx      shortcut reference (portal)
    │   ├── Toast.jsx, Icon.jsx, VolumeControl.jsx, ThemeToggle.jsx
    │   └── ElectricBorder / DepthText / MoltenMetal (+ .css)  — React Bits visual pieces
    └── lib/
        ├── clips.js           clip model, draft logic, overlap detection, cut-list text format
        ├── time.js            parseTime + formatters (clock, precise, mark, tick, short)
        ├── ffmpegRunner.js    engine load/abort, buildArgs, sliceOne, WORKERFS mount, .sh builder
        ├── history.js         useUndoable hook with coalescing
        ├── naming.js          sanitize + numbered output names with dedupe
        ├── storage.js         per-file session persistence (LRU 12)
        ├── download.js        blob/zip downloads
        ├── theme.js           theme store (external store + useSyncExternalStore)
        └── limits.js          large-file threshold
```

**Patterns worth knowing**
- *App is the single state owner*; children are mostly presentational and
  `memo`'d, receiving stable `useCallback` handlers.
- *Refs mirror state* where handlers must read the latest value synchronously
  (`clipsRef`, `activeRef`, `volumeRef`, `keyActions`).
- *Comments explain why*, often documenting a bug that a naive approach caused.
- *Pure helpers in `lib/`* (time, clips, naming) are easy to unit-test, though
  no tests exist yet.

---

## 6. UX status

**Strong**
- Keyboard-first NLE-like flow (I/O/J/K/L, frame step, zoom keys) with a
  discoverable `?` sheet and a contextual status line that tells you what the
  next key will do.
- Forgiving editing model: scrubbing never edits; finished clips are protected;
  everything is undoable, with Undo inside the toast for destructive actions.
- Honest technical transparency: shows the exact ffmpeg command, explains
  Fast vs Precise trade-offs, offers `.sh` fallback.
- Session restore and background engine preload remove two classic friction
  points.

**Gaps / friction observed**
- **No way to split a clip at the playhead** or to auto-generate clips (equal
  segments, every N seconds, scene changes) — tiling a long video still means
  pressing `O` dozens of times.
- **No clip thumbnails** in the list; clips are identified only by number and
  times.
- **Results list lacks per-clip thumbnails / copy-name / reveal**, and nothing
  lets you re-run just one clip.
- **No progress ETA**; Precise mode can run long with only a percentage.
- **Selecting a clip in the deck doesn't loop it**; preview plays once.
- **Mobile/touch**: layout stacks, but rail grips are small and the
  keyboard-centric flow has no touch alternative for frame stepping beyond the
  transport buttons.
- **No onboarding beyond the 3-step list**; first-time users may not notice
  `O`-tiling or snapping.
- **Rail keyboard access**: the rail is `role="slider"` and focusable but has no
  own arrow-key handling (global arrows do work).
- **Empty slice state** just says "Mark at least one clip…" without a CTA.

## 7. UI status

**Strong**
- Distinctive, coherent identity: dark "editing bench" with semantic colour
  (mint = in, magenta = out, violet = machine), animated electric borders,
  WebGL molten hero, 3-D depth title, film-perforated rail.
- Token-driven palette; light mode is a full redefinition, not an afterthought.
- Monospace numerics everywhere times are shown.

**Weaknesses**
- Heavy always-on animation (WebGL field + several canvas electric borders) —
  costs CPU/GPU on laptops while editing and ignores
  `prefers-reduced-motion`.
- At 800 px width the sidebar drops below the fold, so the clip list and Run
  button are off-screen while marking.
- The Run panel is tall (mode cards, container, command, exchange block),
  pushing the main action down.
- Hero still occupies a band in working mode.

---

## 8. Engineering notes / risks

- No automated tests, no lint/format config, no TypeScript.
- `App.jsx` is large (819 lines) and mixes playback, editing, slicing and
  keyboard concerns; candidates for extraction into hooks
  (`usePlayback`, `useClipEditor`, `useSlicer`, `useKeyboard`).
- Core and util are fetched from unpkg at runtime — a single-CDN dependency.
- Results are held in memory as `Uint8Array`s; many large precise clips can
  exhaust tab memory.
- `dist/` (with a 10 MB `__test.mp4`) is present locally but git-ignored.

---

## 9. Improvement round (December 2026)

Five Sonnet agents brainstormed from separate angles: editing workflow,
visual UI, onboarding/accessibility, export pipeline, and
performance/robustness. They proposed about 48 ideas. The ones below were chosen for value per effort and
because several agents converged on them. Each was implemented and checked
in the browser.

| # | Improvement | Where |
|---|---|---|
| 1 | **Split / merge / navigate**: `S` splits the clip under the playhead (on an empty list it splits the video), `G` merges with the next clip in time, `PgUp`/`PgDn` jump between cut points, `Alt+↑/↓` walk the clip list | `lib/clips.js` (`splitTarget`, `splitClip`, `nextInTime`, `boundaries`), `App.jsx`, Stage *Split* button, card merge button |
| 2 | **Loop preview**: `Shift+P` or the *Loop* button repeats the selected clip; trimming it while it loops moves the loop live; scrubbing away ends it | `App.jsx` (`loopRef`, `syncTime`, `seek`) |
| 3 | **Split evenly**: every N seconds or N equal parts, replace or append, one undo step; the preview count comes from the same function that makes the clips | `evenClips`, `AutoSegmentPanel` in `ClipDeck.jsx` |
| 4 | **Chapters in and out**: paste or import YouTube chapter lists (`0:00 Intro`), where each chapter runs to the next; copy clips out as chapter text (deduped, leading `0:00`) | `fromCutList(text, duration)`, `toChapters`, `PastePanel` |
| 5 | **Clip posters**: each card shows its opening frame, from a shared hidden-decoder grabber (newest request first, cached, IntersectionObserver-gated, debounced while dragging); duration badge sits under the poster | `lib/frames.js`, `ClipThumb` |
| 6 | **Layout**: sticky sidebar at ≥1081 px; compact Run panel (mode segmented control, inline container, command and `.sh` tucked into a disclosure), so Run stays above the fold at 1440×900; empty states have CTAs | `styles.css`, `RunPanel.jsx`, `ClipDeck.jsx` |
| 7 | **Run feedback & resilience**: progress weighted by clip length, "Clip n of N", ETA; one failing clip no longer aborts the batch (OOM restarts the engine and continues); a failed CDN script tag is removed so a retry really retries | `App.jsx` `run()`, `ffmpegRunner.js` |
| 8 | **Robustness & a11y**: unplayable codec shows an explanation instead of a dead player; `Infinity` durations resolved; restored or imported clips clamped to the real duration (with Undo); a focused button keeps Space/Enter/Delete; `sampleArgs` memoised so RunPanel stops re-rendering every frame; ElectricBorder and MoltenMetal pause offscreen or in hidden tabs and respect `prefers-reduced-motion` | `App.jsx`, `Stage.jsx`, `ElectricBorder.jsx`, `MoltenMetal.jsx` |

**Deferred** (good ideas, larger scope): filmstrip/waveform on the rail,
output presets (audio-only, GIF, scale), streaming zip / save-to-folder,
re-cut only changed clips, keyframe visualisation, touch pinch-zoom, a
generated sample video, Vitest suite, and splitting `App.jsx` into hooks.

---

## 10. Running it

```bash
cd repo
npm install      # also vendors the ffmpeg loader into public/ffmpeg
npm run dev      # http://localhost:5173 (launch.json uses 5178)
npm run build    # static output in dist/
```
