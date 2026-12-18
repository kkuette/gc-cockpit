/* Injecté par le module planches dans chaque planche (iframe sandbox, origine opaque).
 * Cinq messages vers le cockpit, rien d'autre : {ancre} au clic sur un
 * élément data-ancre, {fil} au clic sur la pastille d'un fil, {hauteur} quand le contenu change de taille,
 * {etat: {cle, valeur}} quand la page écrit son état (planche.etat.ecrire) et {envoyer: true} au clic réel
 * sur un élément data-envoyer (le cockpit demande alors confirmation au user, hors du cadre). Le parent
 * les filtre de toute façon (web/cadre.ts) : la planche n'a aucun autre canal.
 * Du parent, {selection} surligne les éléments choisis (data-choisi), {reperes} marque
 * les éléments des commentaires en attente (data-lot, pastille numérotée dans un calque hors flux) et les
 * fils ouverts (une pastille « #n » par fil sur l'élément ancré, dans un second calque), et {etat} livre
 * l'état de la planche (voir plus bas). */
(() => {
  const q = new URLSearchParams(location.search);
  const t = q.get('theme');
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  // Thème de couleur de la coque (#57) : posé seulement s'il est dans la liste. Même suite d'ids que PALETTES du
  // serveur (serveur/src/protocole.ts) : une recette (web/test/palette.test.ts) les garde égales. Sans effet en style propre.
  const PALETTES = ['actuel', 'monokai', 'solarized', 'gruvbox', 'nord', 'tokyo-night', 'catppuccin'];
  const p = q.get('palette');
  if (PALETTES.includes(p)) document.documentElement.dataset.palette = p;
  const dire = m => parent.postMessage(m, '*');
  // État de la planche (#53) : planche.etat.lire() → Promise de la copie courante ({} si le cockpit ne répond
  // pas en 3 s), planche.etat.ecrire(cle, valeur), événement « planche-etat » (detail = la copie) quand le
  // cockpit change l'état de la page (le premier chargement, ou le refus d'une écriture). Le cockpit juge tout
  // (clé, valeur, 100 clés, 64 Kio, débit) : les mêmes bornes ici ne servent qu'à dire l'erreur à qui écrit la page.
  // L'état est lisible par la page : ce n'est pas un secret. Une page qui écrit à chaque frappe n'envoie qu'un
  // message par clé (la dernière valeur, après 300 ms de calme ou à la fin de la saisie) et ne perd rien :
  // une livraison n'écrase jamais une écriture en route.
  const CLE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
  const texte = v => typeof v === 'string' && v.length <= 2000;
  const valeurOk = v => typeof v === 'boolean' || (typeof v === 'number' && isFinite(v)) || texte(v) || (Array.isArray(v) && v.length <= 100 && Array.from(v).every(texte));
  const borne = v => valeurOk(v) && new TextEncoder().encode(JSON.stringify(v)).length <= 32768;
  const local = new Map();      // la copie de la page
  const sortant = new Map();    // clé → dernière valeur écrite, pas encore envoyée
  const minuteurs = new Map();
  let envoyees = [];            // instants des écritures envoyées, pas encore répondues par le parent
  let livre = false;
  const attente = [];
  const vue = () => Object.fromEntries(local);
  const envoyer = cle => {
    clearTimeout(minuteurs.get(cle));
    minuteurs.delete(cle);
    if (!sortant.has(cle)) return;
    const valeur = sortant.get(cle);
    sortant.delete(cle);
    envoyees.push(Date.now());
    dire({ etat: { cle, valeur } });
  };
  const toutEnvoyer = () => [...sortant.keys()].forEach(envoyer);
  const ecrire = (cle, valeur) => {
    if (typeof cle !== 'string' || !CLE.test(cle) || !borne(valeur)) throw new TypeError('planche.etat.ecrire : clé ou valeur hors bornes');
    local.set(cle, valeur);
    sortant.set(cle, valeur);
    clearTimeout(minuteurs.get(cle));
    minuteurs.set(cle, setTimeout(() => envoyer(cle), 300));
  };
  const lire = () => (livre ? Promise.resolve(vue()) : new Promise(r => {
    attente.push(r);
    setTimeout(() => r(vue()), 3000);
  }));
  const propre = d => {
    const m = new Map();
    if (d && typeof d === 'object' && !Array.isArray(d)) for (const [k, v] of Object.entries(d)) if (m.size < 100 && CLE.test(k) && borne(v)) m.set(k, v);
    return m;
  };
  const egal = (a, b) => a.size === b.size && [...a].every(([k, v]) => b.has(k) && JSON.stringify(b.get(k)) === JSON.stringify(v));
  // {etat, ecrit?} du parent seulement. `ecrit` : la réponse à une de nos écritures. Tant qu'une écriture de la page
  // est en route, la livraison est ignorée : la réponse à la dernière portera l'état complet, et c'est elle qui compte.
  const livraison = d => {
    const n = propre(d.etat);
    if (d.ecrit === true) envoyees.shift();
    envoyees = envoyees.filter(t => Date.now() - t < 10000);   // une réponse perdue ne bloque pas la page
    if (livre && (envoyees.length || sortant.size)) return;
    if (!livre) for (const [k, v] of local) n.set(k, v);       // ce que la page a écrit avant la première livraison l'emporte
    const change = !livre || !egal(n, local);
    local.clear();
    for (const [k, v] of n) local.set(k, v);
    livre = true;
    attente.splice(0).forEach(r => r(vue()));
    if (change) dispatchEvent(new CustomEvent('planche-etat', { detail: vue() }));
  };
  globalThis.planche = { etat: { lire, ecrire } };   // affectation simple : un `let planche` de la page reste permis
  addEventListener('change', () => setTimeout(toutEnvoyer, 0), true);   // après les écouteurs de la page, qui écrivent au change
  addEventListener('blur', toutEnvoyer, true);
  addEventListener('click', e => {
    const t = e.target && e.target.closest ? e.target : null;
    const a = t && t.closest('a[href]');
    if (a && !a.getAttribute('href').startsWith('#')) e.preventDefault();   // un lien ne fait pas quitter la planche
    const pf = t && t.closest('gc-fil');
    if (pf) return void dire({ fil: String(pf.getAttribute('data-fil')).slice(0, 8) });
    if (e.isTrusted && t && t.closest('[data-envoyer]')) {   // un clic réel ; le parent redemande de toute façon au user
      toutEnvoyer();                                         // les écritures partent avant la demande
      dire({ envoyer: true });
    }
    const el = t && t.closest('[data-ancre]');
    if (el) dire({ ancre: String(el.getAttribute('data-ancre')).slice(0, 200) });
  }, true);
  addEventListener('keydown', e => {   // la pastille d'un fil se prend au clavier
    const pf = e.target && e.target.closest ? e.target.closest('gc-fil') : null;
    if (pf && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      dire({ fil: String(pf.getAttribute('data-fil')).slice(0, 8) });
    }
  }, true);
  // repères du lot (#23) : [[nom, étiquette], …] du parent seulement, lus de bout en bout ou pas du tout.
  // L'étiquette ne porte que des numéros (« 1 · 3 ») ; les pastilles vivent dans un calque hors flux,
  // sans événement, posé après le body : ni la mise en page ni la hauteur mesurée ne changent.
  // Fils (#52) : une entrée à trois champs, [nom, « #n », id du fil], pose la pastille d'un fil ouvert (calque
  // `gc-fils`, cliquable : elle seule reçoit des événements) ; l'étiquette n'est que « #n », l'id que 8 chiffres hexadécimaux.
  const ETIQUETTE = /^\d{1,2}( · \d{1,2}){0,19}$/;
  const ETIQUETTE_FIL = /^#\d{1,3}$/;
  const ID_FIL = /^[0-9a-f]{8}$/;
  let reperes = new Map();
  let fils = [];
  let calque = null;
  let calqueFils = null;
  const lireReperes = r => {
    if (!Array.isArray(r) || r.length > 800) return null;
    const m = new Map();
    const f = [];
    for (const p of r) {
      if (!Array.isArray(p) || typeof p[0] !== 'string') return null;
      if (p.length === 2 && typeof p[1] === 'string' && ETIQUETTE.test(p[1])) m.set(p[0].slice(0, 200), p[1]);
      else if (p.length === 3 && typeof p[1] === 'string' && ETIQUETTE_FIL.test(p[1]) && typeof p[2] === 'string' && ID_FIL.test(p[2])) f.push([p[0].slice(0, 200), p[1], p[2]]);
      else return null;
    }
    return { lot: m, fils: f };
  };
  const placerFils = () => {
    if (!calqueFils && !fils.length) return;
    if (!calqueFils) {
      calqueFils = document.createElement('gc-fils');
      calqueFils.setAttribute('role', 'group');
      calqueFils.setAttribute('aria-label', 'fils de commentaires ouverts');
      calqueFils.style.cssText = 'position:absolute;top:0;left:0;width:0;height:0;pointer-events:none';
      document.documentElement.appendChild(calqueFils);
    }
    calqueFils.textContent = '';
    const parNom = new Map();
    for (const f of fils) parNom.set(f[0], [...(parNom.get(f[0]) || []), f]);
    for (const el of document.querySelectorAll('[data-ancre]')) {
      const nom = String(el.getAttribute('data-ancre')).slice(0, 200);
      const ici = parNom.get(nom);
      if (!ici) continue;
      parNom.delete(nom);
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      const rangee = document.createElement('gc-rangee');   // les fils d'un même élément, côte à côte, à son coin haut droit
      rangee.style.cssText = `position:absolute;left:${r.right + scrollX}px;top:${r.top + scrollY}px`;
      for (const [, etiquette, id] of ici) {
        const b = document.createElement('gc-fil');
        b.textContent = etiquette;
        b.setAttribute('data-fil', id);
        b.setAttribute('role', 'button');
        b.setAttribute('tabindex', '0');
        b.setAttribute('aria-label', `ouvrir le fil ${etiquette}`);
        rangee.appendChild(b);
      }
      calqueFils.appendChild(rangee);
    }
  };
  const placer = () => {
    for (const el of document.querySelectorAll('[data-ancre]')) {
      const e = reperes.get(String(el.getAttribute('data-ancre')).slice(0, 200));
      if (e === undefined) el.removeAttribute('data-lot');
      else el.setAttribute('data-lot', e);
    }
    placerFils();
    if (!calque && !reperes.size) return;
    if (!calque) {
      calque = document.createElement('gc-reperes');
      calque.setAttribute('aria-hidden', 'true');
      calque.style.cssText = 'position:absolute;top:0;left:0;width:0;height:0;pointer-events:none';
      document.documentElement.appendChild(calque);
    }
    calque.textContent = '';
    for (const el of document.querySelectorAll('[data-ancre][data-lot]')) {
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      const b = document.createElement('gc-repere');
      b.textContent = el.getAttribute('data-lot');
      b.style.cssText = `position:absolute;left:${r.left + scrollX}px;top:${r.top + scrollY}px`;
      calque.appendChild(b);
    }
  };
  // du parent seulement : {selection: [noms]} (#64, surlignage), {reperes} (#23) et {etat} (#53) ; rien ne repart d'ici
  addEventListener('message', e => {
    const d = e.source === parent && e.data;
    if (!d || typeof d !== 'object') return;
    if (d.etat && typeof d.etat === 'object' && !Array.isArray(d.etat)) livraison(d);
    if (Array.isArray(d.selection)) {
      const choix = new Set(d.selection.slice(0, 20).filter(x => typeof x === 'string'));
      for (const el of document.querySelectorAll('[data-ancre]'))
        el.toggleAttribute('data-choisi', choix.has(String(el.getAttribute('data-ancre')).slice(0, 200)));
    }
    const m = 'reperes' in d ? lireReperes(d.reperes) : null;
    if (m) {
      reperes = m.lot;
      fils = m.fils;
      placer();
    }
  });
  addEventListener('resize', placer);
  addEventListener('scroll', placer);
  let h = 0;
  const mesure = () => {
    const n = Math.ceil(document.documentElement.getBoundingClientRect().height);   // html en hauteur auto : suit le contenu, dans les deux sens
    if (n !== h) dire({ hauteur: (h = n) });
  };
  addEventListener('load', mesure);
  new ResizeObserver(() => {
    mesure();
    placer();
  }).observe(document.documentElement);
})();
