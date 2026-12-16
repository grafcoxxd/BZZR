// Ein Sound, der ohne hörbare Verzögerung startet: fertig entpackt im Speicher
// und über Web Audio abgespielt. Ein <audio>-Element läuft dafür zu träge an.

const SILENCE = 0.005; // leiser gilt als Stille am Dateianfang (MP3 hat dort immer etwas)

function soundStart(buffer) {
  const samples = buffer.getChannelData(0);
  const first = samples.findIndex((value) => Math.abs(value) > SILENCE);
  return Math.max(0, first / buffer.sampleRate - 0.002);
}

export class InstantSound {
  constructor(url) {
    this.context = null;
    this.buffer = null;
    this.source = null;
    this.offset = 0;
    this.load(url).catch(() => {}); // ohne Sound funktioniert alles andere trotzdem
  }

  async load(url) {
    // no-cache: beim Server nachfragen, ob die Datei neu ist (sonst käme evtl. eine alte aus dem Zwischenspeicher)
    const response = await fetch(url, { cache: 'no-cache' });
    if (!response.ok) return;
    // Der Offline-Kontext darf schon vor dem ersten Klick entpacken
    const buffer = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(await response.arrayBuffer());
    this.offset = soundStart(buffer);
    this.buffer = buffer;
  }

  /** Bei Tastendruck oder Mausklick aufrufen: weckt die Tonausgabe, bevor sie gebraucht wird. */
  prepare() {
    if (!window.AudioContext) return;
    if (!this.context) this.context = new AudioContext({ latencyHint: 'interactive' });
    if (this.context.state !== 'running') this.context.resume().catch(() => {});
  }

  play(volume) {
    this.prepare();
    if (!this.context || !this.buffer) return;
    this.stop();
    const gain = this.context.createGain();
    gain.gain.value = volume;
    gain.connect(this.context.destination);
    const source = this.context.createBufferSource();
    source.buffer = this.buffer;
    source.connect(gain);
    source.onended = () => {
      gain.disconnect();
      if (this.source !== source) return;
      this.source = null;
      this.context.suspend().catch(() => {});
    };
    source.start(0, this.offset);
    this.source = source;
  }

  stop() {
    const source = this.source;
    this.source = null;
    if (source) source.stop();
  }
}
