import { formatMark, formatShort, parseTime } from './time.js'

let seq = 0
export const newClip = patch => ({
  id: `c${Date.now().toString(36)}${(seq++).toString(36)}`,
  start: null,
  end: null,
  name: '',
  ...patch
})

export const isReady = c => c.start != null && c.end != null && c.end > c.start
export const isBad = c => c.start != null && c.end != null && c.end <= c.start
// A draft has an in point and is waiting for its out point.
export const isDraft = c => c.start != null && c.end == null

// The clip an O press should finish: the selected one if it is a draft,
// otherwise the most recent draft. Finished clips are never a target, so
// marking can never quietly rewrite a cut you already made.
export function findDraft(clips, activeId) {
  const active = clips.find(c => c.id === activeId)
  if (active && isDraft(active)) return active
  for (let i = clips.length - 1; i >= 0; i--) if (isDraft(clips[i])) return clips[i]
  return null
}

// Where a clip created by a bare O press should begin: the nearest out point
// before the playhead, so back-to-back cuts tile without gaps.
export function previousBoundary(clips, t) {
  let best = 0
  for (const c of clips) if (c.end != null && c.end <= t + 1e-6 && c.end > best) best = c.end
  return best
}

// Ids of finished clips whose ranges overlap another finished clip.
export function overlapping(clips) {
  const ready = clips.filter(isReady).sort((a, b) => a.start - b.start)
  const hit = new Set()
  let reach = null
  for (const c of ready) {
    if (reach && c.start < reach.end - 1e-6) {
      hit.add(c.id)
      hit.add(reach.id)
    }
    if (!reach || c.end > reach.end) reach = c
  }
  return hit
}

export const byStart = (a, b) => (a.start ?? Infinity) - (b.start ?? Infinity)

/* ---------- cut list text format ----------
   One clip per line: `start  end  [name]`. Times take any shape parseTime
   accepts. Separators can be spaces, tabs, commas, or a dash / arrow between
   the two times. Lines starting with # are comments. */

export function toCutList(clips) {
  const lines = ['# Splice cut list: start  end  [name]']
  for (const c of clips) {
    if (!isReady(c)) continue
    lines.push([formatMark(c.start), formatMark(c.end), c.name].filter(Boolean).join('  '))
  }
  return lines.join('\n') + '\n'
}

