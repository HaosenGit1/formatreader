/**
 * A small XML reader for the drawing worker (workers have no DOMParser): elements, their
 * attributes and text. Comments, processing instructions, the DOCTYPE and CDATA are handled;
 * entities are decoded. Good for data files (Eagle, IPC-2581), not for documents.
 */

export interface XEl {
  name: string;
  attrs: Record<string, string>;
  children: XEl[];
  text: string;
}

const ENT: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
export const decodeEntities = (s: string) =>
  s.indexOf('&') < 0
    ? s
    : s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
        e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e] ?? m,
      );

export function parseXml(src: string): XEl {
  const root: XEl = { name: '#document', attrs: {}, children: [], text: '' };
  const stack: XEl[] = [root];
  const attrRe = /([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let i = 0;
  const n = src.length;
  while (i < n) {
    const lt = src.indexOf('<', i);
    const top = stack[stack.length - 1];
    if (lt < 0) {
      top.text += decodeEntities(src.slice(i));
      break;
    }
    if (lt > i) top.text += decodeEntities(src.slice(i, lt));
    if (src.startsWith('<!--', lt)) {
      const e = src.indexOf('-->', lt + 4);
      i = e < 0 ? n : e + 3;
    } else if (src.startsWith('<![CDATA[', lt)) {
      const e = src.indexOf(']]>', lt + 9);
      top.text += src.slice(lt + 9, e < 0 ? n : e);
      i = e < 0 ? n : e + 3;
    } else if (src[lt + 1] === '?' || src[lt + 1] === '!') {
      // <?xml …?>, <!DOCTYPE … [ … ]>
      let depth = 0;
      let j = lt + 1;
      for (; j < n; j++) {
        if (src[j] === '[') depth++;
        else if (src[j] === ']') depth--;
        else if (src[j] === '>' && depth <= 0) break;
      }
      i = j + 1;
    } else if (src[lt + 1] === '/') {
      const e = src.indexOf('>', lt);
      const name = src.slice(lt + 2, e).trim();
      // Close up to the matching element (tolerates a missing end tag).
      for (let k = stack.length - 1; k > 0; k--)
        if (stack[k].name === name) {
          stack.length = k;
          break;
        }
      i = e < 0 ? n : e + 1;
    } else {
      // A start tag; '>' inside a quoted attribute doesn't end it.
      let j = lt + 1;
      let q = '';
      for (; j < n; j++) {
        const c = src[j];
        if (q) {
          if (c === q) q = '';
        } else if (c === '"' || c === "'") q = c;
        else if (c === '>') break;
      }
      const body = src.slice(lt + 1, j);
      const selfClose = body.endsWith('/');
      const m = /^[^\s/>]+/.exec(body);
      const el: XEl = { name: m ? m[0] : '', attrs: {}, children: [], text: '' };
      attrRe.lastIndex = 0;
      let a: RegExpExecArray | null;
      const rest = body.slice(el.name.length);
      while ((a = attrRe.exec(rest))) el.attrs[a[1]] = decodeEntities(a[3] ?? a[4] ?? '');
      top.children.push(el);
      if (!selfClose) stack.push(el);
      i = j + 1;
    }
  }
  return root;
}

export const kids = (e: XEl | undefined, name: string) => (e ? e.children.filter((c) => c.name === name) : []);
export const kid = (e: XEl | undefined, name: string) => e?.children.find((c) => c.name === name);
/** The first element of a path ("drawing/board/plain"). */
export const at = (e: XEl | undefined, path: string) => path.split('/').reduce<XEl | undefined>((x, p) => kid(x, p), e);
export const num = (e: XEl, k: string, d = 0) => {
  const v = parseFloat(e.attrs[k] ?? '');
  return Number.isFinite(v) ? v : d;
};
