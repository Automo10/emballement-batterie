/*
 * app-parcours.js — parcours guidé en 5 étapes autour de la vue 3D du pack
 *   1. Batterie (véhicule et format de cellule)   2. Lieu et sévérité du court-circuit
 *   3. Refroidissement                              4. Simulation du pack complet (animation 3D)
 *   5. Dimensionnement et choix du chiller
 */
(function () {
  'use strict';
  const M = window.Modele, P = window.Pack, C = window.Chiller, U = window.UI;
  const { $, nf, css, dureeTxt, horloge } = U;

  const MATERIAUX = [[0.026, 'Air immobile (λ = 0,026 W/m.K)'], [0.06, 'Mousse PU ignifugée (λ = 0,06)'],
    [0.25, 'Silicone (λ = 0,25)'], [1.0, 'Résine chargée (λ = 1,0)'], [2.0, 'Pâte très conductrice (λ = 2,0)']];
  const CH_PERSO = [
    { id: 'D', lab: 'Diamètre de la cellule', u: 'mm', min: 18, max: 50, step: 1, v: 30 },
    { id: 'H', lab: 'Hauteur de la cellule', u: 'mm', min: 50, max: 120, step: 1, v: 80 },
    { id: 'E', lab: 'Énergie visée pour le pack', u: 'kWh', min: 30, max: 100, step: 5, v: 75 },
  ];
  const CH_DEFAUT = [
    { id: 'Rcc', lab: 'Résistance du court-circuit', u: 'Ω', min: 0.005, max: 5, log: true, v: 0.05,
      aide: 'Plus elle est faible, plus le court-circuit est franc (perforation du séparateur, dendrite de lithium).' },
    { id: 'SOC', lab: 'État de charge de la batterie', u: '%', min: 5, max: 100, step: 5, v: 100 },
  ];
  const CH_REFR = [
    { id: 'debit', lab: 'Débit de glycol dans le pack', u: 'L/min', min: 0.5, max: 60, step: 0.5, v: 35 },
    { id: 'Tgly', lab: 'Température du glycol en entrée', u: '°C', min: 5, max: 45, step: 1, v: 25, aide: 'Elle est fixée par le chiller (étape 5).' },
    { id: 'kColle', lab: 'Conductivité de la colle cellule-ruban', u: 'W/m.K', min: 0.2, max: 3, step: 0.1, v: 1.0 },
    { id: 'kRemp', lab: 'Matériau entre les cellules', type: 'select', options: MATERIAUX, v: 0.06 },
    { id: 'duree', lab: 'Durée simulée', u: 'min', min: 5, max: 120, step: 5, v: 60 },
  ];
  const CH_CHILLER = [
    { id: 'T0c', lab: 'Batterie au branchement (recharge)', u: '°C', min: 20, max: 40, step: 0.5, v: 35 },
    { id: 'T0t', lab: 'Batterie au départ (circuit)', u: '°C', min: 20, max: 40, step: 0.5, v: 30 },
    { id: 'Tset', lab: 'Consigne du glycol en sortie de chiller', u: '°C', min: 5, max: 30, step: 1, v: 20 },
    { id: 'Qch', lab: 'Puissance du chiller étudié', u: 'kW', min: 2, max: 40, step: 0.5, v: 20 },
  ];
  const LIM_CHARGE = 45, LIM_CIRCUIT = 60;      // °C : limites de la fiche Panasonic (charge / décharge)
  const TITRES = ['', 'Choisir la batterie', 'Placer le court-circuit', 'Régler le refroidissement', 'Simuler le pack complet', 'Choisir le chiller'];

  const S = { etape: 1, choix: 'model3', pompe: true, iCC: -1, sim: null, anim: null, charge: null, vue: null, enCours: false };

  // ---------------------------------------------------------------------------
  // Configuration courante
  // ---------------------------------------------------------------------------
  function packCourant() {
    if (S.choix === 'perso') {
      const q = U.lire(CH_PERSO, 'q-');
      const fmt = P.formatPerso(q.D, q.H);
      return { pack: P.packPerso(fmt, q.E), fmt };
    }
    const pack = P.PACKS[S.choix];
    return { pack, fmt: P.FORMATS[pack.format] };
  }
  function reglages() {
    const r = U.lire(CH_REFR.filter(c => c.type !== 'select'), 'r-');
    r.kRemp = +$('r-kRemp').value;
    r.pompe = S.pompe;
    r.debitEff = S.pompe ? r.debit : 0;
    return r;
  }
  function defaut() { const d = U.lire(CH_DEFAUT, 'd-'); return { Rcc: d.Rcc, SOC: d.SOC / 100 }; }
  function thermique(debit, Tgly) {
    const r = reglages();
    return P.parametresThermiques(M, S.fmt, S.geo, S.pack, {
      debitPack: debit ?? r.debitEff, Tgly: Tgly ?? r.Tgly, kRemp: r.kRemp, kColle: r.kColle });
  }
  const energiePack = () => S.geo.N * S.fmt.capAh * S.fmt.Unom / 1000;

  // ---------------------------------------------------------------------------
  // Calcul dans un Web Worker (repli sur le fil principal si indisponible)
  // ---------------------------------------------------------------------------
  function calculer(cfg, surProgres) {
    return new Promise((resolve, reject) => {
      const local = () => setTimeout(() => { try { resolve(P.simulerPack(cfg, surProgres)); } catch (e) { reject(e); } }, 30);
      let w = null;
      try { w = P.creerWorker(); } catch (e) { w = null; }
      if (!w) { local(); return; }
      w.onmessage = (e) => {
        if (e.data.type === 'progres') surProgres(e.data.p);
        else if (e.data.type === 'fin') { w.terminate(); resolve(e.data.r); }
        else if (e.data.type === 'erreur') { w.terminate(); reject(new Error(e.data.message)); }
      };
      w.onerror = (e) => { e.preventDefault && e.preventDefault(); w.terminate(); local(); };
      w.postMessage(cfg);
    });
  }

  // ---------------------------------------------------------------------------
  // Étape 1 : batterie
  // ---------------------------------------------------------------------------
  function carteHTML(cle) {
    const pk = P.PACKS[cle], f = P.FORMATS[pk.format];
    const N = pk.ns * pk.np;
    return `<button class="carte-pack" role="radio" data-pack="${cle}" aria-checked="${S.choix === cle}">
      <span class="cp-nom">${pk.nom.replace('Tesla ', '')}</span>
      <span class="cp-format">cellule ${f.nom}</span>
      <span class="cp-chiffres">${nf(cle === 'model3' ? 4416 : cle === 'modelS' ? 7104 : 828)} cellules · ${f.chimie.split(' ')[0]}</span>
    </button>`;
  }
  function construireCartes() {
    $('cartes-packs').innerHTML = ['modelS', 'model3', 'modelY'].map(carteHTML).join('') +
      `<button class="carte-pack" role="radio" data-pack="perso" aria-checked="${S.choix === 'perso'}">
        <span class="cp-nom">Pack personnalisé</span><span class="cp-format">cellule à vos dimensions</span>
        <span class="cp-chiffres">diamètre, hauteur, énergie</span></button>`;
    $('cartes-packs').querySelectorAll('.carte-pack').forEach(b => b.addEventListener('click', () => {
      S.choix = b.dataset.pack;
      $('cartes-packs').querySelectorAll('.carte-pack').forEach(x => x.setAttribute('aria-checked', x === b ? 'true' : 'false'));
      $('perso').hidden = S.choix !== 'perso';
      majPack();
    }));
  }

  function svgFormats() {
    const liste = [['18650', P.FORMATS['18650']], ['2170', P.FORMATS['2170']], ['4680', P.FORMATS['4680']]];
    if (S.choix === 'perso') liste.push(['perso', S.fmt]);
    const k = 1.55, base = 150, ink2 = css('--ink2');
    let x0 = 8, svg = '', x = 0;
    for (const [cle, f] of liste) {
      const w = f.D * 1000 * k, h = f.H * 1000 * k, actif = (S.choix === 'perso' ? cle === 'perso' : S.fmt.nom === f.nom);
      const slot = Math.max(w, 80);
      x = x0 + (slot - w) / 2;
      const coul = actif ? css('--accent') : css('--axis');
      const e = Math.min(5, w * 0.12);
      svg += `<g><rect x="${x}" y="${base - h}" width="${w}" height="${h}" rx="${e}" fill="${actif ? css('--accent-soft') : 'none'}" stroke="${coul}" stroke-width="${actif ? 2 : 1.3}"/>
        <rect x="${x + w * 0.32}" y="${base - h - 3}" width="${w * 0.36}" height="3" rx="1" fill="${coul}"/>
        <text x="${x + w / 2}" y="${base + 15}" text-anchor="middle" font-size="11.5" font-weight="${actif ? 700 : 500}" fill="${actif ? css('--ink') : ink2}">${cle === 'perso' ? 'perso' : cle}</text>
        <text x="${x + w / 2}" y="${base + 28}" text-anchor="middle" font-size="10.5" fill="${ink2}">${nf(f.D * 1000, 0)} × ${nf(f.H * 1000, 0)} mm</text></g>`;
      x0 += slot + 18;
    }
    $('formats-svg').innerHTML = `<svg viewBox="0 0 ${Math.max(x0, 260)} ${base + 34}" role="img" aria-label="Formats de cellules à l'échelle">${svg}</svg>`;
  }

  function afficherFiche() {
    const f = S.fmt, pk = S.pack, g = S.geo;
    U.tuiles('fiche-cellule', [
      ['Format', f.nom, ''], ['Diamètre × hauteur', `${nf(f.D * 1000, 0)} × ${nf(f.H * 1000, 0)}`, 'mm'],
      ['Masse', nf(f.m * 1000, 0), 'g'], ['Capacité', nf(f.capAh, 1), 'Ah'],
      ['Énergie', nf(f.capAh * f.Unom, 1), 'Wh'], ['Résistance interne', nf(f.Rint * 1000, 0), 'mΩ'],
    ]);
    U.tuiles('fiche-pack', [
      ['Cellules', nf(g.N), ''], ['Montage', `${pk.ns}S ${pk.np}P`, ''],
      ['Énergie', nf(energiePack(), 1), 'kWh'], ['Masse des cellules', nf(g.N * f.m, 0), 'kg'],
      ['Rubans de glycol', nf(g.nRubTot), ''], ['Emprise', `${nf(g.longueur, 2)} × ${nf(g.largeur, 2)}`, 'm'],
    ]);
    $('note-pack').textContent = (pk.descr ? pk.descr + '. ' : '') + `Chimie : ${f.chimie}.` +
      (pk.plafonne ? ' Le pack est plafonné à 9 000 cellules pour que le calcul reste rapide.' : '');
    svgFormats();
    $('titre3d').textContent = `${pk.nom} · ${nf(g.N)} cellules ${f.nom}`;
  }

  function majPack() {
    const { pack, fmt } = packCourant();
    S.pack = pack; S.fmt = fmt;
    S.geo = P.construireGeometrie(pack, fmt);
    S.iCC = P.emplacement(S.geo, 'bord');
    S.vue.afficherPack(S.geo);
    S.vue.selectionner(S.iCC, false);
    S.vue.afficherMarqueur(S.etape >= 2);
    $('b-coupe').textContent = 'Cellule en coupe';
    invalider(true);
    afficherFiche();
    afficherDefaut();
    afficherRefr();
    if (S.etape === 5) U.differer('chiller', calculerChiller, 50);
  }

  // ---------------------------------------------------------------------------
  // Étape 2 : court-circuit
  // ---------------------------------------------------------------------------
  function afficherDefaut() {
    if (!S.geo || S.iCC < 0) return;
    const d = P.decrire(S.geo, S.iCC), f = S.fmt, df = defaut();
    $('info-defaut').innerHTML = `<b>Cellule n° ${nf(S.iCC + 1)}</b> · module ${d.module}, rangée ${d.rangee}, colonne ${d.colonne}<br>
      ${d.nVoisines} voisines directes, ${d.pos}${d.bord ? ', en bordure de module' : ''}.`;
    const U0 = M.ocv(df.SOC), I0 = U0 / (f.Rint + df.Rcc), P0 = U0 * I0;
    const th = thermique();
    const p = Object.assign({}, th.p, { Risc: df.Rcc, SOC0: df.SOC });
    const sem = M.rCCCritiqueSemenov(p);
    U.tuiles('tuiles-defaut', [
      ['Courant de court-circuit au départ', nf(I0, 1), 'A'],
      ['Puissance dissipée au départ', nf(P0, P0 < 10 ? 1 : 0), 'W'],
      ['Énergie électrique de la cellule', nf(f.capAh * 3600 * f.Unom * df.SOC / 1000, 0), 'kJ'],
      ['R<sub>cc</sub> critique (Semenov)', isFinite(sem.Rcrit) ? nf(sem.Rcrit, 3) : '> 5', 'Ω'],
    ]);
    const franc = isFinite(sem.Rcrit) && df.Rcc < sem.Rcrit;
    $('diag-defaut').className = 'pastille ' + (franc ? 'crit' : 'ok');
    $('diag-defaut').textContent = franc
      ? `R_cc = ${nf(df.Rcc, 3)} Ω < R_crit : le court-circuit est assez franc pour emballer la cellule (critère de Semenov).`
      : `R_cc = ${nf(df.Rcc, 3)} Ω > R_crit : le refroidissement devrait suffire, la simulation le confirmera.`;
  }

  // ---------------------------------------------------------------------------
  // Étape 3 : refroidissement
  // ---------------------------------------------------------------------------
  function afficherRefr() {
    if (!S.geo) return;
    const r = reglages(), th = thermique(), x = th.refr;
    $('r-debit').disabled = !S.pompe; $('r-debit-r').disabled = !S.pompe;
    $('pompe-on').setAttribute('aria-pressed', S.pompe); $('pompe-off').setAttribute('aria-pressed', !S.pompe);
    const ntuR = S.geo.cellsParRuban * x.Gcell / Math.max(x.C, 1e-9);
    U.tuiles('tuiles-refr', [
      ['Débit par ruban', S.pompe ? nf(x.debitRubanLmin, 2) : '0', 'L/min'],
      ['Reynolds dans un canal', S.pompe ? nf(x.Re, 0) : '0', S.pompe ? x.regime : 'glycol immobile'],
      ['h glycol (Hausen / Gnielinski)', S.pompe ? nf(x.h, 0) : '–', 'W/m².K'],
      ['G cellule → glycol', nf(x.Gcell, 3), 'W/K'],
      ['Efficacité du ruban ε', S.pompe ? nf(1 - Math.exp(-ntuR), 2) : '0', `NUT = ${S.pompe ? nf(ntuR, 2) : '∞'}`],
      ['G voisine (même rangée)', nf(th.Gv, 3), 'W/K'],
      ['G à travers le ruban', nf(th.Gx, 3), 'W/K'],
      ['G à travers le remplissage', nf(th.Grem, 3), 'W/K'],
    ]);
    const R = [['Conduction dans la cellule', x.Rint], ['Boîtier', x.Rboitier], ['Colle thermique', x.Rcolle],
      ['Paroi aluminium', x.Rparoi], ['Convection dans le glycol', x.Rconv]];
    const Rmax = Math.max(...R.map(z => z[1]));
    $('note-resist').textContent = `Total ${nf(x.Rtot, 3)} K/W, soit ${nf(x.Gcell, 3)} W/K par cellule. ` +
      (S.pompe ? `Le glycol d'un ruban s'échauffe de ${nf(S.geo.cellsParRuban * 5 / Math.max(x.C, 1e-9), 2)} K pour 5 W par cellule.` : 'Pompe arrêtée : le glycol ne renouvelle plus la chaleur.');
    U.dessiner('g-resist', {
      type: 'bar',
      data: { labels: R.map(z => z[0]), datasets: [{ label: 'Résistance (K/W)', data: R.map(z => z[1]),
        backgroundColor: R.map(z => z[1] === Rmax ? css('--accent') : css('--grey')), borderRadius: 3 }] },
      options: U.optionsBase('résistance thermique (K/W)', '', o => {
        o.indexAxis = 'y'; o.parsing = true;
        o.scales.y = { type: 'category', grid: { display: false }, ticks: { color: css('--ink2') } };
        o.scales.x.type = 'linear'; o.scales.x.min = 0;
        o.plugins.legend.display = false;
        o.interaction = { mode: 'nearest', intersect: true, axis: 'y' };
        o.plugins.tooltip.callbacks.label = ctx => `${nf(ctx.parsed.x, 3)} K/W (${nf(100 * ctx.parsed.x / x.Rtot, 0)} %)`;
        return o;
      }),
    });
  }

  // ---------------------------------------------------------------------------
  // Animation 3D (lecture des images calculées)
  // ---------------------------------------------------------------------------
  function majLegende(rampe) {
    $('leg-barre').style.background = Vue3D.degradeCSS(rampe);
    if (rampe === 'charge') {
      $('leg-min').textContent = '20 °C'; $('leg-max').textContent = '50 °C';
      $('leg-note').textContent = 'limite de charge : 45 °C';
    } else {
      $('leg-min').textContent = '25 °C'; $('leg-max').textContent = '850 °C';
      $('leg-note').innerHTML = '<span class="pastille-noire"></span> cellule consumée';
    }
  }
  function definirAnimation(res, rampe) {
    stopLecture();
    S.anim = res ? { res, rampe, k: 0 } : null;
    $('lecture3d').hidden = !res;
    majLegende(rampe || 'emb');
    if (!res) { S.vue.reinitialiserCouleurs(25, 'emb'); return; }
    $('curseur3d').max = res.nImages - 1;
    const tFin = res.tImages[res.nImages - 1];
    const v = [1, 5, 15, 30, 60, 120, 300].reduce((a, b) => Math.abs(b - tFin / 25) < Math.abs(a - tFin / 25) ? b : a);
    $('vitesse3d').value = String(v);
  }
  function afficherImage(k) {
    const a = S.anim;
    if (!a) return;
    k = Math.max(0, Math.min(a.res.nImages - 1, Math.round(k)));
    a.k = k;
    S.vue.colorerImage(a.res.images, k, a.res.N, { rampe: a.rampe, qOff: a.res.qOff, qRes: a.res.qRes, tEmb: a.res.tEmb, tImage: a.res.tImages[k] });
    $('curseur3d').value = k;
    $('temps3d').textContent = `t = ${horloge(a.res.tImages[k])}`;
  }
  let lecture = null;
  function stopLecture() {
    if (lecture) cancelAnimationFrame(lecture);
    lecture = null;
    $('b-jouer').textContent = '▶';
    $('b-jouer').setAttribute('aria-label', 'Lire l\'animation');
  }
  function jouer() {
    if (lecture) { stopLecture(); return; }
    const a = S.anim;
    if (!a) return;
    if (a.k >= a.res.nImages - 1) a.k = 0;
    $('b-jouer').textContent = '❚❚';
    $('b-jouer').setAttribute('aria-label', 'Mettre en pause');
    let tSim = a.res.tImages[a.k], prec = null;
    const pas = (ts) => {
      if (prec !== null) tSim += (ts - prec) / 1000 * +$('vitesse3d').value;
      prec = ts;
      const ti = a.res.tImages;
      let lo = 0, hi = ti.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ti[m] <= tSim) lo = m; else hi = m; }
      afficherImage(lo);
      if (tSim < ti[ti.length - 1]) lecture = requestAnimationFrame(pas); else { afficherImage(ti.length - 1); stopLecture(); }
    };
    lecture = requestAnimationFrame(pas);
  }

  // Résultats invalidés quand la configuration change
  function invalider(tout) {
    if (S.sim) {
      S.sim = null;
      $('resultats-sim').hidden = true;
      $('invite-sim').hidden = false;
    }
    if (tout) { S.charge = null; $('res-verif').innerHTML = ''; }
    if (S.anim) definirAnimation(null);
  }

  // ---------------------------------------------------------------------------
  // Étape 4 : simulation du pack complet
  // ---------------------------------------------------------------------------
  async function lancerSimulation(variante) {
    if (S.enCours) return;
    S.enCours = true;
    if (variante === 'pompeOff') { S.pompe = false; afficherRefr(); }
    const r = reglages(), df = defaut();
    const debit = S.pompe ? r.debit : 0;
    const { cfg, geo, th } = P.configurer(M, { pack: S.pack, fmt: S.fmt,
      reglages: { debitPack: debit, Tgly: r.Tgly, kRemp: r.kRemp, kColle: r.kColle, T0: r.Tgly },
      iCC: S.iCC, Rcc: df.Rcc, SOC0: df.SOC, tFin: r.duree * 60, nImages: 1200 });
    const cour = P.couronnes(geo, S.iCC, 3);
    cfg.suivies = Int32Array.from(cour.flat());
    $('lancer').disabled = true; $('comparer-pompe').disabled = true;
    $('progres').hidden = false;
    const t0 = performance.now();
    $('progres-barre').style.width = '0%';
    $('progres-txt').textContent = `calcul en cours (${nf(geo.N)} cellules)…`;
    let res;
    try {
      res = await calculer(cfg, p => {
        $('progres-barre').style.width = `${Math.round(100 * p)}%`;
        $('progres-txt').textContent = `calcul en cours : ${nf(100 * p, 0)} % (${nf(geo.N)} cellules)`;
      });
    } catch (e) {
      $('progres-txt').textContent = `Le calcul a échoué : ${e.message}`;
      $('lancer').disabled = false; $('comparer-pompe').disabled = false;
      S.enCours = false;
      return;
    }
    const duree = (performance.now() - t0) / 1000;
    $('progres').hidden = true; $('lancer').disabled = false; $('comparer-pompe').disabled = false;
    S.enCours = false;
    S.sim = { res, cfg, geo, th, cour, r: Object.assign({}, r, { debitEff: debit }), df, duree };
    afficherSimulation();
  }

  function afficherSimulation() {
    const { res, cour, r, df, th, duree } = S.sim;
    const i0 = S.iCC, N = res.N;
    $('invite-sim').hidden = true;
    $('resultats-sim').hidden = false;
    // animation : on se place sur un instant parlant
    definirAnimation(res, 'emb');
    let kAff = res.nImages - 1;
    if (res.nEmb > 0) {
      let tDer = 0;
      for (let i = 0; i < N; i++) if (res.tEmb[i] >= 0) tDer = Math.max(tDer, res.tEmb[i]);
      const cible = res.nEmb > 1 ? tDer : res.tEmb[i0] + 5;
      kAff = res.tImages.findIndex(t => t >= cible);
      if (kAff < 0) kAff = res.nImages - 1;
    }
    afficherImage(kAff);
    if (S.vue.mode === 'pack') { if (res.nEmb > 1) S.vue.zoomModule(S.geo.mod[i0]); else S.vue.zoomSelection(); }
    // verdict
    const embDef = res.emb[i0] === 1;
    let TvMax = -Infinity;
    for (let q = 1; q < cour.length; q++) for (const j of cour[q]) TvMax = Math.max(TvMax, res.Tmax[j]);
    const nMod = (() => { let n = 0; for (let i = 0; i < N; i++) if (S.geo.mod[i] === S.geo.mod[i0]) n++; return n; })();
    const v = $('verdict-sim');
    if (!embDef) {
      const raison = res.socFin <= 1e-6 ? `La cellule s'est vidée en ${dureeTxt(res.tFinCC)} sans s'emballer.` : `Le refroidissement évacue la chaleur du court-circuit.`;
      v.className = 'verdict ok';
      v.innerHTML = `<span class="ic">✓</span><div>Pas d'emballement : la cellule en court-circuit plafonne à ${nf(res.Tmax[i0], 1)} °C.<small>${raison} Durée simulée : ${dureeTxt(r.duree * 60)}.</small></div>`;
    } else if (res.nEmb <= 1) {
      v.className = 'verdict alerte';
      const nv = S.geo.voisins[i0].length;
      v.innerHTML = `<span class="ic">!</span><div>La cellule en défaut s'emballe après ${dureeTxt(res.tEmb[i0])}, mais l'emballement ne se propage pas.<small>Sa température culmine à ${nf(res.Tmax[i0])} °C ; la voisine la plus chaude atteint ${nf(TvMax)} °C. ${r.pompe ? 'Le glycol évacue la chaleur avant que les voisines n\'atteignent le seuil.' : `Même sans circulation, la chaleur se répartit entre ses ${nv} voisines, qui restent sous le seuil. Essayez un défaut en bordure ou dans un coin.`}</small></div>`;
    } else {
      let tDer = 0;
      for (let i = 0; i < N; i++) if (res.tEmb[i] >= 0) tDer = Math.max(tDer, res.tEmb[i]);
      const toutModule = res.nEmb >= nMod;
      v.className = 'verdict emb';
      v.innerHTML = `<span class="ic">!</span><div>Propagation : ${nf(res.nEmb)} cellules emballées en ${dureeTxt(tDer)}${toutModule ? ', tout le module y passe' : ''}.<small>La cellule en défaut part à ${dureeTxt(res.tEmb[i0])}, puis l'emballement gagne ses voisines de proche en proche par conduction. Le modèle ne suit pas les gaz chauds ni les flammes, qui peuvent aussi atteindre les autres modules.</small></div>`;
    }
    const TsortMax = Math.max(...res.serie.Tsortie);
    U.tuiles('tuiles-sim', [
      ['Début de l\'emballement', embDef ? dureeTxt(res.tEmb[i0]) : '–', ''],
      ['T max de la cellule en défaut', nf(res.Tmax[i0]), '°C'],
      ['T max des voisines (3 couronnes)', nf(TvMax), '°C'],
      ['Cellules emballées', nf(res.nEmb), `sur ${nf(N)}`],
      ['Glycol en sortie (max)', r.pompe ? nf(TsortMax, 1) : '–', r.pompe ? '°C' : 'pompe arrêtée'],
      ['Chaleur des réactions', nf(res.bilan.Echim / 1e6, 2), 'MJ'],
      ['Énergie du court-circuit', nf(res.bilan.Ecc / 1e3, 1), 'kJ'],
      ['Temps de calcul', nf(duree, 1), 's'],
    ]);
    // courbes : cellule en défaut et maximum de chaque couronne
    const st = res.suivi, tFin = r.duree * 60;
    let tInt = res.tTmax[i0];
    for (let i = 0; i < N; i++) if (res.tEmb[i] >= 0) tInt = Math.max(tInt, res.tEmb[i]);
    const tAff = res.nEmb > 1 ? tFin : Math.min(tFin, Math.max(600, 3 * tInt));
    const enMin = tAff > 600;
    const xs = st.t.map(t => enMin ? t / 60 : t);
    const noms = ['cellule en défaut', 'voisines directes (max)', '2e couronne (max)', '3e couronne (max)'];
    const couls = [css('--crit'), css('--orange'), '#c99a2e', css('--grey')];
    const datasets = [];
    let idx = 0;
    for (let q = 0; q < cour.length; q++) {
      const n = cour[q].length;
      if (!n) continue;
      const ys = xs.map((_, j) => { let m = -Infinity; for (let z = 0; z < n; z++) m = Math.max(m, st.T[idx + z][j]); return m; });
      idx += n;
      datasets.push({ label: noms[q], data: U.reduire(xs, ys, 1400), borderColor: couls[q], backgroundColor: couls[q], borderWidth: q === 0 ? 2.2 : 1.8 });
    }
    U.dessiner('g-sim-T', {
      type: 'line', data: { datasets },
      options: U.optionsBase(enMin ? 'temps (min)' : 'temps (s)', 'température (°C)', o => {
        o.scales.x.min = 0; o.scales.x.max = enMin ? tAff / 60 : tAff; o.scales.y.min = 0;
        o.plugins.tooltip.callbacks.label = ctx => `${ctx.dataset.label} : ${nf(ctx.parsed.y, 0)} °C`;
        o.plugins.tooltip.callbacks.title = items => items.length ? `t = ${nf(items[0].parsed.x, enMin ? 1 : 0)} ${enMin ? 'min' : 's'}` : '';
        return o;
      }),
    });
    const xn = Array.from(res.serie.t, t => enMin ? t / 60 : t);
    U.dessiner('g-sim-n', {
      type: 'line',
      data: { datasets: [{ label: 'cellules emballées', data: xn.map((x, j) => ({ x, y: res.serie.nEmb[j] })), borderColor: css('--crit'), backgroundColor: css('--crit-soft'), fill: true, stepped: true }] },
      options: U.optionsBase(enMin ? 'temps (min)' : 'temps (s)', 'cellules emballées', o => {
        o.scales.x.min = 0; o.scales.x.max = xn[xn.length - 1]; o.scales.y.min = 0;
        o.scales.y.suggestedMax = Math.max(4, res.nEmb * 1.1); o.scales.y.ticks.precision = 0;
        o.plugins.legend.display = false;
        o.plugins.tooltip.callbacks.label = ctx => `${nf(ctx.parsed.y)} cellule(s) emballée(s)`;
        return o;
      }),
    });
    const b = res.bilan;
    const lignes = [['Chaleur dégagée par les réactions (toutes cellules)', b.Echim], ['Énergie électrique dissipée par le court-circuit', b.Ecc],
      ['Chaleur emportée par le glycol', b.Egly], ['Variation d\'énergie interne Σ m c<sub>p</sub> ΔT', b.Estock],
      ['Écart du bilan (sources − glycol − stockage)', b.Echim + b.Ecc - b.Egly - b.Estock]];
    $('bilan-sim').innerHTML = '<tr><th>Terme</th><th class="n">Énergie</th></tr>' +
      lignes.map(([l, x], k) => `<tr><td>${l}</td><td class="n">${k === 4 ? nf(x, 3) + ' J' : nf(x / 1000, 1) + ' kJ'}</td></tr>`).join('');
  }

  // Études paramétriques rapides sur une rangée (modèle 0D validé de la première partie)
  function pRangee() {
    const th = thermique(), df = defaut(), r = reglages();
    return Object.assign({}, th.p, { Risc: df.Rcc, SOC0: df.SOC, T0: r.Tgly, nCellules: 9, tFin: r.duree * 60 });
  }
  async function paramDebit() {
    const btn = $('lancer-param-debit'), etat = $('etat-param-debit');
    btn.disabled = true;
    const p = pRangee();
    const debits = [0, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 35, 60];
    const n = [];
    for (let i = 0; i < debits.length; i++) {
      etat.textContent = `calcul ${i + 1}/${debits.length}…`;
      await U.attendre();
      n.push(M.simuler(Object.assign({}, p, { debitPack: debits[i] }), 'pack').nEmballement);
    }
    etat.textContent = ''; btn.disabled = false;
    U.dessiner('g-param-debit', {
      type: 'bar',
      data: { labels: debits.map(d => nf(d, d < 0.1 && d > 0 ? 2 : d < 1 && d > 0 ? 1 : 0)),
        datasets: [{ label: 'cellules emballées', data: n, borderRadius: 3,
          backgroundColor: n.map(x => x > 1 ? css('--crit') : x === 1 ? css('--orange') : css('--grey')) }] },
      options: U.optionsBase('débit de glycol du pack (L/min)', 'cellules emballées sur 9', o => {
        o.parsing = true; o.scales.x = { type: 'category', title: o.scales.x.title, grid: { display: false }, ticks: { color: css('--ink2') } };
        o.scales.y.min = 0; o.scales.y.max = 9; o.scales.y.ticks.stepSize = 1;
        o.plugins.legend.display = false;
        o.interaction = { mode: 'index', intersect: false };
        o.plugins.tooltip.callbacks.label = ctx => `${ctx.parsed.y} cellule(s) emballée(s) sur 9`;
        return o;
      }),
    });
  }
  async function paramRcc() {
    const btn = $('lancer-param-rcc'), etat = $('etat-param-rcc');
    btn.disabled = true;
    const p = pRangee(), r = reglages();
    const Rs = []; for (let i = 0; i < 16; i++) Rs.push(0.01 * Math.pow(300, i / 15));
    const cas = [[r.debit, `pompe à ${nf(r.debit, 1)} L/min`, css('--accent')], [0, 'pompe arrêtée', css('--orange')]];
    const datasets = [];
    let n = 0;
    for (const [deb, nom, col] of cas) {
      const pts = [];
      for (const R of Rs) {
        etat.textContent = `calcul ${++n}/${Rs.length * cas.length}…`;
        await U.attendre();
        const s = M.simuler(Object.assign({}, p, { Risc: R, debitPack: deb }), 'pack');
        pts.push({ x: R, y: s.Tmax[s.iDec], n: s.nEmballement });
      }
      datasets.push({ label: nom, data: pts, borderColor: col, backgroundColor: col, pointRadius: 3 });
    }
    etat.textContent = ''; btn.disabled = false;
    U.dessiner('g-param-rcc', {
      type: 'line', data: { datasets },
      options: U.optionsBase('résistance du court-circuit (Ω, échelle log)', 'T max de la cellule (°C)', o => {
        o.scales.x.type = 'logarithmic'; o.scales.x.min = 0.01; o.scales.x.max = 3; o.scales.y.min = 0;
        o.scales.x.ticks.callback = v => [0.01, 0.03, 0.1, 0.3, 1, 3].some(q => Math.abs(q - v) / q < 1e-6) ? nf(v, v < 0.1 ? 2 : v < 1 ? 1 : 0) : '';
        o.interaction = { mode: 'nearest', intersect: true };
        o.plugins.tooltip.callbacks.label = ctx => `${ctx.dataset.label}, R = ${nf(ctx.raw.x, 3)} Ω : T max ${nf(ctx.raw.y)} °C, ${ctx.raw.n} cellule(s) emballée(s)`;
        return o;
      }),
    });
  }

  // ---------------------------------------------------------------------------
  // Étape 5 : chiller
  // ---------------------------------------------------------------------------
  function contexteChiller() {
    const r = reglages(), q = U.lire(CH_CHILLER, 'c-');
    // le dimensionnement suppose la pompe en marche au débit choisi (35 L/min si elle était arrêtée)
    const debit = S.pompe ? r.debit : 35;
    const { cfg, geo } = P.configurer(M, { pack: S.pack, fmt: S.fmt,
      reglages: { debitPack: debit, Tgly: q.Tset, kRemp: r.kRemp, kColle: r.kColle, T0: q.T0c }, iCC: -1, Rcc: 0, SOC0: 1, tFin: 10 });
    const th = C.grandeursPack(cfg, geo);
    return { q, r, debit, th, cfg, geo,
      pc: C.profil('charge', S.pack, S.fmt), pt: C.profil('circuit', S.pack, S.fmt) };
  }

  function calculerChiller() {
    const x = contexteChiller(), q = x.q, Q = q.Qch * 1000;
    const bc = C.besoin(x.th, x.pc, LIM_CHARGE, q.Tset, q.T0c), bt = C.besoin(x.th, x.pt, LIM_CIRCUIT, q.Tset, q.T0t);
    const sc = C.simuler0D(x.th, x.pc, Q, q.Tset, q.T0c), stt = C.simuler0D(x.th, x.pt, Q, q.Tset, q.T0t);
    const moy = a => a.reduce((s, v) => s + v, 0) / a.length;
    const kw = v => !isFinite(v) ? '∞' : nf(v / 1000, 1);
    const pire = Math.max(bc, bt), casPire = bc >= bt ? 'la recharge rapide' : 'le circuit';
    const ligne = (nom, prof, s, b, lim) => `<tr><td>${nom}</td><td class="n">${kw(Math.max(...s.Qgen))}</td><td class="n">${kw(moy(s.Qgen))}</td>
      <td class="n">${nf(s.Egen / 1e6, 1)}</td><td class="n"><b>${kw(b)}</b></td><td class="n ${s.ThotMax > lim ? 'ko' : 'okc'}">${nf(s.ThotMax, 1)} / ${lim}</td></tr>`;
    $('tableau-chiller').innerHTML = `<tr><th>Cas</th><th class="n">Joule crête (kW)</th><th class="n">Joule moyen (kW)</th><th class="n">Chaleur (MJ)</th>
      <th class="n">Chiller nécessaire (kW)</th><th class="n">Cellule la plus chaude avec ${nf(q.Qch, 1)} kW (°C)</th></tr>` +
      ligne(`Recharge ${nf(S.pack.chargeMax, 0)} kW, 10 → 80 % en ${nf(x.pc.t.length / 60, 1)} min`, x.pc, sc, bc, LIM_CHARGE) +
      ligne('Circuit, tours de 90 s à 300 kW crête, 20 min', x.pt, stt, bt, LIM_CIRCUIT);

    // recommandation
    const top = C.CATALOGUE[C.CATALOGUE.length - 1];
    const choix = isFinite(pire) ? C.choisir(pire, 0) : null;
    let html;
    if (choix) {
      html = `<div class="reco-titre">Chiller retenu : ${choix.nom}</div>
        <p>Le cas le plus sévère est <b>${casPire}</b> : il faut ${kw(pire)} kW pour garder la cellule la plus chaude sous ${casPire === 'le circuit' ? LIM_CIRCUIT : LIM_CHARGE} °C.
        La configuration à ${nf(choix.Q / 1000, 0)} kW de la gamme Valeo (4 à 20 kW, plaques brasées de 132,8 × 62 mm, R-1234yf ou R-744) couvre ce besoin avec ${nf(100 * (choix.Q / pire - 1), 0)} % de marge.</p>`;
    } else if (isFinite(pire)) {
      const T0m = casPire === 'la recharge rapide' ? C.T0max(x.th, x.pc, top.Q, LIM_CHARGE, q.Tset) : C.T0max(x.th, x.pt, top.Q, LIM_CIRCUIT, q.Tset);
      const Padm = casPire === 'la recharge rapide' ? C.puissanceAdmissible(x.th, 'charge', S.pack, S.fmt, top.Q, LIM_CHARGE, q.Tset, q.T0c)
        : C.puissanceAdmissible(x.th, 'circuit', S.pack, S.fmt, top.Q, LIM_CIRCUIT, q.Tset, q.T0t);
      html = `<div class="reco-titre">Chiller retenu : ${top.nom} (haut de gamme) avec préconditionnement</div>
        <p>Le cas le plus sévère est <b>${casPire}</b> : ${kw(pire)} kW nécessaires, juste au-dessus des 20 kW du plus gros chiller de la gamme Valeo (4 à 20 kW).
        On retient le 20 kW et on demande au système de <b>refroidir la batterie avant le branchement</b> : il suffit si elle arrive sous <b>${nf(T0m, 1)} °C</b>.
        Sinon, la charge doit être bridée à ${nf(Padm, 0)} kW crête. Le modèle du pack complet (bouton ci-dessous) donne un résultat un peu moins sévère que ce bilan global, qui reste prudent.</p>`;
    } else {
      const Padm = C.puissanceAdmissible(x.th, bc >= bt ? 'charge' : 'circuit', S.pack, S.fmt, top.Q,
        bc >= bt ? LIM_CHARGE : LIM_CIRCUIT, q.Tset, bc >= bt ? q.T0c : q.T0t);
      html = `<div class="reco-titre">Le chiller n'est pas le maillon faible</div>
        <p>Même un chiller de puissance infinie ne tient pas la limite : l'échange entre les cellules et le ruban sature (ε·C = ${nf(x.th.eps * x.th.C, 0)} W/K).
        Avec un chiller de 20 kW, la ${casPire === 'le circuit' ? 'puissance de conduite' : 'recharge'} doit être bridée à <b>${nf(Padm, 0)} kW</b> crête.
        Pour aller au-delà, il faut améliorer le refroidissement lui-même : ruban des deux côtés des cellules, plus de débit, meilleure colle.</p>`;
    }
    $('reco-chiller').innerHTML = html;

    // courbes : cellule la plus chaude pendant les deux cas, avec le chiller étudié
    U.dessiner('g-chiller-T', {
      type: 'line',
      data: { datasets: [
        { label: 'recharge rapide', data: U.reduire(sc.t.map(t => t / 60), sc.Thot, 800), borderColor: css('--accent'), backgroundColor: css('--accent') },
        { label: 'circuit', data: U.reduire(stt.t.map(t => t / 60), stt.Thot, 800), borderColor: css('--orange'), backgroundColor: css('--orange') },
        { label: `limite de charge ${LIM_CHARGE} °C`, data: [{ x: 0, y: LIM_CHARGE }, { x: 60, y: LIM_CHARGE }], borderColor: css('--accent'), borderDash: [5, 4], borderWidth: 1.2, pointRadius: 0 },
        { label: `limite de décharge ${LIM_CIRCUIT} °C`, data: [{ x: 0, y: LIM_CIRCUIT }, { x: 60, y: LIM_CIRCUIT }], borderColor: css('--orange'), borderDash: [5, 4], borderWidth: 1.2, pointRadius: 0 },
      ] },
      options: U.optionsBase('temps (min)', 'cellule la plus chaude (°C)', o => {
        o.scales.x.min = 0; o.scales.x.max = Math.ceil(Math.max(sc.t[sc.t.length - 1], stt.t[stt.t.length - 1]) / 60);
        o.plugins.tooltip.callbacks.label = ctx => `${ctx.dataset.label} : ${nf(ctx.parsed.y, 1)} °C`;
        return o;
      }),
    });
    // besoin en fonction de la température de la batterie au branchement
    const T0s = [], bs = [];
    for (let T0 = 25; T0 <= 40; T0 += 1) { T0s.push(T0); bs.push(C.besoin(x.th, x.pc, LIM_CHARGE, q.Tset, T0) / 1000); }
    const pts = T0s.map((T, j) => ({ x: T, y: isFinite(bs[j]) ? bs[j] : null }));
    U.dessiner('g-chiller-T0', {
      type: 'line',
      data: { datasets: [
        { label: 'chiller nécessaire (recharge rapide)', data: pts, borderColor: css('--accent'), backgroundColor: css('--accent'), pointRadius: 2.5, spanGaps: false },
        { label: `chiller étudié (${nf(q.Qch, 1)} kW)`, data: [{ x: 25, y: q.Qch }, { x: 40, y: q.Qch }], borderColor: css('--ink2'), borderDash: [4, 4], borderWidth: 1.2, pointRadius: 0 },
      ] },
      options: U.optionsBase('température de la batterie au branchement (°C)', 'puissance de chiller (kW)', o => {
        o.scales.x.min = 25; o.scales.x.max = 40; o.scales.y.min = 0;
        o.interaction = { mode: 'nearest', intersect: false, axis: 'x' };
        o.plugins.tooltip.callbacks.label = ctx => ctx.datasetIndex === 0 ? `${nf(ctx.parsed.x, 0)} °C : ${ctx.parsed.y === null ? 'impossible' : nf(ctx.parsed.y, 1) + ' kW'}` : ctx.dataset.label;
        return o;
      }),
    });
    $('note-T0').textContent = bs.some(v => !isFinite(v))
      ? `Au-delà de ${nf(T0s[bs.findIndex(v => !isFinite(v))], 0)} °C au branchement, aucun chiller ne suffit : les cellules sont déjà trop près de la limite et le ruban ne les refroidit pas assez vite.`
      : 'Chaque degré gagné avant le branchement réduit nettement le chiller nécessaire.';
    afficherLeviers(x);
  }

  function afficherLeviers(x) {
    const th = thermique(x.debit, 15), th35 = thermique(x.debit, 35), df = defaut();
    const rc = T => M.rCCCritiqueSemenov(Object.assign({}, (T === 15 ? th : th35).p, { Risc: df.Rcc, SOC0: df.SOC })).Rcrit;
    const r15 = rc(15), r35 = rc(35);
    $('leviers').innerHTML = `
      <li><b>La pompe avant tout.</b> Tant que le glycol circule, il emporte la chaleur de la cellule en défaut et ses voisines restent loin du seuil. Pompe arrêtée, l'emballement gagne le module de proche en proche (comparez à l'étape 4).</li>
      <li><b>Un glycol plus froid tolère des courts-circuits plus francs.</b> R<sub>cc</sub> critique (Semenov) : ${nf(r15, 3)} Ω avec du glycol à 15 °C, contre ${nf(r35, 3)} Ω à 35 °C. C'est le chiller qui fixe cette température.</li>
      <li><b>Le refroidissement ne sauve pas la cellule en défaut</b> quand le court-circuit est franc : elle dégage des centaines de watts quand le ruban n'en évacue que quelques-uns par degré d'écart.</li>
      <li><b>Le matériau entre les cellules</b> joue dans les deux sens : une mousse isolante freine la propagation par conduction, un remplissage conducteur la favorise.</li>
      <li><b>En usage normal</b>, le chiller garde toutes les cellules loin des températures où les réactions démarrent : c'est le rôle de son dimensionnement ci-dessus.</li>`;
  }

  async function verifierChiller() {
    if (S.enCours) return;
    S.enCours = true;
    const x = contexteChiller(), q = x.q;
    const cfg = x.cfg;
    Object.assign(cfg, { jouleT: x.pc.t, jouleQ: x.pc.q, chiller: { Qmax: q.Qch * 1000, Tset: q.Tset },
      tFin: x.pc.t[x.pc.t.length - 1], nImages: 400, qOff: 10, qRes: 0.2, dtMax: 2, dtActif: 2, T0: q.T0c, Tsupply: q.Tset });
    $('verifier-chiller').disabled = true;
    $('progres-chiller').hidden = false;
    $('progres-chiller-barre').style.width = '0%';
    let res;
    try {
      res = await calculer(cfg, p => {
        $('progres-chiller-barre').style.width = `${Math.round(100 * p)}%`;
        $('progres-chiller-txt').textContent = `recharge simulée sur le pack complet : ${nf(100 * p, 0)} %`;
      });
    } catch (e) {
      $('progres-chiller-txt').textContent = `Le calcul a échoué : ${e.message}`;
      $('verifier-chiller').disabled = false;
      S.enCours = false;
      return;
    }
    $('progres-chiller').hidden = true; $('verifier-chiller').disabled = false;
    S.enCours = false;
    S.charge = res;
    const Tm = Math.max(...res.serie.Tmax), z = C.simuler0D(x.th, x.pc, q.Qch * 1000, q.Tset, q.T0c);
    const ok = Tm <= LIM_CHARGE;
    $('res-verif').innerHTML = `<div class="verdict ${ok ? 'ok' : 'emb'}"><span class="ic">${ok ? '✓' : '!'}</span><div>
      Pack complet, chiller de ${nf(q.Qch, 1)} kW : la cellule la plus chaude atteint ${nf(Tm, 1)} °C (limite ${LIM_CHARGE} °C).
      <small>Bilan global 0D : ${nf(z.ThotMax, 1)} °C. Glycol en entrée du pack jusqu'à ${nf(Math.max(...res.serie.Tentree), 1)} °C ; le chiller tourne ${nf(100 * res.serie.Qchiller.filter(v => v >= q.Qch * 1000 * 0.999).length / res.serie.Qchiller.length, 0)} % du temps à pleine puissance. L'animation 3D montre la recharge.</small></div></div>`;
    definirAnimation(res, 'charge');
    if (S.vue.mode === 'pack') S.vue.vueEnsemble();
    let kmax = 0;
    res.serie.Tmax.forEach((v, j) => { if (v > res.serie.Tmax[kmax]) kmax = j; });
    afficherImage(kmax);
  }

  // ---------------------------------------------------------------------------
  // Navigation entre étapes
  // ---------------------------------------------------------------------------
  function allerA(n) {
    n = Math.max(1, Math.min(5, n));
    S.etape = n;
    document.querySelectorAll('#etapes button').forEach(b => {
      const k = +b.dataset.etape;
      b.setAttribute('aria-current', k === n ? 'step' : 'false');
      b.classList.toggle('faite', k < n);
    });
    document.querySelectorAll('.etape').forEach(s => { s.hidden = +s.dataset.etape !== n; });
    $('prec').disabled = n === 1;
    $('suiv').hidden = n === 5;
    $('suiv').textContent = n === 4 ? 'Choisir le chiller →' : 'Étape suivante →';
    $('compteur').textContent = `Étape ${n} sur 5 · ${TITRES[n]}`;
    if (S.vue.mode !== 'pack') { S.vue.afficherPack(S.geo); $('b-coupe').textContent = 'Cellule en coupe'; $('legende-coupe').hidden = true; }
    S.vue.afficherMarqueur(n >= 2);
    const tactile = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    const gestes = tactile ? 'un doigt : tourner · deux doigts : zoomer' : 'glisser : tourner · molette : zoomer · clic droit : déplacer';
    $('aide3d').innerHTML = n === 2 ? `<b>${tactile ? 'Touchez' : 'Cliquez sur'} une cellule</b> pour y placer le court-circuit · ${gestes}`
      : gestes.charAt(0).toUpperCase() + gestes.slice(1);
    $('vue3d').classList.toggle('cible', n === 2);
    if (n === 2) afficherDefaut();
    if (n === 3) afficherRefr();
    // animation adaptée à l'étape
    if (n === 4) { if (S.sim && (!S.anim || S.anim.rampe !== 'emb')) afficherSimulation(); }
    else if (n === 5) { U.differer('chiller', calculerChiller, 30); if (S.charge) { definirAnimation(S.charge, 'charge'); afficherImage(S.charge.nImages - 1); } else if (S.anim) definirAnimation(null); }
    else if (S.anim && S.anim.rampe === 'charge') definirAnimation(null);
    setTimeout(U.redimensionnerGraphes, 30);
  }

  // ---------------------------------------------------------------------------
  // Initialisation
  // ---------------------------------------------------------------------------
  let pret = false;
  function init() {
    if (pret) return;
    pret = true;
    S.vue = new Vue3D($('vue3d'));
    construireCartes();
    U.construireChamps('champs-perso', CH_PERSO, 'q-', () => U.differer('perso', majPack, 250));
    U.construireChamps('champs-defaut', CH_DEFAUT, 'd-', () => { invalider(); U.differer('defaut', afficherDefaut, 80); });
    U.construireChamps('champs-refr', CH_REFR, 'r-', () => { invalider(true); U.differer('refr', afficherRefr, 80); });
    U.construireChamps('champs-chiller', CH_CHILLER, 'c-', () => U.differer('chiller', calculerChiller, 120));
    $('perso').hidden = true;
    majPack();

    S.vue.surClic = (i) => {
      if (S.etape !== 2) { S.etape >= 4 || allerA(2); if (S.etape !== 2) return; }
      S.iCC = i; S.vue.selectionner(i, false);
      invalider(); afficherDefaut();
    };
    S.vue.surSurvol = (i, e) => {
      const b = $('bulle3d');
      if (i < 0 || !S.geo || S.vue.mode !== 'pack') { b.hidden = true; return; }
      const d = P.decrire(S.geo, i);
      let T = '';
      if (S.anim) {
        const a = S.anim, v = a.res.images[a.k * a.res.N + i];
        T = ` · ${nf(a.res.qOff + v * a.res.qRes, a.rampe === 'charge' ? 1 : 0)} °C`;
      }
      b.innerHTML = `Cellule ${nf(i + 1)}${i === S.iCC ? ' (court-circuit)' : ''}${T}<br><span>module ${d.module} · rangée ${d.rangee} · colonne ${d.colonne}</span>`;
      const r = $('vue3d').getBoundingClientRect();
      b.style.left = `${Math.min(r.width - 190, e.clientX - r.left + 14)}px`;
      b.style.top = `${Math.max(4, e.clientY - r.top - 44)}px`;
      b.hidden = false;
    };

    document.querySelectorAll('#placements button').forEach(bt => bt.addEventListener('click', () => {
      S.iCC = P.emplacement(S.geo, bt.dataset.place);
      S.vue.selectionner(S.iCC, true);
      invalider(); afficherDefaut();
    }));
    $('pompe-on').onclick = () => { S.pompe = true; invalider(true); afficherRefr(); };
    $('pompe-off').onclick = () => { S.pompe = false; invalider(true); afficherRefr(); };
    $('lancer').onclick = () => lancerSimulation();
    $('comparer-pompe').onclick = () => lancerSimulation('pompeOff');
    $('aller-sim').onclick = () => { allerA(4); lancerSimulation(); };
    $('lancer-param-debit').onclick = paramDebit;
    $('lancer-param-rcc').onclick = paramRcc;
    $('csv-sim').onclick = () => {
      if (!S.sim) return;
      const st = S.sim.res.suivi, cells = Array.from(S.sim.cfg.suivies);
      U.telechargerCSV(['t (s)'].concat(cells.map((c, q) => `T cellule ${c + 1}${q === 0 ? ' (défaut)' : ''} (°C)`)),
        st.t.map((t, j) => [t].concat(st.T.map(serie => serie[j]))), 'emballement_pack.csv');
    };
    $('verifier-chiller').onclick = verifierChiller;

    // vue 3D : outils
    $('b-ensemble').onclick = () => { if (S.vue.mode === 'pack') S.vue.vueEnsemble(); };
    $('b-dessus').onclick = () => { if (S.vue.mode === 'pack') S.vue.vueDessus(); };
    $('b-zoom').onclick = () => { if (S.vue.mode === 'pack') S.vue.zoomSelection(); };
    $('b-rotation').onclick = () => { S.vue.auto = !S.vue.auto; $('b-rotation').setAttribute('aria-pressed', S.vue.auto); };
    $('b-coupe').onclick = () => {
      if (S.vue.mode === 'pack') {
        S.vue.afficherCellule(S.fmt); $('b-coupe').textContent = 'Retour au pack'; $('legende-coupe').hidden = false;
        $('lecture3d').hidden = true;
      } else {
        S.vue.afficherPack(S.geo); S.vue.selectionner(S.iCC, false); S.vue.afficherMarqueur(S.etape >= 2);
        $('b-coupe').textContent = 'Cellule en coupe'; $('legende-coupe').hidden = true;
        if (S.anim) { $('lecture3d').hidden = false; afficherImage(S.anim.k); }
      }
    };
    $('b-jouer').onclick = jouer;
    $('curseur3d').addEventListener('input', () => { stopLecture(); afficherImage(+$('curseur3d').value); });

    document.querySelectorAll('#etapes button').forEach(b => b.addEventListener('click', () => allerA(+b.dataset.etape)));
    $('prec').onclick = () => allerA(S.etape - 1);
    $('suiv').onclick = () => allerA(S.etape + 1);
    majLegende('emb');
    allerA(1);
  }
  window.Parcours = { init, allerA, etat: S, calculerChiller, lancerSimulation };
})();
