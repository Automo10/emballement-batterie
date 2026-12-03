/*
 * app-four.js — onglet « Cellule dans un four » (essai d'abus thermique d'une cellule seule)
 */
(function () {
  'use strict';
  const M = window.Modele, P = window.Pack, U = window.UI;
  const { $, nf, css, dureeTxt } = U;
  const K0 = M.K0;

  const FORMATS = [['18650', '18650 (Model S/X) : 18 × 65 mm'], ['2170', '2170 (Model 3/Y) : 21 × 70 mm'],
    ['4680', '4680 (Model Y structurel) : 46 × 80 mm'], ['perso', 'Personnalisé (dimensions ci-dessous)']];
  const CHAMPS_FOUR = [
    { id: 'format', lab: 'Format de la cellule', type: 'select', options: FORMATS, v: '2170' },
    { id: 'Tfour', lab: 'Température du four', u: '°C', min: 80, max: 200, step: 0.5, v: 130 },
    { id: 'vAir', lab: "Vitesse de l'air (four ventilé)", u: 'm/s', min: 0, max: 5, step: 0.1, v: 0 },
    { id: 'T0', lab: 'Température initiale de la cellule', u: '°C', min: 0, max: 60, step: 1, v: 25 },
    { id: 'dureeH', lab: 'Durée simulée', u: 'h', min: 0.5, max: 24, step: 0.5, v: 3 },
  ];
  const AV_FOUR = [
    { id: 'D', lab: 'Diamètre (mm)', f: 1e-3, v: 21 }, { id: 'H', lab: 'Hauteur (mm)', f: 1e-3, v: 70 },
    { id: 'm', lab: 'Masse (g)', f: 1e-3, v: 70 }, { id: 'cp', lab: 'cp (J/kg.K)', f: 1, v: 928 },
    { id: 'kr', lab: 'λ radiale (W/m.K)', f: 1, v: 1.0 }, { id: 'eps', lab: 'Émissivité ε', f: 1, v: 0.8 },
    { id: 'AI', lab: 'A_I (1/s)', f: 1, v: 1.124e14 }, { id: 'EI', lab: 'E_I (J/mol)', f: 1, v: 1.351e5 },
    { id: 'HI', lab: 'H_I (J/kg)', f: 1, v: 5.104e4 }, { id: 'AII', lab: 'A_II (1/s)', f: 1, v: 6.387e11 },
    { id: 'EII', lab: 'E_II (J/mol)', f: 1, v: 1.316e5 }, { id: 'HII', lab: 'H_II (J/kg)', f: 1, v: 6.527e5 },
    { id: 'nII', lab: 'Ordre n_II', f: 1, v: 7.5 },
  ];

  function construireAvance(conteneur, champs, prefixe, surChange) {
    const el = $(conteneur);
    el.innerHTML = champs.map(c => `<div><label for="${prefixe}${c.id}">${c.lab}</label>
      <input type="number" step="any" id="${prefixe}${c.id}" value="${c.v}"></div>`).join('');
    champs.forEach(c => $(prefixe + c.id).addEventListener('change', surChange));
  }
  function lireAvance(champs, prefixe) {
    const o = {};
    for (const c of champs) {
      const v = parseFloat($(prefixe + c.id).value);
      o[c.id] = (isFinite(v) ? v : c.v) * c.f;
    }
    return o;
  }

  let simFour = null;
  function paramsFour() {
    const b = {};
    for (const c of CHAMPS_FOUR) if (c.type !== 'select') b[c.id] = +$('a-' + c.id).value;
    const av = lireAvance(AV_FOUR, 'av-a-');
    return Object.assign({}, av, { Tfour: b.Tfour, vAir: b.vAir, T0: b.T0, tFin: b.dureeH * 3600 });
  }

  function appliquerFormat() {
    const f = $('a-format').value;
    if (f === 'perso') return;
    const F = P.FORMATS[f];
    $('av-a-D').value = +(F.D * 1000).toFixed(2);
    $('av-a-H').value = +(F.H * 1000).toFixed(1);
    $('av-a-m').value = +(F.m * 1000).toFixed(1);
  }

  function calculerFour() {
    const p = paramsFour();
    const pp = Object.assign({}, M.DEFAUTS, p);
    const s = M.simuler(p, 'four');
    simFour = s;
    const sem = M.fourCritiqueSemenov(p);
    const crit = M.fourCritiqueSimulation(p);
    const TfK = p.Tfour + K0;
    const c = M.convectionFour(TfK + 10, TfK, pp);
    const geo = M.geometrie(pp);
    const hTot = c.h + c.hRad;
    const Bi = hTot * (pp.D / 4) / pp.kr;
    const tau = pp.m * pp.cp / (geo.Afour * hTot);
    const emb = s.emballement[0];
    const tE = s.tEmb[0];

    const v = $('verdict-four');
    v.className = 'verdict ' + (emb ? 'emb' : 'ok');
    if (emb) {
      v.innerHTML = `<span class="ic">!</span><div>La cellule s'emballe après ${dureeTxt(tE)} dans le four à ${nf(p.Tfour, 1)} °C.
        <small>Température maximale ${nf(s.Tmax[0])} °C. Seuil d'emballement : ${nf(crit.Tcrit, 1)} °C (simulation), ${nf(sem.Tcrit, 1)} °C (Semenov, prudent).</small></div>`;
    } else {
      const plusTard = p.Tfour > crit.Tcrit;
      v.innerHTML = `<span class="ic">✓</span><div>Pas d'emballement en ${dureeTxt(p.tFin)} : la cellule plafonne à ${nf(s.Tmax[0], 1)} °C.
        <small>${plusTard ? `Attention : le four dépasse le seuil de ${nf(crit.Tcrit, 1)} °C, l'emballement surviendrait plus tard. Allongez la durée simulée.`
        : `Le four est sous le seuil d'emballement : ${nf(crit.Tcrit, 1)} °C selon la simulation, ${nf(sem.Tcrit, 1)} °C selon Semenov.`}</small></div>`;
    }

    U.tuiles('tuiles-four', [
      ['h convection (cellule à T<sub>four</sub> + 10 K)', nf(c.h, 1), 'W/m².K'],
      ['h rayonnement', nf(c.hRad, 1), 'W/m².K'],
      ['Part du rayonnement', nf(100 * c.hRad / hTot, 0), '%'],
      ['Nombre de Biot', nf(Bi, 3), Bi < 0.1 ? '< 0,1 : 0D valable' : '> 0,1 : 0D approché'],
      ['Constante de temps m c<sub>p</sub>/(hA)', nf(tau / 60, 1), 'min'],
      ['Début de l\'emballement', emb ? nf(tE / 60, 1) : '–', emb ? 'min' : ''],
      ['Température maximale', nf(s.Tmax[0]), '°C'],
      ['Four critique (Semenov)', nf(sem.Tcrit, 1), '°C'],
      ['Four critique (simulation, 24 h)', nf(crit.Tcrit, 1), '°C'],
    ]);

    const tmin = s.t.map(x => x / 60);
    const T = s.T.map(x => x[0]);
    const acc = css('--accent'), gris = css('--grey'), crit_ = css('--crit');
    U.dessiner('g-four-T', {
      type: 'line',
      data: { datasets: [
        { label: 'Cellule', data: U.reduire(tmin, T), borderColor: emb ? crit_ : acc, backgroundColor: emb ? crit_ : acc },
        { label: `Four (${nf(p.Tfour, 1)} °C)`, data: [{ x: 0, y: p.Tfour }, { x: tmin[tmin.length - 1], y: p.Tfour }], borderColor: gris, borderDash: [5, 4], borderWidth: 1.5, backgroundColor: gris },
      ] },
      options: U.optionsBase('temps (min)', 'température (°C)', o => {
        o.plugins.tooltip.callbacks.label = ctx => `${ctx.dataset.label} : ${nf(ctx.parsed.y, 1)} °C à ${nf(ctx.parsed.x, 1)} min`;
        o.scales.x.max = tmin[tmin.length - 1];
        o.scales.y.min = 0;
        return o;
      }),
    });

    const xs = [], prod = [], pert = [];
    for (let Tc = p.Tfour - 5; Tc <= p.Tfour + 60; Tc += 0.5) {
      xs.push(Tc);
      prod.push(M.puissanceChimique(Tc + K0, pp));
      pert.push(M.pertesSemenov(Tc + K0, TfK, pp, 'four'));
    }
    const ymax = Math.ceil(Math.max(...pert) * 1.3);
    U.dessiner('g-four-sem', {
      type: 'line',
      data: { datasets: [
        { label: 'Chaleur produite Q̇chim', data: xs.map((x, i) => ({ x, y: prod[i] })), borderColor: crit_, backgroundColor: crit_ },
        { label: 'Pertes Q̇pertes', data: xs.map((x, i) => ({ x, y: pert[i] })), borderColor: acc, backgroundColor: acc },
      ] },
      options: U.optionsBase('température de la cellule (°C)', 'puissance (W)', o => {
        o.scales.y.min = 0; o.scales.y.max = ymax;
        o.scales.x.min = xs[0]; o.scales.x.max = xs[xs.length - 1];
        o.plugins.tooltip.callbacks.label = ctx => `${ctx.dataset.label} : ${nf(ctx.parsed.y, 2)} W`;
        return o;
      }),
    });

    const b = s.bilan;
    const lignes = [
      ['Chaleur dégagée par les réactions', b.Echim],
      ['Chaleur cédée au four par convection (négatif = reçue)', b.Econv],
      ['Chaleur cédée au four par rayonnement (négatif = reçue)', b.Erad],
      ['Variation d\'énergie interne m c<sub>p</sub> ΔT', b.Estock],
      ['Écart du bilan (réactions − pertes − stockage)', -b.ecart],
    ];
    $('bilan-four').innerHTML = '<tr><th>Terme</th><th class="n">kJ</th></tr>' +
      lignes.map(([l, x]) => `<tr><td>${l}</td><td class="n">${Math.abs(x) < 1e-3 ? nf(x * 1000, 6) + ' J' : nf(x / 1000, 2)}</td></tr>`).join('');
    $('titre-T-four').textContent = `Température de la cellule dans le four à ${nf(p.Tfour, 1)} °C`;
  }

  async function paramFour() {
    const btn = $('lancer-param-four'), etat = $('etat-param-four');
    btn.disabled = true;
    const p = paramsFour();
    const crit = M.fourCritiqueSimulation(p);
    const Ts = [];
    for (let x = 110; x <= 180; x += 2.5) Ts.push(x);
    const pts = [], sans = [];
    for (let i = 0; i < Ts.length; i++) {
      etat.textContent = `calcul ${i + 1}/${Ts.length}…`;
      await U.attendre();
      const s = M.simuler(Object.assign({}, p, { Tfour: Ts[i], tFin: Math.max(p.tFin, 12 * 3600) }), 'four', { dtMax: 5, arretSiEmballement: true });
      if (s.emballement[0]) pts.push({ x: Ts[i], y: s.tEmb[0] / 60, Tmax: s.Tmax[0] });
      else sans.push({ x: Ts[i], y: 0, Tmax: s.Tmax[0] });
    }
    etat.textContent = `seuil : ${nf(crit.Tcrit, 1)} °C`;
    btn.disabled = false;
    const acc = css('--accent'), gris = css('--grey'), ink2 = css('--ink2');
    const ymax = Math.max(...pts.map(q => q.y), 10) * 1.1;
    U.dessiner('g-four-param', {
      type: 'line',
      data: { datasets: [
        { label: 'Temps avant emballement', data: pts, borderColor: acc, backgroundColor: acc, pointRadius: 3 },
        { label: 'Pas d\'emballement (12 h)', data: sans, borderColor: gris, backgroundColor: gris, showLine: false, pointRadius: 3 },
        { label: `Seuil ${nf(crit.Tcrit, 1)} °C`, data: [{ x: crit.Tcrit, y: 0 }, { x: crit.Tcrit, y: ymax }], borderColor: ink2, borderDash: [4, 4], borderWidth: 1, pointRadius: 0 },
      ] },
      options: U.optionsBase('température du four (°C)', 'temps avant emballement (min)', o => {
        o.scales.y.min = 0; o.scales.y.max = ymax;
        o.interaction = { mode: 'nearest', intersect: true };
        o.plugins.tooltip.callbacks.label = ctx => {
          const r = ctx.raw;
          if (ctx.datasetIndex === 2) return ctx.dataset.label;
          return ctx.datasetIndex === 0 ? `four ${nf(r.x, 1)} °C : emballement après ${nf(r.y, 1)} min, T max ${nf(r.Tmax)} °C`
            : `four ${nf(r.x, 1)} °C : pas d'emballement (T max ${nf(r.Tmax, 1)} °C)`;
        };
        return o;
      }),
    });
  }

  let pret = false;
  function init() {
    const maj = () => U.differer('four', calculerFour);
    U.construireChamps('champs-four', CHAMPS_FOUR, 'a-', maj);
    construireAvance('avance-four', AV_FOUR, 'av-a-', () => { $('a-format').value = 'perso'; maj(); });
    $('a-format').addEventListener('change', () => { appliquerFormat(); });
    $('reinit-four').onclick = () => {
      for (const c of CHAMPS_FOUR) { if (c.type === 'select') $('a-' + c.id).value = c.v; else U.fixer(c, 'a-', c.v); }
      for (const c of AV_FOUR) $('av-a-' + c.id).value = c.v;
      calculerFour();
    };
    $('csv-four').onclick = () => {
      if (!simFour) return;
      U.telechargerCSV(['t (s)', 'T cellule (°C)'], simFour.t.map((t, j) => [t, simFour.T[j][0]]), 'emballement_four.csv');
    };
    $('lancer-param-four').onclick = paramFour;
  }
  // Calcul différé : l'onglet n'est calculé qu'à sa première ouverture
  function ouvrir() {
    if (pret) { U.redimensionnerGraphes(); return; }
    pret = true;
    calculerFour();
    setTimeout(paramFour, 60);
  }
  window.OngletFour = { init, ouvrir };
})();