// Also reads YouTube-style chapter lists ("0:00 Intro", "12:30 - Q&A"): a line
// with one time and a title becomes a clip that runs to the next chapter, and
// the last one runs to `duration` (or stays open when it is not known yet).
export function fromCutList(text, duration = 0) {
  const clips = []
  const chapters = []
  for (const rawLine of String(text).split(/\r?\n/)) {
    // Only whole-line comments: "Q&A #2" is a chapter title, not a comment.
    const line = rawLine.replace(/^\s*#.*/, '').trim()
    if (!line) continue
    const tokens = line.split(/\s*(?:->|→|–|—|\s-\s|,|;|\t|\s)\s*/).filter(Boolean)
    if (!tokens.length) continue
    const start = parseTime(tokens[0].replace(/^\[|\]$/g, ''))
    if (start == null) continue
    let end = tokens.length > 1 ? parseTime(tokens[1]) : null
    // "5:00 2024 recap" is a chapter whose title starts with a number, not a
    // clip ending 33 minutes in — when the "end" lands past the video, say so.
    if (end != null && duration > 0 && end > duration + 1) end = null
    if (end != null) clips.push(newClip({ start, end, name: tokens.slice(2).join('_') }))
    else chapters.push({ start, name: tokens.slice(1).join('_') })
  }
  chapters.sort((a, b) => a.start - b.start)
  chapters.forEach((ch, i) => {
    const next = chapters[i + 1]?.start ?? (duration > ch.start ? duration : null)
    clips.push(newClip({ start: ch.start, end: next, name: ch.name }))
  })
  return clips
}

// YouTube chapter text for a video description. YouTube wants the first
// chapter at 0:00, so a leading gap gets its own "Start" line.
export function toChapters(clips) {
  const ready = clips.filter(isReady).sort(byStart)
  // One line per timestamp: overlapping clips that start on the same second
  // would give YouTube duplicate chapters. A named clip wins over an unnamed one.
  const byStamp = new Map()
  ready.forEach((c, i) => {
    const stamp = formatShort(i === 0 && c.start <= 0.5 ? 0 : c.start)
    const name = c.name?.trim()
    if (!byStamp.has(stamp) || (name && !byStamp.get(stamp).named)) {
      byStamp.set(stamp, { label: name || `Part ${byStamp.size + 1}`, named: Boolean(name) })
    }
  })
  const lines = []
  if (ready.length && ready[0].start > 0.5) lines.push('0:00 Start')
  for (const [stamp, { label }] of byStamp) lines.push(`${stamp} ${label.replace(/_/g, ' ')}`)
  return lines.join('\n') + '\n'
}

/* ---------- structural edits (pure) ---------- */

// The ready clip a split at `t` should cut: the preferred one if it spans t,
// otherwise the first that does. Splits within `margin` of an edge are refused.
export function splitTarget(clips, t, preferId, margin) {
  const spans = c => isReady(c) && t > c.start + margin && t < c.end - margin
  const preferred = clips.find(c => c.id === preferId)
  if (preferred && spans(preferred)) return preferred
  return clips.find(spans) || null
}

// Cuts `target` at t. The left half keeps the id and name; the right half is
// new and sits right after it in the list.
export function splitClip(clips, targetId, t) {
  const out = []
  let right = null
  for (const c of clips) {
    if (c.id !== targetId) {
      out.push(c)
      continue
    }
    right = newClip({ start: t, end: c.end })
    out.push({ ...c, end: t }, right)
  }
  return { clips: out, right }
}

// The ready clip that starts closest after `clip` ends (in time, not in list order).
export function nextInTime(clips, clip) {
  let best = null
  for (const c of clips) {
    if (c.id === clip.id || !isReady(c) || c.start < clip.start) continue
    if (c.start === clip.start && clips.indexOf(c) < clips.indexOf(clip)) continue
    if (!best || c.start < best.start) best = c
  }
  return best
}

// Sorted unique clip edges, for stepping the playhead from cut to cut.
export function boundaries(clips) {
  const set = new Set()
  for (const c of clips) {
    if (c.start != null) set.add(Math.round(c.start * 1000) / 1000)
    if (c.end != null) set.add(Math.round(c.end * 1000) / 1000)
  }
  return [...set].sort((a, b) => a - b)
}

// Back-to-back clips covering [0, duration]: either every `every` seconds or
// in `parts` equal pieces. A tail shorter than `minTail` folds into the last clip.
export function evenClips(duration, { every, parts }, minTail = 2) {
  if (!(duration > 0)) return []
  let edges = []
  if (parts) {
    const n = Math.max(1, Math.min(500, Math.round(parts)))
    for (let i = 0; i <= n; i++) edges.push((duration * i) / n)
  } else if (every > 0) {
    for (let t = 0; t < duration - 1e-6; t += every) edges.push(t)
    if (edges.length > 500) edges = edges.slice(0, 500)
    const tail = duration - edges[edges.length - 1]
    if (edges.length > 1 && tail < minTail) edges.pop()
    edges.push(duration)
  }
  const out = []
  for (let i = 0; i < edges.length - 1; i++) out.push(newClip({ start: round3(edges[i]), end: round3(edges[i + 1]) }))
  return out
}

// A restored or imported list checked against the real duration: marks past
// the end are clamped, clips that start past the end are dropped.
export function fitToDuration(clips, duration) {
  if (!(duration > 0) || !Number.isFinite(duration)) return { clips, changed: 0 }
  let changed = 0
  const out = []
  for (const c of clips) {
    if (c.start != null && c.start >= duration) {
      changed++
      continue
    }
    if (c.end != null && c.end > duration + 1e-3) {
      changed++
      out.push({ ...c, end: duration })
    } else out.push(c)
  }
  return { clips: changed ? out : clips, changed }
}

const round3 = x => Math.round(x * 1000) / 1000
