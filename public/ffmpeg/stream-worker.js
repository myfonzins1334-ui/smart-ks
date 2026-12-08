"use strict";

/**
 * Smart KS Universal Media Decoder Worker (@ffmpeg/core WebAssembly)
 * Handles live MPEG-TS (including Open-GOP High Profile PAFF, HEVC, MPEG-2, AC3, E-AC3, MP2),
 * HLS (.m3u8 TS segments), and seekable HTTP Range VOD (.avi, .mkv, .flv, .mp4).
 */

importScripts("/ffmpeg/ffmpeg-core.js");

const STATE = {
  core: null,
  aborted: false,
  paused: false,
  flowPaused: false,
  seekTarget: null,
  mode: "live-ts",
};

const CODEC_VIDEO_TYPES = new Set([0x01, 0x02, 0x10, 0x1b, 0x24, 0xea]);
const CODEC_AUDIO_TYPES = new Set([0x03, 0x04, 0x06, 0x0f, 0x11, 0x81, 0x82, 0x85, 0x86, 0x87]);

function parsePts90k(buf, off) {
  const fl = buf[off + 7];
  if (!(fl & 0x80)) return null;
  const q = off + 9;
  const hi = (buf[q] & 0x0e) * 536870912; // 2^29
  const lo =
    ((buf[q + 1] << 22) >>> 0) +
    ((buf[q + 2] & 0xfe) << 14) +
    (buf[q + 3] << 7) +
    (buf[q + 4] >> 1);
  return (hi + lo) / 90000;
}

function isRandomAccessVideoPkt(pkt, off, pusi, videoSt) {
  if (!pusi) return false;
  const afc = (pkt[3] >> 4) & 3;
  if (afc === 3 && pkt[4] > 0 && (pkt[5] & 0x40)) {
    // Adaptation field random_access_indicator
    return true;
  }
  const pesHeaderLen = 9 + (pkt[off + 8] || 0);
  const start = off + pesHeaderLen;
  for (let i = start; i + 4 < 188; i++) {
    if (pkt[i] === 0 && pkt[i + 1] === 0 && pkt[i + 2] === 1) {
      const code = pkt[i + 3];
      if (videoSt === 0x1b || !videoSt) {
        const nal = code & 0x1f;
        if (nal === 7 || nal === 5) return true; // SPS or IDR
      } else if (videoSt === 0x24) {
        const nal = (code >> 1) & 0x3f;
        if (nal === 32 || nal === 33 || nal === 19 || nal === 20 || nal === 21) return true;
      } else if (videoSt === 0x01 || videoSt === 0x02) {
        if (code === 0xb3 || code === 0xb8) return true; // MPEG-2 seq / GOP header
      }
    }
  }
  return false;
}

class StreamPipeRouter {
  constructor(core) {
    this.core = core;
    this.width = 0;
    this.height = 0;
    this.fps = 25;
    this.interlaced = false;
    this.videoCodec = "";
    this.audioCodec = "";
    this.durationSec = 0;
    this.vChunk = new Uint8Array(0);
    this.vFill = 0;
    this.frameSize = 0;
    this.aBuf = new Uint8Array(0);
    this.aFill = 0;
    this.frameEmittedInBatch = 0;
    this.batchBaseVidPts = 0;
    this.logLines = [];
    this.devInitialized = false;
  }

