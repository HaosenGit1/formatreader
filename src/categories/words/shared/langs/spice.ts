/** SPICE netlists (LTspice, ngspice, PSpice, HSPICE) for highlight.js (no official grammar). */
import type { HLJSApi, Language } from 'highlight.js';

export default function spice(hljs: HLJSApi): Language {
  return {
    name: 'SPICE',
    case_insensitive: true,
    contains: [
      // "* comment" at the start of a line, "; comment" or "$ comment" after it
      hljs.COMMENT(/^\s*\*/, /$/),
      hljs.COMMENT(/[;$](?=\s|$)/, /$/),
      // .model .subckt .ends .tran .ac .dc .op .param .include .lib .end …
      { className: 'keyword', begin: /^\s*\.[a-z]+\b/m },
      // element lines: R1, C2, Q3, XU1 (the letter says what kind of part it is)
      { className: 'title', begin: /^\s*[a-z][\w.:$#-]*/m, relevance: 0 },
      // values with SPICE's own suffixes: 4.7k, 100n, 1meg, 2.2u
      { className: 'number', begin: /(?<![\w.])[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?(meg|mil|[tgkmunpfa])?[a-z]*\b/, relevance: 0 },
      { className: 'string', begin: /"/, end: /"/ },
      { className: 'string', begin: /\{/, end: /\}/ },
      { className: 'attr', begin: /\b[a-z_]\w*(?=\s*=)/ },
    ],
  };
}
