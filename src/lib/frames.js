import { useEffect, useState } from 'react'

const W = 112
const SEEK_TIMEOUT = 4000

// Still frames from a video, for clip posters. One hidden decoder per file,
// one seek at a time, newest request first: when a grip is dragged or a list
// scrolls, the frame you are looking at now matters more than one asked for
// a moment ago. Results are cached per tenth of a second.
export function createFrameGrabber(url) {
  const video = document.createElement('video')
  video.muted = true
  video.preload = 'auto'
  video.playsInline = true
  video.src = url

  const canvas = document.createElement('canvas')
  const cache = new Map()
  const waiting = new Map() // key -> { t, resolvers[] }
  let stack = []
  let busy = false
  let disposed = false

  const ready = new Promise((resolve, reject) => {
    video.addEventListener('loadeddata', resolve, { once: true })
    video.addEventListener('error', () => reject(new Error('decode')), { once: true })
  })
  ready.catch(() => {})

  const seekTo = t =>
    new Promise(resolve => {
      const done = () => {
        clearTimeout(timer)
        video.removeEventListener('seeked', done)
        resolve()
      }
      const timer = setTimeout(done, SEEK_TIMEOUT)
      video.addEventListener('seeked', done)
      video.currentTime = t
    })

  async function pump() {
    if (busy || disposed) return
    busy = true
    try {
      await ready
      while (stack.length && !disposed) {
        const key = stack.pop()
        const job = waiting.get(key)
        if (!job) continue
        waiting.delete(key)
        // Nudge off exact zero: seeking to where the element already is may
        // not fire `seeked` in every browser.
        await seekTo(Math.min(Math.max(0.001, job.t), Math.max(0.001, (video.duration || job.t) - 0.05)))
        if (disposed) break
        let url = ''
        if (video.videoWidth) {
          const ratio = video.videoWidth / video.videoHeight
          canvas.width = W
          canvas.height = Math.round(W / Math.min(3, Math.max(0.4, ratio)))
          canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height)
          try {
            url = canvas.toDataURL('image/jpeg', 0.72)
          } catch {
            url = ''
          }
        }
        cache.set(key, url)
        job.resolvers.forEach(r => r(url))
      }
    } catch {
      for (const job of waiting.values()) job.resolvers.forEach(r => r(''))
      waiting.clear()
      stack = []
    } finally {
      busy = false
    }
  }

  return {
    grab(t) {
      const key = Math.round(t * 10)
      if (cache.has(key)) return Promise.resolve(cache.get(key))
      return new Promise(resolve => {
        const job = waiting.get(key)
        if (job) job.resolvers.push(resolve)
        else waiting.set(key, { t, resolvers: [resolve] })
        stack = stack.filter(k => k !== key)
        stack.push(key)
        pump()
      })
    },
    dispose() {
      disposed = true
      waiting.clear()
      stack = []
      video.removeAttribute('src')
      video.load()
    }
  }
}

export function useFrameGrabber(url) {
  const [grabber, setGrabber] = useState(null)
  useEffect(() => {
    if (!url) {
      setGrabber(null)
      return
    }
    const g = createFrameGrabber(url)
    setGrabber(g)
    return () => g.dispose()
  }, [url])
  return grabber
}