  initDevices() {
    if (this.devInitialized) return;
    this.devInitialized = true;
    const core = this.core;
    const devV = core.FS.makedev(64, 0);
    const devA = core.FS.makedev(64, 1);

    core.FS.registerDevice(devV, {
      open: () => {},
      close: () => { this.flushTrailing(); },
      write: (_stream, buffer, offset, length) => {
        this.onVideoBytes(buffer.subarray(offset, offset + length));
        return length;
      },
    });
    core.FS.registerDevice(devA, {
      open: () => {},
      close: () => { this.flushAudio(); },
      write: (_stream, buffer, offset, length) => {
        this.onAudioBytes(buffer.subarray(offset, offset + length));
        return length;
      },
    });
    try { core.FS.unlink("/dev/vpipe"); } catch {}
    try { core.FS.unlink("/dev/apipe"); } catch {}
    core.FS.mkdev("/dev/vpipe", devV);
    core.FS.mkdev("/dev/apipe", devA);

    core.setLogger(({ message }) => {
      if (!message) return;
      this.logLines.push(message);
      if (this.logLines.length > 120) this.logLines.shift();

      const durM = message.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
      if (durM) {
        this.durationSec = parseInt(durM[1], 10) * 3600 + parseInt(durM[2], 10) * 60 + parseFloat(durM[3]);
      }

      if (message.includes("Video:")) {
        const dimM = message.match(/,\s*(\d{3,4})x(\d{3,4})[\s,[]/);
        if (dimM) {
          const w = parseInt(dimM[1], 10);
          const h = parseInt(dimM[2], 10);
          if (w > 0 && h > 0 && (w !== this.width || h !== this.height)) {
            this.width = w;
            this.height = h;
            this.frameSize = Math.floor(w * h * 1.5);
            this.vChunk = new Uint8Array(this.frameSize);
            this.vFill = 0;
          }
        }
        const fpsM = message.match(/,\s*([\d.]+)\s*fps/);
        if (fpsM) {
          const parsedFps = parseFloat(fpsM[1]);
          if (parsedFps >= 10 && parsedFps <= 120) this.fps = parsedFps;
        }
        if (/top first|bottom first|top coded|bottom coded/i.test(message)) {
          this.interlaced = true;
        } else if (/Output #0/.test(message) || message.includes("yuv420p(tv") || message.includes("yuv420p(progressive")) {
          if (!/top|bottom/i.test(message) && message.includes("rawvideo")) {
            // Keep interlaced true if input was interlaced
          }
        }
        const vcM = message.match(/Video:\s*([^,\s(]+)/);
        if (vcM && vcM[1] !== "rawvideo") this.videoCodec = vcM[1];
      }

      if (message.includes("Audio:")) {
        const acM = message.match(/Audio:\s*([^,\s(]+)/);
        if (acM && acM[1] !== "pcm_f32le") this.audioCodec = acM[1];
      }
    });
  }

  resetBatch(basePtsSec) {
    this.vFill = 0;
    this.aFill = 0;
    this.frameEmittedInBatch = 0;
    this.batchBaseVidPts = basePtsSec;
  }

  emitFrame(yuvUint8) {
    const ptsSec = this.batchBaseVidPts + this.frameEmittedInBatch / (this.fps || 25);
    this.frameEmittedInBatch++;
    const copy = new Uint8Array(yuvUint8);
    self.postMessage(
      {
        type: "video",
        ptsSec,
        width: this.width,
        height: this.height,
        fps: this.fps,
        interlaced: this.interlaced,
        videoCodec: this.videoCodec,
        audioCodec: this.audioCodec,
        durationSec: this.durationSec,
        yuv: copy.buffer,
      },
      [copy.buffer]
    );
  }

  onVideoBytes(chunk) {
    if (!this.frameSize) return;
    let pos = 0;
    while (pos < chunk.length) {
      const need = this.frameSize - this.vFill;
      const take = Math.min(need, chunk.length - pos);
      this.vChunk.set(chunk.subarray(pos, pos + take), this.vFill);
      this.vFill += take;
      pos += take;
      if (this.vFill === this.frameSize) {
        this.emitFrame(this.vChunk);
        this.vFill = 0;
      }
    }
  }

  flushTrailing() {
    this.vFill = 0;
  }

  onAudioBytes(chunk) {
    const TARGET = 16384; // ~2048 stereo f32 samples (~42.6ms)
    const combined = new Uint8Array(this.aFill + chunk.length);
    if (this.aFill > 0) combined.set(this.aBuf.subarray(0, this.aFill), 0);
    combined.set(chunk, this.aFill);

    let off = 0;
    while (combined.length - off >= TARGET) {
      const slice = new Uint8Array(combined.subarray(off, off + TARGET));
      self.postMessage({ type: "audio", pcm: slice.buffer, sampleRate: 48000, channels: 2 }, [slice.buffer]);
      off += TARGET;
    }
    const rem = combined.length - off;
    if (rem > 0) {
      this.aBuf = new Uint8Array(rem);
      this.aBuf.set(combined.subarray(off), 0);
      this.aFill = rem;
    } else {
      this.aFill = 0;
    }
  }

  flushAudio() {
    const alignedLen = this.aFill - (this.aFill % 8);
    if (alignedLen >= 8) {
      const slice = new Uint8Array(this.aBuf.subarray(0, alignedLen));
      self.postMessage({ type: "audio", pcm: slice.buffer, sampleRate: 48000, channels: 2 }, [slice.buffer]);
    }
    this.aFill = 0;
  }
}

class TsStreamDemuxer {
  constructor(core, router) {
    this.core = core;
    this.router = router;
    this.remainder = new Uint8Array(0);
    this.synced = false;
    this.pmtPid = null;
    this.videoPid = null;
    this.videoSt = 0;
    this.audioPid = null;
    this.patPkts = [];
    this.pmtPkts = [];
    this.packets = []; // { pid, pusi, data }
    this.gops = [];    // { pktIdx, pts }
    this.basePtsUnwrapped = null;
    this.lastRawPts = null;
    this.ptsWrapOffset = 0;
    this.batchIndex = 0;
    this.firstAudPts = null;
    this.firstVidPts = null;
    this.audCursorIdx = 0;
    this.vidStartGopIdx = 0;
    this.emittedVideoBatches = 0;
    this.totalBytes = 0;
    this.fallbackRawCounter = 0;
  }

  unwrapPts(rawPts) {
    if (rawPts === null) return null;
    if (this.lastRawPts !== null) {
      const diff = rawPts - this.lastRawPts;
      if (diff < -40000) this.ptsWrapOffset += 8589934592 / 90000;
      else if (diff > 40000) this.ptsWrapOffset -= 8589934592 / 90000;
    }
    this.lastRawPts = rawPts;
    return rawPts + this.ptsWrapOffset;
  }

  feed(chunk) {
    if (STATE.aborted) return;
    this.totalBytes += chunk.length;
    const merged = new Uint8Array(this.remainder.length + chunk.length);
    if (this.remainder.length) merged.set(this.remainder, 0);
    merged.set(chunk, this.remainder.length);

    let pos = 0;
    if (!this.synced) {
      for (let i = 0; i + 376 < merged.length; i++) {
        if (merged[i] === 0x47 && merged[i + 188] === 0x47 && merged[i + 376] === 0x47) {
          pos = i;
          this.synced = true;
          break;
        }
      }
      if (!this.synced) {
        this.remainder = merged.length > 1024 ? merged.subarray(merged.length - 512) : merged;
        return;
      }
    }

    while (pos + 188 <= merged.length) {
      if (merged[pos] !== 0x47) {
        let resync = -1;
        for (let i = pos + 1; i + 376 < merged.length; i++) {
          if (merged[i] === 0x47 && merged[i + 188] === 0x47) { resync = i; break; }
        }
        if (resync < 0) break;
        pos = resync;
        continue;
      }
      const pkt = new Uint8Array(merged.subarray(pos, pos + 188));
      this.processPacket(pkt);
      pos += 188;
    }
    this.remainder = pos < merged.length ? new Uint8Array(merged.subarray(pos)) : new Uint8Array(0);
    this.tryFlushBatches(false);
  }

  processPacket(pkt) {
    const pid = ((pkt[1] & 0x1f) << 8) | pkt[2];
    if (pid === 0x1fff) return;
    const pusi = (pkt[1] & 0x40) !== 0;
    const afc = (pkt[3] >> 4) & 3;
    let off = 4;
    if (afc === 2) return;
    if (afc === 3) off += 1 + pkt[4];
    if (off >= 188) return;

    if (pid === 0) {
      if (pusi) {
        this.patPkts = [pkt];
        const soff = off + 1 + pkt[off];
        if (soff + 12 < 188) {
          this.pmtPid = ((pkt[soff + 10] & 0x1f) << 8) | pkt[soff + 11];
        }
      } else if (this.patPkts.length && this.patPkts.length < 3) {
        this.patPkts.push(pkt);
      }
      return;
    }

    if (this.pmtPid !== null && pid === this.pmtPid) {
      if (pusi) {
        this.pmtPkts = [pkt];
        const soff = off + 1 + pkt[off];
        if (soff + 12 <= 188) {
          const secLen = ((pkt[soff + 1] & 0x0f) << 8) | pkt[soff + 2];
          const infoLen = ((pkt[soff + 10] & 0x0f) << 8) | pkt[soff + 11];
          let esPos = soff + 12 + infoLen;
          const esEnd = Math.min(188, soff + 3 + secLen - 4);
          while (esPos + 5 <= esEnd) {
            const st = pkt[esPos];
            const epid = ((pkt[esPos + 1] & 0x1f) << 8) | pkt[esPos + 2];
            const esInfo = ((pkt[esPos + 3] & 0x0f) << 8) | pkt[esPos + 4];
            if (CODEC_VIDEO_TYPES.has(st) && this.videoPid === null) {
              this.videoPid = epid;
              this.videoSt = st;
            } else if (CODEC_AUDIO_TYPES.has(st) && this.audioPid === null) {
              this.audioPid = epid;
            } else if (st === 0x06 && this.audioPid === null) {
              // Check AC3/EAC3 descriptors inside PES private stream
              for (let d = esPos + 5; d + 1 < esPos + 5 + esInfo && d + 1 < 188; ) {
                const tag = pkt[d], dlen = pkt[d + 1];
                if (tag === 0x6a || tag === 0x7a || tag === 0x05) {
                  this.audioPid = epid;
                  break;
                }
                d += 2 + dlen;
              }
            }
            esPos += 5 + esInfo;
          }
        }
      } else if (this.pmtPkts.length && this.pmtPkts.length < 4) {
        this.pmtPkts.push(pkt);
      }
      return;
    }

    if (pid !== this.videoPid && pid !== this.audioPid) return;
    if (!this.patPkts.length || !this.pmtPkts.length) return;

    const pktIdx = this.packets.length;
    const pts = pusi ? this.unwrapPts(parsePts90k(pkt, off)) : null;
    this.packets.push({ pid, pusi, pts, data: pkt });

    if (pid === this.audioPid && pusi && this.firstAudPts === null && pts !== null) {
      this.firstAudPts = pts;
      if (this.firstVidPts !== null) {
        self.postMessage({ type: "sync", firstVidPts: this.firstVidPts, firstAudPts: this.firstAudPts });
      }
    }

    if (pid === this.videoPid && isRandomAccessVideoPkt(pkt, off, pusi, this.videoSt)) {
      const gopPts = pts ?? (this.gops.length ? this.gops[this.gops.length - 1].pts + 1.0 : 0);
      if (this.firstVidPts === null) {
        this.firstVidPts = gopPts;
        if (this.firstAudPts !== null) {
          self.postMessage({ type: "sync", firstVidPts: this.firstVidPts, firstAudPts: this.firstAudPts });
        }
      }
      this.gops.push({ pktIdx, pts: gopPts });
    }
  }

  buildMuxBuf(startIdx, endIdx, targetPid) {
    const selected = [...this.patPkts, ...this.pmtPkts];
    for (let i = startIdx; i < endIdx && i < this.packets.length; i++) {
      if (this.packets[i].pid === targetPid) selected.push(this.packets[i].data);
    }
    if (selected.length <= this.patPkts.length + this.pmtPkts.length) return null;
    const out = new Uint8Array(selected.length * 188);
    for (let i = 0; i < selected.length; i++) out.set(selected[i], i * 188);
    return out;
  }

  tryFlushBatches(isEof) {
    if (!this.patPkts.length || !this.pmtPkts.length || !this.packets.length) return;

    // Fallback if a strange stream has zero detectable keyframes after 1.5MB or at EOF with 0 gops
    if (this.gops.length === 0) {
      if (isEof || this.packets.length >= 8000) {
        this.flushRawChunk(isEof);
      }
      return;
    }

    while (!STATE.aborted) {
      const startGopIdx = this.vidStartGopIdx;
      if (startGopIdx >= this.gops.length) break;
      const startGop = this.gops[startGopIdx];

      // Find endGop at least ~1.3s ahead (or any last GOP on EOF)
      let endGopIdx = -1;
      for (let g = startGopIdx + 1; g < this.gops.length; g++) {
        if (this.gops[g].pts - startGop.pts >= 1.35 || g - startGopIdx >= 3) {
          endGopIdx = g;
          break;
        }
      }

      if (endGopIdx === -1) {
        if (!isEof) break;
        // Flush final tail
        const primeGopIdx = startGopIdx > 0 ? startGopIdx - 1 : startGopIdx;
        const vStartPkt = this.gops[primeGopIdx].pktIdx;
        this.runVideoBatch(vStartPkt, this.packets.length, startGop.pts, null);
        this.runAudioBatch(this.audCursorIdx, this.packets.length);
        this.audCursorIdx = this.packets.length;
        this.vidStartGopIdx = this.gops.length;
        break;
      }

      const endGop = this.gops[endGopIdx];
      // Need ~14 video PUSI packets past endGop.pktIdx so trailing/leading B-frames of endGop don't truncate end of our slice
      let lookaheadPkt = endGop.pktIdx;
      let vPusiSeen = 0;
      while (lookaheadPkt < this.packets.length && vPusiSeen < 14) {
        if (this.packets[lookaheadPkt].pid === this.videoPid && this.packets[lookaheadPkt].pusi) {
          vPusiSeen++;
        }
        lookaheadPkt++;
      }
      if (vPusiSeen < 14 && !isEof) break;

      const primeGopIdx = startGopIdx > 0 ? startGopIdx - 1 : startGopIdx;
      const vStartPkt = this.gops[primeGopIdx].pktIdx;

      // Find audio PUSI packet >= endGop.pktIdx for clean zero-overlap audio split
      let nextAudSplit = this.audCursorIdx;
      if (this.audioPid !== null) {
        nextAudSplit = endGop.pktIdx;
        while (nextAudSplit < this.packets.length) {
          const p = this.packets[nextAudSplit];
          if (p.pid === this.audioPid && p.pusi) break;
          nextAudSplit++;
        }
        if (nextAudSplit >= this.packets.length && !isEof) {
          nextAudSplit = this.packets.length;
        }
      }

      this.runVideoBatch(vStartPkt, lookaheadPkt, startGop.pts, endGop.pts);
      if (this.audioPid !== null && nextAudSplit > this.audCursorIdx) {
        this.runAudioBatch(this.audCursorIdx, nextAudSplit);
        this.audCursorIdx = nextAudSplit;
      }

      this.vidStartGopIdx = endGopIdx;

      // Trim consumed packets strictly before the next needed prime GOP & audio cursor
      const nextPrimeIdx = this.gops[endGopIdx - 1].pktIdx;
      const dropBefore = Math.min(nextPrimeIdx, this.audCursorIdx);
      if (dropBefore > 2000) {
        this.packets.splice(0, dropBefore);
        this.audCursorIdx -= dropBefore;
        for (const g of this.gops) g.pktIdx -= dropBefore;
        if (this.vidStartGopIdx > 1) {
          const gShift = this.vidStartGopIdx - 1;
          this.gops.splice(0, gShift);
          this.vidStartGopIdx -= gShift;
        }
      }
    }
  }

  flushRawChunk(isEof) {
    if (!this.packets.length) return;
    if (this.videoPid !== null) {
      const vBuf = this.buildMuxBuf(0, this.packets.length, this.videoPid);
      if (vBuf) {
        this.core.FS.writeFile("/rawv.ts", vBuf);
        this.router.resetBatch(this.fallbackRawCounter);
        this.core.exec("-i", "/rawv.ts", "-pix_fmt", "yuv420p", "-f", "rawvideo", "/dev/vpipe");
        try { this.core.FS.unlink("/rawv.ts"); } catch {}
        this.fallbackRawCounter += this.router.frameEmittedInBatch / (this.router.fps || 25);
      }
    }
    if (this.audioPid !== null) {
      this.runAudioBatch(0, this.packets.length);
    }
    if (!isEof) {
      this.packets.length = 0;
      this.audCursorIdx = 0;
    }
  }

  runVideoBatch(startIdx, endIdx, startPtsSec, endPtsSec) {
    if (this.videoPid === null) return;
    const buf = this.buildMuxBuf(startIdx, endIdx, this.videoPid);
    if (!buf) return;
    this.core.FS.writeFile("/vbatch.ts", buf);
    this.router.resetBatch(startPtsSec);
    const args = ["-copyts", "-i", "/vbatch.ts", "-ss", startPtsSec.toFixed(6)];
    if (endPtsSec !== null && endPtsSec > startPtsSec) {
      args.push("-to", endPtsSec.toFixed(6));
    }
    args.push("-an", "-pix_fmt", "yuv420p", "-f", "rawvideo", "/dev/vpipe");
    this.core.exec(...args);
    try { this.core.FS.unlink("/vbatch.ts"); } catch {}
    this.emittedVideoBatches++;
  }

  runAudioBatch(startIdx, endIdx) {
    if (this.audioPid === null || endIdx <= startIdx) return;
    const buf = this.buildMuxBuf(startIdx, endIdx, this.audioPid);
    if (!buf) return;
    this.core.FS.writeFile("/abatch.ts", buf);
    this.core.exec("-i", "/abatch.ts", "-vn", "-ac", "2", "-ar", "48000", "-f", "f32le", "/dev/apipe");
    try { this.core.FS.unlink("/abatch.ts"); } catch {}
  }
}

async function runLiveTs(core, router, url) {
  const ac = new AbortController();
  self._abortActive = () => ac.abort();
  const res = await fetch(url, { signal: ac.signal });
  if (!res.ok) throw new Error(`HTTP ${res.status} loading stream`);
  if (!res.body) throw new Error("Empty stream body");
  const reader = res.body.getReader();
  const demuxer = new TsStreamDemuxer(core, router);
  self._abortActive = () => { ac.abort(); try { reader.cancel(); } catch {} };

  try {
    while (!STATE.aborted) {
      while ((STATE.paused || STATE.flowPaused) && !STATE.aborted) {
        await new Promise((r) => setTimeout(r, 50));
      }
      const { value, done } = await reader.read();
      if (done) {
        demuxer.tryFlushBatches(true);
        self.postMessage({ type: "ended" });
        break;
      }
      if (value && value.length) {
        demuxer.feed(value);
      }
    }
  } finally {
    try { await reader.cancel(); } catch {}
  }
}

function resolvePlaylistUrl(baseUrl, line) {
  try {
    return new URL(line.trim(), baseUrl).toString();
  } catch {
    return line.trim();
  }
}

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching playlist`);
  return await res.text();
}

function toProxyUrl(targetUrl, originalProxyBase) {
  if (!originalProxyBase) return targetUrl;
  try {
    const parsed = new URL(originalProxyBase);
    if (parsed.pathname === "/api/stream") {
      const p = new URL(originalProxyBase);
      p.searchParams.set("url", targetUrl);
      return p.toString();
    }
  } catch {}
  return targetUrl;
}

async function runHlsTs(core, router, startUrl) {
  let activeUrl = startUrl;
  // Detect master playlist and select highest-bandwidth variant
  const headText = await fetchText(activeUrl);
  if (headText.includes("#EXT-X-STREAM-INF")) {
    const lines = headText.split(/\r?\n/);
    let bestBw = -1, bestUri = "";
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith("#EXT-X-STREAM-INF")) {
        const bwM = lines[i].match(/BANDWIDTH=(\d+)/i);
        const bw = bwM ? parseInt(bwM[1], 10) : 0;
        for (let j = i + 1; j < lines.length; j++) {
          const u = lines[j].trim();
          if (u && !u.startsWith("#")) {
            if (bw >= bestBw) { bestBw = bw; bestUri = u; }
            break;
          }
        }
      }
    }
    if (bestUri) {
      const origTarget = (() => {
        try { return new URL(activeUrl).searchParams.get("url") || activeUrl; } catch { return activeUrl; }
      })();
      activeUrl = toProxyUrl(resolvePlaylistUrl(origTarget, bestUri), activeUrl);
    }
  }

  const seenSegments = new Set();
  const demuxer = new TsStreamDemuxer(core, router);
  let targetDur = 4;

  while (!STATE.aborted) {
    while (STATE.paused && !STATE.aborted) {
      await new Promise((r) => setTimeout(r, 80));
    }
    const text = await fetchText(activeUrl);
    const origTarget = (() => {
      try { return new URL(activeUrl).searchParams.get("url") || activeUrl; } catch { return activeUrl; }
    })();
    const lines = text.split(/\r?\n/);
    const tdM = text.match(/#EXT-X-TARGETDURATION:(\d+)/);
    if (tdM) targetDur = Math.max(2, parseInt(tdM[1], 10));
    const isVodList = text.includes("#EXT-X-ENDLIST");

    let newCount = 0;
    for (const line of lines) {
      if (STATE.aborted) break;
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const resolved = resolvePlaylistUrl(origTarget, trimmed);
      if (seenSegments.has(resolved)) continue;
      seenSegments.add(resolved);
      if (seenSegments.size > 300) {
        const first = seenSegments.values().next().value;
        seenSegments.delete(first);
      }
      newCount++;
      const segFetchUrl = toProxyUrl(resolved, activeUrl);
      const segRes = await fetch(segFetchUrl);
      if (!segRes.ok) continue;
      const segBuf = new Uint8Array(await segRes.arrayBuffer());
      demuxer.feed(segBuf);
    }

    if (isVodList) {
      demuxer.tryFlushBatches(true);
      self.postMessage({ type: "ended" });
      break;
    }
    await new Promise((r) => setTimeout(r, newCount > 0 ? Math.min(2500, targetDur * 450) : 1200));
  }
}

async function runVodRange(core, router, url, ext) {
  const probe = new XMLHttpRequest();
  probe.open("GET", url, false);
  probe.setRequestHeader("Range", "bytes=0-1");
  probe.send();
  if (probe.status >= 400) throw new Error(`HTTP ${probe.status} opening VOD`);

  const cr = probe.getResponseHeader("Content-Range") || "";
  const totalM = cr.match(/\/(\d+)$/);
  const cl = probe.getResponseHeader("Content-Length");
  const totalSize = totalM ? parseInt(totalM[1], 10) : parseInt(cl || "0", 10);
  if (!totalSize) throw new Error("VOD upstream did not return file size");

  let cacheStart = -1;
  let cacheBuf = new Uint8Array(0);
  const CHUNK = 1048576; // 1 MB range cache minimizes upstream requests

  const safeExt = /^[a-z0-9]{2,5}$/i.test(ext) ? ext.toLowerCase() : "mp4";
  const devPath = `/dev/vodfile.${safeExt}`;
  try { core.FS.unlink(devPath); } catch {}
  const dev = core.FS.makedev(65, 1);
  core.FS.registerDevice(dev, {
    open: (stream) => { stream.seekable = true; },
    close: () => {},
    llseek: (stream, offset, whence) => {
      let p = stream.position || 0;
      if (whence === 0) p = offset;
      else if (whence === 1) p += offset;
      else if (whence === 2) p = totalSize + offset;
      if (p < 0) p = 0;
      stream.position = p;
      return p;
    },
    read: (stream, buffer, offset, length, position) => {
      const readPos = position !== undefined ? position : (stream.position || 0);
      if (readPos >= totalSize) return 0;
      const toRead = Math.min(length, totalSize - readPos);
      if (readPos < cacheStart || readPos + toRead > cacheStart + cacheBuf.length) {
        const end = Math.min(totalSize - 1, readPos + Math.max(CHUNK, toRead) - 1);
        const x = new XMLHttpRequest();
        x.open("GET", url, false);
        x.responseType = "arraybuffer";
        x.setRequestHeader("Range", `bytes=${readPos}-${end}`);
        x.send();
        if (x.status >= 400) return 0;
        cacheStart = readPos;
        cacheBuf = new Uint8Array(x.response);
      }
      const slice = cacheBuf.subarray(readPos - cacheStart, readPos - cacheStart + toRead);
      buffer.set(slice, offset);
      if (position === undefined) stream.position = readPos + slice.length;
      return slice.length;
    },
  });
  core.FS.mkdev(devPath, dev);
  const looked = core.FS.lookupPath(devPath);
  looked.node.usedBytes = totalSize;
  const origGetattr = looked.node.node_ops.getattr;
  looked.node.node_ops = {
    ...looked.node.node_ops,
    getattr: (n) => {
      const a = origGetattr(n);
      a.size = totalSize;
      return a;
    },
  };

  // Probe container once for duration + metadata
  core.exec("-probesize", "524288", "-analyzeduration", "1000000", "-i", devPath);
  self.postMessage({
    type: "metadata",
    width: router.width,
    height: router.height,
    fps: router.fps,
    interlaced: router.interlaced,
    videoCodec: router.videoCodec,
    audioCodec: router.audioCodec,
    durationSec: router.durationSec,
  });

  let curTime = 0;
  const SLICE = 2.5;
  while (!STATE.aborted) {
    if (STATE.seekTarget !== null) {
      curTime = Math.max(0, STATE.seekTarget);
      STATE.seekTarget = null;
      self.postMessage({ type: "flushed", timeSec: curTime });
    }
    while ((STATE.paused || STATE.flowPaused) && !STATE.aborted && STATE.seekTarget === null) {
      await new Promise((r) => setTimeout(r, 50));
    }
    if (STATE.aborted) break;
    if (router.durationSec > 0 && curTime >= router.durationSec) {
      self.postMessage({ type: "ended" });
      break;
    }

    router.resetBatch(curTime);
    const args = [
      "-probesize", "524288",
      "-analyzeduration", "1000000",
      "-ss", curTime.toFixed(3),
      "-i", devPath,
      "-t", SLICE.toFixed(3),
    ];
    if (router.width > 0) {
      args.push("-pix_fmt", "yuv420p", "-f", "rawvideo", "/dev/vpipe");
    }
    if (router.audioCodec) {
      args.push("-ac", "2", "-ar", "48000", "-f", "f32le", "/dev/apipe");
    }
    core.exec(...args);
    if (router.frameEmittedInBatch === 0 && router.durationSec > 0 && curTime + SLICE >= router.durationSec) {
      self.postMessage({ type: "ended" });
      break;
    }
    curTime += SLICE;
    // Yield between slices so abort/seek/pause messages are processed immediately
    await new Promise((r) => setTimeout(r, 10));
  }
}

self.onmessage = async (ev) => {
  const msg = ev.data || {};
  if (msg.type === "abort") {
    STATE.aborted = true;
    try { if (self._abortActive) self._abortActive(); } catch {}
    return;
  }
  if (msg.type === "pause") {
    STATE.paused = true;
    return;
  }
  if (msg.type === "resume") {
    STATE.paused = false;
    return;
  }
  if (msg.type === "throttle") {
    STATE.flowPaused = !!msg.paused;
    return;
  }
  if (msg.type === "seek") {
    STATE.seekTarget = Number(msg.timeSec) || 0;
    STATE.flowPaused = false;
    return;
  }
  if (msg.type === "start") {
    STATE.aborted = false;
    STATE.paused = false;
    STATE.flowPaused = false;
    STATE.mode = msg.mode || "live-ts";
    try {
      if (!STATE.core) {
        STATE.core = await createFFmpegCore({ locateFile: (f) => "/ffmpeg/" + f });
      }
      const router = new StreamPipeRouter(STATE.core);
      router.initDevices();
      self.postMessage({ type: "ready" });
      if (STATE.mode === "vod") {
        await runVodRange(STATE.core, router, msg.url, msg.ext || "mp4");
      } else if (STATE.mode === "hls-ts") {
        await runHlsTs(STATE.core, router, msg.url);
      } else {
        await runLiveTs(STATE.core, router, msg.url);
      }
    } catch (err) {
      if (!STATE.aborted) {
        self.postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) });
      }
    }
  }
};
