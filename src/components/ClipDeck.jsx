import { memo, useEffect, useMemo, useRef, useState } from 'react'
import TimeField from './TimeField.jsx'
import Icon from './Icon.jsx'
import { formatShort, parseTime } from '../lib/time.js'
import { isBad, isReady, byStart, evenClips } from '../lib/clips.js'
import { useFrameGrabber } from '../lib/frames.js'

// The clip's opening frame. Asked for only while the card is on screen, and
// only once the in point has stopped moving, so dragging a grip or scrolling
// a 200-clip list does not queue up hundreds of seeks.
function ClipThumb({ grabber, time }) {
  const ref = useRef(null)
  const [src, setSrc] = useState('')
  const [seen, setSeen] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') return setSeen(true)
    const io = new IntersectionObserver(([entry]) => entry.isIntersecting && setSeen(true), { rootMargin: '120px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  useEffect(() => {
    if (!grabber || !seen || time == null) return
    let live = true
    const t = setTimeout(() => grabber.grab(time).then(url => live && setSrc(url)), 220)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [grabber, seen, time])

  return (
    <span ref={ref} className={`clip__thumb ${src ? 'is-ready' : ''}`} aria-hidden="true">
      {src && <img src={src} alt="" draggable={false} />}
    </span>
  )
}

function AutoSegmentPanel({ duration, hasClips, onApply, onClose }) {
  const [kind, setKind] = useState('every')
  const [every, setEvery] = useState(duration > 1200 ? '10:00' : duration > 300 ? '1:00' : '10')
  const [parts, setParts] = useState('4')
  const [replace, setReplace] = useState(true)
  const firstRef = useRef(null)
  useEffect(() => {
    firstRef.current?.focus()
    firstRef.current?.select()
  }, [])

  const step = parseTime(every)
  const n = Math.round(Number(parts))
  // The preview counts with the same function that makes the clips, so the
  // number on the button is the number you get (a tiny tail folds in).
  const count = useMemo(
    () => (kind === 'every' ? (step > 0 ? evenClips(duration, { every: step }).length : 0) : n >= 1 ? Math.min(500, n) : 0),
    [kind, step, n, duration]
  )
  const each = kind === 'every' ? Math.min(step || 0, duration) : count ? duration / count : 0
  const valid = duration > 0 && count >= 1

  const apply = () => {
    if (!valid) return
    onApply(kind === 'every' ? { every: step, replace: hasClips && replace } : { parts: count, replace: hasClips && replace })
    onClose()
  }
  const keys = e => {
    e.stopPropagation()
    if (e.key === 'Enter') apply()
    if (e.key === 'Escape') onClose()
  }

  return (
    <div className="deck__panel" role="group" aria-label="Split evenly">
      <div className="deck__panel-head">
        <span className="deck__panel-title">
          <Icon name="grid" size={13} /> Split evenly
        </span>
        <button type="button" className="micro micro--icon" onClick={onClose} aria-label="Close">
          <Icon name="close" size={11} />
        </button>
      </div>
      <div className="auto__row">
        <label className={`auto__opt ${kind === 'every' ? 'is-on' : ''}`}>
          <input type="radio" name="auto-kind" checked={kind === 'every'} onChange={() => setKind('every')} />
          Every
          <input
            ref={firstRef}
            type="text"
            className="field__input auto__input"
            value={every}
            inputMode="decimal"
            aria-label="Clip length"
            onFocus={() => setKind('every')}
            onChange={e => setEvery(e.target.value)}
            onKeyDown={keys}
          />
        </label>
        <label className={`auto__opt ${kind === 'parts' ? 'is-on' : ''}`}>
          <input type="radio" name="auto-kind" checked={kind === 'parts'} onChange={() => setKind('parts')} />
          Into
          <input
            type="number"
            min={1}
            max={500}
            className="field__input auto__input auto__input--n"
            value={parts}
            aria-label="Number of parts"
            onFocus={() => setKind('parts')}
            onChange={e => setParts(e.target.value)}
            onKeyDown={keys}
          />
          parts
        </label>
      </div>
      <p className="auto__preview">
        {valid ? (
          <>
            → <b>{count}</b> clip{count === 1 ? '' : 's'} of about <b>{formatShort(each)}</b>
            {kind === 'every' && duration % step > 0.5 && count > 1 ? ' (last one shorter)' : ''}
          </>
        ) : duration > 0 ? (
          'Enter a length like 30, 1:00 or 10:00'
        ) : (
          'Waiting for the video length…'
        )}
      </p>
      {hasClips && (
        <label className="auto__replace">
          <input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)} />
          Replace the current clips (you can undo)
        </label>
      )}
      <div className="deck__panel-foot">
        <button type="button" className="btn btn--primary btn--sm" onClick={apply} disabled={!valid}>
          Create {valid ? count : ''} clip{count === 1 ? '' : 's'}
        </button>
      </div>
    </div>
  )
}

