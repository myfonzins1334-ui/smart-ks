"use client";

export interface WasmPlayerMeta {
  width: number;
  height: number;
  fps: number;
  interlaced: boolean;
  videoCodec: string;
  audioCodec: string;
  durationSec: number;
}

export interface WasmPlayerOptions {
  canvas: HTMLCanvasElement;
  url: string;
  mode: "live-ts" | "hls-ts" | "vod";
  ext?: string;
  muted?: boolean;
  volume?: number;
  onMetadata?: (meta: WasmPlayerMeta) => void;
  onPlaying?: () => void;
  onTimeUpdate?: (currentSec: number, durationSec: number) => void;
  onWaiting?: (buffering: boolean) => void;
  onEnded?: () => void;
  onError?: (message: string) => void;
}

interface QueuedFrame {
  ptsSec: number;
  width: number;
  height: number;
  yuv: Uint8Array;
}

const VERTEX_SHADER = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

// BT.709 YUV420p -> RGB with optional single-pass GPU de-comb / bob blend for 1080i broadcasts
const FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform sampler2D u_y;
uniform sampler2D u_u;
uniform sampler2D u_v;
uniform float u_interlaced;
uniform float u_fieldPhase;
uniform float u_texelH;
in vec2 v_uv;
out vec4 outColor;

float sampleY(vec2 uv) {
  if (u_interlaced < 0.5) {
    return texture(u_y, uv).r;
  }
  // Interpolate predominantly from active field row while gently blending neighbors to remove comb artifacts cleanly
  float row = uv.y / u_texelH;
  float parity = mod(floor(row), 2.0);
  float sameField = abs(parity - u_fieldPhase) < 0.5 ? 1.0 : 0.0;
  float yCenter = texture(u_y, uv).r;
  float yUp = texture(u_y, vec2(uv.x, clamp(uv.y - u_texelH, 0.0, 1.0))).r;
  float yDown = texture(u_y, vec2(uv.x, clamp(uv.y + u_texelH, 0.0, 1.0))).r;
  return sameField > 0.5 ? (yCenter * 0.72 + (yUp + yDown) * 0.14) : ((yUp + yDown) * 0.5);
}

