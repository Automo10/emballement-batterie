/*
 * pack.js — Simulation de l'emballement à l'échelle du pack complet
 * Projet Transferts Thermiques GM4 — INSA Strasbourg 2026-2027
 *
 * Chaque cellule du pack (jusqu'à ~7 000) a son propre bilan d'énergie 0D :
 *   m cp dT/dt = Q_chim + Q_cc - Q_glycol - Σ G_ij (T - T_j)
 * Le glycol de chaque ruban s'échauffe en longeant les cellules (bilan du fluide,
 * méthode NUT par station). Les voisines échangent par la paroi du ruban (ailette),
 * à travers le ruban (glycol immobile) et par le matériau de remplissage.
 *
 * Intégration multi-pas : un pas global (1 à 5 s) gèle les échanges entre cellules ;
 * chaque cellule intègre ensuite sa chimie avec ses propres sous-pas (Euler adaptatif),
 * ce qui ne coûte cher que pour les cellules en train de s'emballer.
 *
 * Utilisable dans le navigateur (window.Pack, calcul dans un Web Worker) et dans Node.
 */
(function (root) {
  'use strict';

  const K0 = 273.15;

  // ---------------------------------------------------------------------------
  // Formats de cellules (sources dans le rapport)
  // ---------------------------------------------------------------------------
  const FORMATS = {
    '18650': { nom: '18650', D: 0.0183, H: 0.065, m: 0.0475, capAh: 3.2, Unom: 3.6, Rint: 0.035,
      chimie: 'NCA (Panasonic NCR18650B)', vehicule: 'Model S / X' },
    '2170': { nom: '2170', D: 0.021, H: 0.070, m: 0.070, capAh: 4.8, Unom: 3.6, Rint: 0.025,
      chimie: 'NCA (Panasonic)', vehicule: 'Model 3 / Y' },
    '4680': { nom: '4680', D: 0.046, H: 0.080, m: 0.355, capAh: 23.1, Unom: 3.7, Rint: 0.007,
      chimie: 'NMC 811 (Tesla)', vehicule: 'Model Y structurel' },
  };

  // Cellule personnalisée : masse et capacité au prorata du volume (2170 de référence),
  // résistance inversement proportionnelle à D²H (surface d'électrode).
  function formatPerso(Dmm, Hmm) {
    const r = FORMATS['2170'];
    const D = Dmm / 1000, H = Hmm / 1000;
    const kV = (D * D * H) / (r.D * r.D * r.H);
    return { nom: `${Math.round(Dmm)}${Math.round(Hmm)}`, D, H, m: r.m * kV, capAh: r.capAh * kV, Unom: 3.6,
      Rint: r.Rint / kV, chimie: 'NCA (extrapolée de la 2170)', vehicule: 'personnalisé' };
  }

  // ---------------------------------------------------------------------------
  // Architectures de packs
  //   modules : liste {ox, oy, nRub, cols(row)} ; les rubans courent selon x
  // ---------------------------------------------------------------------------
  const PACKS = {
    modelS: { nom: 'Tesla Model S 85', format: '18650', ns: 96, np: 74, debit: 30, chargeMax: 120,
      nModX: 2, nModY: 8, nRub: 6, cols: () => 37, descr: '16 modules de 444 cellules, 7 104 cellules' },
    model3: { nom: 'Tesla Model 3 Grande Autonomie', format: '2170', ns: 96, np: 46, debit: 35, chargeMax: 250,
      nModX: 1, nModY: 4, nRub: 7,
      cols: (mod, row) => (mod === 0 || mod === 3 ? (row < 2 ? 83 : 82) : (row < 8 ? 76 : 75)),
      descr: '4 modules (2 × 1 150 et 2 × 1 058 cellules), 4 416 cellules' },
    modelY: { nom: 'Tesla Model Y (pack structurel 4680)', format: '4680', ns: 92, np: 9, debit: 35, chargeMax: 250,
      nModX: 1, nModY: 4, nRub: 3, cols: (mod, row) => (row % 2 === 0 ? 35 : 34),
      descr: '12 rubans de 69 cellules, 828 cellules' },
  };

  const N_MAX_PERSO = 9000;
  function packPerso(fmt, energieKWh) {
    const Ecell = fmt.capAh * fmt.Unom / 1000;               // kWh
    const Ncible = Math.max(48, Math.min(N_MAX_PERSO, Math.round(energieKWh / Ecell)));
    const pas = fmt.D + 0.002;
    const cols = Math.max(8, Math.floor(1.85 / pas));
    let nRub = Math.max(1, Math.round(Ncible / (4 * 2 * cols)));
    while (nRub > 1 && 8 * nRub * cols > N_MAX_PERSO) nRub--;
    const N = 8 * nRub * cols;
    return { nom: `Pack personnalisé`, format: 'perso', ns: 96,
      np: Math.max(1, Math.round(N / 96)), debit: 35, chargeMax: 250,
      nModX: 1, nModY: 4, nRub, cols: () => cols, descr: `4 modules de ${2 * nRub} rangées de ${cols} cellules, ${N} cellules`,
      plafonne: Math.round(energieKWh / Ecell) > N_MAX_PERSO };
  }

  // ---------------------------------------------------------------------------
  // Géométrie : positions, voisinages, stations de glycol
  // ---------------------------------------------------------------------------
  function construireGeometrie(pack, fmt) {
    const D = fmt.D, H = fmt.H;
    const gap = 0.002, pas = D + gap;
    const eRuban = 0.002;
    const dTravers = D + eRuban;                  // entre les deux rangées d'un ruban
    const dRemp = pas * Math.sqrt(3) / 2;         // entre rangées adossées (hexagonal)
    const xs = [], ys = [], mod = [], row = [], col = [], rub = [];
    const index = [];                             // index[m][r][c]
    const nMod = pack.nModX * pack.nModY;
    const larg = [], long = [];
    for (let m = 0; m < nMod; m++) {
      const nR = 2 * pack.nRub;
      let maxCols = 0;
      for (let r = 0; r < nR; r++) maxCols = Math.max(maxCols, pack.cols(m, r));
      long.push(maxCols * pas + pas / 2);
      larg.push(pack.nRub * (dTravers + dRemp) - dRemp + D);
    }
    const Lmod = Math.max(...long), Wmod = Math.max(...larg);
    const gapMod = 0.03;
    for (let m = 0; m < nMod; m++) {
      const mx = m % pack.nModX, my = Math.floor(m / pack.nModX);
      const ox = mx * (Lmod + gapMod), oy = my * (Wmod + gapMod);
      const nR = 2 * pack.nRub;
      index.push([]);
      for (let r = 0; r < nR; r++) {
        const k = r >> 1, cote = r & 1;
        const v = k * (dTravers + dRemp) + cote * dTravers + D / 2;
        const off = cote ? pas / 2 : 0;
        const nc = pack.cols(m, r);
        index[m].push(new Int32Array(nc));
        for (let c = 0; c < nc; c++) {
          index[m][r][c] = xs.length;
          xs.push(ox + off + c * pas + D / 2);
          ys.push(oy + v);
          mod.push(m); row.push(r); col.push(c); rub.push(m * pack.nRub + k);
        }
      }
    }
    const N = xs.length;
    // voisinages : type 0 = même rangée, 1 = à travers le ruban, 2 = à travers le remplissage
    const voisins = Array.from({ length: N }, () => []);
    const ajoute = (i, j, type) => { voisins[i].push([j, type]); voisins[j].push([i, type]); };
    for (let m = 0; m < nMod; m++) {
      const nR = 2 * pack.nRub;
      for (let r = 0; r < nR; r++) {
        const L = index[m][r];
        for (let c = 0; c + 1 < L.length; c++) ajoute(L[c], L[c + 1], 0);
        if (r + 1 < nR) {
          const L2 = index[m][r + 1];
          const type = (r % 2 === 0) ? 1 : 2;
          // rangée paire : décalage 0 ; rangée impaire : décalage +pas/2
          for (let c = 0; c < L.length; c++) {
            const cand = (r % 2 === 0) ? [c - 1, c] : [c, c + 1];
            for (const c2 of cand) if (c2 >= 0 && c2 < L2.length) ajoute(L[c], L2[c2], type);
          }
        }
      }
    }
    // stations de glycol : pour chaque ruban, une station par colonne (2 cellules au plus)
    const nRubTot = nMod * pack.nRub;
    const stations = [];
    for (let m = 0; m < nMod; m++) {
      for (let k = 0; k < pack.nRub; k++) {
        const A = index[m][2 * k], B = index[m][2 * k + 1];
        const n = Math.max(A.length, B.length);
        const st = new Int32Array(2 * n).fill(-1);
        for (let c = 0; c < n; c++) {
          if (c < A.length) st[2 * c] = A[c];
          if (c < B.length) st[2 * c + 1] = B[c];
        }
        stations.push(st);
      }
    }
    // rubans (pour la 3D)
    const rubans = [];
    for (let m = 0; m < nMod; m++) {
      const mx = m % pack.nModX, my = Math.floor(m / pack.nModX);
      const ox = mx * (Lmod + gapMod), oy = my * (Wmod + gapMod);
      for (let k = 0; k < pack.nRub; k++) {
        const v = k * (dTravers + dRemp) + D / 2 + dTravers / 2;
        rubans.push({ x0: ox, x1: ox + long[m], y: oy + v });
      }
    }
    const cellsParRuban = stations.reduce((s, st) => s + st.filter(x => x >= 0).length, 0) / nRubTot;
    return { N, xs: Float64Array.from(xs), ys: Float64Array.from(ys), mod: Int32Array.from(mod),
      row: Int32Array.from(row), col: Int32Array.from(col), rub: Int32Array.from(rub), voisins, stations,
      rubans, nMod, nRubTot, Lmod, Wmod, gapMod, pas, D, H, eRuban, cellsParRuban,
      longueur: pack.nModX * (Lmod + gapMod) - gapMod, largeur: pack.nModY * (Wmod + gapMod) - gapMod,
      index, longueurRuban: Math.max(...long) };
  }

  // ---------------------------------------------------------------------------
  // Paramètres thermiques du pack (à partir de modele.js)
  // ---------------------------------------------------------------------------
  function parametresThermiques(M, fmt, geo, pack, reglages) {
    const r = Object.assign({}, M.DEFAUTS, {
      D: fmt.D, H: fmt.H, m: fmt.m, capAh: fmt.capAh, Rint: fmt.Rint,
      Hr: 0.055 * fmt.H / 0.070,
      Acontact: 6.93e-4 * (fmt.D * fmt.H) / (0.021 * 0.070),
      pas: geo.pas, nRubans: geo.nRubTot, cellsParRuban: geo.cellsParRuban,
      debitPack: reglages.debitPack, Tgly: reglages.Tgly, kRemp: reglages.kRemp, kColle: reglages.kColle,
    });
    // longueur effective du ruban : colonnes × entraxe (refroidissement() utilise cellsParRuban/2 × pas)
    const refr = M.refroidissement(r);
    // couplage à travers le ruban quand le glycol est immobile
    const eInt = r.eRuban - 2 * r.eParoi;
    const Gx0 = 1 / (2 * (refr.Rcolle + refr.Rboitier + refr.Rparoi) + eInt / (r.kGly * r.Acontact));
    const Gx = Gx0 * (1 - refr.phi);
    return { p: r, refr, Gv: refr.Gvoisin, Grem: refr.Grem, Gx, Gcell: refr.Gcell, Cruban: refr.C };
  }

  // Configuration complète transmise au moteur
  function configurer(M, choix) {
    const pack = choix.pack;
    const fmt = choix.fmt;
    const geo = construireGeometrie(pack, fmt);
    const th = parametresThermiques(M, fmt, geo, pack, choix.reglages);
    const N = geo.N;
    // voisinage au format CSR
    let nnz = 0;
    for (const v of geo.voisins) nnz += v.length;
    const vDeb = new Int32Array(N + 1), vIdx = new Int32Array(nnz), vG = new Float64Array(nnz);
    const Gtype = [th.Gv, th.Gx / 2, th.Grem];
    let k = 0;
    for (let i = 0; i < N; i++) {
      vDeb[i] = k;
      for (const [j, type] of geo.voisins[i]) { vIdx[k] = j; vG[k] = Gtype[type]; k++; }
    }
    vDeb[N] = k;
    const p = th.p;
    const cfg = {
      N, m: p.m, cp: p.cp, AI: p.AI, EI: p.EI, HI: p.HI, AII: p.AII, EII: p.EII, HII: p.HII, nII: p.nII,
      Gcell: th.Gcell, Cruban: th.Cruban, Tsupply: choix.reglages.Tgly, T0: choix.reglages.T0 ?? choix.reglages.Tgly,
      glycolFixe: !!choix.reglages.glycolFixe, phiFixe: th.refr.phi,
      stations: geo.stations, vDeb, vIdx, vG,
      iCC: choix.iCC, Rcc: choix.Rcc, Rint: p.Rint, capAh: p.capAh, SOC0: choix.SOC0,
      ocvS: [0, 0.1, 0.2, 0.5, 0.8, 1.0], ocvU: [3.00, 3.40, 3.50, 3.65, 3.95, 4.18],
      tFin: choix.tFin, dtMax: choix.dtMax || 4, dtActif: choix.dtActif || 1, dTmax: choix.dTmax || 0.5,
      nImages: choix.nImages || 1200,
    };
    return { cfg, geo, th };
  }

  // ---------------------------------------------------------------------------
  // Moteur (autonome : copié tel quel dans le Web Worker)
  // ---------------------------------------------------------------------------
  function simulerPack(cfg, progres) {
    const K0 = 273.15, R = 8.314462618;
    const N = cfg.N, mcp = cfg.m * cfg.cp;
    const T = new Float64Array(N).fill(cfg.T0 + K0);
    const Tn = new Float64Array(N);
    const c = new Float64Array(N).fill(1), a = new Float64Array(N).fill(0);
    const Tgl = new Float64Array(N).fill(cfg.Tsupply + K0), phi = new Float64Array(N);
    const Gs = new Float64Array(N), S = new Float64Array(N);
    const Tmax = new Float64Array(N).fill(cfg.T0 + K0), tTmax = new Float64Array(N);
    const tEmb = new Float64Array(N).fill(-1);
    for (let i = 0; i < N; i++) { let g = 0; for (let k = cfg.vDeb[i]; k < cfg.vDeb[i + 1]; k++) g += cfg.vG[k]; Gs[i] = g; }
    let TsK = cfg.Tsupply + K0;                       // température d'entrée du glycol (fixée ou donnée par le chiller)
    const ch = cfg.chiller || null;                    // {Qmax W, Tset °C}
    const Ctot = cfg.Cruban * cfg.stations.length;
    if (ch) TsK = Math.max(ch.Tset, cfg.T0 - ch.Qmax / Math.max(Ctot, 1e-9)) + K0;
    const jT = cfg.jouleT || null, jQ = cfg.jouleQ || null;   // échauffement Joule uniforme (W par cellule)
    const joule = (tt) => {
      if (!jT) return 0;
      if (tt <= jT[0]) return jQ[0];
      if (tt >= jT[jT.length - 1]) return jQ[jQ.length - 1];
      let lo = 0, hi = jT.length - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (jT[mid] <= tt) lo = mid; else hi = mid; }
      return jQ[lo] + (tt - jT[lo]) / (jT[hi] - jT[lo]) * (jQ[hi] - jQ[lo]);
    };
    const qOff = cfg.qOff ?? 0, qRes = cfg.qRes ?? 4;  // quantification des images (°C)
    const ocv = s => {
      const S_ = cfg.ocvS, U = cfg.ocvU;
      if (s <= 0) return U[0];
      if (s >= 1) return U[U.length - 1];
      for (let q = 1; q < S_.length; q++) if (s <= S_[q]) return U[q - 1] + (s - S_[q - 1]) / (S_[q] - S_[q - 1]) * (U[q] - U[q - 1]);
      return U[U.length - 1];
    };
    let soc = cfg.SOC0, ccActif = cfg.iCC >= 0 && cfg.Rcc > 0 && soc > 0, tFinCC = -1;
    const dtImage = cfg.tFin / cfg.nImages;
    const images = new Uint8Array((cfg.nImages + 2) * N);
    const tImages = [];
    const serie = { t: [], Tmax: [], nEmb: [], Tentree: [], Tsortie: [], Qgly: [], Qchiller: [], Tmoy: [] };
    const suivies = cfg.suivies || [];                 // cellules suivies à pleine précision (à chaque pas global)
    const suivi = { t: [0], T: Array.from(suivies, () => [cfg.T0]) };
    let nImg = 0, tImg = 0;
    let Echim = 0, Ecc = 0, Egly = 0, Ejoule = 0, Echiller = 0;
    const Estock0 = N * mcp * (cfg.T0 + K0);
    let t = 0, pasGlob = 0, sousPas = 0;
    let actif = true;
    let dernierTsort = TsK - K0, dernierQ = 0, dernierQch = 0;
    const enregistrer = () => {
      const base = nImg * N;
      let tm = -1e9, ne = 0, sm = 0;
      for (let i = 0; i < N; i++) {
        const Tc = T[i] - K0;
        const v = Math.round((Tc - qOff) / qRes);
        images[base + i] = v <= 0 ? 0 : v >= 255 ? 255 : v;
        if (Tc > tm) tm = Tc;
        if (a[i] > 0.5) ne++;
        sm += Tc;
      }
      tImages.push(t);
      serie.t.push(t); serie.Tmax.push(tm); serie.nEmb.push(ne); serie.Tentree.push(TsK - K0); serie.Tsortie.push(dernierTsort);
      serie.Qgly.push(dernierQ); serie.Qchiller.push(dernierQch); serie.Tmoy.push(sm / N);
      nImg++;
    };
    enregistrer();
    tImg = dtImage;
    while (t < cfg.tFin - 1e-9) {
      const dt = Math.min(actif ? cfg.dtActif : cfg.dtMax, cfg.tFin - t);
      // 1) glycol : marche le long de chaque ruban (températures de début de pas)
      let Qgly = 0, sommeSortie = 0;
      for (let r = 0; r < cfg.stations.length; r++) {
        const st = cfg.stations[r];
        let Tg = TsK;
        for (let s = 0; s < st.length; s += 2) {
          const iA = st[s], iB = st[s + 1];
          let Gsum = 0;
          if (iA >= 0) Gsum += cfg.Gcell;
          if (iB >= 0) Gsum += cfg.Gcell;
          let ph;
          if (cfg.glycolFixe) ph = cfg.phiFixe;
          else if (cfg.Cruban <= 0) ph = 0;
          else { const ntu = Gsum / cfg.Cruban; ph = ntu < 1e-9 ? 1 : (1 - Math.exp(-ntu)) / ntu; }
          let Q = 0;
          if (iA >= 0) { Tgl[iA] = Tg; phi[iA] = ph; Q += cfg.Gcell * ph * (T[iA] - Tg); }
          if (iB >= 0) { Tgl[iB] = Tg; phi[iB] = ph; Q += cfg.Gcell * ph * (T[iB] - Tg); }
          if (!cfg.glycolFixe && cfg.Cruban > 0) Tg += Q / cfg.Cruban;
          Qgly += Q;
        }
        sommeSortie += Tg;
      }
      const TrK = sommeSortie / cfg.stations.length;   // retour mélangé vers le chiller
      dernierTsort = TrK - K0;
      dernierQ = Qgly;
      // 2) échanges avec les voisines : flux explicite gelé sur le pas
      //    (Σ_i Σ_j G_ij (T_j - T_i) = 0 : l'énergie échangée entre cellules est conservée exactement)
      for (let i = 0; i < N; i++) {
        let s = 0;
        for (let k = cfg.vDeb[i]; k < cfg.vDeb[i + 1]; k++) s += cfg.vG[k] * T[cfg.vIdx[k]];
        S[i] = s - Gs[i] * T[i];
      }
      const qj = jT ? 0.5 * (joule(t) + joule(t + dt)) : 0;
      // 3) intégration locale de chaque cellule
      let maxRate = 0;
      for (let i = 0; i < N; i++) {
        let Ti = T[i], ci = c[i], ai = a[i], tl = 0;
        const Gc = cfg.Gcell * phi[i], Tg = Tgl[i], qv = S[i] + qj;
        const hStab = 0.2 * mcp / (Gc + 1e-12);
        const estCC = i === cfg.iCC;
        let premier = true;
        while (tl < dt - 1e-12) {
          const rI = cfg.AI * Math.exp(-cfg.EI / (R * Ti)) * ci;
          const rII = cfg.AII * Math.exp(-cfg.EII / (R * Ti)) * Math.pow(1 - ai, cfg.nII);
          const Qch = cfg.m * (cfg.HI * rI + cfg.HII * rII);
          let Qcc = 0, dsoc = 0;
          if (estCC && ccActif) {
            if (soc <= 0 || ai >= 0.5) { ccActif = false; tFinCC = t + tl; }
            else { const U = ocv(soc); const I = U / (cfg.Rint + cfg.Rcc); Qcc = U * I; dsoc = -I / (3600 * cfg.capAh); }
          }
          const Qgl = Gc * (Ti - Tg);
          const dT = (Qch + Qcc - Qgl + qv) / mcp;
          let h = Math.min(dt - tl, hStab);
          if (dT !== 0) h = Math.min(h, cfg.dTmax / Math.abs(dT));
          if (ci > 1e-9 && rI > 0) h = Math.min(h, 0.005 / rI);
          if (1 - ai > 1e-9 && rII > 0) h = Math.min(h, 0.002 / rII);
          if (dsoc !== 0) h = Math.min(h, 0.002 / Math.abs(dsoc));
          h = Math.max(h, 1e-6);
          if (tEmb[i] < 0 && Qch / mcp >= 1) tEmb[i] = t + tl;
          Ti += dT * h;
          ci = Math.max(0, ci - rI * h);
          ai = Math.min(1, ai + rII * h);
          if (dsoc !== 0) soc = Math.max(0, soc + dsoc * h);
          Echim += Qch * h; Ecc += Qcc * h; Egly += Qgl * h;
          if (Ti > Tmax[i]) { Tmax[i] = Ti; tTmax[i] = t + tl + h; }
          if (premier) { const ar = Math.abs(dT); if (ar > maxRate) maxRate = ar; premier = false; }
          tl += h; sousPas++;
        }
        Tn[i] = Ti; c[i] = ci; a[i] = ai;
      }
      Ejoule += qj * N * dt;
      T.set(Tn);
      // 4) chiller : ramène le glycol à la consigne dans la limite de sa puissance
      if (ch && Ctot > 0) {
        const Qc = Math.max(0, Math.min(ch.Qmax, Ctot * (TrK - (ch.Tset + K0))));
        TsK = TrK - Qc / Ctot;
        dernierQch = Qc;
        Echiller += Qc * dt;
      }
      t += dt; pasGlob++;
      if (suivies.length) { suivi.t.push(t); for (let q = 0; q < suivies.length; q++) suivi.T[q].push(T[suivies[q]] - K0); }
      actif = maxRate > 0.05 || ccActif;
      if (t >= tImg - 1e-9 && nImg <= cfg.nImages) { enregistrer(); tImg += dtImage; }
      if (progres && pasGlob % 50 === 0) progres(t / cfg.tFin);
    }
    if (tImages[tImages.length - 1] < t - 1e-9) enregistrer();
    let Estock = 0;
    for (let i = 0; i < N; i++) Estock += mcp * T[i];
    Estock -= Estock0;
    const emb = new Uint8Array(N);
    let nEmb = 0;
    for (let i = 0; i < N; i++) if (a[i] > 0.5) { emb[i] = 1; nEmb++; }
    return {
      N, nImages: nImg, images: images.subarray(0, nImg * N), tImages: Float64Array.from(tImages), qOff, qRes,
      Tmax: Float64Array.from(Tmax, x => x - K0), tTmax, tEmb, emb, nEmb,
      serie, suivi, socFin: soc, tFinCC, pasGlob, sousPas,
      bilan: { Echim, Ecc, Ejoule, Egly, Echiller, Estock, ecart: Estock - (Echim + Ecc + Ejoule - Egly) },
    };
  }


  // Couronnes de voisinage autour d'une cellule (parcours en largeur du graphe des voisines)
  function couronnes(geo, i0, nMax) {
    const dist = new Int32Array(geo.N).fill(-1);
    dist[i0] = 0;
    const res = [[i0]];
    let front = [i0];
    for (let d = 1; d <= nMax && front.length; d++) {
      const suiv = [];
      for (const i of front) for (const [j] of geo.voisins[i]) if (dist[j] < 0) { dist[j] = d; suiv.push(j); }
      res.push(suiv);
      front = suiv;
    }
    return res;
  }

  // Emplacements types pour le court-circuit
  function emplacement(geo, type) {
    const proche = (x, y, filtre) => {
      let best = -1, dmin = Infinity;
      for (let i = 0; i < geo.N; i++) {
        if (filtre && !filtre(i)) continue;
        const d = (geo.xs[i] - x) ** 2 + (geo.ys[i] - y) ** 2;
        if (d < dmin) { dmin = d; best = i; }
      }
      return best;
    };
    const m = Math.floor(geo.nMod / 2) - (geo.nMod > 1 && geo.nMod % 2 === 0 ? 1 : 0);
    const dansMod = i => geo.mod[i] === m;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < geo.N; i++) if (dansMod(i)) {
      x0 = Math.min(x0, geo.xs[i]); x1 = Math.max(x1, geo.xs[i]); y0 = Math.min(y0, geo.ys[i]); y1 = Math.max(y1, geo.ys[i]);
    }
    const xm = (x0 + x1) / 2, ym = (y0 + y1) / 2;
    switch (type) {
      case 'centre': return proche(xm, ym, dansMod);
      case 'bord': return proche(xm, y0, dansMod);
      case 'coin': return proche(x0, y0, dansMod);
      case 'entree': return proche(x0, ym, dansMod);
      case 'sortie': return proche(x1, ym, dansMod);
      default: return Math.floor(Math.random() * geo.N);
    }
  }

  // Position lisible d'une cellule
  function decrire(geo, i) {
    const nc = geo.index[geo.mod[i]][geo.row[i]].length;
    const u = geo.col[i] / Math.max(1, nc - 1);
    const pos = u < 0.2 ? 'près de l’entrée du glycol' : u > 0.8 ? 'près de la sortie du glycol' : 'au milieu du ruban';
    const bord = geo.row[i] === 0 || geo.row[i] === geo.index[geo.mod[i]].length - 1 || geo.col[i] === 0 || geo.col[i] === nc - 1;
    return { module: geo.mod[i] + 1, rangee: geo.row[i] + 1, colonne: geo.col[i] + 1, nVoisines: geo.voisins[i].length, pos, bord };
  }

  // Création du Web Worker à partir du code source du moteur (fonctionne aussi en file://)
  function creerWorker() {
    const code = `${simulerPack.toString()}
      onmessage = (e) => {
        try {
          const r = simulerPack(e.data, (p) => postMessage({ type: 'progres', p }));
          postMessage({ type: 'fin', r }, [r.images.buffer]);
        } catch (err) { postMessage({ type: 'erreur', message: String(err && err.message || err) }); }
      };`;
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    return new Worker(url);
  }

  const api = { FORMATS, PACKS, formatPerso, packPerso, construireGeometrie, parametresThermiques, configurer, simulerPack, creerWorker, couronnes, emplacement, decrire };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Pack = api;
})(typeof window !== 'undefined' ? window : this);
