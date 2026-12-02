/*
 * app.js — interface du simulateur (entrées, sorties, graphiques)
 * Le calcul physique est dans modele.js.
 */
(function () {
  'use strict';
  const M = window.Modele;
  const K0 = M.K0;

  // ---------------------------------------------------------------------------
  // Utilitaires
  // ---------------------------------------------------------------------------
  const $ = id => document.getElementById(id);
  const nf = (x, nd = 0) => (x === null || x === undefined || !isFinite(x)) ? '–'
    : x.toLocaleString('fr-FR', { minimumFractionDigits: nd, maximumFractionDigits: nd });
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const attendre = () => new Promise(r => setTimeout(r, 0));
  const dureeTxt = s => s < 120 ? `${nf(s, 0)} s` : s < 7200 ? `${nf(s / 60, 1)} min` : `${nf(s / 3600, 2)} h`;

  const FEU = ['#fff4ec', '#fbc9a8', '#f4935c', '#e0592a', '#b3361b', '#6e1d0e'];
  const hex2rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  function couleurT(T) {
    const f = Math.min(1, Math.max(0, (T - 25) / (900 - 25))) * (FEU.length - 1);
    const i = Math.min(FEU.length - 2, Math.floor(f)), u = f - i;
    const a = hex2rgb(FEU[i]), b = hex2rgb(FEU[i + 1]);
    const c = a.map((x, k) => Math.round(x + u * (b[k] - x)));
    return { fill: `rgb(${c[0]},${c[1]},${c[2]})`, sombre: f > 2.2 };
  }

  // Réduction min/max d'une série pour l'affichage (préserve les pics)
  function reduire(xs, ys, maxPts = 1600) {
    const n = xs.length;
    if (n <= maxPts) return xs.map((x, i) => ({ x, y: ys[i] }));
    const pas = Math.ceil(n / (maxPts / 2));
    const out = [];
    for (let i = 0; i < n; i += pas) {
      let iMin = i, iMax = i;
      for (let j = i; j < Math.min(n, i + pas); j++) {
        if (ys[j] < ys[iMin]) iMin = j;
        if (ys[j] > ys[iMax]) iMax = j;
      }
      const a = Math.min(iMin, iMax), b = Math.max(iMin, iMax);
      out.push({ x: xs[a], y: ys[a] });
      if (b !== a) out.push({ x: xs[b], y: ys[b] });
    }
    out.push({ x: xs[n - 1], y: ys[n - 1] });
    return out;
  }

  // ---------------------------------------------------------------------------
  // Définition des entrées
  // ---------------------------------------------------------------------------
  const CHAMPS_FOUR = [
    { id: 'Tfour', lab: 'Température du four', u: '°C', min: 80, max: 200, step: 0.5, v: 130 },
    { id: 'vAir', lab: "Vitesse de l'air (four ventilé)", u: 'm/s', min: 0, max: 5, step: 0.1, v: 0 },
    { id: 'T0', lab: 'Température initiale de la cellule', u: '°C', min: 0, max: 60, step: 1, v: 25 },
    { id: 'dureeH', lab: 'Durée simulée', u: 'h', min: 0.5, max: 24, step: 0.5, v: 3 },
  ];
  const MATERIAUX = [[0.026, 'Air immobile (λ = 0,026 W/m.K)'], [0.06, 'Mousse PU ignifugée (λ = 0,06)'],
    [0.25, 'Silicone (λ = 0,25)'], [1.0, 'Résine chargée (λ = 1,0)'], [2.0, 'Pâte très conductrice (λ = 2,0)']];
  const CHAMPS_PACK = [
    { id: 'Risc', lab: 'Résistance du court-circuit', u: 'Ω', min: 0.005, max: 5, log: true, v: 0.05 },
    { id: 'SOC0p', lab: 'État de charge initial', u: '%', min: 5, max: 100, step: 5, v: 100 },
    { id: 'debitPack', lab: 'Débit de glycol dans le pack', u: 'L/min', min: 0, max: 60, step: 0.5, v: 35 },
    { id: 'Tgly', lab: 'Température du glycol', u: '°C', min: 0, max: 45, step: 1, v: 25 },
    { id: 'kRemp', lab: 'Matériau entre les cellules', type: 'select', options: MATERIAUX, v: 0.06 },
    { id: 'nCellules', lab: 'Cellules dans la rangée', u: '', min: 3, max: 15, step: 2, v: 9 },
    { id: 'dureeMin', lab: 'Durée simulée', u: 'min', min: 5, max: 120, step: 5, v: 60 },
  ];
  const AV_CELLULE = [
    { id: 'm', lab: 'Masse (g)', f: 1e-3, v: 70 },
    { id: 'cp', lab: 'cp (J/kg.K)', f: 1, v: 928 },
    { id: 'kr', lab: 'λ radiale (W/m.K)', f: 1, v: 1.0 },
  ];
  const AV_FOUR = AV_CELLULE.concat([
    { id: 'eps', lab: 'Émissivité ε', f: 1, v: 0.8 },
    { id: 'AI', lab: 'A_I (1/s)', f: 1, v: 1.124e14 }, { id: 'EI', lab: 'E_I (J/mol)', f: 1, v: 1.351e5 },
    { id: 'HI', lab: 'H_I (J/kg)', f: 1, v: 5.104e4 }, { id: 'AII', lab: 'A_II (1/s)', f: 1, v: 6.387e11 },
    { id: 'EII', lab: 'E_II (J/mol)', f: 1, v: 1.316e5 }, { id: 'HII', lab: 'H_II (J/kg)', f: 1, v: 6.527e5 },
    { id: 'nII', lab: 'Ordre n_II', f: 1, v: 7.5 },
  ]);
  const AV_PACK = AV_CELLULE.concat([
    { id: 'capAh', lab: 'Capacité (Ah)', f: 1, v: 4.8 }, { id: 'Rint', lab: 'R interne (mΩ)', f: 1e-3, v: 25 },
    { id: 'Hr', lab: 'Hauteur ruban (mm)', f: 1e-3, v: 55 }, { id: 'eRuban', lab: 'Épaisseur ruban (mm)', f: 1e-3, v: 2.0 },
    { id: 'eParoi', lab: 'Paroi alu (mm)', f: 1e-3, v: 0.35 }, { id: 'nCanaux', lab: 'Nombre de canaux', f: 1, v: 12 },
    { id: 'lCanal', lab: 'Largeur canal (mm)', f: 1e-3, v: 4 }, { id: 'eColle', lab: 'Colle (mm)', f: 1e-3, v: 0.2 },
    { id: 'kColle', lab: 'λ colle (W/m.K)', f: 1, v: 1.0 }, { id: 'Acontact', lab: 'Contact (cm²)', f: 1e-4, v: 6.93 },
    { id: 'pas', lab: 'Entraxe (mm)', f: 1e-3, v: 23 }, { id: 'nRubans', lab: 'Rubans en parallèle', f: 1, v: 28 },
    { id: 'cellsParRuban', lab: 'Cellules par ruban', f: 1, v: 164 }, { id: 'muGly', lab: 'μ glycol (mPa.s)', f: 1e-3, v: 3.4 },
    { id: 'kGly', lab: 'λ glycol (W/m.K)', f: 1, v: 0.38 }, { id: 'cpGly', lab: 'cp glycol (J/kg.K)', f: 1, v: 3300 },
    { id: 'rhoGly', lab: 'ρ glycol (kg/m³)', f: 1, v: 1065 },
  ]);

  const logVers = (c, u) => Math.pow(10, Math.log10(c.min) + u / 1000 * (Math.log10(c.max) - Math.log10(c.min)));
  const versLog = (c, x) => Math.round(1000 * (Math.log10(x) - Math.log10(c.min)) / (Math.log10(c.max) - Math.log10(c.min)));

  function construireChamps(conteneur, champs, prefixe, surChange) {
    const el = $(conteneur);
    el.innerHTML = '';
    for (const c of champs) {
      const d = document.createElement('div');
      d.className = 'champ';
      const id = prefixe + c.id;
      if (c.type === 'select') {
        d.innerHTML = `<label for="${id}">${c.lab}</label><div class="ligne"><select id="${id}">` +
          c.options.map(([v, t]) => `<option value="${v}"${v === c.v ? ' selected' : ''}>${t}</option>`).join('') +
          '</select></div>';
        el.appendChild(d);
        $(id).addEventListener('change', surChange);
        continue;
      }
      const rmin = c.log ? 0 : c.min, rmax = c.log ? 1000 : c.max, rstep = c.log ? 1 : c.step;
      const rv = c.log ? versLog(c, c.v) : c.v;
      d.innerHTML = `<label for="${id}">${c.lab}<span class="u">${c.u}</span></label>
        <div class="ligne"><input type="range" id="${id}-r" min="${rmin}" max="${rmax}" step="${rstep}" value="${rv}" aria-label="${c.lab}">
        <input type="number" id="${id}" min="${c.min}" max="${c.max}" step="${c.log ? 'any' : c.step}" value="${c.v}"></div>`;
      el.appendChild(d);
      const r = $(id + '-r'), n = $(id);
      r.addEventListener('input', () => {
        const x = c.log ? logVers(c, +r.value) : +r.value;
        n.value = c.log ? +x.toPrecision(3) : x;
        surChange();
      });
      n.addEventListener('change', () => {
        let x = Math.min(c.max, Math.max(c.min, +n.value || c.v));
        n.value = x;
        r.value = c.log ? versLog(c, x) : x;
        surChange();
      });
    }
  }

  function construireAvance(conteneur, champs, prefixe, surChange) {
    const el = $(conteneur);
    el.innerHTML = champs.map(c => `<div><label for="${prefixe}${c.id}">${c.lab}</label>
      <input type="number" step="any" id="${prefixe}${c.id}" value="${c.v}"></div>`).join('');
    champs.forEach(c => $(prefixe + c.id).addEventListener('change', surChange));
  }

  function lire(champs, prefixe) {
    const o = {};
    for (const c of champs) o[c.id] = +$(prefixe + c.id).value;
    return o;
  }
  function lireAvance(champs, prefixe) {
    const o = {};
    for (const c of champs) {
      const v = parseFloat($(prefixe + c.id).value);
      o[c.id] = (isFinite(v) ? v : c.v) * c.f;
    }
    return o;
  }
  function reinitialiser(champs, avance, prefixe) {
    for (const c of champs) {
      $(prefixe + c.id).value = c.v;
      if (c.type !== 'select') $(prefixe + c.id + '-r').value = c.log ? versLog(c, c.v) : c.v;
    }
    for (const c of avance) $(prefixe + c.id).value = c.v;
  }

  let minuteur = {};
  const differer = (cle, fn, ms = 160) => { clearTimeout(minuteur[cle]); minuteur[cle] = setTimeout(fn, ms); };

  // ---------------------------------------------------------------------------
  // Graphiques (Chart.js)
  // ---------------------------------------------------------------------------
  const graphes = {};
  function optionsBase(xTitre, yTitre, extra) {
    const ink2 = css('--ink2'), grid = css('--rule'), axis = css('--axis');
    const o = {
      responsive: true, maintainAspectRatio: false, animation: false, locale: 'fr-FR', parsing: false,
      interaction: { mode: 'nearest', intersect: false, axis: 'x' },
      plugins: {
        legend: { display: true, position: 'bottom', labels: { color: ink2, boxWidth: 14, boxHeight: 3, font: { size: 12 } } },
        tooltip: { callbacks: {} },
      },
      scales: {
        x: { type: 'linear', title: { display: true, text: xTitre, color: ink2 }, grid: { color: grid }, border: { color: axis }, ticks: { color: ink2 } },
        y: { title: { display: true, text: yTitre, color: ink2 }, grid: { color: grid }, border: { color: axis }, ticks: { color: ink2 } },
      },
      elements: { point: { radius: 0, hitRadius: 8 }, line: { borderWidth: 2, tension: 0 } },
    };
    return extra ? extra(o) : o;
  }
  function dessiner(id, config) {
    if (graphes[id]) graphes[id].destroy();
    graphes[id] = new Chart($(id), config);
  }

  // ---------------------------------------------------------------------------
  // SCÉNARIO A : FOUR
  // ---------------------------------------------------------------------------
  let simFour = null;
  function paramsFour() {
    const b = lire(CHAMPS_FOUR, 'a-');
    const av = lireAvance(AV_FOUR, 'av-a-');
    return Object.assign({}, av, { Tfour: b.Tfour, vAir: b.vAir, T0: b.T0, tFin: b.dureeH * 3600 });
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

    const tuiles = [
      ['h convection (cellule à T<sub>four</sub> + 10 K)', nf(c.h, 1), 'W/m².K'],
      ['h rayonnement', nf(c.hRad, 1), 'W/m².K'],
      ['Part du rayonnement', nf(100 * c.hRad / hTot, 0), '%'],
      ['Nombre de Biot', nf(Bi, 3), Bi < 0.1 ? '< 0,1 : 0D valable' : '> 0,1'],
      ['Constante de temps m c<sub>p</sub>/(hA)', nf(tau / 60, 1), 'min'],
      ['Début de l\'emballement', emb ? nf(tE / 60, 1) : '–', emb ? 'min' : ''],
      ['Température maximale', nf(s.Tmax[0]), '°C'],
      ['Four critique (Semenov)', nf(sem.Tcrit, 1), '°C'],
      ['Four critique (simulation, 24 h)', nf(crit.Tcrit, 1), '°C'],
    ];
    $('tuiles-four').innerHTML = tuiles.map(([l, val, u]) => `<div class="tuile"><div class="lab">${l}</div><div class="val">${val} <span>${u}</span></div></div>`).join('');

    // Graphique T(t)
    const tmin = s.t.map(x => x / 60);
    const T = s.T.map(x => x[0]);
    const acc = css('--accent'), gris = css('--grey'), crit_ = css('--crit');
    dessiner('g-four-T', {
      type: 'line',
      data: { datasets: [
        { label: 'Cellule', data: reduire(tmin, T), borderColor: emb ? crit_ : acc, backgroundColor: emb ? crit_ : acc },
        { label: `Four (${nf(p.Tfour, 1)} °C)`, data: [{ x: 0, y: p.Tfour }, { x: tmin[tmin.length - 1], y: p.Tfour }], borderColor: gris, borderDash: [5, 4], borderWidth: 1.5, backgroundColor: gris },
      ] },
      options: optionsBase('temps (min)', 'température (°C)', o => {
        o.plugins.tooltip.callbacks.label = ctx => `${ctx.dataset.label} : ${nf(ctx.parsed.y, 1)} °C à ${nf(ctx.parsed.x, 1)} min`;
        o.scales.x.max = tmin[tmin.length - 1];
        o.scales.y.min = 0;
        return o;
      }),
    });

    // Diagramme de Semenov
    const xs = [], prod = [], pert = [];
    for (let Tc = p.Tfour - 5; Tc <= p.Tfour + 60; Tc += 0.5) {
      xs.push(Tc);
      prod.push(M.puissanceChimique(Tc + K0, pp));
      pert.push(M.pertesSemenov(Tc + K0, TfK, pp, 'four'));
    }
    const ymax = Math.ceil(Math.max(...pert) * 1.3);
    dessiner('g-four-sem', {
      type: 'line',
      data: { datasets: [
        { label: 'Chaleur produite Q̇chim', data: xs.map((x, i) => ({ x, y: prod[i] })), borderColor: crit_, backgroundColor: crit_ },
        { label: 'Pertes Q̇pertes', data: xs.map((x, i) => ({ x, y: pert[i] })), borderColor: acc, backgroundColor: acc },
      ] },
      options: optionsBase('température de la cellule (°C)', 'puissance (W)', o => {
        o.scales.y.min = 0; o.scales.y.max = ymax;
        o.scales.x.min = xs[0]; o.scales.x.max = xs[xs.length - 1];
        o.plugins.tooltip.callbacks.label = ctx => `${ctx.dataset.label} : ${nf(ctx.parsed.y, 2)} W`;
        return o;
      }),
    });

    // Bilan d'énergie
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
      await attendre();
      const s = M.simuler(Object.assign({}, p, { Tfour: Ts[i], tFin: Math.max(p.tFin, 12 * 3600) }), 'four', { dtMax: 5, arretSiEmballement: true });
      if (s.emballement[0]) pts.push({ x: Ts[i], y: s.tEmb[0] / 60, Tmax: s.Tmax[0] });
      else sans.push({ x: Ts[i], y: 0, Tmax: s.Tmax[0] });
    }
    etat.textContent = `seuil : ${nf(crit.Tcrit, 1)} °C`;
    btn.disabled = false;
    const acc = css('--accent'), gris = css('--grey'), ink2 = css('--ink2');
    const ymax = Math.max(...pts.map(q => q.y), 10) * 1.1;
    dessiner('g-four-param', {
      type: 'line',
      data: { datasets: [
        { label: 'Temps avant emballement', data: pts, borderColor: acc, backgroundColor: acc, pointRadius: 3 },
        { label: 'Pas d\'emballement (12 h)', data: sans, borderColor: gris, backgroundColor: gris, showLine: false, pointRadius: 3 },
        { label: `Seuil ${nf(crit.Tcrit, 1)} °C`, data: [{ x: crit.Tcrit, y: 0 }, { x: crit.Tcrit, y: ymax }], borderColor: ink2, borderDash: [4, 4], borderWidth: 1, pointRadius: 0 },
      ] },
      options: optionsBase('température du four (°C)', 'temps avant emballement (min)', o => {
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

  // ---------------------------------------------------------------------------
  // SCÉNARIO B : PACK
  // ---------------------------------------------------------------------------
  let simPack = null;
  function paramsPack() {
    const b = lire(CHAMPS_PACK, 'p-');
    const av = lireAvance(AV_PACK, 'av-p-');
    return Object.assign({}, av, {
      Risc: b.Risc, SOC0: b.SOC0p / 100, debitPack: b.debitPack, Tgly: b.Tgly, T0: b.Tgly,
      kRemp: b.kRemp, nCellules: Math.max(1, Math.round(b.nCellules)), tFin: b.dureeMin * 60,
    });
  }

  function couleurSerie(d) {
    return ['#b3361b', '#e0592a', '#f4935c', '#8a8a8a', '#b5b5b5', '#cfcfcf', '#dddddd', '#e6e6e6'][Math.min(d, 7)];
  }

  function calculerPack() {
    const p = paramsPack();
    const s = M.simuler(p, 'pack');
    simPack = s;
    const r = s.refr, k = s.iDec, N = s.N;
    const pp = Object.assign({}, M.DEFAUTS, p);
    const U0 = M.ocv(pp.SOC0), I0 = U0 / (pp.Rint + pp.Risc), P0 = U0 * I0;
    const sem = M.rCCCritiqueSemenov(p);
    const embDec = s.emballement[k];
    const autres = s.Tmax.filter((_, i) => i !== k);
    const TvMax = autres.length ? Math.max(...autres) : NaN;

    const v = $('verdict-pack');
    v.className = 'verdict ' + (embDec ? 'emb' : 'ok');
    if (embDec) {
      let prop;
      if (s.nEmballement > 1) {
        const tDer = Math.max(...s.tEmb.filter(x => isFinite(x)));
        prop = `Propagation : ${s.nEmballement} cellules sur ${N} emballées, la dernière ${dureeTxt(tDer)} après le court-circuit.`;
      } else {
        prop = `Pas de propagation : la voisine la plus chaude atteint ${nf(TvMax)} °C.`;
      }
      v.innerHTML = `<span class="ic">!</span><div>La cellule ${k + 1} s'emballe ${dureeTxt(s.tEmb[k])} après le court-circuit (T max ${nf(s.Tmax[k])} °C).<small>${prop}</small></div>`;
    } else {
      const raison = s.socFin <= 1e-6 ? `La cellule s'est vidée en ${dureeTxt(s.tFinCC)} sans s'emballer.`
        : `Le refroidissement évacue les ${nf(P0)} W du court-circuit.`;
      v.innerHTML = `<span class="ic">✓</span><div>Pas d'emballement : la cellule en court-circuit plafonne à ${nf(s.Tmax[k], 1)} °C.<small>${raison} Durée simulée : ${dureeTxt(pp.tFin)}.</small></div>`;
    }

    const tuiles = [
      ['Reynolds du glycol', nf(r.Re, 0), r.regime],
      ['h glycol', nf(r.h, 0), 'W/m².K'],
      ['G cellule → glycol', nf(r.Gcell, 3), 'W/K'],
      ['G effectif (échauffement du glycol)', nf(r.Geff, 3), 'W/K'],
      ['G entre voisines', nf(r.Gvoisin, 3), 'W/K'],
      ['Courant de court-circuit initial', nf(I0, 1), 'A'],
      ['Puissance du court-circuit initiale', nf(P0, 0), 'W'],
      ['R<sub>cc</sub> critique (Semenov)', isFinite(sem.Rcrit) ? nf(sem.Rcrit, 3) : '∞', 'Ω'],
      ['R<sub>cc</sub> critique (simulation)', '<b id="rcc-sim" style="font-weight:700">…</b>', 'Ω'],
    ];
    $('tuiles-pack').innerHTML = tuiles.map(([l, val, u]) => `<div class="tuile"><div class="lab">${l}</div><div class="val">${val} <span>${u}</span></div></div>`).join('');
    differer('rccsim', () => {
      const x = M.rCCCritiqueSimulation(p);
      const el = $('rcc-sim');
      if (el) el.textContent = x.Rcrit === Infinity ? '> 50' : x.Rcrit === 0 ? '< 0,001' : nf(x.Rcrit, 3);
    }, 60);

    // Graphique T(t), une série par distance au court-circuit
    const tEvt = s.tEmb.filter(x => isFinite(x));
    const tFinal = s.t[s.t.length - 1];
    let xmax = tFinal;
    if (tEvt.length) xmax = Math.min(tFinal, Math.max(300, 2.5 * Math.max(...tEvt), ...s.tTmax.map((x, i) => s.emballement[i] ? x * 1.6 : 0)));
    const enMin = xmax > 600;
    const xs = s.t.map(x => enMin ? x / 60 : x);
    const datasets = [];
    for (let d = 0; d <= Math.max(k, N - 1 - k); d++) {
      const i = k + d < N ? k + d : k - d;
      const nom = d === 0 ? `cellule ${k + 1} (court-circuit)` : (k - d >= 0 && k + d < N ? `cellules ${k - d + 1} et ${k + d + 1}` : `cellule ${i + 1}`);
      const col = couleurSerie(d);
      datasets.push({ label: nom, data: reduire(xs, s.T.map(x => x[i]), 1200), borderColor: col, backgroundColor: col, borderWidth: d === 0 ? 2.2 : 1.8 });
    }
    dessiner('g-pack-T', {
      type: 'line', data: { datasets },
      options: optionsBase(enMin ? 'temps (min)' : 'temps (s)', 'température (°C)', o => {
        o.scales.x.min = 0; o.scales.x.max = enMin ? xmax / 60 : xmax; o.scales.y.min = 0;
        o.plugins.tooltip.callbacks.label = ctx => `${ctx.dataset.label} : ${nf(ctx.parsed.y, 0)} °C`;
        o.plugins.tooltip.callbacks.title = items => items.length ? `t = ${nf(items[0].parsed.x, enMin ? 1 : 0)} ${enMin ? 'min' : 's'}` : '';
        return o;
      }),
    });

    // Résistances
    const R = [['Conduction dans la cellule', r.Rint], ['Boîtier acier', r.Rboitier], ['Colle thermique', r.Rcolle],
      ['Paroi aluminium', r.Rparoi], ['Convection dans le glycol', r.Rconv]];
    const Rmax = Math.max(...R.map(x => x[1]));
    $('note-resist').textContent = `Total ${nf(r.Rtot, 3)} K/W, soit G = ${nf(r.Gcell, 3)} W/K par cellule. Débit de capacité du glycol : ${nf(r.C, 1)} W/K par ruban, NUT = ${nf(r.NTU, 4)}.`;
    dessiner('g-pack-R', {
      type: 'bar',
      data: { labels: R.map(x => x[0]), datasets: [{ label: 'Résistance (K/W)', data: R.map(x => x[1]),
        backgroundColor: R.map(x => x[1] === Rmax ? css('--accent') : css('--grey')), borderRadius: 3 }] },
      options: optionsBase('résistance (K/W)', '', o => {
        o.indexAxis = 'y'; o.parsing = true;
        o.scales.y = { type: 'category', grid: { display: false }, ticks: { color: css('--ink2') } };
        o.scales.x.type = 'linear'; o.scales.x.min = 0;
        o.plugins.legend.display = false;
        o.interaction = { mode: 'nearest', intersect: true, axis: 'y' };
        o.plugins.tooltip.callbacks.label = ctx => `${nf(ctx.parsed.x, 3)} K/W (${nf(100 * ctx.parsed.x / r.Rtot, 0)} %)`;
        return o;
      }),
    });

    // Bilan
    const b = s.bilan;
    const lignes = [
      ['Chaleur dégagée par les réactions (toutes cellules)', b.Echim],
      ['Énergie électrique dissipée par le court-circuit', b.Ecc],
      ['Chaleur évacuée par le glycol', b.Eperte],
      ['Variation d\'énergie interne Σ m c<sub>p</sub> ΔT', b.Estock],
      ['Écart du bilan', -b.ecart],
    ];
    $('bilan-pack').innerHTML = '<tr><th>Terme</th><th class="n">kJ</th></tr>' +
      lignes.map(([l, x]) => `<tr><td>${l}</td><td class="n">${Math.abs(x) < 1e-3 ? nf(x * 1000, 6) + ' J' : nf(x / 1000, 2)}</td></tr>`).join('');

    // Rangée : on affiche par défaut l'instant le plus parlant (pic de la dernière cellule emballée)
    let tAff = s.tTmax[k];
    s.emballement.forEach((e, i) => { if (e) tAff = Math.max(tAff, s.tTmax[i]); });
    const tF = s.t[s.t.length - 1];
    $('curseur-t').value = Math.round(1000 * Math.sqrt(Math.min(1, tAff / tF)));
    afficherRangee();
  }

  // Rangée de cellules (vue de dessus)
  const tDepuisCurseur = u => simPack ? simPack.t[simPack.t.length - 1] * Math.pow(u / 1000, 2) : 0;
  function indiceTemps(t) {
    const ts = simPack.t;
    let lo = 0, hi = ts.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ts[m] <= t) lo = m; else hi = m; }
    return lo;
  }
  function afficherRangee() {
    if (!simPack) return;
    const s = simPack, N = s.N, k = s.iDec;
    const t = tDepuisCurseur(+$('curseur-t').value);
    const j = indiceTemps(t);
    const Ts = s.T[j];
    const W = Math.max(300, Math.min(900, $('rangee').clientWidth || 760));
    const pasX = Math.min(78, (W - 24) / N), r = Math.min(30, pasX * 0.44), y = 74;
    const x0 = (W - pasX * (N - 1)) / 2;
    const ink = css('--ink'), ink2 = css('--ink2'), crit = css('--crit'), axis = css('--axis');
    let svg = `<svg viewBox="0 0 ${W} 170" role="img" aria-label="Rangée de ${N} cellules à t = ${dureeTxt(s.t[j])}">`;
    svg += `<rect x="${x0 - r - 8}" y="${y + r - 6}" width="${pasX * (N - 1) + 2 * r + 16}" height="12" rx="4" fill="${axis}" opacity="0.6"/>`;
    svg += `<text x="${x0 - r - 8}" y="${y + r + 24}" font-size="11" fill="${ink2}">ruban de refroidissement (glycol)</text>`;
    for (let i = 0; i < N; i++) {
      const cx = x0 + i * pasX, c = couleurT(Ts[i]);
      const emb = isFinite(s.tEmb[i]) && s.t[j] >= s.tEmb[i];
      svg += `<g><title>Cellule ${i + 1} : ${nf(Ts[i], 0)} °C${emb ? ' (emballée)' : ''}</title>`;
      svg += `<circle cx="${cx}" cy="${y}" r="${r}" fill="${c.fill}" stroke="${emb ? crit : axis}" stroke-width="${emb ? 4 : 1.5}"/>`;
      svg += `<text x="${cx}" y="${y + 4}" text-anchor="middle" font-size="${r > 22 ? 12.5 : r > 15 ? 10.5 : 9}" font-weight="600" fill="${c.sombre ? '#fff' : '#191919'}">${nf(Ts[i], 0)}°</text>`;
      svg += `<text x="${cx}" y="${y - r - 8}" text-anchor="middle" font-size="11" fill="${ink2}">${i + 1}</text></g>`;
    }
    const cxk = x0 + k * pasX;
    svg += `<text x="${cxk}" y="16" text-anchor="middle" font-size="11.5" font-weight="600" fill="${ink}">court-circuit</text>`;
    svg += `<path d="M${cxk} 21 L${cxk} ${y - r - 20}" stroke="${ink}" stroke-width="1.2"/>`;
    svg += '</svg>';
    $('rangee').innerHTML = svg;
    $('temps-aff').textContent = `t = ${dureeTxt(s.t[j])}`;
  }
  let lecture = null;
  function jouer() {
    const btn = $('jouer');
    if (lecture) { cancelAnimationFrame(lecture); lecture = null; btn.textContent = '▶ Lire'; return; }
    const c = $('curseur-t');
    if (+c.value >= 1000) c.value = 0;
    btn.textContent = '❚❚ Pause';
    let t0 = null; const u0 = +c.value, duree = 9000 * (1 - u0 / 1000) + 1;
    const pas = ts => {
      if (t0 === null) t0 = ts;
      const u = Math.min(1000, u0 + (ts - t0) / duree * (1000 - u0));
      c.value = u; afficherRangee();
      if (u < 1000) lecture = requestAnimationFrame(pas); else { lecture = null; btn.textContent = '▶ Lire'; }
    };
    lecture = requestAnimationFrame(pas);
  }

  async function paramDebit() {
    const btn = $('lancer-param-debit'), etat = $('etat-param-debit');
    btn.disabled = true;
    const p = paramsPack();
    const debits = [0, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 35, 60];
    const n = [];
    for (let i = 0; i < debits.length; i++) {
      etat.textContent = `calcul ${i + 1}/${debits.length}…`;
      await attendre();
      n.push(M.simuler(Object.assign({}, p, { debitPack: debits[i] }), 'pack').nEmballement);
    }
    etat.textContent = '';
    btn.disabled = false;
    dessiner('g-pack-debit', {
      type: 'bar',
      data: { labels: debits.map(d => nf(d, d < 0.1 && d > 0 ? 2 : d < 1 && d > 0 ? 1 : 0)),
        datasets: [{ label: 'cellules emballées', data: n, borderRadius: 3,
          backgroundColor: n.map(x => x > 1 ? css('--crit') : x === 1 ? css('--accent') : css('--grey')) }] },
      options: optionsBase('débit de glycol du pack (L/min)', 'cellules emballées', o => {
        o.parsing = true; o.scales.x = { type: 'category', title: o.scales.x.title, grid: { display: false }, ticks: { color: css('--ink2') } };
        o.scales.y.min = 0; o.scales.y.max = p.nCellules; o.scales.y.ticks.stepSize = 1;
        o.plugins.legend.display = false;
        o.interaction = { mode: 'index', intersect: false };
        o.plugins.tooltip.callbacks.label = ctx => `${ctx.parsed.y} cellule(s) emballée(s) sur ${p.nCellules}`;
        return o;
      }),
    });
  }

  async function paramRcc() {
    const btn = $('lancer-param-rcc'), etat = $('etat-param-rcc');
    btn.disabled = true;
    const p = paramsPack();
    const Rs = []; for (let i = 0; i < 16; i++) Rs.push(0.01 * Math.pow(300, i / 15));
    const cas = p.debitPack > 0 ? [[p.debitPack, `pompe à ${nf(p.debitPack, 1)} L/min`, css('--accent')], [0, 'pompe arrêtée', css('--orange')]]
      : [[0, 'pompe arrêtée', css('--orange')]];
    const datasets = [];
    let n = 0;
    for (const [deb, nom, col] of cas) {
      const pts = [];
      for (const R of Rs) {
        etat.textContent = `calcul ${++n}/${Rs.length * cas.length}…`;
        await attendre();
        const s = M.simuler(Object.assign({}, p, { Risc: R, debitPack: deb }), 'pack');
        pts.push({ x: R, y: s.Tmax[s.iDec], n: s.nEmballement });
      }
      datasets.push({ label: nom, data: pts, borderColor: col, backgroundColor: col, pointRadius: 3 });
    }
    etat.textContent = '';
    btn.disabled = false;
    dessiner('g-pack-rcc', {
      type: 'line', data: { datasets },
      options: optionsBase('résistance du court-circuit (Ω, échelle log)', 'T max de la cellule (°C)', o => {
        o.scales.x.type = 'logarithmic'; o.scales.x.min = 0.01; o.scales.x.max = 3; o.scales.y.min = 0;
        o.scales.x.ticks.callback = v => [0.01, 0.03, 0.1, 0.3, 1, 3].some(q => Math.abs(q - v) / q < 1e-6) ? nf(v, v < 0.1 ? 2 : v < 1 ? 1 : 0) : '';
        o.interaction = { mode: 'nearest', intersect: true };
        o.plugins.tooltip.callbacks.label = ctx => `${ctx.dataset.label}, R = ${nf(ctx.raw.x, 3)} Ω : T max ${nf(ctx.raw.y)} °C, ${ctx.raw.n} cellule(s) emballée(s)`;
        return o;
      }),
    });
  }

  // Export CSV (séparateur ; et virgule décimale pour Excel en français)
  function exporterCSV(s, nom) {
    if (!s) return;
    const N = s.N;
    let txt = 't (s);' + Array.from({ length: N }, (_, i) => `T cellule ${i + 1} (°C)`).join(';') + '\n';
    for (let j = 0; j < s.t.length; j++) txt += [s.t[j].toFixed(3), ...s.T[j].map(x => x.toFixed(3))].join(';').replace(/\./g, ',') + '\n';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + txt], { type: 'text/csv;charset=utf-8' }));
    a.download = nom;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ---------------------------------------------------------------------------
  // Initialisation
  // ---------------------------------------------------------------------------
  function init() {
    Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
    Chart.defaults.color = css('--ink2');

    const majFour = () => differer('four', calculerFour);
    const majPack = () => differer('pack', calculerPack);
    construireChamps('champs-four', CHAMPS_FOUR, 'a-', majFour);
    construireAvance('avance-four', AV_FOUR, 'av-a-', majFour);
    construireChamps('champs-pack', CHAMPS_PACK, 'p-', majPack);
    construireAvance('avance-pack', AV_PACK, 'av-p-', majPack);

    $('reinit-four').onclick = () => { reinitialiser(CHAMPS_FOUR, AV_FOUR, 'a-'); reinitialiser([], AV_FOUR, 'av-a-'); calculerFour(); };
    $('reinit-pack').onclick = () => { reinitialiser(CHAMPS_PACK, AV_PACK, 'p-'); reinitialiser([], AV_PACK, 'av-p-'); calculerPack(); };
    $('pompe-off').onclick = () => { $('p-debitPack').value = 0; $('p-debitPack-r').value = 0; calculerPack(); };
    $('csv-four').onclick = () => exporterCSV(simFour, 'emballement_four.csv');
    $('csv-pack').onclick = () => exporterCSV(simPack, 'emballement_rangee.csv');
    $('lancer-param-four').onclick = paramFour;
    $('lancer-param-debit').onclick = paramDebit;
    $('lancer-param-rcc').onclick = paramRcc;
    $('curseur-t').addEventListener('input', afficherRangee);
    window.addEventListener('resize', () => differer('rangee', afficherRangee, 120));
    $('jouer').onclick = jouer;

    document.querySelectorAll('nav.onglets button').forEach(b => b.addEventListener('click', () => {
      document.querySelectorAll('nav.onglets button').forEach(x => x.setAttribute('aria-selected', x === b ? 'true' : 'false'));
      document.querySelectorAll('section.vue').forEach(s => s.classList.toggle('active', s.id === 'vue-' + b.dataset.vue));
      if (b.dataset.vue === 'pack' && !simPack) calculerPack();
      if (b.dataset.vue === 'pack') Object.values(graphes).forEach(g => g.resize());
    }));
    if (location.hash === '#pack') document.querySelector('[data-vue="pack"]').click();

    calculerFour();
    setTimeout(async () => {
      if (!simPack) calculerPack();
      await paramFour();
      await paramDebit();
      await paramRcc();
    }, 50);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