void main() {
  float y = (sampleY(v_uv) - 16.0 / 255.0) * (255.0 / 219.0);
  float u = texture(u_u, v_uv).r - 0.5;
  float v = texture(u_v, v_uv).r - 0.5;
  float r = y + 1.5748 * v;
  float g = y - 0.1873 * u - 0.4681 * v;
  float b = y + 1.8556 * u;
  outColor = vec4(clamp(vec3(r, g, b), 0.0, 1.0), 1.0);
}`;

class WebGL2YuvRenderer {
  private gl: WebGL2RenderingContext | null = null;
  private texY: WebGLTexture | null = null;
  private texU: WebGLTexture | null = null;
  private texV: WebGLTexture | null = null;
  private uInterlaced: WebGLUniformLocation | null = null;
  private uFieldPhase: WebGLUniformLocation | null = null;
  private uTexelH: WebGLUniformLocation | null = null;
  private texW = 0;
  private texH = 0;
  private ctx2d: CanvasRenderingContext2D | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      powerPreference: "high-performance",
      desynchronized: true,
    });
    if (gl && this.initProgram(gl)) {
      this.gl = gl;
    } else {
      this.ctx2d = canvas.getContext("2d");
    }
  }

  private compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  private initProgram(gl: WebGL2RenderingContext): boolean {
    const vs = this.compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = this.compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vs || !fs) return false;
    const prog = gl.createProgram();
    if (!prog) return false;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    );
    const loc = gl.getAttribLocation(prog, "a_pos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const makeTex = (unit: number, name: string) => {
      const tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.uniform1i(gl.getUniformLocation(prog, name), unit);
      return tex;
    };

    this.texY = makeTex(0, "u_y");
    this.texU = makeTex(1, "u_u");
    this.texV = makeTex(2, "u_v");
    this.uInterlaced = gl.getUniformLocation(prog, "u_interlaced");
    this.uFieldPhase = gl.getUniformLocation(prog, "u_fieldPhase");
    this.uTexelH = gl.getUniformLocation(prog, "u_texelH");
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    return true;
  }

  render(frame: QueuedFrame, interlaced: boolean, fieldPhase: number): void {
    const { width: w, height: h, yuv } = frame;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    const yLen = w * h;
    const uvW = w >> 1;
    const uvH = h >> 1;
    const uvLen = uvW * uvH;

    const gl = this.gl;
    if (gl && this.texY && this.texU && this.texV) {
      gl.viewport(0, 0, w, h);
      const yData = yuv.subarray(0, yLen);
      const uData = yuv.subarray(yLen, yLen + uvLen);
      const vData = yuv.subarray(yLen + uvLen, yLen + uvLen * 2);

      if (this.texW !== w || this.texH !== h) {
        this.texW = w;
        this.texH = h;
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.texY);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, yData);

        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.texU);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, uvW, uvH, 0, gl.RED, gl.UNSIGNED_BYTE, uData);

        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, this.texV);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, uvW, uvH, 0, gl.RED, gl.UNSIGNED_BYTE, vData);
      } else {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.texY);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RED, gl.UNSIGNED_BYTE, yData);

        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.texU);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, uvW, uvH, gl.RED, gl.UNSIGNED_BYTE, uData);

        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, this.texV);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, uvW, uvH, gl.RED, gl.UNSIGNED_BYTE, vData);
      }

      gl.uniform1f(this.uInterlaced, interlaced ? 1.0 : 0.0);
      gl.uniform1f(this.uFieldPhase, fieldPhase);
      gl.uniform1f(this.uTexelH, 1.0 / h);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return;
    }

    // Fallback via WebCodecs VideoFrame -> Canvas2D
    if (this.ctx2d && typeof VideoFrame !== "undefined") {
      try {
        const vf = new VideoFrame(yuv, {
          format: "I420",
          codedWidth: w,
          codedHeight: h,
          timestamp: Math.round(frame.ptsSec * 1_000_000),
        });
        this.ctx2d.drawImage(vf, 0, 0, w, h);
        vf.close();
      } catch {
        // ignore fallback frame drop
      }
    }
  }

  destroy(): void {
    const gl = this.gl;
    if (gl) {
      if (this.texY) gl.deleteTexture(this.texY);
      if (this.texU) gl.deleteTexture(this.texU);
      if (this.texV) gl.deleteTexture(this.texV);
    }
    this.gl = null;
    this.ctx2d = null;
  }
}

export class FfmpegWasmPlayer {
  private worker: Worker | null = null;
  private renderer: WebGL2YuvRenderer;
  private audioCtx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private frameQueue: QueuedFrame[] = [];
  private rafId: number | null = null;
  private destroyed = false;
  private paused = false;
  private muted: boolean;
  private volume: number;
  private startedPlaying = false;
  private throttled = false;

  // Clocking & A/V Sync
  private firstVidPts: number | null = null;
  private firstAudPts: number | null = null;
  private skipAudSamples = 0;
  private initialAudDelaySec = 0;
  private nextAudioTime = 0;
  private baseAudioTime: number | null = null;
  private baseStreamPts: number | null = null;
  private perfClockStart: number | null = null;
  private pausedAtPts = 0;
  private lastTimeEmit = 0;
  private meta: WasmPlayerMeta = {
    width: 0,
    height: 0,
    fps: 25,
    interlaced: false,
    videoCodec: "",
    audioCodec: "",
    durationSec: 0,
  };
  private metaSent = false;

  constructor(private opts: WasmPlayerOptions) {
    this.muted = opts.muted ?? false;
    this.volume = opts.volume ?? 1;
    this.renderer = new WebGL2YuvRenderer(opts.canvas);
    this.initAudio();
    this.startWorker();
    this.startRenderLoop();
  }

  private initAudio(): void {
    try {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC({ sampleRate: 48000 });
      const gain = ctx.createGain();
      gain.gain.value = this.muted ? 0 : this.volume;
      gain.connect(ctx.destination);
      this.audioCtx = ctx;
      this.gainNode = gain;
      if (ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
    } catch {
      this.audioCtx = null;
    }
  }

  private startWorker(): void {
    const worker = new Worker("/ffmpeg/stream-worker.js");
    this.worker = worker;

    worker.onmessage = (ev: MessageEvent) => {
      if (this.destroyed) return;
      const msg = ev.data;
      if (!msg || !msg.type) return;

      if (msg.type === "sync") {
        this.firstVidPts = msg.firstVidPts;
        this.firstAudPts = msg.firstAudPts;
        const delta = this.firstVidPts! - this.firstAudPts!;
        if (delta > 0.02 && delta < 3.0) {
          this.skipAudSamples = Math.round(delta * 48000);
        } else if (delta < -0.02 && delta > -3.0) {
          this.initialAudDelaySec = -delta;
        }
        return;
      }

      if (msg.type === "metadata") {
        this.updateMeta(msg);
        return;
      }

      if (msg.type === "flushed") {
        this.resetClock(msg.timeSec || 0);
        return;
      }

      if (msg.type === "video") {
        this.updateMeta(msg);
        this.frameQueue.push({
          ptsSec: msg.ptsSec,
          width: msg.width,
          height: msg.height,
          yuv: new Uint8Array(msg.yuv),
        });
        if (!this.startedPlaying && this.frameQueue.length >= 2) {
          this.startedPlaying = true;
          this.opts.onWaiting?.(false);
          this.opts.onPlaying?.();
        }
        this.checkThrottle();
        return;
      }

      if (msg.type === "audio") {
        this.scheduleAudio(new Float32Array(msg.pcm), msg.sampleRate || 48000);
        return;
      }

      if (msg.type === "ended") {
        this.opts.onEnded?.();
        return;
      }

      if (msg.type === "error") {
        this.opts.onError?.(msg.message || "Gabim në dekodimin e kanalit.");
      }
    };

    worker.onerror = (err) => {
      if (!this.destroyed) {
        this.opts.onError?.(err.message || "WASM Worker error");
      }
    };

    worker.postMessage({
      type: "start",
      url: this.opts.url,
      mode: this.opts.mode,
      ext: this.opts.ext,
    });
  }

  private updateMeta(msg: Partial<WasmPlayerMeta>): void {
    const changed =
      (msg.width && msg.width !== this.meta.width) ||
      (msg.height && msg.height !== this.meta.height) ||
      (msg.durationSec && msg.durationSec !== this.meta.durationSec);
    if (msg.width) this.meta.width = msg.width;
    if (msg.height) this.meta.height = msg.height;
    if (msg.fps) this.meta.fps = msg.fps;
    if (typeof msg.interlaced === "boolean") this.meta.interlaced = msg.interlaced;
    if (msg.videoCodec) this.meta.videoCodec = msg.videoCodec;
    if (msg.audioCodec) this.meta.audioCodec = msg.audioCodec;
    if (msg.durationSec) this.meta.durationSec = msg.durationSec;
    if (!this.metaSent || changed) {
      if (this.meta.width > 0) {
        this.metaSent = true;
        this.opts.onMetadata?.({ ...this.meta });
      }
    }
  }

  private checkThrottle(): void {
    if (!this.worker) return;
    const maxFrames = Math.round((this.meta.fps || 25) * 4.5);
    const lowFrames = Math.round((this.meta.fps || 25) * 2.0);
    if (!this.throttled && this.frameQueue.length > maxFrames) {
      this.throttled = true;
      this.worker.postMessage({ type: "throttle", paused: true });
    } else if (this.throttled && this.frameQueue.length < lowFrames) {
      this.throttled = false;
      this.worker.postMessage({ type: "throttle", paused: false });
    }
  }

  private scheduleAudio(interleaved: Float32Array, sampleRate: number): void {
    const ctx = this.audioCtx;
    const gain = this.gainNode;
    if (!ctx || !gain) return;

    let frames = interleaved.length / 2;
    let startOffset = 0;
    if (this.skipAudSamples > 0) {
      const skip = Math.min(frames, this.skipAudSamples);
      this.skipAudSamples -= skip;
      startOffset = skip;
      frames -= skip;
      if (frames <= 0) return;
    }

    const buf = ctx.createBuffer(2, frames, sampleRate);
    const ch0 = buf.getChannelData(0);
    const ch1 = buf.getChannelData(1);
    for (let i = 0; i < frames; i++) {
      const idx = (startOffset + i) * 2;
      ch0[i] = interleaved[idx];
      ch1[i] = interleaved[idx + 1];
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(gain);

    const now = ctx.currentTime;
    if (this.nextAudioTime < now + 0.02) {
      this.nextAudioTime = now + 0.08 + this.initialAudDelaySec;
      this.initialAudDelaySec = 0;
    }
    if (this.baseAudioTime === null) {
      this.baseAudioTime = this.nextAudioTime;
    }

    src.onended = () => this.activeSources.delete(src);
    this.activeSources.add(src);
    src.start(this.nextAudioTime);
    this.nextAudioTime += buf.duration;
  }

  private resetClock(streamTimeSec: number): void {
    this.frameQueue.length = 0;
    this.throttled = false;
    this.worker?.postMessage({ type: "throttle", paused: false });
    for (const s of this.activeSources) {
      try { s.stop(); } catch {}
    }
    this.activeSources.clear();
    this.nextAudioTime = 0;
    this.baseAudioTime = null;
    this.baseStreamPts = streamTimeSec;
    this.perfClockStart = performance.now() / 1000;
  }

  private getCurrentMasterPts(): number | null {
    if (this.baseStreamPts === null) {
      if (this.frameQueue.length === 0) return null;
      this.baseStreamPts = this.frameQueue[0].ptsSec;
      this.perfClockStart = performance.now() / 1000;
      if (this.audioCtx && this.audioCtx.state === "running" && this.baseAudioTime !== null) {
        return this.baseStreamPts + Math.max(0, this.audioCtx.currentTime - this.baseAudioTime);
      }
      return this.baseStreamPts;
    }

    if (this.paused) return this.pausedAtPts;

    if (this.audioCtx && this.audioCtx.state === "running" && this.baseAudioTime !== null) {
      const aClock = this.baseStreamPts + (this.audioCtx.currentTime - this.baseAudioTime);
      // Keep perf clock aligned in case user pauses/mutes
      this.perfClockStart = performance.now() / 1000 - (aClock - this.baseStreamPts);
      return aClock;
    }

    const elapsed = performance.now() / 1000 - (this.perfClockStart ?? performance.now() / 1000);
    return this.baseStreamPts + Math.max(0, elapsed);
  }

  private startRenderLoop(): void {
    let lastFrame: QueuedFrame | null = null;
    const tick = () => {
      if (this.destroyed) return;

      if (!this.paused) {
        // Hold playback start until a tiny 4-frame safety buffer exists on initial load
        if (this.baseStreamPts === null && this.frameQueue.length < 4) {
          this.rafId = requestAnimationFrame(tick);
          return;
        }
        const masterPts = this.getCurrentMasterPts();
        if (masterPts !== null) {
          let chosen: QueuedFrame | null = null;
          while (this.frameQueue.length > 0 && this.frameQueue[0].ptsSec <= masterPts + 0.008) {
            chosen = this.frameQueue.shift()!;
          }
          // If queue drifted too far ahead due to clock discontinuity, snap gently
          if (!chosen && this.frameQueue.length > 0 && this.frameQueue[0].ptsSec - masterPts > 2.5) {
            chosen = this.frameQueue.shift()!;
            this.baseStreamPts = chosen.ptsSec;
            this.perfClockStart = performance.now() / 1000;
            if (this.audioCtx) this.baseAudioTime = this.audioCtx.currentTime;
          }
          if (chosen) {
            lastFrame = chosen;
            this.checkThrottle();
          }

          if (lastFrame) {
            const halfPeriod = 0.5 / (this.meta.fps || 25);
            const inFramePos = Math.max(0, masterPts - lastFrame.ptsSec);
            const fieldPhase = inFramePos >= halfPeriod ? 1.0 : 0.0;
            this.renderer.render(lastFrame, this.meta.interlaced, fieldPhase);
          }

          if (this.baseStreamPts !== null && masterPts - this.lastTimeEmit >= 0.25) {
            this.lastTimeEmit = masterPts;
            const relTime = Math.max(0, masterPts - (this.opts.mode === "vod" ? 0 : this.baseStreamPts));
            this.opts.onTimeUpdate?.(relTime, this.meta.durationSec);
          }
        }
      }

      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  pause(): void {
    if (this.paused || this.destroyed) return;
    this.pausedAtPts = this.getCurrentMasterPts() ?? this.pausedAtPts;
    this.paused = true;
    this.worker?.postMessage({ type: "pause" });
    if (this.audioCtx && this.audioCtx.state === "running") {
      void this.audioCtx.suspend().catch(() => {});
    }
  }

  resume(): void {
    if (this.destroyed) return;
    if (this.audioCtx && this.audioCtx.state === "suspended") {
      void this.audioCtx.resume().catch(() => {});
    }
    if (!this.paused) return;
    this.paused = false;
    this.baseStreamPts = this.pausedAtPts;
    this.perfClockStart = performance.now() / 1000;
    if (this.audioCtx) {
      this.baseAudioTime = this.audioCtx.currentTime;
    }
    this.worker?.postMessage({ type: "resume" });
  }

  seek(timeSec: number): void {
    if (this.destroyed || this.opts.mode !== "vod") return;
    this.opts.onWaiting?.(true);
    this.worker?.postMessage({ type: "seek", timeSec });
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.gainNode) {
      this.gainNode.gain.value = muted ? 0 : this.volume;
    }
    if (!muted && this.audioCtx && this.audioCtx.state === "suspended") {
      void this.audioCtx.resume().catch(() => {});
    }
  }

  setVolume(vol: number): void {
    this.volume = Math.min(1, Math.max(0, vol));
    if (this.gainNode && !this.muted) {
      this.gainNode.gain.value = this.volume;
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    try {
      this.worker?.postMessage({ type: "abort" });
      this.worker?.terminate();
    } catch {}
    this.worker = null;
    for (const s of this.activeSources) {
      try { s.stop(); } catch {}
    }
    this.activeSources.clear();
    try { void this.audioCtx?.close(); } catch {}
    this.audioCtx = null;
    this.frameQueue.length = 0;
    this.renderer.destroy();
  }
}
