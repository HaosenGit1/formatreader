/**
 * A small reader for OLE compound files ("Compound File Binary": old Office, Altium, many CAD
 * programs). Read-only: the sector chains (FAT, mini FAT) and the directory tree, then any stream
 * by its path ("Board6/Data"). Paths are matched without regard to case.
 */

export interface Ole {
  /** Every storage and stream, as "Root Entry/…" paths (storages end with "/"). */
  paths: string[];
  /** A stream's bytes, by its path under the root ("FileHeader", "Board6/Data"). */
  read(path: string): Uint8Array | null;
}

const END = 0xfffffffe;
const FREE = 0xffffffff;

export function isOle(b: Uint8Array): boolean {
  return b.length >= 512 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0 && b[4] === 0xa1 && b[5] === 0xb1 && b[6] === 0x1a && b[7] === 0xe1;
}

export function readOle(b: Uint8Array): Ole {
  if (!isOle(b)) throw new Error('Not a compound file');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u32 = (o: number) => (o + 4 <= b.length ? dv.getUint32(o, true) : END);
  const ss = 1 << dv.getUint16(0x1e, true);
  const mss = 1 << dv.getUint16(0x20, true);
  const cutoff = u32(0x38);
  const sector = (id: number) => (id + 1) * ss;

  // FAT sectors: 109 listed in the header, the rest in a chain of DIFAT sectors.
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const id = u32(0x4c + i * 4);
    if (id < END) fatSectors.push(id);
  }
  let difat = u32(0x44);
  for (let guard = 0; difat < END && guard < 1 << 16; guard++) {
    const o = sector(difat);
    for (let i = 0; i < ss / 4 - 1; i++) {
      const id = u32(o + i * 4);
      if (id < END) fatSectors.push(id);
    }
    difat = u32(o + ss - 4);
  }
  const fat = new Uint32Array(fatSectors.length * (ss / 4));
  fatSectors.forEach((id, k) => {
    const o = sector(id);
    for (let i = 0; i < ss / 4; i++) fat[k * (ss / 4) + i] = u32(o + i * 4);
  });

  const chain = (start: number, table: Uint32Array): number[] => {
    const ids: number[] = [];
    const seen = new Set<number>();
    for (let id = start; id < END && id < table.length && !seen.has(id); id = table[id]) {
      seen.add(id);
      ids.push(id);
    }
    return ids;
  };
  const readChain = (start: number, size: number): Uint8Array => {
    const out = new Uint8Array(size);
    let at = 0;
    for (const id of chain(start, fat)) {
      if (at >= size) break;
      const o = sector(id);
      const n = Math.min(ss, size - at, Math.max(0, b.length - o));
      out.set(b.subarray(o, o + n), at);
      at += n;
    }
    return out;
  };

  // The directory: 128-byte entries in a chain of sectors.
  const dirIds = chain(u32(0x30), fat);
  const dir = new Uint8Array(dirIds.length * ss);
  dirIds.forEach((id, k) => dir.set(b.subarray(sector(id), sector(id) + ss), k * ss));
  const ddv = new DataView(dir.buffer);
  interface Entry { name: string; type: number; left: number; right: number; child: number; start: number; size: number }
  const entries: Entry[] = [];
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const nameLen = Math.min(64, ddv.getUint16(o + 0x40, true));
    let name = '';
    for (let i = 0; i + 1 < nameLen - 1; i += 2) name += String.fromCharCode(ddv.getUint16(o + i, true));
    const size = ddv.getUint32(o + 0x78, true) + (ss === 4096 ? ddv.getUint32(o + 0x7c, true) * 2 ** 32 : 0);
    entries.push({ name, type: dir[o + 0x42], left: ddv.getUint32(o + 0x44, true), right: ddv.getUint32(o + 0x48, true), child: ddv.getUint32(o + 0x4c, true), start: ddv.getUint32(o + 0x74, true), size });
  }
  const root = entries[0];
  if (!root) throw new Error('Compound file without a directory');

  // The mini stream (small streams live in it, in 64-byte sectors) and its FAT.
  const miniFatIds = chain(u32(0x3c), fat);
  const miniFat = new Uint32Array(miniFatIds.length * (ss / 4));
  miniFatIds.forEach((id, k) => {
    const o = sector(id);
    for (let i = 0; i < ss / 4; i++) miniFat[k * (ss / 4) + i] = u32(o + i * 4);
  });
  const mini = readChain(root.start, root.size);
  const readMini = (start: number, size: number): Uint8Array => {
    const out = new Uint8Array(size);
    let at = 0;
    for (const id of chain(start, miniFat)) {
      if (at >= size) break;
      const n = Math.min(mss, size - at);
      out.set(mini.subarray(id * mss, id * mss + n), at);
      at += n;
    }
    return out;
  };

  // Paths, by walking the tree (siblings to the left and right, children below).
  const paths: string[] = [];
  const byPath = new Map<string, Entry>();
  const walk = (id: number, prefix: string, depth: number) => {
    const stack = [id];
    const seen = new Set<number>();
    while (stack.length) {
      const i = stack.pop()!;
      if (i === FREE || i >= entries.length || seen.has(i) || depth > 64) continue;
      seen.add(i);
      const e = entries[i];
      stack.push(e.left, e.right);
      if (e.type === 0) continue;
      const path = prefix + e.name;
      if (e.type === 1) {
        paths.push(path + '/');
        walk(e.child, path + '/', depth + 1);
      } else if (e.type === 2) {
        paths.push(path);
        byPath.set(path.toLowerCase(), e);
      }
    }
  };
  paths.push(root.name + '/');
  walk(root.child, root.name + '/', 0);

  return {
    paths,
    read(path: string) {
      const e = byPath.get((root.name + '/' + path).toLowerCase());
      if (!e) return null;
      return e.size < cutoff ? readMini(e.start, e.size) : readChain(e.start, e.size);
    },
  };
}
