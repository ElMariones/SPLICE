import { memo, useState } from 'react'
import ElectricBorder from './ElectricBorder.jsx'
import Icon from './Icon.jsx'
import { commandLine } from '../lib/ffmpegRunner.js'
import { useTheme } from '../lib/theme.js'

const ARM = { dark: '#4CE0B3', light: '#0E9F77' }
const ENGINE_LABEL = {
  idle: 'Encoder loads on first run',
  loading: 'Encoder downloading…',
  ready: 'Encoder ready',
  error: 'Encoder will retry on run'
}

const MODES = [
  {
    id: 'fast',
    name: 'Fast',
    tag: 'stream copy',
    desc: 'Copies the stream: seconds per clip, but cuts land on the nearest keyframe.'
  },
  {
    id: 'precise',
    name: 'Precise',
    tag: 're-encode',
    desc: 'Re-encodes to hit the exact frame. Much slower, and quality drops slightly.'
  }
]

// Time left, from how fast the run has gone so far. Held back until there is
// enough of a sample to mean something; early estimates swing wildly.
function eta(job) {
  if (!job.startedAt || job.overall < 0.03) return 'Estimating time left…'
  const elapsed = (performance.now() - job.startedAt) / 1000
  if (elapsed < 1.5) return 'Estimating time left…'
  const left = (elapsed / job.overall) * (1 - job.overall)
  if (left < 5) return 'Almost done'
  const m = Math.floor(left / 60)
  const s = Math.round(left % 60)
  return `About ${m ? `${m} min ${String(s).padStart(2, '0')} s` : `${s} s`} left`
}

function RunPanel({
  readyCount,
  mode,
  onMode,
  ext,
  onExt,
  extChoices,
  job,
  engine,
  onRun,
  onCancel,
  sampleArgs,
  fileName,
  onScript
}) {
  const { theme } = useTheme()
  const [copied, setCopied] = useState(false)
  const ready = readyCount > 0
  const armed = ready && !job.running

  const runButton = (
    <button type="button" className="btn btn--run" disabled={!armed} onClick={onRun} title="Run slice (Ctrl+Enter)">
      {job.running ? (
        'Slicing…'
      ) : readyCount ? (
        <>
          Run slice <span className="btn__count">{readyCount}</span> clip{readyCount === 1 ? '' : 's'}
        </>
      ) : (
        'Run slice'
      )}
    </button>
  )

  const command = sampleArgs ? commandLine(sampleArgs, fileName) : ''

  return (
    <section className="run" aria-label="Slice">
      <div className="run__head">
        <h2 className="panel__title">Slice</h2>
        <span className={`chip chip--${engine}`} title="ffmpeg runs inside this tab">
          <span className="chip__dot" />
          {ENGINE_LABEL[engine]}
        </span>
      </div>

      <div className="run__opts">
        <div className="run__modes" role="radiogroup" aria-label="Cut mode">
          {MODES.map(m => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={mode === m.id}
              className={`mode ${mode === m.id ? 'is-on' : ''}`}
              onClick={() => onMode(m.id)}
              disabled={job.running}
              title={m.desc}
            >
              <span className="mode__name">{m.name}</span>
              <span className="mode__tag">{m.tag}</span>
            </button>
          ))}
        </div>

        <label className="run__ext" title="Container">
          <span className="sr-only">Container</span>
          <select className="field__input" value={ext} onChange={e => onExt(e.target.value)} disabled={job.running}>
            {extChoices.map(c => (
              <option key={c} value={c}>
                .{c}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="mode__desc">{MODES.find(m => m.id === mode)?.desc}</p>

      {armed ? (
        <ElectricBorder color={ARM[theme]} speed={1.15} chaos={0.14} thickness={2} borderRadius={14} className="run__arm">
          {runButton}
        </ElectricBorder>
      ) : (
        <div className="run__arm run__arm--idle">{runButton}</div>
      )}

      {job.running && (
        <div className="progress" aria-live="polite">
          <div className="progress__head">
            <span className="progress__stage">{job.stage}</span>
            <span className="progress__pct">{Math.round(job.overall * 100)}%</span>
          </div>
          <div className="progress__bar">
            <div className="progress__fill" style={{ width: `${job.overall * 100}%` }} />
          </div>
          <div className="progress__meta">
            {job.clipNo > 0 && (
              <span>
                Clip {job.clipNo} of {job.clipTotal}
              </span>
            )}
            <span className="progress__eta">{eta(job)}</span>
          </div>
          <button type="button" className="btn btn--quiet" onClick={onCancel}>
            Stop — keep finished clips
          </button>
        </div>
      )}

      {!job.running && job.stage === 'Stopped' && <p className="notice">Stopped. Any clips finished before that are kept below.</p>}
      {job.error && <p className="notice notice--error">{job.error}</p>}
      {!ready && !job.running && (
        <p className="notice">
          Mark a clip with <kbd>I</kbd> and <kbd>O</kbd>, press <kbd>S</kbd> to split, or use <b>Split evenly</b> in the clip
          list.
        </p>
      )}

      {job.log.length > 0 && (
        <details className="log">
          <summary>ffmpeg output</summary>
          <pre>{job.log.slice(-80).join('\n')}</pre>
        </details>
      )}

      <details className="run__adv">
        <summary>Command &amp; terminal export</summary>
      {command && (
        <div className="run__cmd">
          <div className="run__cmd-top">
            <span className="run__cmd-label">Runs, per clip</span>
            <button
              type="button"
              className="micro"
              onClick={() => {
                navigator.clipboard?.writeText(command).then(() => {
                  setCopied(true)
                  setTimeout(() => setCopied(false), 1400)
                })
              }}
              title="Copy this command"
            >
              <Icon name={copied ? 'check' : 'copy'} size={11} /> {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <code>{command}</code>
        </div>
      )}

      <div className="run__exchange">
        <p className="run__exchange-title">Prefer your terminal?</p>
        <div className="run__exchange-row">
          <button type="button" className="btn btn--ghost" onClick={onScript} disabled={!ready}>
            <Icon name="download" size={13} /> Download .sh script
          </button>
        </div>
        <p className="run__exchange-note">
          Same commands, run by a native ffmpeg. Handy for very large files or long precise encodes.
        </p>
      </div>
      </details>
    </section>
  )
}

export default memo(RunPanel)