const PASTE_EXAMPLE = '0:00 Intro\n4:12 First topic\n12:30 Q&A\n\n…or pairs:  1:00  2:30  name'

function PastePanel({ onImport, onClose }) {
  const [text, setText] = useState('')
  const ref = useRef(null)
  useEffect(() => ref.current?.focus(), [])
  const apply = async () => {
    if (await onImport(text)) onClose()
  }
  return (
    <div className="deck__panel" role="group" aria-label="Paste times">
      <div className="deck__panel-head">
        <span className="deck__panel-title">
          <Icon name="paste" size={13} /> Paste cuts or chapters
        </span>
        <button type="button" className="micro micro--icon" onClick={onClose} aria-label="Close">
          <Icon name="close" size={11} />
        </button>
      </div>
      <textarea
        ref={ref}
        className="field__input paste__area"
        rows={5}
        spellCheck={false}
        value={text}
        placeholder={PASTE_EXAMPLE}
        aria-label="Cut list or chapters"
        onChange={e => setText(e.target.value)}
        onKeyDown={e => {
          e.stopPropagation()
          if (e.key === 'Escape') onClose()
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) apply()
        }}
      />
      <div className="deck__panel-foot">
        <span className="paste__hint">Chapters run to the next one; the last runs to the end.</span>
        <button type="button" className="btn btn--primary btn--sm" onClick={apply} disabled={!text.trim()}>
          Add clips
        </button>
      </div>
    </div>
  )
}

