/*
 * chiller.js — Dimensionnement du chiller du circuit batterie
 * Bilan d'énergie transitoire du pack (modèle 0D) pour deux cas de charge thermique :
 *   - recharge rapide sur Superchargeur V3 (courbe de puissance en fonction du SOC) ;
 *   - conduite sportive sur circuit (tours de 90 s).
 * Le pack échange avec le glycol par les rubans (efficacité ε = 1 - exp(-NUT_ruban)) ;
 * le chiller ramène le glycol à sa consigne dans la limite de sa puissance Q_max.
 * La cellule la plus chaude (fin de ruban) est estimée à T_moy + ½ (T_sortie - T_entrée).
 */
(function (root) {
  'use strict';

  const OCV_S = [0, 0.1, 0.2, 0.5, 0.8, 1.0];
  const OCV_U = [3.00, 3.40, 3.50, 3.65, 3.95, 4.18];
  // Courbe de recharge V3 (Model 3 Grande Autonomie) : P (kW) en fonction du SOC, ramenée à 250 kW crête
  const COURBE_SOC = [0.0, 0.05, 0.21, 0.50, 0.80, 0.90, 1.0];
  const COURBE_P = [126, 250, 250, 120, 55, 36, 10];

  const interp = (x, X, Y) => {
    if (x <= X[0]) return Y[0];
    if (x >= X[X.length - 1]) return Y[Y.length - 1];
    for (let k = 1; k < X.length; k++) if (x <= X[k]) return Y[k - 1] + (x - X[k - 1]) / (X[k] - X[k - 1]) * (Y[k] - Y[k - 1]);
    return Y[Y.length - 1];
  };

  // Profil de puissance Joule par cellule (W) ; renvoie {t, q, soc, P}
  function profil(cas, pk, fmt, opts) {
    const o = Object.assign({ socDebut: 0.10, socFin: 0.80, Pcircuit: 300e3, duree: 1200, dt: 1 }, opts || {});
    const Ah = fmt.capAh * pk.np;
    const t = [], q = [], soc = [], P = [];
    let s = cas === 'charge' ? o.socDebut : 0.90, tt = 0;
    while (true) {
      const U = pk.ns * interp(s, OCV_S, OCV_U);
      let Pw;
      if (cas === 'charge') {
        if (s >= o.socFin) break;
        Pw = interp(s, COURBE_SOC, COURBE_P) * pk.chargeMax / 250 * 1000;
      } else {
        if (tt > o.duree) break;
        const u = tt % 90;
        Pw = u < 35 ? o.Pcircuit : u < 60 ? 0.2 * o.Pcircuit : -o.Pcircuit / 3;
      }
      const I = Pw / U, Ic = I / pk.np;
      t.push(tt); q.push(Ic * Ic * fmt.Rint); soc.push(s); P.push(Pw);
      const ds = I * o.dt / 3600 / Ah;
      s = cas === 'charge' ? s + ds : Math.max(0.05, s - ds);
      tt += o.dt;
    }
    return { t, q, soc, P, cas };
  }

  // Bilan transitoire 0D du pack ; th = {N, mcp (J/K par cellule), C (W/K pack), eps}
  function simuler0D(th, prof, Qmax, Tset, T0) {
    const mcpPack = th.N * th.mcp;
    let Tc = T0;
    const out = { t: [], Tc: [], Thot: [], Ts: [], Q: [], Qgen: [] };
    for (let k = 0; k < prof.t.length; k++) {
      const dt = k + 1 < prof.t.length ? prof.t[k + 1] - prof.t[k] : 1;
      const Qgen = th.N * prof.q[k];
      const besoin = th.eps * th.C * (Tc - Tset);
      let Ts, Q;
      if (besoin <= Qmax) { Ts = Tset; Q = Math.max(besoin, 0); } else { Q = Qmax; Ts = Tc - Qmax / (th.eps * th.C); }
      const Tsortie = Ts + Q / th.C;
      out.t.push(prof.t[k]); out.Tc.push(Tc); out.Thot.push(Tc + 0.5 * (Tsortie - Ts)); out.Ts.push(Ts); out.Q.push(Q); out.Qgen.push(Qgen);
      Tc += (Qgen - Q) / mcpPack * dt;
    }
    out.ThotMax = Math.max(...out.Thot);
    out.TcMax = Math.max(...out.Tc);
    out.Egen = prof.q.reduce((s, x) => s + x, 0) * th.N;          // J (pas de 1 s)
    return out;
  }

  // Puissance de chiller minimale pour que la cellule la plus chaude reste sous la limite
  function besoin(th, prof, limite, Tset, T0) {
    let lo = 0, hi = 200e3;
    if (simuler0D(th, prof, hi, Tset, T0).ThotMax > limite) return Infinity;
    for (let k = 0; k < 40; k++) {
      const mid = 0.5 * (lo + hi);
      if (simuler0D(th, prof, mid, Tset, T0).ThotMax > limite) lo = mid; else hi = mid;
    }
    return hi;
  }

  // Puissance (crête) admissible pour un chiller donné : facteur d'échelle sur le profil nominal
  function puissanceAdmissible(th, cas, pk, fmt, Qchiller, limite, Tset, T0) {
    const Pnom = cas === 'charge' ? pk.chargeMax : 300;
    const essai = (s) => {
      const p2 = Object.assign({}, pk, { chargeMax: pk.chargeMax * s });
      const prof = profil(cas, p2, fmt, { Pcircuit: 300e3 * s });
      return simuler0D(th, prof, Qchiller, Tset, T0).ThotMax <= limite;
    };
    if (essai(1)) return Pnom;
    let lo = 0.02, hi = 1;
    if (!essai(lo)) return 0;
    for (let k = 0; k < 25; k++) { const mid = 0.5 * (lo + hi); if (essai(mid)) lo = mid; else hi = mid; }
    return lo * Pnom;
  }

  // Température de départ maximale de la batterie pour qu'un chiller donné suffise
  function T0max(th, prof, Qchiller, limite, Tset) {
    const ok = T0 => simuler0D(th, prof, Qchiller, Tset, T0).ThotMax <= limite;
    let lo = Tset, hi = limite;
    if (!ok(lo)) return -Infinity;
    if (ok(hi)) return hi;
    for (let k = 0; k < 30; k++) { const mid = 0.5 * (lo + hi); if (ok(mid)) lo = mid; else hi = mid; }
    return lo;
  }

  // Grandeurs d'échange du pack à partir de la configuration du moteur (pack.js)
  function grandeursPack(cfg, geo) {
    const nRub = cfg.stations.length;
    const C = cfg.Cruban * nRub;
    const ntu = geo.cellsParRuban * cfg.Gcell / Math.max(cfg.Cruban, 1e-9);
    return { N: cfg.N, mcp: cfg.m * cfg.cp, C, eps: cfg.Cruban > 0 ? 1 - Math.exp(-ntu) : 0, ntu };
  }

  // Catalogue : chillers de batterie à plaques brasées (fluide R-1234yf ou R-744)
  // Valeo annonce une gamme de 4 à 20 kW (plaques de 132,8 × 62 mm) ; la puissance dépend du nombre de plaques.
  const CATALOGUE = [
    { nom: 'Valeo à plaques brasées, 4 kW', Q: 4e3, usage: 'hybride rechargeable' },
    { nom: 'Valeo à plaques brasées, 8 kW', Q: 8e3, usage: 'citadine électrique' },
    { nom: 'Valeo à plaques brasées, 12 kW', Q: 12e3, usage: 'compacte, recharge 100–150 kW' },
    { nom: 'Valeo à plaques brasées, 16 kW', Q: 16e3, usage: 'berline, recharge 150–200 kW' },
    { nom: 'Valeo à plaques brasées, 20 kW', Q: 20e3, usage: 'haut de gamme, recharge 250 kW' },
  ];

  function choisir(Qbesoin, marge) {
    const m = marge ?? 0;
    for (const c of CATALOGUE) if (c.Q >= Qbesoin * (1 + m)) return c;
    return null;
  }

  const api = { profil, simuler0D, besoin, puissanceAdmissible, T0max, grandeursPack, CATALOGUE, choisir, COURBE_SOC, COURBE_P };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Chiller = api;
})(typeof window !== 'undefined' ? window : this);
