/** IBIS buffer models (.ibs, .pkg, .ebd) for highlight.js (no official grammar). */
import type { HLJSApi, Language } from 'highlight.js';

export default function ibis(hljs: HLJSApi): Language {
  return {
    name: 'IBIS',
    case_insensitive: true,
    contains: [
      hljs.COMMENT(/\|/, /$/),
      // [Component], [Pin], [Model], [Pullup] …
      { className: 'section', begin: /^\s*\[[^\]]+\]/m },
      { className: 'attr', begin: /^\s*[A-Za-z_][\w ]*(?==)/m },
      { className: 'number', begin: /(?<![\w.])[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?[TGkMmunpf]?[A-Za-z]*\b/, relevance: 0 },
      { className: 'literal', begin: /\b(NA|typ|min|max)\b/ },
    ],
  };
}
