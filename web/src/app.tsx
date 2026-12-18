// Coque du cockpit : bandeau (titre, onglets, pouls des sources, fraîcheur, thème),
// erreurs signalées par le cœur, puis l'onglet courant : tableau déclaratif ou composant
// d'un module, importé à l'exécution depuis /modules/<nom>/index.js ; à droite, le panneau
// d'un module s'il en déclare un (repliable, fixe ou absent selon l'onglet).
import { Component, StrictMode, useEffect, useRef, useState, type ComponentType, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Carte,
  depuis,
  PucesProjet,
  TableauDeBord,
  useConnexion,
  useSujet,
  type ConfigVue,
  type EtatSource,
  type OngletsModule,
  type SectionsModule,
  type PanneauModule,
} from '@gc-cockpit/coeur';
import { borner, defaut, ecrire, effacer, LARGEUR_MIN, largeurMax, lire, PAS_CLAVIER, panneauFixe } from './largeur.ts';
import { sectionsDe } from './coeur/sections.ts';
import { registreFeuilles } from './feuille.ts';
import { classeIndicateur, lireIndicateur } from './indicateur.ts';
import { connue, ecrirePalette, lirePalette, PALETTES, paletteEffective } from './palette.ts';
import { etatLigne, pouls, SIGNE } from './pouls.ts';
import { detailMiseAJour, detailVersion, motMiseAJour, pastille, texteVersion } from './version.ts';

const THEMES = ['systeme', 'clair', 'sombre'] as const;
type Theme = (typeof THEMES)[number];
const CLE_THEME = 'gc-cockpit.theme';
const CLE_PANNEAU = 'gc-cockpit.panneau';

function lireTheme(): Theme {
  try {
    const t = localStorage.getItem(CLE_THEME);
    return THEMES.includes(t as Theme) ? (t as Theme) : 'systeme';
  } catch {
    return 'systeme';
  }
}

function useTheme(): [Theme, () => void] {
  const [t, setT] = useState<Theme>(lireTheme);
  useEffect(() => {
    if (t === 'systeme') delete document.documentElement.dataset['theme'];
    else document.documentElement.dataset['theme'] = t === 'clair' ? 'light' : 'dark';
    try {
      localStorage.setItem(CLE_THEME, t);
    } catch {
      /* choix non retenu : la page suit le système au prochain chargement */
    }
  }, [t]);
  return [t, () => setT(THEMES[(THEMES.indexOf(t) + 1) % THEMES.length])];
}

// Thème de couleur (data-palette sur <html>) : le choix du navigateur, retenu, l'emporte sur le défaut de
// l'instance (coeur.config) ; « actuel » ne pose aucun attribut, le DOM est alors celui d'avant #57. Avant la
// première config reçue, un navigateur sans choix rend « actuel », puis bascule : la page n'a rien à montrer d'autre avant le bonjour.
function stockageLocal(): Storage | undefined {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
}

function usePalette(defautInstance: string | undefined): [string | undefined, (c: string | undefined) => void] {
  const [choix, setChoix] = useState(() => lirePalette(stockageLocal()));
  const effective = paletteEffective(choix, defautInstance);
  useEffect(() => {
    if (effective === 'actuel') delete document.documentElement.dataset['palette'];
    else document.documentElement.dataset['palette'] = effective;
  }, [effective]);
  return [
    choix,
    (c) => {
      ecrirePalette(stockageLocal(), c);
      setChoix(c);
    },
  ];
}

// Panneau ouvert ou replié, retenu par le navigateur (sans stockage : replié).
function usePanneau(): [boolean, (v: boolean) => void] {
  const [o, setO] = useState(() => {
    try {
      return localStorage.getItem(CLE_PANNEAU) === '1';
    } catch {
      return false;
    }
  });
  const changer = (v: boolean) => {
    setO(v);
    try {
      localStorage.setItem(CLE_PANNEAU, v ? '1' : '0');
    } catch {
      /* choix non retenu */
    }
  };
  return [o, changer];
}

