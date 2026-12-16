'use strict';

const crypto = require('crypto');

// EBML-ID eines WebM-"Cluster"-Elements. Jeder Cluster beginnt mit einem
// eigenen Zeitstempel und ist damit ein gültiger Einstiegspunkt in den Stream.
const CLUSTER_ID = Buffer.from([0x1f, 0x43, 0xb6, 0x75]);
const MAX_INIT_BYTES = 64 * 1024;
const MAX_CATCHUP_BYTES = 1024 * 1024;

/**
 * Hält für einen laufenden Live-Audio-Stream genau so viele Daten vor,
 * wie ein später beitretender Client zum Einstieg benötigt:
 *   1. das Initialisierungssegment (WebM-Header bis zum ersten Cluster)
 *   2. alle Bytes seit Beginn des aktuellen Clusters.
 * Der Speicherbedarf ist dadurch begrenzt (max. ~1 MB) und wächst nicht mit der Laufzeit.
 */
class AudioRelay {
  constructor() {
    this.reset();
  }

  reset() {
    this.streamId = null;
    this.ownerSocketId = null;
    this.init = null; // Buffer, sobald der erste Cluster gefunden wurde
    this.pending = Buffer.alloc(0); // Bytes vor dem ersten Cluster
    this.current = Buffer.alloc(0); // Bytes seit dem letzten Cluster-Beginn
    this.catchupValid = false;
  }

  get live() {
    return this.streamId !== null;
  }

  start(ownerSocketId) {
    this.reset();
    this.streamId = crypto.randomBytes(8).toString('hex');
    this.ownerSocketId = ownerSocketId;
    return this.streamId;
  }

  stop() {
    const wasLive = this.live;
    this.reset();
    return wasLive;
  }

  push(chunk) {
    if (!this.live) return;

    if (!this.init) {
      this.pending = Buffer.concat([this.pending, chunk]);
      const index = this.pending.indexOf(CLUSTER_ID);
      if (index === -1) {
        // Ohne Cluster nach 64 KB ist der Stream unbrauchbar für Späteinsteiger.
        if (this.pending.length > MAX_INIT_BYTES) this.pending = Buffer.alloc(0);
        return;
      }
      this.init = Buffer.from(this.pending.subarray(0, index));
      this.current = Buffer.from(this.pending.subarray(index));
      this.pending = Buffer.alloc(0);
      this.catchupValid = true;
      return;
    }

    // Suche ab 3 Bytes vor dem neuen Chunk, damit auch über Chunk-Grenzen
    // verteilte Cluster-IDs gefunden werden.
    const searchFrom = Math.max(0, this.current.length - (CLUSTER_ID.length - 1));
    const combined = Buffer.concat([this.current, chunk]);
    const index = combined.lastIndexOf(CLUSTER_ID);
    if (index >= searchFrom) {
      this.current = Buffer.from(combined.subarray(index));
      this.catchupValid = true;
    } else if (combined.length > MAX_CATCHUP_BYTES) {
      // Zu lange kein Cluster: Puffer verwerfen, bis der nächste Cluster beginnt.
      this.current = Buffer.alloc(0);
      this.catchupValid = false;
    } else {
      this.current = combined;
    }
  }

  // Daten für einen Client, der mitten im Stream einsteigt (oder null).
  catchup() {
    if (!this.live || !this.init || !this.catchupValid) return null;
    return Buffer.concat([this.init, this.current]);
  }
}

module.exports = { AudioRelay, CLUSTER_ID };
