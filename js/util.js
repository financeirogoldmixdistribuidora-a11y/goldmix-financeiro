import { EMP } from "./config.js?v=20261210100922";
export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const fmt = (v) => (+v || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const brl = (v) => (v < 0 ? "-" : "") + "R$ " + fmt(Math.abs(v));
export const mil = (v) => (v / 1000).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " mil";
export const parse = (s) => { if (typeof s === "number") return s; s = String(s ?? "").replace(/[R$\s]/g, ""); if (!s) return 0; if (s.includes(",")) s = s.replace(/\./g, "").replace(",", "."); const n = parseFloat(s); return isNaN(n) ? 0 : n; };
export const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const dmy = (s) => (s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "–");
export const when = (s) => { if (!s) return "–"; const d = new Date(s); return d.toLocaleDateString("pt-BR") + " " + d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }); };
export const empName = (k) => (EMP.find((e) => e[0] === k) || [k, k])[1];
export const short = (k) => empName(k).replace("GOLDMIX ", "");
export const senhaAleatoria = () => { const a = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789"; const r = new Uint32Array(10); crypto.getRandomValues(r); return "Gm-" + Array.from(r, (x) => a[x % a.length]).join(""); };
// Referência agrupada (igual ao BI Alfa): texto antes do primeiro hífen, em maiúsculas
export const refAgrupada = (ref) => {
  const r = String(ref ?? "").replace(/ /g, " ");
  const pos = [r.indexOf(" - "), r.indexOf("- "), r.indexOf(" -")].filter((p) => p >= 0);
  const f = (pos.length ? r.slice(0, Math.min(...pos)) : r).trim().toUpperCase();
  return f || "(SEM REFERÊNCIA)";
};
// Dívidas intercompany (QUIT DIV / DIV ENTRE UND): ficam fora por padrão
export const ehIntercompany = (ref) => { const r = String(ref ?? "").trim().toUpperCase(); return r.startsWith("QUIT DIV") || r.startsWith("DIV ENTRE") || r.includes("DIV ENTRE UND"); };

// Parcela a partir do nº do documento do Volpe: "7734-1/3" → "1/3"; "S/N 11/2026" → "ref. 11/2026" (mês de referência)
export function parcela(doc) {
  const s = String(doc || "").trim();
  let m = s.match(/(\d{1,2})\s*\/\s*(20\d\d)\s*$/);
  if (m && +m[1] >= 1 && +m[1] <= 12) return { txt: `ref. ${m[1].padStart(2, "0")}/${m[2]}`, ref: true };
  m = s.match(/(?:^|[^\d])(\d{1,3})\s*\/\s*(\d{1,3})\s*$/);
  if (m && +m[1] >= 1 && +m[1] <= +m[2] && +m[2] > 1) return { txt: `${+m[1]}/${+m[2]}`, n: +m[1], de: +m[2] };
  return null;
}

// Um título do Volpe pode ter vários rateios (centros de custo/segmentos): junta numa linha por título e empresa, somando o valor
export function porTitulo(arr) {
  const m = new Map(), out = [];
  for (const t of arr) {
    if (!t.id) { out.push(t); continue; }
    const k = t.id + "|" + t.e + "|" + (t.st || "") + "|" + (t.p || "");
    const a = m.get(k);
    if (a) { a.x += t.x; if (a.xo != null && t.xo != null) a.xo += t.xo; a.nrat++; if (a.s !== t.s && !a.s.includes(" + ")) a.s = a.s + " + …"; }
    else { const c = { ...t, nrat: 1 }; m.set(k, c); out.push(c); }
  }
  return out;
}
