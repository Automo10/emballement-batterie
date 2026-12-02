/*
 * modele.js — Emballement thermique d'une cellule 2170 (Tesla Model 3/Y)
 * Projet Transferts Thermiques GM4 — INSA Strasbourg 2026-2027
 *
 * Modèle 0D (capacitif) par cellule :
 *   m cp dT/dt = Q_chim + Q_cc - Q_pertes
 *   Q_chim : 2 étapes d'Arrhenius (Chen et al., J. Electrochem. Soc. 168, 010502, 2021)
 *   Q_cc   : effet Joule d'un court-circuit interne (scénario « court-circuit »)
 *   Q_pertes : four (convection naturelle/forcée + rayonnement)
 *              ou pack (ruban à glycol + conduction vers les cellules voisines)
 *
 * Toutes les grandeurs internes sont en unités SI (K, W, J, s, m).
 * Utilisable dans le navigateur (window.Modele) et dans Node (module.exports).
 */
(function (root) {
  'use strict';

  const R = 8.314462618;        // J/(mol.K)
  const SIGMA = 5.670374419e-8; // W/(m².K⁴)
  const G0 = 9.81;              // m/s²
  const K0 = 273.15;

  // ---------------------------------------------------------------------------
  // Paramètres par défaut (sources dans le rapport, section « Données »)
  // ---------------------------------------------------------------------------
  const DEFAUTS = {
    // Cellule Tesla 2170 (Panasonic NCA)
    D: 0.021,          // m, diamètre
    H: 0.070,          // m, hauteur
    m: 0.070,          // kg, masse (démontage EVTV)
    cp: 928,           // J/(kg.K), chaleur massique (Chen et al. 2021)
    kr: 1.0,           // W/(m.K), conductivité radiale (Chen et al. 2021)
    condInterne: 1,    // 1 = ajoute la résistance de conduction interne 1/(8 pi kr H)
    eps: 0.8,          // émissivité de la gaine
    capAh: 4.8,        // Ah (Ricardo 2018)
    Rint: 0.025,       // ohm, résistance interne DC (Ricardo 2018)
    SOC0: 1.0,         // état de charge initial

    // Cinétique 2 étapes (Chen et al. 2021, modèle 0D)
    AI: 1.124e14,  EI: 1.351e5,  HI: 5.104e4,   // 1/s, J/mol, J/kg  (étape I : SEI)
    AII: 6.387e11, EII: 1.316e5, HII: 6.527e5,  // (étape II : anode/cathode/électrolyte)
    nII: 7.5,                                   // ordre de l'étape II
    T2: 143,           // °C, fin de l'étape I / début étape II (essai ARC), pour information

    // Scénario four
    Tfour: 130,        // °C
    vAir: 0,           // m/s (0 = convection naturelle seule)
    T0: 25,            // °C, température initiale des cellules

    // Pack : ruban de refroidissement (micro-canaux, glycol 50/50)
    debitPack: 35,     // L/min, débit total de glycol dans le pack
    nRubans: 28,       // rubans en parallèle (4 modules x 7)
    cellsParRuban: 164,// cellules refroidies par un ruban
    Hr: 0.055,         // m, hauteur du ruban
    eRuban: 0.002,     // m, épaisseur extérieure du ruban
    eParoi: 0.00035,   // m, épaisseur de paroi aluminium
    nCanaux: 12,       // nombre de micro-canaux
    lCanal: 0.004,     // m, largeur d'un micro-canal
    kAl: 180,          // W/(m.K), alliage d'aluminium
    eColle: 0.0002,    // m, épaisseur de colle thermique
    kColle: 1.0,       // W/(m.K)
    Acontact: 6.93e-4, // m², surface de contact cellule/ruban
    eBoitier: 0.0002,  // m, boîtier acier
    kBoitier: 14,      // W/(m.K)
    rhoGly: 1065, cpGly: 3300, muGly: 3.4e-3, kGly: 0.38, // glycol 50/50 à 25 °C
    Tgly: 25,          // °C, température d'entrée du glycol

    // Voisinage
    pas: 0.023,        // m, entraxe entre deux cellules voisines
    kRemp: 0.06,       // W/(m.K), matériau de remplissage entre cellules
    nCellules: 9,      // cellules dans la rangée

    // Court-circuit interne
    Risc: 0.05,        // ohm

    // Simulation
    tFin: 3600,        // s
  };

  // OCV approchée d'une cellule NCA en fonction de l'état de charge
  const OCV_SOC = [0, 0.1, 0.2, 0.5, 0.8, 1.0];
  const OCV_V = [3.00, 3.40, 3.50, 3.65, 3.95, 4.18];
  function ocv(soc) {
    if (soc <= 0) return OCV_V[0];
    if (soc >= 1) return OCV_V[OCV_V.length - 1];
    for (let i = 1; i < OCV_SOC.length; i++) {
      if (soc <= OCV_SOC[i]) {
        const f = (soc - OCV_SOC[i - 1]) / (OCV_SOC[i] - OCV_SOC[i - 1]);
        return OCV_V[i - 1] + f * (OCV_V[i] - OCV_V[i - 1]);
      }
    }
    return OCV_V[OCV_V.length - 1];
  }

  // ---------------------------------------------------------------------------
  // Propriétés de l'air sec à 1 atm (lois de Sutherland), T en K
  // ---------------------------------------------------------------------------
  function proprietesAir(T) {
    const mu = 1.716e-5 * Math.pow(T / 273.15, 1.5) * (273.15 + 110.4) / (T + 110.4);
    const k = 0.0241 * Math.pow(T / 273.15, 1.5) * (273.15 + 194) / (T + 194);
    const rho = 101325 / (287.05 * T);
    const cp = 1007;
    const nu = mu / rho, alpha = k / (rho * cp);
    return { mu, k, rho, cp, nu, alpha, Pr: nu / alpha };
  }

  // Géométrie de la cellule
  function geometrie(p) {
    const Alat = Math.PI * p.D * p.H;
    const Adisque = Math.PI * p.D * p.D / 4;
    const V = Adisque * p.H;
    return { Alat, Adisque, V, Afour: Alat + Adisque, rho: p.m / V };
  }

  // ---------------------------------------------------------------------------
  // Four : coefficient de convection autour de la cellule (verticale)
  //   naturelle : Churchill & Chu (plaque verticale, L = H)
  //   forcée    : Churchill & Bernstein (cylindre en écoulement transversal, D)
  //   mixte     : h = (hN³ + hF³)^(1/3)
  // ---------------------------------------------------------------------------
  function convectionFour(TsK, TinfK, p) {
    const dT = Math.abs(TsK - TinfK);
    const Tf = 0.5 * (TsK + TinfK);
    const a = proprietesAir(Tf);
    const L = p.H;
    const Ra = G0 * (1 / Tf) * dT * L * L * L / (a.nu * a.alpha);
    const NuN = Math.pow(0.825 + 0.387 * Math.pow(Ra, 1 / 6) /
      Math.pow(1 + Math.pow(0.492 / a.Pr, 9 / 16), 8 / 27), 2);
    const hN = NuN * a.k / L;
    let Re = 0, NuF = 0, hF = 0;
    if (p.vAir > 0) {
      Re = p.vAir * p.D / a.nu;
      NuF = 0.3 + 0.62 * Math.sqrt(Re) * Math.cbrt(a.Pr) /
        Math.pow(1 + Math.pow(0.4 / a.Pr, 2 / 3), 0.25) *
        Math.pow(1 + Math.pow(Re / 282000, 5 / 8), 4 / 5);
      hF = NuF * a.k / p.D;
    }
    const h = Math.cbrt(hN * hN * hN + hF * hF * hF);
    const hRad = p.eps * SIGMA * (TsK * TsK + TinfK * TinfK) * (TsK + TinfK);
    return { h, hN, hF, hRad, Ra, NuN, Re, NuF, Pr: a.Pr, kAir: a.k, Tf };
  }

  function pertesFour(TK, p, geo) {
    const TinfK = p.Tfour + K0;
    const c = convectionFour(TK, TinfK, p);
    const Qconv = c.h * geo.Afour * (TK - TinfK);
    const Qrad = p.eps * SIGMA * geo.Afour * (Math.pow(TK, 4) - Math.pow(TinfK, 4));
    return { Q: Qconv + Qrad, Qconv, Qrad, conv: c };
  }

  // ---------------------------------------------------------------------------
  // Pack : refroidissement par ruban à glycol et couplage entre voisines
  // ---------------------------------------------------------------------------
  function refroidissement(p) {
    const QvRuban = Math.max(p.debitPack, 0) / 60000 / p.nRubans; // m³/s
    const hCan = p.eRuban - 2 * p.eParoi;               // épaisseur interne du canal
    const Aflux = p.nCanaux * p.lCanal * hCan;          // section de passage
    const Pm = p.nCanaux * 2 * (p.lCanal + hCan);       // périmètre mouillé
    const Dh = 4 * Aflux / Pm;
    const v = QvRuban / Aflux;
    const Re = p.rhoGly * v * Dh / p.muGly;
    const Pr = p.cpGly * p.muGly / p.kGly;
    const Ltube = p.cellsParRuban / 2 * p.pas;          // cellules des deux côtés
    let Nu, regime, Gz = 0, f = 0;
    if (Re < 2300) {
      Gz = Re * Pr * Dh / Ltube;                        // nombre de Graetz
      Nu = 3.66 + 0.0668 * Gz / (1 + 0.04 * Math.pow(Gz, 2 / 3)); // Hausen
      regime = 'laminaire';
    } else {
      f = Math.pow(0.79 * Math.log(Re) - 1.64, -2);     // Petukhov
      Nu = (f / 8) * (Re - 1000) * Pr / (1 + 12.7 * Math.sqrt(f / 8) * (Math.pow(Pr, 2 / 3) - 1)); // Gnielinski
      regime = Re < 1e4 ? 'transitoire' : 'turbulent';
    }
    const h = Nu * p.kGly / Dh;
    const Aconv = Pm * Ltube / p.cellsParRuban;         // surface mouillée par cellule
    const Rconv = 1 / (h * Aconv);
    const Rparoi = p.eParoi / (p.kAl * p.Acontact);
    const Rcolle = p.eColle / (p.kColle * p.Acontact);
    const Rboitier = p.eBoitier / (p.kBoitier * p.Acontact);
    const Rint = p.condInterne ? 1 / (8 * Math.PI * p.kr * p.H) : 0; // conduction interne (T moyenne -> paroi)
    const Rtot = Rint + Rboitier + Rcolle + Rparoi + Rconv;
    const Gcell = 1 / Rtot;                             // cellule -> glycol (W/K)
    const C = p.rhoGly * QvRuban * p.cpGly;             // débit de capacité thermique (W/K)
    const NTU = C > 0 ? Gcell / C : Infinity;
    const phi = C > 0 ? (NTU < 1e-9 ? 1 : (1 - Math.exp(-NTU)) / NTU) : 0;
    const Geff = Gcell * phi;                           // limité par l'échauffement du glycol
    const Uc = Gcell / p.Acontact;                      // conductance surfacique au contact

    // Ailette : paroi du ruban reliant deux voisines du même côté
    const Aw = p.eParoi * p.Hr;
    const hEff = h * phi;
    const mAil = Math.sqrt(hEff / (p.kAl * p.eParoi));
    const x = mAil * p.pas;
    const Grib0 = x > 1e-9 ? p.kAl * Aw * mAil / Math.sinh(x) : p.kAl * Aw / p.pas;
    const Grib = 1 / (1 / Grib0 + 2 * (Rcolle + Rboitier));

    // Matériau de remplissage : facteur de forme entre deux cylindres parallèles
    const argCh = (2 * p.pas * p.pas - p.D * p.D) / (p.D * p.D);
    const S = 2 * Math.PI * p.H / Math.acosh(Math.max(argCh, 1 + 1e-9));
    const Grem = p.kRemp * S;
    const Gvoisin = Grib + Grem;

    return {
      QvRuban, debitRubanLmin: QvRuban * 60000, hCan, Aflux, Pm, Dh, v, Re, Pr, Gz, f, Nu, regime,
      h, Aconv, Ltube, Rconv, Rparoi, Rcolle, Rboitier, Rint, Rtot, Gcell, C, NTU, phi, Geff, Uc,
      mAil, Grib, S, Grem, Gvoisin,
    };
  }

  // Nombre de Biot de la cellule (critère de validité du modèle 0D)
  function biot(hTot, p) {
    const geo = geometrie(p);
    const Lc = geo.V / geo.Alat;   // = D/4 pour un cylindre long
    return { Bi: hTot * Lc / p.kr, Lc };
  }

  // Puissance chimique au démarrage (c = 1, alpha = 0), pour le diagramme de Semenov
  function puissanceChimique(TK, p, c = 1, a = 0) {
    const rI = p.AI * Math.exp(-p.EI / (R * TK)) * c;
    const rII = p.AII * Math.exp(-p.EII / (R * TK)) * Math.pow(Math.max(1 - a, 0), p.nII);
    return p.m * (p.HI * rI + p.HII * rII);
  }

  // ---------------------------------------------------------------------------
  // Simulation temporelle (Euler explicite à pas adaptatif)
  //   scenario = 'four' : une cellule seule dans une étuve à Tfour
  //   scenario = 'pack' : rangée de nCellules, court-circuit sur la cellule centrale
  // ---------------------------------------------------------------------------
  function simuler(pIn, scenario, opts) {
    const p = Object.assign({}, DEFAUTS, pIn || {});
    opts = Object.assign({ dtMax: scenario === 'four' ? 2 : 0.5, dTmax: 0.25, sortie: 2, dTsortie: 4,
      arretSiEmballement: false, seuilEmballement: 300 }, opts || {});
    const geo = geometrie(p);
    const N = scenario === 'four' ? 1 : Math.max(1, Math.round(p.nCellules));
    const iDec = scenario === 'four' ? -1 : Math.floor(N / 2);  // cellule déclenchée
    const refr = scenario === 'pack' ? refroidissement(p) : null;
    const mcp = p.m * p.cp;
    const TglyK = p.Tgly + K0;
    const T2K = p.T2 + K0;

    const T = new Float64Array(N).fill(p.T0 + K0);
    const c = new Float64Array(N).fill(1);
    const a = new Float64Array(N).fill(0);
    let soc = p.SOC0;
    let ccActif = scenario === 'pack' && p.Risc > 0 && soc > 0;

    const dT = new Float64Array(N), dc = new Float64Array(N), da = new Float64Array(N);
    const Tmax = new Float64Array(N).fill(p.T0 + K0);
    const tTmax = new Float64Array(N);
    const tEmb = new Float64Array(N).fill(NaN);   // instant où l'auto-échauffement chimique >= 1 K/s
    const tT2 = new Float64Array(N).fill(NaN);    // instant où T >= T2
    let Echim = 0, Ecc = 0, Eperte = 0, Erad = 0, Econv = 0;
    let dsoc = 0, Qcc = 0, Icc = 0, tFinCC = NaN;

    const tS = [], TS = [], QgS = [], QpS = [], socS = [];
    let tSortie = 0;
    const Tdernier = new Float64Array(N);
    const pousser = (t, Qg, Qp) => {
      tS.push(t); TS.push(Array.from(T, x => x - K0)); QgS.push(Qg); QpS.push(Qp); socS.push(soc);
      for (let i = 0; i < N; i++) Tdernier[i] = T[i];
    };
    const ecartSortie = () => { for (let i = 0; i < N; i++) if (Math.abs(T[i] - Tdernier[i]) > opts.dTsortie) return true; return false; };

    let t = 0, nPas = 0;
    const tFin = scenario === 'four' && !(pIn && pIn.tFin) ? 6 * 3600 : p.tFin;
    let QgD = 0, QpD = 0;
    while (t < tFin) {
      // --- taux de variation ---
      let QgTot = 0, QpTot = 0;
      Qcc = 0; Icc = 0; dsoc = 0;
      // Le court-circuit cesse quand la cellule est vide (SOC = 0) ou détruite
      // (étape II consommée à plus de 50 %).
      if (ccActif && (soc <= 0 || a[iDec] >= 0.5)) { ccActif = false; tFinCC = t; }
      if (ccActif) {
        const U = ocv(soc);
        Icc = U / (p.Rint + p.Risc);
        Qcc = U * Icc;
        dsoc = -Icc / (3600 * p.capAh);
      }
      let QradD = 0, QconvD = 0;
      for (let i = 0; i < N; i++) {
        const Ti = T[i];
        const rI = p.AI * Math.exp(-p.EI / (R * Ti)) * c[i];
        const rII = p.AII * Math.exp(-p.EII / (R * Ti)) * Math.pow(1 - a[i], p.nII);
        dc[i] = -rI; da[i] = rII;
        const Qchim = p.m * (p.HI * rI + p.HII * rII);
        let Qperte;
        if (scenario === 'four') {
          const pf = pertesFour(Ti, p, geo);
          Qperte = pf.Q; QradD = pf.Qrad; QconvD = pf.Qconv;
        } else {
          Qperte = refr.Geff * (Ti - TglyK);
          if (i > 0) Qperte += refr.Gvoisin * (Ti - T[i - 1]);
          if (i < N - 1) Qperte += refr.Gvoisin * (Ti - T[i + 1]);
        }
        const Q = Qchim + (i === iDec ? Qcc : 0) - Qperte;
        dT[i] = Q / mcp;
        if (isNaN(tEmb[i]) && Qchim / mcp >= 1) tEmb[i] = t;   // auto-échauffement >= 1 °C/s
        QgTot += Qchim + (i === iDec ? Qcc : 0);
        if (scenario === 'four') QpTot += Qperte; else QpTot += refr.Geff * (Ti - TglyK);
      }
      QgD = QgTot; QpD = QpTot;

      // --- pas de temps adaptatif ---
      let dt = Math.min(opts.dtMax, tFin - t);
      for (let i = 0; i < N; i++) {
        if (dT[i] !== 0) dt = Math.min(dt, opts.dTmax / Math.abs(dT[i]));
        if (c[i] > 1e-9 && dc[i] !== 0) dt = Math.min(dt, 0.005 / Math.abs(dc[i]));
        if (1 - a[i] > 1e-9 && da[i] !== 0) dt = Math.min(dt, 0.002 / Math.abs(da[i]));
      }
      if (dsoc !== 0) dt = Math.min(dt, 0.002 / Math.abs(dsoc));
      dt = Math.max(dt, 1e-7);

      // --- intégration ---
      for (let i = 0; i < N; i++) {
        T[i] += dT[i] * dt;
        c[i] = Math.max(0, c[i] + dc[i] * dt);
        a[i] = Math.min(1, a[i] + da[i] * dt);
        if (T[i] > Tmax[i]) { Tmax[i] = T[i]; tTmax[i] = t + dt; }
        if (isNaN(tT2[i]) && T[i] >= T2K) tT2[i] = t + dt;
      }
      if (dsoc !== 0) soc = Math.max(0, soc + dsoc * dt);
      Echim += (QgTot - Qcc) * dt; Ecc += Qcc * dt; Eperte += QpTot * dt;
      Erad += QradD * dt; Econv += QconvD * dt;
      t += dt; nPas++;

      if (t >= tSortie || ecartSortie()) { pousser(t, QgD, QpD); tSortie = t + opts.sortie; }
      if (opts.arretSiEmballement && Tmax.some(x => x - K0 > opts.seuilEmballement) && dT.every(x => x < 0)) break;
      if (nPas > 5e6) break;
    }
    pousser(t, QgD, QpD);

    // Bilan d'énergie global : somme(m cp dT) = Echim + Ecc - Eperte (glycol/four)
    let Estock = 0;
    for (let i = 0; i < N; i++) Estock += mcp * (T[i] - (p.T0 + K0));
    const emb = Array.from(a, x => x > 0.5);   // étape II majoritairement consommée

    return {
      p, scenario, N, iDec, refr, geo,
      t: tS, T: TS, Qgen: QgS, Qperte: QpS, soc: socS,
      Tmax: Array.from(Tmax, x => x - K0), tTmax: Array.from(tTmax),
      tEmb: Array.from(tEmb), tT2: Array.from(tT2), emballement: emb,
      nEmballement: emb.filter(Boolean).length,
      tFinCC, socFin: soc, nPas, tFinal: t,
      bilan: { Echim, Ecc, Eperte, Erad, Econv, Estock, ecart: Estock - (Echim + Ecc - Eperte) },
    };
  }

  // ---------------------------------------------------------------------------
  // Analyse de Semenov (quasi-statique, sans consommation des réactifs)
  // ---------------------------------------------------------------------------
  // Pertes en fonction de T pour une température ambiante Ta (K)
  function pertesSemenov(TK, TaK, p, scenario, refr) {
    if (scenario === 'four') {
      const geo = geometrie(p);
      const pf = pertesFour(TK, Object.assign({}, p, { Tfour: TaK - K0 }), geo);
      return pf.Q;
    }
    const r = refr || refroidissement(p);
    return (r.Geff + 2 * r.Gvoisin) * (TK - TaK);   // voisines supposées froides
  }

  // Écart maximal (pertes - production) au-dessus de Ta : > 0 => équilibre stable
  function margeSemenov(TaK, p, scenario, Qext, refr) {
    let best = -Infinity, Tbest = TaK;
    for (let dTx = 0; dTx <= 150; dTx += 0.1) {
      const TK = TaK + dTx;
      const F = pertesSemenov(TK, TaK, p, scenario, refr) - puissanceChimique(TK, p) - (Qext || 0);
      if (F > best) { best = F; Tbest = TK; }
    }
    return { marge: best, Tstable: Tbest };
  }

  // Température de four critique selon Semenov (°C)
  function fourCritiqueSemenov(pIn) {
    const p = Object.assign({}, DEFAUTS, pIn || {});
    let lo = 40 + K0, hi = 250 + K0;
    for (let k = 0; k < 50; k++) {
      const mid = 0.5 * (lo + hi);
      if (margeSemenov(mid, p, 'four').marge > 0) lo = mid; else hi = mid;
    }
    // point de tangence
    const Tc = 0.5 * (lo + hi);
    const tg = trouverTangence(Tc, p, 'four', 0);
    return { Tcrit: Tc - K0, Ttangence: tg - K0 };
  }

  function trouverTangence(TaK, p, scenario, Qext, refr) {
    // T où (pertes - production) est maximal (≈ point de contact des courbes)
    return margeSemenov(TaK, p, scenario, Qext, refr).Tstable;
  }

  // Résistance de court-circuit critique selon Semenov (pack, Q_cc constant)
  function rCCCritiqueSemenov(pIn) {
    const p = Object.assign({}, DEFAUTS, pIn || {});
    const refr = refroidissement(p);
    const TaK = p.Tgly + K0;
    const Qcc = R_ => { const U = ocv(p.SOC0); return U * U / (p.Rint + R_); };
    let lo = 1e-4, hi = 1e3; // en ohm, recherche en log
    if (margeSemenov(TaK, p, 'pack', Qcc(hi), refr).marge <= 0) return { Rcrit: Infinity, Qcrit: Qcc(hi) };
    if (margeSemenov(TaK, p, 'pack', Qcc(lo), refr).marge > 0) return { Rcrit: 0, Qcrit: Qcc(lo) };
    for (let k = 0; k < 60; k++) {
      const mid = Math.sqrt(lo * hi);
      if (margeSemenov(TaK, p, 'pack', Qcc(mid), refr).marge > 0) hi = mid; else lo = mid;
    }
    const Rc = Math.sqrt(lo * hi);
    return { Rcrit: Rc, Qcrit: Qcc(Rc) };
  }

  // ---------------------------------------------------------------------------
  // Recherches de seuils par simulation (dichotomie)
  // ---------------------------------------------------------------------------
  function fourCritiqueSimulation(pIn, tFin) {
    const p = Object.assign({}, DEFAUTS, pIn || {});
    const emballe = Tf => simuler(Object.assign({}, p, { Tfour: Tf, tFin: tFin || 24 * 3600 }), 'four',
      { dtMax: 5, arretSiEmballement: true }).emballement[0];
    let lo = 80, hi = 200;
    if (emballe(lo)) return { Tcrit: lo, borne: 'inf' };
    if (!emballe(hi)) return { Tcrit: hi, borne: 'sup' };
    for (let k = 0; k < 14; k++) {
      const mid = 0.5 * (lo + hi);
      if (emballe(mid)) hi = mid; else lo = mid;
    }
    return { Tcrit: 0.5 * (lo + hi), lo, hi };
  }

  function rCCCritiqueSimulation(pIn) {
    const p = Object.assign({}, DEFAUTS, pIn || {});
    const emballe = Rr => { const s = simuler(Object.assign({}, p, { Risc: Rr }), 'pack',
      { arretSiEmballement: true }); return s.emballement[s.iDec]; };
    let lo = 1e-3, hi = 50;
    if (!emballe(lo)) return { Rcrit: 0 };
    if (emballe(hi)) return { Rcrit: Infinity };
    for (let k = 0; k < 30; k++) {
      const mid = Math.sqrt(lo * hi);
      if (emballe(mid)) lo = mid; else hi = mid;
    }
    return { Rcrit: Math.sqrt(lo * hi), lo, hi };
  }

  const api = {
    DEFAUTS, K0, R, SIGMA, ocv, proprietesAir, geometrie, convectionFour, pertesFour,
    refroidissement, biot, puissanceChimique, simuler, margeSemenov, fourCritiqueSemenov,
    rCCCritiqueSemenov, fourCritiqueSimulation, rCCCritiqueSimulation, pertesSemenov,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Modele = api;
})(typeof window !== 'undefined' ? window : this);
