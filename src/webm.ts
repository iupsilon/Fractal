/**
 * Minimal WebM (Matroska) writer for one video track of encoded VP8/VP9 frames. Frames are
 * kept in memory and the file is assembled at the end, so every size is known: no unknown
 * lengths, a SeekHead pointing at the Cues, and one Cluster per key frame.
 */

const enc = new TextEncoder();

/** Element ID bytes (IDs carry their own length marker: 0x1A45DFA3 is 4 bytes). */
function idBytes(id: number): number[] {
  const out: number[] = [];
  for (let v = id; v > 0; v = Math.floor(v / 256)) out.unshift(v & 0xff);
  return out;
}

/** 8-byte data size (0x01 marker + 7 bytes): simple, and the same length whatever the value. */
function sizeBytes(n: number): number[] {
  const out = [0x01];
  for (let k = 6; k >= 0; k--) out.push(Math.floor(n / 2 ** (8 * k)) & 0xff);
  return out;
}

/** Unsigned integer, big-endian, in `len` bytes (minimal when omitted). */
function uintBytes(n: number, len?: number): number[] {
  const out: number[] = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) out.unshift(v % 256);
  if (out.length === 0) out.push(0);
  while (len !== undefined && out.length < len) out.unshift(0);
  return out;
}

type Part = Uint8Array | number[];

function concat(parts: Part[]): Uint8Array {
  const len = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(len);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const el = (id: number, ...body: Part[]): Uint8Array => {
  const data = concat(body);
  return concat([idBytes(id), sizeBytes(data.length), data]);
};
const uint = (id: number, n: number, len?: number) => el(id, uintBytes(n, len));
const str = (id: number, s: string) => el(id, enc.encode(s));
function float(id: number, x: number): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, x);
  return el(id, b);
}

const ID = {
  EBML: 0x1a45dfa3,
  Segment: 0x18538067,
  SeekHead: 0x114d9b74,
  Seek: 0x4dbb,
  SeekID: 0x53ab,
  SeekPosition: 0x53ac,
  Info: 0x1549a966,
  Tracks: 0x1654ae6b,
  Cluster: 0x1f43b675,
  Cues: 0x1c53bb6b,
};

interface Frame {
  data: Uint8Array;
  /** Milliseconds. */
  time: number;
  key: boolean;
}

export class WebmWriter {
  private readonly frames: Frame[] = [];
  private end = 0;

  constructor(
    private readonly width: number,
    private readonly height: number,
    /** Matroska codec ID: V_VP9 or V_VP8. */
    private readonly codec: string,
  ) {}

  /** Adds an encoded frame (timestamps in microseconds, in order). */
  add(chunk: EncodedVideoChunk): void {
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    const time = Math.round(chunk.timestamp / 1000);
    this.frames.push({ data, time, key: chunk.type === 'key' });
    this.end = Math.max(this.end, time + Math.round((chunk.duration ?? 0) / 1000));
  }

  get bytes(): number {
    return this.frames.reduce((s, f) => s + f.data.length, 0);
  }

  finish(): Blob {
    const header = el(
      ID.EBML,
      uint(0x4286, 1), // EBMLVersion
      uint(0x42f7, 1), // EBMLReadVersion
      uint(0x42f2, 4), // EBMLMaxIDLength
      uint(0x42f3, 8), // EBMLMaxSizeLength
      str(0x4282, 'webm'), // DocType
      uint(0x4287, 2), // DocTypeVersion
      uint(0x4285, 2), // DocTypeReadVersion
    );
    const info = el(
      ID.Info,
      uint(0x2ad7b1, 1_000_000), // TimecodeScale: 1 ms
      str(0x4d80, 'Frattali'), // MuxingApp
      str(0x5741, 'Frattali'), // WritingApp
      float(0x4489, this.end), // Duration (ms)
    );
    const tracks = el(
      ID.Tracks,
      el(
        0xae, // TrackEntry
        uint(0xd7, 1), // TrackNumber
        uint(0x73c5, 1), // TrackUID
        uint(0x83, 1), // TrackType: video
        uint(0x9c, 0), // FlagLacing
        str(0x86, this.codec), // CodecID
        el(0xe0, uint(0xb0, this.width), uint(0xba, this.height)), // Video: PixelWidth, PixelHeight
      ),
    );
    // Clusters start at key frames (the encoder is asked for one every couple of seconds, so
    // the 16-bit block timecodes relative to the cluster never overflow).
    const clusters: { time: number; bytes: Uint8Array }[] = [];
    let blocks: Uint8Array[] = [];
    let start = 0;
    const close = () => {
      if (blocks.length) clusters.push({ time: start, bytes: el(ID.Cluster, uint(0xe7, start), ...blocks) });
      blocks = [];
    };
    for (const f of this.frames) {
      if (f.key || blocks.length === 0 || f.time - start > 30_000) {
        close();
        start = f.time;
      }
      const rel = f.time - start;
      // SimpleBlock: track number (vint), int16 timecode, flags (0x80: key frame), frame data.
      blocks.push(el(0xa3, [0x81, (rel >> 8) & 0xff, rel & 0xff, f.key ? 0x80 : 0], f.data));
    }
    close();
    // Positions are relative to the start of the Segment's data. SeekHead has fixed-size
    // positions (8 bytes), so its own length does not depend on them.
    const seekHead = (cuesAt: number, infoAt: number, tracksAt: number) =>
      el(
        ID.SeekHead,
        el(ID.Seek, el(ID.SeekID, idBytes(ID.Info)), uint(ID.SeekPosition, infoAt, 8)),
        el(ID.Seek, el(ID.SeekID, idBytes(ID.Tracks)), uint(ID.SeekPosition, tracksAt, 8)),
        el(ID.Seek, el(ID.SeekID, idBytes(ID.Cues)), uint(ID.SeekPosition, cuesAt, 8)),
      );
    const headLen = seekHead(0, 0, 0).length;
    const infoAt = headLen;
    const tracksAt = infoAt + info.length;
    let at = tracksAt + tracks.length;
    const points: Uint8Array[] = [];
    for (const c of clusters) {
      points.push(
        el(
          0xbb, // CuePoint
          uint(0xb3, c.time), // CueTime
          el(0xb7, uint(0xf7, 1), uint(0xf1, at)), // CueTrackPositions: CueTrack, CueClusterPosition
        ),
      );
      at += c.bytes.length;
    }
    const cues = el(ID.Cues, ...points);
    // The Segment is written as parts of the Blob, not copied into one array: long videos
    // reach hundreds of megabytes.
    const body = [seekHead(at, infoAt, tracksAt), info, tracks, ...clusters.map((c) => c.bytes), cues];
    const size = body.reduce((s, b) => s + b.length, 0);
    const segment = new Uint8Array([...idBytes(ID.Segment), ...sizeBytes(size)]);
    return new Blob([header, segment, ...body] as BlobPart[], { type: 'video/webm' });
  }
}