function ClipDeck({
  clips,
  names,
  activeId,
  baseName,
  overlapIds,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onBaseName,
  onFocusClip,
  onPatch,
  onDelete,
  onAdd,
  onClear,
  onSort,
  onPreview,
  onSetFromHead,
  onImport,
  onExport,
  onCopyChapters,
  onMerge,
  onAutoSegment,
  duration,
  videoUrl
}) {
  const listRef = useRef(null)
  const importRef = useRef(null)
  const [panel, setPanel] = useState(null)
  const grabber = useFrameGrabber(videoUrl)
  const ready = clips.filter(isReady)
  const total = ready.reduce((sum, c) => sum + (c.end - c.start), 0)
  // The finished clip latest in time has nothing to merge into.
  const lastInTime = useMemo(() => {
    const sorted = clips.filter(isReady).sort(byStart)
    return sorted[sorted.length - 1]?.id
  }, [clips])
  const toggle = name => setPanel(p => (p === name ? null : name))
  const sorted = clips.every((c, i) => i === 0 || (c.start ?? Infinity) >= (clips[i - 1].start ?? Infinity))

  // Keep the selected card in view when it is chosen from the rail or by keys.
  useEffect(() => {
    if (!activeId) return
    const el = listRef.current?.querySelector(`[data-clip="${activeId}"]`)
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [activeId])

  return (
    <section className="deck" aria-label="Clip list">
      <div className="deck__head">
        <div className="deck__title">
          <h2 className="panel__title">Clips</h2>
          <span className="deck__count">
            {ready.length}/{clips.length} ready{total > 0 && <> · {formatShort(total)} total</>}
          </span>
        </div>
        <div className="deck__tools">
          <button type="button" className="tool" onClick={onUndo} disabled={!canUndo} title="Undo (Ctrl+Z)" aria-label="Undo">
            <Icon name="undo" />
          </button>
          <button type="button" className="tool" onClick={onRedo} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">
            <Icon name="redo" />
          </button>
          <button
            type="button"
            className="tool"
            onClick={onSort}
            disabled={sorted || clips.length < 2}
            title="Renumber clips in timeline order"
            aria-label="Sort clips by start time"
          >
            <Icon name="sort" />
          </button>
        </div>
      </div>

      <label className="field">
        <span className="field__label">Base name</span>
        <input
          type="text"
          className="field__input"
          value={baseName}
          placeholder="clip"
          spellCheck={false}
          onChange={e => onBaseName(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
            e.stopPropagation()
          }}
        />
        <span className="field__hint">
          Outputs are numbered from this: <code>{names[0] || `${baseName || 'clip'}01`}</code>
        </span>
      </label>

      <ol className="clips" ref={listRef}>
        {clips.map((clip, i) => {
          const ok = isReady(clip)
          const bad = isBad(clip)
          const overlap = overlapIds.has(clip.id)
          const no = String(i + 1).padStart(2, '0')
          return (
            <li
              key={clip.id}
              data-clip={clip.id}
              className={['clip', clip.id === activeId && 'is-active', bad && 'is-bad', !ok && !bad && 'is-open']
                .filter(Boolean)
                .join(' ')}
              onPointerDown={e => {
                // Typing into a field or pressing a button selects quietly;
                // pressing the card itself also brings its in point on screen.
                const interactive = e.target.closest('input, button')
                onFocusClip(clip.id, !interactive)
              }}
            >
              <div className="clip__lead">
                <ClipThumb grabber={grabber} time={clip.start} />
                <span className="clip__no" title={`Clip ${no}`}>
                  {no}
                </span>
                <span className={`clip__dur ${ok ? 'is-ready' : ''} ${bad ? 'is-bad' : ''}`}>
                  {ok ? formatShort(clip.end - clip.start) : bad ? 'end ≤ start' : 'open'}
                </span>
              </div>

              <div className="clip__body">
                <div className="clip__times">
                  <div className="clip__time">
                    <TimeField
                      value={clip.start}
                      tone="in"
                      label={`Clip ${i + 1} start`}
                      onCommit={v => onPatch(clip.id, { start: v })}
                    />
                    <button
                      type="button"
                      className="micro micro--in"
                      title="Set the in point to the playhead (Shift+I)"
                      onClick={() => onSetFromHead(clip.id, 'start')}
                    >
                      <Icon name="target" size={11} /> head
                    </button>
                  </div>

                  <span className="clip__arrow" aria-hidden="true">
                    →
                  </span>

                  <div className="clip__time">
                    <TimeField
                      value={clip.end}
                      tone="out"
                      label={`Clip ${i + 1} end`}
                      onCommit={v => onPatch(clip.id, { end: v })}
                    />
                    <button
                      type="button"
                      className="micro micro--out"
                      title="Set the out point to the playhead (Shift+O)"
                      onClick={() => onSetFromHead(clip.id, 'end')}
                    >
                      <Icon name="target" size={11} /> head
                    </button>
                  </div>
                </div>

                <div className="clip__meta">
                  <input
                    type="text"
                    className="clip__name"
                    value={clip.name || ''}
                    placeholder={names[i] || ''}
                    spellCheck={false}
                    aria-label={`Clip ${i + 1} file name`}
                    onChange={e => onPatch(clip.id, { name: e.target.value }, `name-${clip.id}`)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
                      e.stopPropagation()
                    }}
                  />
                  {overlap && (
                    <span className="clip__flag" title="This clip overlaps another one. That is allowed, but check it is intended.">
                      overlap
                    </span>
                  )}
                  <button
                    type="button"
                    className="micro"
                    disabled={!ok}
                    onClick={() => onPreview(clip)}
                    title="Play just this range (P)"
                  >
                    <Icon name="play" size={10} /> Preview
                  </button>
                  <button
                    type="button"
                    className="micro micro--icon"
                    disabled={!ok || clip.id === lastInTime}
                    onClick={() => onMerge(clip.id)}
                    title="Merge with the next clip in time (G)"
                    aria-label={`Merge clip ${i + 1} with the next clip`}
                  >
                    <Icon name="merge" size={12} />
                  </button>
                  <button
                    type="button"
                    className="micro micro--danger micro--icon"
                    onClick={() => onDelete(clip.id)}
                    title="Remove this clip (Delete)"
                    aria-label={`Remove clip ${i + 1}`}
                  >
                    <Icon name="trash" size={12} />
                  </button>
                </div>
              </div>
            </li>
          )
        })}
      </ol>

      {panel === 'auto' && (
        <AutoSegmentPanel duration={duration} hasClips={clips.length > 0} onApply={onAutoSegment} onClose={() => setPanel(null)} />
      )}
      {panel === 'paste' && <PastePanel onImport={onImport} onClose={() => setPanel(null)} />}

      {!clips.length && !panel && (
        <div className="deck__empty">
          <p>No clips yet.</p>
          <p>
            Scrub to where a clip starts and press <kbd>I</kbd>, then <kbd>O</kbd> where it ends — or press <kbd>S</kbd> at
            each cut point to chop the video into back-to-back clips.
          </p>
          <div className="deck__empty-cta">
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPanel('auto')} disabled={!duration}>
              <Icon name="grid" size={13} /> Split evenly…
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPanel('paste')}>
              <Icon name="paste" size={13} /> Paste chapters
            </button>
          </div>
        </div>
      )}

      <div className="deck__foot">
        <button type="button" className="btn btn--ghost" onClick={onAdd} title="New clip starting at the playhead (N)">
          + Add at playhead
        </button>
        <div className="deck__io">
          <input
            ref={importRef}
            type="file"
            accept=".txt,.csv,text/plain"
            hidden
            onChange={e => {
              const f = e.target.files?.[0]
              if (f) onImport(f)
              e.target.value = ''
            }}
          />
          <button
            type="button"
            className={`tool ${panel === 'auto' ? 'is-on' : ''}`}
            onClick={() => toggle('auto')}
            disabled={!duration}
            title="Split the whole video evenly"
            aria-label="Split evenly"
            aria-expanded={panel === 'auto'}
          >
            <Icon name="grid" />
          </button>
          <button
            type="button"
            className={`tool ${panel === 'paste' ? 'is-on' : ''}`}
            onClick={() => toggle('paste')}
            title="Paste a cut list or YouTube chapters"
            aria-label="Paste cuts or chapters"
            aria-expanded={panel === 'paste'}
          >
            <Icon name="paste" />
          </button>
          <button type="button" className="tool" onClick={() => importRef.current?.click()} title="Import a cut list (.txt)" aria-label="Import cut list">
            <Icon name="upload" />
          </button>
          <button type="button" className="tool" onClick={onExport} disabled={!ready.length} title="Export the cut list (.txt)" aria-label="Export cut list">
            <Icon name="download" />
          </button>
          <button
            type="button"
            className="tool"
            onClick={onCopyChapters}
            disabled={!ready.length}
            title="Copy as YouTube chapters (0:00 Title)"
            aria-label="Copy as YouTube chapters"
          >
            <Icon name="chapters" />
          </button>
          {clips.length > 0 && (
            <button type="button" className="btn btn--quiet" onClick={onClear} title="Remove every clip (undoable)">
              Clear all
            </button>
          )}
        </div>
      </div>
    </section>
  )
}

export default memo(ClipDeck)