// Largeur du panneau (logique pure dans largeur.ts) : posée en variable CSS `--panneau` sur la
// racine, reprise des bornes à chaque redimensionnement de la fenêtre. `localStorage` peut lever.
const stockage = () => {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
};

function useLargeur() {
  const [vw, setVw] = useState(() => window.innerWidth);
  const [l, setL] = useState(() => lire(stockage(), window.innerWidth));
  useEffect(() => {
    const suivre = () => {
      setVw(window.innerWidth);
      setL(lire(stockage(), window.innerWidth));
    };
    window.addEventListener('resize', suivre);
    return () => window.removeEventListener('resize', suivre);
  }, []);
  useEffect(() => {
    document.documentElement.style.setProperty('--panneau', `${l}px`);
  }, [l]);
  return { l, vw, setL };
}

// Poignée sur le bord gauche du panneau : souris (tirer), clavier (← élargit, → rétrécit, 24 px),
// double clic = défaut. Cachée sous 900 px, où le panneau prend toute la largeur.
function Poignee({ l, vw, setL }: ReturnType<typeof useLargeur>) {
  const pose = (n: number) => setL(borner(n, window.innerWidth));
  const retenir = (n: number) => {
    pose(n);
    ecrire(stockage(), borner(n, window.innerWidth));
  };
  return (
    <div
      className="poignee"
      role="separator"
      aria-orientation="vertical"
      aria-label="largeur du panneau"
      aria-valuenow={l}
      aria-valuemin={LARGEUR_MIN}
      aria-valuemax={largeurMax(vw)}
      tabIndex={0}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && pose(window.innerWidth - e.clientX)}
      onPointerUp={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
          ecrire(stockage(), borner(window.innerWidth - e.clientX, window.innerWidth)); // pas l'état : le dernier rendu peut retarder
        }
      }}
      onKeyDown={(e) => {
        const sens = e.key === 'ArrowLeft' ? 1 : e.key === 'ArrowRight' ? -1 : 0;
        if (!sens) return;
        e.preventDefault();
        retenir(l + sens * PAS_CLAVIER);
      }}
      onDoubleClick={() => {
        effacer(stockage());
        setL(defaut(window.innerWidth));
      }}
    />
  );
}

// Indicateur du bandeau déclaré par un module : un bouton nourri par son sujet d'état, qui mène à
// l'ancre du manifeste. Rien si la valeur est absente ou mal formée (elle vient d'un module).
function Indicateur({ i }: { i: ConfigVue['indicateurs'][number] }) {
  const v = lireIndicateur(useSujet<unknown>(i.sujet));
  if (!v) return null;
  return (
    <button
      type="button"
      className={classeIndicateur(v)}
      aria-label={v.titre}
      title={v.titre}
      onClick={() => {
        location.hash = i.ancre;
      }}
    >
      {v.texte}
    </button>
  );
}

// Pied de la coque, toujours visible : « commit · date » ; le détail (branche, installation, modules) s'ouvre au clic ou au clavier,
// par un <details> natif. Tout passe en nœuds React. Absent tant que la config n'est pas reçue : pas de faux « version inconnue ».
function PiedVersion({ version, modules, mise_a_jour }: Pick<ConfigVue, 'version' | 'modules' | 'mise_a_jour'>) {
  const mot = motMiseAJour(mise_a_jour);
  const marque = pastille(mise_a_jour);
  const plus = detailMiseAJour(mise_a_jour, version?.modifie);
  return (
    <footer className="pied">
      <details>
        <summary>
          {texteVersion(version)}
          {mot ? ` · ${mot}` : ''}
          {marque ? <span className="pied-pastille" role="img" aria-label={marque} /> : null}
        </summary>
        <dl className="pied-detail">
          {[...detailVersion(version, modules), ...plus.lignes].map((l) => (
            <div key={l.etiquette}>
              <dt>{l.etiquette}</dt>
              <dd>{l.valeur}</dd>
            </div>
          ))}
          {plus.mrs.length ? (
            <div>
              <dt>merge requests</dt>
              <dd>
                <ul>
                  {plus.mrs.map((x) => (
                    <li key={x.iid}>
                      {x.lien ? (
                        <a href={x.lien} target="_blank" rel="noopener noreferrer">
                          {x.texte}
                        </a>
                      ) : (
                        x.texte
                      )}
                    </li>
                  ))}
                  {plus.autres ? <li>{plus.autres}</li> : null}
                </ul>
              </dd>
            </div>
          ) : null}
        </dl>
      </details>
    </footer>
  );
}

