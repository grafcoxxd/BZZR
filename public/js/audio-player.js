// Empfänger für das Live-Audio des Moderators (WebM/Opus über Socket.io + Media Source Extensions).

const MIME = 'audio/webm; codecs=opus';
const MAX_QUEUE_BYTES = 4 * 1024 * 1024;
const KEEP_BEHIND_SECONDS = 10;   // so viel bereits gespieltes Audio bleibt im Puffer
const MAX_LATENCY_SECONDS = 1.5;  // ab dieser Verzögerung wird zur Live-Kante gesprungen
const LIVE_EDGE_OFFSET = 0.3;

function mediaSourceClass() {
  if (window.ManagedMediaSource && window.ManagedMediaSource.isTypeSupported(MIME)) return window.ManagedMediaSource;
  if (window.MediaSource && window.MediaSource.isTypeSupported(MIME)) return window.MediaSource;
  return null;
}

export const liveAudioSupported = () => mediaSourceClass() !== null;

/**
 * status-Werte: 'idle' | 'live' | 'blocked' (Klick nötig) | 'unsupported' | 'error'
 */
export class LiveAudioPlayer {
  constructor(audioElement, onStatus = () => {}) {
    this.audio = audioElement;
    this.onStatus = onStatus;
    this.streamId = null;
    this.mediaSource = null;
    this.sourceBuffer = null;
    this.objectUrl = null;
    this.queue = [];
    this.queueBytes = 0;
    this.status = 'idle';
    this.audio.disableRemotePlayback = true;
  }

  setStatus(status) {
    if (this.status === status) return;
    this.status = status;
    this.onStatus(status);
  }

  start(streamId) {
    this.teardown();
    this.streamId = streamId;
    const MediaSourceClass = mediaSourceClass();
    if (!MediaSourceClass) {
      this.setStatus('unsupported');
      return;
    }

    const mediaSource = new MediaSourceClass();
    this.mediaSource = mediaSource;
    mediaSource.addEventListener('sourceopen', () => {
      if (this.mediaSource !== mediaSource) return;
      try {
        this.sourceBuffer = mediaSource.addSourceBuffer(MIME);
        this.sourceBuffer.addEventListener('updateend', () => this.afterUpdate());
        this.sourceBuffer.addEventListener('error', () => this.fail());
        this.pump();
      } catch {
        this.fail();
      }
    }, { once: true });

    this.objectUrl = URL.createObjectURL(mediaSource);
    this.audio.src = this.objectUrl;
    this.tryPlay();
  }

  push(streamId, data) {
    if (streamId !== this.streamId || !this.mediaSource) return;
    const chunk = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer || data);
    this.queue.push(chunk);
    this.queueBytes += chunk.byteLength;
    if (this.queueBytes > MAX_QUEUE_BYTES) {
      // Der Puffer kommt nicht hinterher (z. B. Tab im Hintergrund): neu aufsetzen statt Speicher zu fluten.
      this.fail();
      return;
    }
    this.pump();
  }

  pump() {
    const buffer = this.sourceBuffer;
    if (!buffer || buffer.updating || !this.queue.length || this.mediaSource.readyState !== 'open') return;
    const chunk = this.queue.shift();
    this.queueBytes -= chunk.byteLength;
    try {
      buffer.appendBuffer(chunk);
    } catch (error) {
      if (error.name === 'QuotaExceededError') {
        this.queue.unshift(chunk);
        this.queueBytes += chunk.byteLength;
        this.trim(true);
      } else {
        this.fail();
      }
    }
  }

  afterUpdate() {
    const buffer = this.sourceBuffer;
    if (!buffer || !this.mediaSource || this.mediaSource.readyState !== 'open') return;
    const ranges = buffer.buffered;
    if (ranges.length) {
      const start = ranges.start(ranges.length - 1);
      const end = ranges.end(ranges.length - 1);
      const time = this.audio.currentTime;
      // Späteinsteiger und aufgelaufene Verzögerung: zur Live-Kante springen.
      if (time < start || end - time > MAX_LATENCY_SECONDS) {
        this.audio.currentTime = Math.max(start, end - LIVE_EDGE_OFFSET);
      }
      if (this.status !== 'blocked' && this.status !== 'unsupported') this.setStatus(this.audio.paused ? 'blocked' : 'live');
    }
    if (!this.trim(false)) this.pump();
  }

  // Entfernt bereits gespieltes Audio, damit der Puffer nicht unbegrenzt wächst.
  trim(force) {
    const buffer = this.sourceBuffer;
    if (!buffer || buffer.updating || !buffer.buffered.length) return false;
    const start = buffer.buffered.start(0);
    const removeUntil = this.audio.currentTime - (force ? 1 : KEEP_BEHIND_SECONDS);
    if (removeUntil - start < (force ? 0.5 : 5)) return false;
    try {
      buffer.remove(start, removeUntil);
      return true;
    } catch {
      return false;
    }
  }

  tryPlay() {
    const result = this.audio.play();
    if (result && result.then) {
      result.then(() => this.setStatus('live')).catch(() => {
        if (this.mediaSource) this.setStatus('blocked');
      });
    }
  }

  // Muss aus einer Nutzerinteraktion heraus aufgerufen werden (Autoplay-Regeln).
  unlock() {
    if (this.mediaSource) this.tryPlay();
  }

  fail() {
    const streamId = this.streamId;
    this.teardown();
    this.streamId = streamId;
    this.setStatus('error');
  }

  stop() {
    this.teardown();
    this.setStatus('idle');
  }

  teardown() {
    this.queue = [];
    this.queueBytes = 0;
    if (this.mediaSource && this.mediaSource.readyState === 'open') {
      try {
        if (this.sourceBuffer && !this.sourceBuffer.updating) this.mediaSource.endOfStream();
      } catch { /* bereits geschlossen */ }
    }
    this.sourceBuffer = null;
    this.mediaSource = null;
    this.streamId = null;
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
    this.audio.removeAttribute('src');
    try { this.audio.load(); } catch { /* ignorieren */ }
  }
}
