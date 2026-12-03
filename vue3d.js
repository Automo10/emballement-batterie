/*
 * vue3d.js — Visualisation 3D du pack (Three.js r147)
 * Cellules en InstancedMesh colorées par leur température, rubans de glycol,
 * sélection du lieu du court-circuit au clic, survol, lecture de l'animation,
 * vue en coupe d'une cellule.
 */
(function (root) {
  'use strict';
  const T3 = root.THREE;

  // Rampes de couleur (valeurs RVB 0-1)
  const RAMPES = {
    // emballement : acier froid -> pêche -> orange -> rouge -> incandescent
    emb: [[25, [0.52, 0.57, 0.64]], [60, [0.96, 0.80, 0.62]], [120, [0.98, 0.62, 0.32]],
      [250, [0.92, 0.33, 0.12]], [500, [0.80, 0.10, 0.05]], [850, [1.00, 0.78, 0.20]]],
    // recharge : bleu (froid) -> gris -> ambre -> rouge (limite 45 °C)
    charge: [[20, [0.45, 0.63, 0.90]], [30, [0.78, 0.83, 0.89]], [38, [0.97, 0.76, 0.45]],
      [45, [0.88, 0.33, 0.14]], [50, [0.62, 0.12, 0.08]]],
  };
  const NOIR = [0.16, 0.15, 0.15];

  function couleur(T, rampe, out) {
    const R = RAMPES[rampe] || RAMPES.emb;
    if (T <= R[0][0]) { out[0] = R[0][1][0]; out[1] = R[0][1][1]; out[2] = R[0][1][2]; return out; }
    for (let k = 1; k < R.length; k++) {
      if (T <= R[k][0]) {
        const u = (T - R[k - 1][0]) / (R[k][0] - R[k - 1][0]);
        for (let q = 0; q < 3; q++) out[q] = R[k - 1][1][q] + u * (R[k][1][q] - R[k - 1][1][q]);
        return out;
      }
    }
    const d = R[R.length - 1][1];
    out[0] = d[0]; out[1] = d[1]; out[2] = d[2];
    return out;
  }

  // Dégradé CSS correspondant à une rampe (pour les légendes)
  function degradeCSS(rampe) {
    const R = RAMPES[rampe], a = R[0][0], b = R[R.length - 1][0];
    return 'linear-gradient(90deg,' + R.map(([T, c]) =>
      `rgb(${c.map(x => Math.round(255 * x)).join(',')}) ${(100 * (T - a) / (b - a)).toFixed(1)}%`).join(',') + ')';
  }

  function Vue3D(conteneur, options) {
    this.el = conteneur;
    this.opts = options || {};
    this.renderer = new T3.WebGLRenderer({ antialias: true, preserveDrawingBuffer: !!this.opts.capture });
    this.renderer.setPixelRatio(this.opts.pixelRatio || Math.min(root.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(this.opts.fond !== undefined ? this.opts.fond : 0x101722, this.opts.fondAlpha ?? 1);
    conteneur.appendChild(this.renderer.domElement);
    this.scene = new T3.Scene();
    this.camera = new T3.PerspectiveCamera(this.opts.fov || 32, 1, 0.005, 60);
    this.controls = new T3.OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.scene.add(new T3.HemisphereLight(0xe6eef8, 0x1b2028, 0.75));
    const soleil = new T3.DirectionalLight(0xffffff, 0.8);
    soleil.position.set(2.5, 4, 1.5);
    this.scene.add(soleil);
    const contre = new T3.DirectionalLight(0x9fb6d6, 0.35);
    contre.position.set(-3, 2, -2);
    this.scene.add(contre);
    this.lueur = new T3.PointLight(0xff7a2a, 0, 0.6, 2);
    this.scene.add(this.lueur);
    this.groupe = new T3.Group();
    this.scene.add(this.groupe);
    this.raycaster = new T3.Raycaster();
    this.souris = new T3.Vector2();
    this.selection = -1;
    this.surClic = null;
    this.surSurvol = null;
    this.auto = false;
    this._tmp = [0, 0, 0];
    this._col = new T3.Color();
    let debut = null, dernierSurvol = 0;
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', (e) => { debut = [e.clientX, e.clientY]; });
    dom.addEventListener('pointerup', (e) => {
      if (debut && Math.hypot(e.clientX - debut[0], e.clientY - debut[1]) < 5) {
        const i = this._viser(e);
        if (i >= 0 && this.surClic) this.surClic(i);
      }
      debut = null;
    });
    dom.addEventListener('pointermove', (e) => {
      if (!this.surSurvol || e.buttons) return;
      const now = performance.now();
      if (now - dernierSurvol < 60) return;
      dernierSurvol = now;
      this.surSurvol(this._viser(e), e);
    });
    dom.addEventListener('pointerleave', () => { if (this.surSurvol) this.surSurvol(-1); });
    this._redim = () => this.redimensionner();
    root.addEventListener('resize', this._redim);
    if (root.ResizeObserver) new ResizeObserver(this._redim).observe(conteneur);
    this.redimensionner();
    if (!this.opts.manuel) {
      const boucle = () => {
        requestAnimationFrame(boucle);
        this.rendre();
      };
      boucle();
    }
  }

  Vue3D.prototype.rendre = function () {
    if (this.auto) this.groupe.rotation.y += 0.0015;
    if (this._anim) this._anim();
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  Vue3D.prototype.redimensionner = function () {
    const w = this.opts.largeur || this.el.clientWidth || 600, h = this.opts.hauteur || this.el.clientHeight || 400;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  Vue3D.prototype.vider = function () {
    this.groupe.rotation.set(0, 0, 0);
    while (this.groupe.children.length) {
      const o = this.groupe.children.pop();
      o.traverse && o.traverse(x => {
        if (x.geometry) x.geometry.dispose();
        if (x.material) (Array.isArray(x.material) ? x.material : [x.material]).forEach(m => m.dispose());
      });
    }
    this.cellules = null;
    this.marqueur = null;
    this.lueur.intensity = 0;
  };

  // Construction du pack à partir de la géométrie de pack.js
  Vue3D.prototype.afficherPack = function (geo) {
    this.vider();
    this.geo = geo;
    this.mode = 'pack';
    const L = geo.longueur, W = geo.largeur, H = geo.H, D = geo.D;
    this.cx = L / 2; this.cz = W / 2;
    const plateau = new T3.Mesh(new T3.BoxGeometry(L + 0.14, 0.02, W + 0.10),
      new T3.MeshStandardMaterial({ color: 0x2a3038, roughness: 0.85, metalness: 0.3 }));
    plateau.position.set(0, -0.011, 0);
    this.groupe.add(plateau);
    // soles des modules
    const matMod = new T3.MeshStandardMaterial({ color: 0x4a5562, roughness: 0.7, metalness: 0.25 });
    const boites = new Map();
    for (let i = 0; i < geo.N; i++) {
      const m = geo.mod[i];
      const b = boites.get(m) || { x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9 };
      b.x0 = Math.min(b.x0, geo.xs[i] - D / 2); b.x1 = Math.max(b.x1, geo.xs[i] + D / 2);
      b.y0 = Math.min(b.y0, geo.ys[i] - D / 2); b.y1 = Math.max(b.y1, geo.ys[i] + D / 2);
      boites.set(m, b);
    }
    this.boites = boites;
    for (const b of boites.values()) {
      const sole = new T3.Mesh(new T3.BoxGeometry(b.x1 - b.x0 + 0.012, 0.006, b.y1 - b.y0 + 0.012), matMod);
      sole.position.set((b.x0 + b.x1) / 2 - this.cx, 0.003, (b.y0 + b.y1) / 2 - this.cz);
      this.groupe.add(sole);
    }
    // rubans de glycol
    const Hr = 0.785 * H;
    const matRub = new T3.MeshStandardMaterial({ color: 0x3b86e8, roughness: 0.35, metalness: 0.55 });
    for (const r of geo.rubans) {
      const rub = new T3.Mesh(new T3.BoxGeometry(r.x1 - r.x0, Hr, geo.eRuban * 1.2), matRub);
      rub.position.set((r.x0 + r.x1) / 2 - this.cx, 0.006 + Hr / 2 + 0.004, r.y - this.cz);
      this.groupe.add(rub);
    }
    // collecteurs : entrée (bleu soutenu) et sortie (violet)
    const tubes = [[-0.04, 0x1f5fc4], [L + 0.04, 0x7a4fc9]];
    for (const [x, coul] of tubes) {
      const tube = new T3.Mesh(new T3.CylinderGeometry(0.013, 0.013, W + 0.04, 18),
        new T3.MeshStandardMaterial({ color: coul, roughness: 0.4, metalness: 0.5 }));
      tube.rotation.x = Math.PI / 2;
      tube.position.set(x - this.cx, 0.022, 0);
      this.groupe.add(tube);
    }
    // cellules
    const segs = geo.N > 3000 ? 14 : 24;
    const geom = new T3.CylinderGeometry(D / 2 * 0.97, D / 2 * 0.97, H, segs, 1, false);
    const mat = new T3.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0.3 });
    const inst = new T3.InstancedMesh(geom, mat, geo.N);
    const m4 = new T3.Matrix4();
    for (let i = 0; i < geo.N; i++) {
      m4.makeTranslation(geo.xs[i] - this.cx, 0.006 + H / 2, geo.ys[i] - this.cz);
      inst.setMatrixAt(i, m4);
      couleur(25, 'emb', this._tmp);
      inst.setColorAt(i, this._col.setRGB(...this._tmp));
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.instanceColor.needsUpdate = true;
    this.groupe.add(inst);
    this.cellules = inst;
    // marqueur du court-circuit
    const mk = new T3.Group();
    const jaune = new T3.MeshBasicMaterial({ color: 0xffd23f });
    const anneau = new T3.Mesh(new T3.TorusGeometry(D * 0.72, Math.max(D * 0.09, 0.0018), 10, 40), jaune);
    anneau.rotation.x = Math.PI / 2;
    mk.add(anneau);
    const hF = Math.max(D * 1.3, 0.035);
    const fleche = new T3.Mesh(new T3.ConeGeometry(Math.max(D * 0.45, 0.011), hF, 20), jaune);
    fleche.rotation.x = Math.PI;
    fleche.position.y = hF * 0.5 + D * 0.4;
    mk.add(fleche);
    const tige = new T3.Mesh(new T3.CylinderGeometry(Math.max(D * 0.12, 0.003), Math.max(D * 0.12, 0.003), hF * 1.4, 10), jaune);
    tige.position.y = hF * 1.0 + D * 0.4 + hF * 0.7;
    mk.add(tige);
    mk.visible = false;
    this.groupe.add(mk);
    this.marqueur = mk;
    this.vueEnsemble(true);
    if (this.selection >= 0 && this.selection < geo.N) this.selectionner(this.selection, false);
  };

  // distance pour qu'une sphère de rayon r tienne dans le champ de la caméra
  Vue3D.prototype._distance = function (r) {
    const v = this.camera.fov * Math.PI / 180;
    const h = 2 * Math.atan(Math.tan(v / 2) * this.camera.aspect);
    return r / Math.sin(Math.min(v, h) / 2);
  };
  Vue3D.prototype._cadrer = function (cx, cz, r, dir, immediat) {
    const n = Math.hypot(dir[0], dir[1], dir[2]), d = this._distance(r);
    this._volVers([cx + dir[0] / n * d, dir[1] / n * d, cz + dir[2] / n * d], [cx, 0, cz], immediat);
  };
  Vue3D.prototype.vueEnsemble = function (immediat) {
    if (!this.geo) return;
    this._cadrer(0, 0, 0.5 * Math.hypot(this.geo.longueur, this.geo.largeur) * 1.06, [0.5, 0.62, 0.82], immediat);
  };
  Vue3D.prototype.vueDessus = function () {
    if (!this.geo) return;
    const r = 0.5 * Math.hypot(this.geo.longueur, this.geo.largeur) * 0.9;
    this._volVers([0, this._distance(r), 0.0005], [0, 0, 0]);
  };
  Vue3D.prototype.zoomModule = function (m, immediat) {
    const b = this.boites && this.boites.get(m);
    if (!b) return;
    const r = 0.5 * Math.hypot(b.x1 - b.x0, b.y1 - b.y0) * 0.8;
    this._cadrer((b.x0 + b.x1) / 2 - this.cx, (b.y0 + b.y1) / 2 - this.cz, r, [0.45, 0.75, 0.75], immediat);
  };
  Vue3D.prototype.zoomSelection = function (immediat) {
    if (!this.geo || this.selection < 0) return;
    const i = this.selection, D = this.geo.D;
    const x = this.geo.xs[i] - this.cx, z = this.geo.ys[i] - this.cz;
    const d = Math.max(D * 20, 0.36);
    this._volVers([x + d * 0.5, d * 0.8, z + d * 0.85], [x, this.geo.H / 2, z], immediat);
  };
  Vue3D.prototype.placerCamera = function (pos, cible) { this._volVers(pos, cible, true); };
  Vue3D.prototype._volVers = function (pos, cible, immediat) {
    const p1 = new T3.Vector3(...pos), c1 = new T3.Vector3(...cible);
    if (immediat) {
      this._anim = null;
      this.camera.position.copy(p1); this.controls.target.copy(c1); this.controls.update();
      return;
    }
    const p0 = this.camera.position.clone(), c0 = this.controls.target.clone();
    let u = 0;
    this._anim = () => {
      u = Math.min(1, u + 0.03);
      const e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
      this.camera.position.lerpVectors(p0, p1, e);
      this.controls.target.lerpVectors(c0, c1, e);
      if (u >= 1) this._anim = null;
    };
  };

  Vue3D.prototype._viser = function (ev) {
    if (!this.cellules) return -1;
    const r = this.renderer.domElement.getBoundingClientRect();
    this.souris.x = ((ev.clientX - r.left) / r.width) * 2 - 1;
    this.souris.y = -((ev.clientY - r.top) / r.height) * 2 + 1;
    this.raycaster.setFromCamera(this.souris, this.camera);
    const hit = this.raycaster.intersectObject(this.cellules, false)[0];
    return hit && hit.instanceId !== undefined ? hit.instanceId : -1;
  };

  Vue3D.prototype.selectionner = function (i, zoom) {
    this.selection = i;
    if (!this.marqueur || !this.geo) return;
    if (i < 0) { this.marqueur.visible = false; return; }
    this.marqueur.visible = true;
    this.marqueur.position.set(this.geo.xs[i] - this.cx, 0.006 + this.geo.H + 0.004, this.geo.ys[i] - this.cz);
    if (zoom) this.zoomSelection();
  };
  Vue3D.prototype.afficherMarqueur = function (v) { if (this.marqueur) this.marqueur.visible = v && this.selection >= 0; };

  // Colore les cellules à partir d'une image quantifiée : T = qOff + octet × qRes
  Vue3D.prototype.colorerImage = function (images, k, N, opts) {
    if (!this.cellules) return;
    const o = opts || {};
    const rampe = o.rampe || 'emb', qOff = o.qOff || 0, qRes = o.qRes || 4;
    const tEmb = o.tEmb, tImage = o.tImage;
    const base = k * N;
    let imax = -1, vmax = -1;
    for (let i = 0; i < N; i++) {
      const v = images[base + i];
      const T = qOff + v * qRes;
      const consumee = tEmb && tEmb[i] >= 0 && tImage > tEmb[i] + 30;
      if (consumee && T < 180) { this._tmp[0] = NOIR[0]; this._tmp[1] = NOIR[1]; this._tmp[2] = NOIR[2]; }
      else {
        couleur(T, rampe, this._tmp);
        if (consumee) { this._tmp[0] *= 0.42; this._tmp[1] *= 0.3; this._tmp[2] *= 0.26; }
      }
      this.cellules.setColorAt(i, this._col.setRGB(this._tmp[0], this._tmp[1], this._tmp[2]));
      if (v > vmax) { vmax = v; imax = i; }
    }
    this.cellules.instanceColor.needsUpdate = true;
    const Tm = qOff + vmax * qRes;
    if (rampe === 'emb' && Tm > 250 && imax >= 0) {
      this.lueur.position.set(this.geo.xs[imax] - this.cx, this.geo.H * 1.4, this.geo.ys[imax] - this.cz);
      this.lueur.intensity = Math.min(3, (Tm - 250) / 200);
      this.lueur.distance = Math.max(0.25, this.geo.D * 12);
    } else this.lueur.intensity = 0;
  };

  Vue3D.prototype.reinitialiserCouleurs = function (T, rampe) {
    if (!this.cellules) return;
    couleur(T ?? 25, rampe || 'emb', this._tmp);
    for (let i = 0; i < this.geo.N; i++) this.cellules.setColorAt(i, this._col.setRGB(this._tmp[0], this._tmp[1], this._tmp[2]));
    this.cellules.instanceColor.needsUpdate = true;
    this.lueur.intensity = 0;
  };

  // Texture à rayures (couches de l'enroulement, canaux du ruban)
  function rayures(couleurs, largeurs, n, vertical) {
    const c = document.createElement('canvas');
    c.width = vertical ? 8 : 512; c.height = vertical ? 512 : 8;
    const g = c.getContext('2d');
    const tot = largeurs.reduce((a, b) => a + b, 0);
    let pos = 0;
    const L = vertical ? c.height : c.width;
    for (let k = 0; k < n; k++) {
      for (let q = 0; q < couleurs.length; q++) {
        const w = largeurs[q] / tot * L / n;
        g.fillStyle = couleurs[q];
        if (vertical) g.fillRect(0, pos, c.width, w + 0.5); else g.fillRect(pos, 0, w + 0.5, c.height);
        pos += w;
      }
    }
    const t = new T3.CanvasTexture(c);
    t.anisotropy = 4;
    return t;
  }

  // Vue « cellule en coupe » : cellule ouverte au milieu de ses voisines, ruban de glycol derrière
  Vue3D.prototype.afficherCellule = function (fmt) {
    this.vider();
    this.geo = null;
    this.mode = 'cellule';
    const s = 0.12 / fmt.H;
    const R = fmt.D / 2 * s, Hs = 0.12, pas = (fmt.D + 0.002) * s;
    const eR = Math.max(0.002 * s, 0.0025), zRub = -(R + eR / 2 + 0.0004 * s);
    const acier = new T3.MeshStandardMaterial({ color: 0xc4cbd4, metalness: 0.35, roughness: 0.35 });
    const gaine = new T3.MeshStandardMaterial({ color: 0x2f4a6b, roughness: 0.55, metalness: 0.1 });
    const dbl = T3.DoubleSide;
    const intacte = (x, z) => {
      const g = new T3.Group();
      const corps = new T3.Mesh(new T3.CylinderGeometry(R, R, Hs * 0.97, 48), gaine);
      corps.position.y = Hs * 0.485;
      g.add(corps);
      const haut = new T3.Mesh(new T3.CylinderGeometry(R * 0.96, R * 0.96, Hs * 0.03, 48), acier);
      haut.position.y = Hs * 0.985;
      g.add(haut);
      const borne = new T3.Mesh(new T3.CylinderGeometry(R * 0.34, R * 0.34, Hs * 0.022, 32), acier);
      borne.position.y = Hs * 1.01;
      g.add(borne);
      g.position.set(x, 0.004, z);
      this.groupe.add(g);
    };
    // rangée avant (cellule ouverte en bout de rangée) et rangée arrière, de l'autre côté du ruban
    for (const k of [-3, -2, -1]) intacte(k * pas, 0);
    for (const k of [-2.5, -1.5, -0.5, 0.5]) intacte(k * pas, 2 * zRub);
    // cellule ouverte : quart enlevé face à la caméra
    const ouv = Math.PI * 0.5, deb = Math.PI / 4 + 0.35, long = 2 * Math.PI - ouv;
    const g = new T3.Group();
    g.add(new T3.Mesh(new T3.CylinderGeometry(R, R, Hs * 0.97, 72, 1, true, deb, long),
      new T3.MeshStandardMaterial({ color: 0x2f4a6b, roughness: 0.55, side: dbl })));
    g.add(new T3.Mesh(new T3.CylinderGeometry(R * 0.985, R * 0.985, Hs * 0.965, 72, 1, true, deb, long),
      new T3.MeshStandardMaterial({ color: 0xc4cbd4, metalness: 0.35, roughness: 0.35, side: dbl })));
    const couches = rayures(['#c77b3a', '#2b2d31', '#eef0f2', '#6a6e75', '#eef0f2', '#2b2d31'], [1, 2.2, 0.6, 2.2, 0.6, 2.2], 7, false);
    const rIn = R * 0.12, rOut = R * 0.95;
    const rouleau = new T3.Mesh(new T3.CylinderGeometry(rOut, rOut, Hs * 0.9, 72, 1, true, deb, long),
      new T3.MeshStandardMaterial({ color: 0x3a3c40, roughness: 0.7, side: dbl }));
    g.add(rouleau);
    for (const ang of [deb, deb + long]) {
      const face = new T3.Mesh(new T3.PlaneGeometry(rOut - rIn, Hs * 0.9),
        new T3.MeshStandardMaterial({ map: couches, roughness: 0.8, side: dbl }));
      const rm = (rOut + rIn) / 2;
      face.position.set(Math.sin(ang) * rm, 0, Math.cos(ang) * rm);
      face.rotation.y = ang - Math.PI / 2;
      g.add(face);
    }
    const disque = new T3.Mesh(new T3.CircleGeometry(rOut, 72, deb + long, ouv),
      new T3.MeshStandardMaterial({ color: 0x8a6a4a, roughness: 0.8, side: dbl }));
    disque.rotation.x = -Math.PI / 2;
    disque.position.y = Hs * 0.45;
    void disque;
    g.add(new T3.Mesh(new T3.CylinderGeometry(rIn, rIn, Hs * 0.92, 24),
      new T3.MeshStandardMaterial({ color: 0x9aa3ad, metalness: 0.7, roughness: 0.4 })));
    const haut = new T3.Mesh(new T3.CylinderGeometry(R * 0.96, R * 0.96, Hs * 0.03, 48, 1, false, deb, long), acier);
    haut.position.y = Hs * 0.5;
    g.add(haut);
    const borne = new T3.Mesh(new T3.CylinderGeometry(R * 0.34, R * 0.34, Hs * 0.022, 32), acier);
    borne.position.y = Hs * 0.525;
    g.add(borne);
    g.position.set(0, 0.004 + Hs * 0.485, 0);
    this.groupe.add(g);
    // ruban de glycol (canaux visibles en bout) et colle
    const x0r = -3.6 * pas, x1r = 1.05 * pas, lr = x1r - x0r, hr = Hs * 0.785;
    const canaux = rayures(['#2f7fe0', '#9cc7f5'], [3, 1], 12, true);
    const matRub = new T3.MeshStandardMaterial({ color: 0x3b86e8, metalness: 0.5, roughness: 0.35 });
    const matBout = new T3.MeshStandardMaterial({ map: canaux, roughness: 0.5 });
    const rub = new T3.Mesh(new T3.BoxGeometry(lr, hr, eR), [matBout, matBout, matRub, matRub, matRub, matRub]);
    rub.position.set((x0r + x1r) / 2, 0.004 + Hs * 0.12 + hr / 2, zRub);
    this.groupe.add(rub);
    const sole = new T3.Mesh(new T3.BoxGeometry(lr + pas, 0.004, 2 * pas + 2 * R),
      new T3.MeshStandardMaterial({ color: 0x2a3038, roughness: 0.9 }));
    sole.position.set((x0r + x1r) / 2, 0.002, zRub);
    this.groupe.add(sole);
    // cadrage : la cellule ouverte au premier plan
    const r = Math.max(2.3 * pas, Hs * 0.62);
    const d = this._distance(r);
    const cx = -1.1 * pas, cy = Hs * 0.45, cz = zRub * 0.6;
    const dir = [0.95, 0.62, 1], n = Math.hypot(...dir);
    this._volVers([cx + dir[0] / n * d, cy + dir[1] / n * d, cz + dir[2] / n * d], [cx, cy, cz], true);
    this.echelleCellule = { R, Hs, s, pas, zRub };
  };

  root.Vue3D = Vue3D;
  root.Vue3D.couleur = couleur;
  root.Vue3D.degradeCSS = degradeCSS;
  root.Vue3D.RAMPES = RAMPES;
})(window);