// Pouls des sources : un bouton « N/M à jour » dont la couleur dit le pire état ; le survol ou le
// focus ouvre le détail par projet, un clic l'épingle. Échap ferme (épingle, focus, survol, dans
// cet ordre), un clic ailleurs aussi. Rien n'arrive en HTML : tout passe en nœuds React.
function Pouls({ sources, onglets, titres }: { sources: EtatSource[]; onglets: ConfigVue['onglets']; titres: Record<string, string> }) {
  const [survol, setSurvol] = useState(false);
  const [epingle, setEpingle] = useState(false);
  const racine = useRef<HTMLSpanElement>(null);
  const bouton = useRef<HTMLButtonElement>(null);
  const minuteur = useRef<ReturnType<typeof setTimeout>>(undefined);
  const visible = survol || epingle;

  useEffect(() => () => clearTimeout(minuteur.current), []);
  useEffect(() => {
    if (!visible) return;
    const echap = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Dans cet ordre : le focus() relance onFocus (survol), et la dernière mise à jour l'emporte.
      setEpingle(false);
      bouton.current?.focus();
      setSurvol(false);
    };
    document.addEventListener('keydown', echap);
    return () => document.removeEventListener('keydown', echap);
  }, [visible]);
  useEffect(() => {
    if (!epingle) return;
    const ailleurs = (e: PointerEvent) => {
      if (racine.current?.contains(e.target as Node)) return;
      setEpingle(false);
      setSurvol(false);
    };
    document.addEventListener('pointerdown', ailleurs);
    return () => document.removeEventListener('pointerdown', ailleurs);
  }, [epingle]);

  const p = pouls(sources, onglets, titres);
  if (!p) return null;
  const ouvrir = () => {
    clearTimeout(minuteur.current);
    setSurvol(true);
  };
  return (
    <span
      className="pouls"
      ref={racine}
      onMouseEnter={ouvrir}
      onMouseLeave={() => {
        // 200 ms : laisse traverser l'écart bouton → détail ; le focus clavier (:focus-visible) dans le pouls garde le détail ouvert
        minuteur.current = setTimeout(() => {
          if (!racine.current?.querySelector(':focus-visible')) setSurvol(false);
        }, 200);
      }}
      onFocus={ouvrir}
      onBlur={(e) => {
        if (!racine.current?.contains(e.relatedTarget)) setSurvol(false);
      }}
    >
      <button
        type="button"
        ref={bouton}
        className={`pouls-bouton ${p.etat}`}
        aria-expanded={visible}
        aria-controls="pouls-detail"
        onClick={() => setEpingle((v) => !v)}
      >
        <span aria-hidden="true">{SIGNE[p.etat]}</span> {p.n}/{p.m} à jour
      </button>
      <div id="pouls-detail" className="pouls-detail" role="region" aria-labelledby="pouls-titre" hidden={!visible}>
        <h2 id="pouls-titre">
          Pouls : {p.n} sources sur {p.m} à jour{epingle ? ' · épinglé' : ''}
        </h2>
        {p.groupes.map((g) => (
          <section key={g.module}>
            <h3>{g.titre}</h3>
            <ul>
              {g.sources.map((s) => (
                <li key={s.nom} className={s.etat}>
                  <span aria-hidden="true">{SIGNE[s.etat]}</span> {s.libelle} <span className="etat">{etatLigne(s, depuis)}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </span>
  );
}

// Hauteur réelle du bandeau dans --bar-h : replié sur plusieurs lignes (fenêtre étroite), il
// passerait sinon sur le haut du panneau latéral, ou le panneau sur lui.
function suivreBandeau(b: HTMLElement | null) {
  if (!b) return;
  const o = new ResizeObserver(() => document.documentElement.style.setProperty('--bar-h', `${b.offsetHeight}px`));
  o.observe(b);
  return () => o.disconnect();
}

// Onglet de l'adresse : `#<id>` ou `#<id>/<détail>` (le détail appartient au module).
function useAncre(): string {
  const lire = () => decodeURIComponent(location.hash.slice(1).split('/')[0]);
  const [a, setA] = useState(lire);
  useEffect(() => {
    const f = () => setA(lire());
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  return a;
}

function useTic(ms: number): void {
  const [, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

class Garde extends Component<{ children: ReactNode }, { erreur?: string }> {
  override state: { erreur?: string } = {};
  static getDerivedStateFromError(e: Error) {
    return { erreur: e.message };
  }
  override componentDidCatch(e: Error, info: ErrorInfo) {
    console.error(e, info.componentStack);
  }
  override render() {
    return this.state.erreur ? (
      <Carte titre="Onglet en panne">
        <p className="erreur">{this.state.erreur}</p>
      </Carte>
    ) : (
      this.props.children
    );
  }
}

const poserFeuille = registreFeuilles(
  (href) => {
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = href;
    document.head.append(l);
    return l;
  },
  (l) => l.remove(),
);

// Partie web d'un module : l'onglet `id`, la section `section`, ou le panneau sans `id`.
function ModuleWeb({ o, section, replier }: { o: { id?: string; titre: string; module?: string; v?: string; css?: boolean }; section?: string; replier?: () => void }) {
  const [C, setC] = useState<{ c: ComponentType<{ replier?: () => void }> } | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const v = encodeURIComponent(o.v ?? '');
  useEffect(() => {
    let vivant = true; // remonté (clé) quand le module, l'onglet ou l'installation change
    import(/* @vite-ignore */ `/modules/${o.module}/index.js?v=${v}`).then(
      (m: { onglets?: OngletsModule; panneau?: PanneauModule; sections?: SectionsModule }) => {
        if (!vivant) return;
        const c = section ? m.sections?.[section] : o.id ? m.onglets?.[o.id] : m.panneau;
        if (c) setC({ c });
        else setErreur(`le module ${o.module} n’exporte pas ${section ? `la section ${section}` : o.id ? `l’onglet ${o.id}` : 'de panneau'}`);
      },
      (e: unknown) => vivant && setErreur(`chargement de ${o.module} en échec : ${String(e)}`),
    );
    return () => {
      vivant = false;
    };
  }, [o.module, o.id, section, v]);
  useEffect(() => {
    if (!o.css) return;
    return poserFeuille(`/modules/${o.module}/index.css?v=${v}`);
  }, [o.module, o.css, v]);
  if (erreur) return <Carte titre={o.titre}><p className="erreur">{erreur}</p></Carte>;
  if (!C) return section ? null : <p className="vide">chargement…</p>; // une section n'annonce rien : l'onglet qui l'accueille garde son rendu
  return (
    <Garde>
      <C.c replier={replier} />
    </Garde>
  );
}

function rendreSection(s: ConfigVue['sections'][number]) {
  return (
    <Garde key={`${s.module}/${s.id}/${s.v}`}>
      <ModuleWeb o={s} section={s.id} />
    </Garde>
  );
}

function App() {
  const config = useSujet<ConfigVue>('coeur.config');
  const sources = useSujet<EtatSource[]>('coeur.sources') ?? [];
  const { statut, dernier } = useConnexion();
  const [theme, basculer] = useTheme();
  const [choixPalette, choisirPalette] = usePalette(config?.palette);
  const [ouvert, setOuvert] = usePanneau();
  const largeur = useLargeur();
  const ancre = useAncre();
  useTic(5000);
  useEffect(() => {
    if (config) document.title = config.titre;
  }, [config]);

  const onglets = config?.onglets ?? [];
  const id = onglets.some((o) => o.id === ancre) ? ancre : config?.accueil;
  const courant = onglets.find((o) => o.id === id);
  const panneau = config?.panneau && courant?.panneau !== 'aucun' ? config.panneau : undefined;
  const fixe = panneauFixe(courant?.panneau, largeur.vw);
  const montre = !!panneau && (ouvert || fixe);
  return (
    <>
      <header className="bandeau" ref={suivreBandeau}>
        <strong className="titre">{config?.titre ?? 'cockpit'}</strong>
        <nav aria-label="onglets">
          {onglets.filter((o) => !o.cache).map((o) => (
            <a key={o.id} href={`#${o.id}`} aria-current={o.id === id ? 'page' : undefined}>
              {o.titre}
            </a>
          ))}
        </nav>
        {config?.indicateurs.map((i) => <Indicateur key={i.sujet} i={i} />)}
        <Pouls sources={sources} onglets={onglets} titres={config?.titres ?? {}} />
        <span className="fraicheur" role="status">
          {statut === 'ouvert' ? (dernier ? depuis(dernier) : '') : statut === 'coupe' ? 'reconnexion…' : 'connexion…'}
        </span>
        <button type="button" className="theme" onClick={basculer} title="thème : système, clair, sombre">
          {theme === 'systeme' ? '◐ système' : theme === 'clair' ? '☀ clair' : '☾ sombre'}
        </button>
        <select
          className="palette"
          aria-label="thème de couleur"
          title="thème de couleur"
          value={choixPalette ?? ''}
          onChange={(e) => choisirPalette(connue(e.target.value) ? e.target.value : undefined)}
        >
          <option value="">
            défaut de l’instance ({PALETTES.find((p) => p.id === paletteEffective(undefined, config?.palette))?.libelle})
          </option>
          {PALETTES.map((p) => (
            <option key={p.id} value={p.id}>
              {p.libelle}
            </option>
          ))}
        </select>
      </header>
      <main className={courant?.panneau === 'aucun' ? 'plein' : montre ? 'avec-panneau' : undefined}>
        {config?.erreurs.length ? (
          <ul className="erreurs" role="alert">
            {config.erreurs.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        ) : null}
        {!config ? (
          <p className="vide">connexion au cockpit…</p>
        ) : !courant ? (
          <p className="vide">aucun onglet : installe un module ou pose un tableau dans la config de l’instance.</p>
        ) : (
          <>
            <PucesProjet />
            {sectionsDe(config.sections, courant.id, 'tete').map(rendreSection)}
            {courant.etat === 'chargement' ? (
              <p className="vide">chargement…</p>
            ) : courant.etat === 'erreur' ? (
              <Carte titre={courant.titre}>
                <p className="erreur">{courant.erreur}</p>
              </Carte>
            ) : courant.tableau ? (
              <TableauDeBord tableau={courant.tableau} />
            ) : (
              <ModuleWeb key={`${courant.module}/${courant.id}/${courant.v}`} o={courant} />
            )}
            {sectionsDe(config.sections, courant.id, 'pied').map(rendreSection)}
          </>
        )}
      </main>
      {panneau && montre ? (
        <aside className="panneau" aria-label={panneau.titre}>
          <Poignee {...largeur} />
          <ModuleWeb key={`${panneau.module}/${panneau.v}`} o={panneau} replier={fixe ? undefined : () => setOuvert(false)} />
        </aside>
      ) : panneau ? (
        <button type="button" className="panneau-onglet" onClick={() => setOuvert(true)} aria-label={`ouvrir le panneau ${panneau.titre}`}>
          ◂ {panneau.titre}
        </button>
      ) : null}
      {config ? <PiedVersion version={config.version} modules={config.modules} mise_a_jour={config.mise_a_jour} /> : null}
    </>
  );
}

const racine = document.getElementById('racine');
if (racine) {
  createRoot(racine).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
