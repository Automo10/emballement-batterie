/*
 * commun.js — utilitaires partagés par les onglets du simulateur
 */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const nf = (x, nd = 0) => (x === null || x === undefined || !isFinite(x)) ? '–'
    : x.toLocaleString('fr-FR', { minimumFractionDigits: nd, maximumFractionDigits: nd });
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const attendre = () => new Promise(r => setTimeout(r, 0));
  const dureeTxt = s => !isFinite(s) ? '–' : s < 120 ? `${nf(s, 0)} s` : s < 7200 ? `${nf(s / 60, 1)} min` : `${nf(s / 3600, 2)} h`;
  const horloge = s => {
    if (!isFinite(s)) return '–';
    const m = Math.floor(s / 60), r = Math.floor(s - 60 * m);
    return `${m} min ${String(r).padStart(2, '0')} s`;
  };

  // Réduction min/max d'une série pour l'affichage (préserve les pics)
  function reduire(xs, ys, maxPts = 1600) {
    const n = xs.length;
    if (n <= maxPts) return Array.from(xs, (x, i) => ({ x, y: ys[i] }));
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

  // Champs : curseur + saisie numérique (option log), ou liste déroulante
  const logVers = (c, u) => Math.pow(10, Math.log10(c.min) + u / 1000 * (Math.log10(c.max) - Math.log10(c.min)));
  const versLog = (c, x) => Math.round(1000 * (Math.log10(x) - Math.log10(c.min)) / (Math.log10(c.max) - Math.log10(c.min)));

  function construireChamps(conteneur, champs, prefixe, surChange) {
    const el = typeof conteneur === 'string' ? $(conteneur) : conteneur;
    el.innerHTML = '';
    for (const c of champs) {
      const d = document.createElement('div');
      d.className = 'champ';
      const id = prefixe + c.id;
      const aide = c.aide ? `<div class="aide">${c.aide}</div>` : '';
      if (c.type === 'select') {
        d.innerHTML = `<label for="${id}">${c.lab}</label><div class="ligne"><select id="${id}">` +
          c.options.map(([v, t]) => `<option value="${v}"${v === c.v ? ' selected' : ''}>${t}</option>`).join('') +
          `</select></div>${aide}`;
        el.appendChild(d);
        $(id).addEventListener('change', surChange);
        continue;
      }
      const rmin = c.log ? 0 : c.min, rmax = c.log ? 1000 : c.max, rstep = c.log ? 1 : c.step;
      const rv = c.log ? versLog(c, c.v) : c.v;
      d.innerHTML = `<label for="${id}">${c.lab}<span class="u">${c.u || ''}</span></label>
        <div class="ligne"><input type="range" id="${id}-r" min="${rmin}" max="${rmax}" step="${rstep}" value="${rv}" aria-label="${c.lab}">
        <input type="number" id="${id}" min="${c.min}" max="${c.max}" step="${c.log ? 'any' : c.step}" value="${c.v}"></div>${aide}`;
      el.appendChild(d);
      const r = $(id + '-r'), n = $(id);
      r.addEventListener('input', () => {
        const x = c.log ? logVers(c, +r.value) : +r.value;
        n.value = c.log ? +x.toPrecision(3) : x;
        surChange(c.id);
      });
      n.addEventListener('change', () => {
        const x = Math.min(c.max, Math.max(c.min, isFinite(+n.value) && n.value !== '' ? +n.value : c.v));
        n.value = x;
        r.value = c.log ? versLog(c, x) : x;
        surChange(c.id);
      });
    }
  }
  function fixer(c, prefixe, x) {
    const n = $(prefixe + c.id), r = $(prefixe + c.id + '-r');
    if (!n) return;
    n.value = x;
    if (r) r.value = c.log ? versLog(c, x) : x;
  }
  function lire(champs, prefixe) {
    const o = {};
    for (const c of champs) o[c.id] = +$(prefixe + c.id).value;
    return o;
  }

  let minuteurs = {};
  const differer = (cle, fn, ms = 160) => { clearTimeout(minuteurs[cle]); minuteurs[cle] = setTimeout(fn, ms); };

  // Graphiques (Chart.js)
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
        y: { title: { display: !!yTitre, text: yTitre, color: ink2 }, grid: { color: grid }, border: { color: axis }, ticks: { color: ink2 } },
      },
      elements: { point: { radius: 0, hitRadius: 8 }, line: { borderWidth: 2, tension: 0 } },
    };
    return extra ? extra(o) : o;
  }
  function dessiner(id, config) {
    if (graphes[id]) graphes[id].destroy();
    graphes[id] = new Chart($(id), config);
    return graphes[id];
  }
  function redimensionnerGraphes() { Object.values(graphes).forEach(g => g.resize()); }

  function tuiles(id, liste) {
    $(id).innerHTML = liste.map(([l, val, u, cls]) =>
      `<div class="tuile${cls ? ' ' + cls : ''}"><div class="lab">${l}</div><div class="val">${val} <span>${u || ''}</span></div></div>`).join('');
  }

  // Export CSV (séparateur ; et virgule décimale pour Excel en français)
  function telechargerCSV(entetes, lignes, nom) {
    let txt = entetes.join(';') + '\n';
    for (const l of lignes) txt += l.map(x => typeof x === 'number' ? x.toFixed(3) : x).join(';').replace(/\./g, ',') + '\n';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + txt], { type: 'text/csv;charset=utf-8' }));
    a.download = nom;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  root.UI = { $, nf, css, attendre, dureeTxt, horloge, reduire, construireChamps, fixer, lire, differer,
    optionsBase, dessiner, redimensionnerGraphes, graphes, tuiles, telechargerCSV, logVers, versLog };
})(window);
