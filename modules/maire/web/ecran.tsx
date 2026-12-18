// Éléments de page du maire qui ne sont ni le fil ni la saisie (#74) : la vignette d’une image de résultat d’outil, et la vue de
// l’écran interactif du terminal du maire (/login, /model, /config…), avec les touches qu’elle transmet.
import { useEffect, useMemo, useState } from 'react';
import { useCommandeMaire, useSujetMaire } from './choix.tsx';
import { liensEcran, signatureEcran, texteATaper, toucheEnvoyee, type EcranVue, type ImageRes } from './fil.ts';

const ko = (octets: number) => `${Math.max(1, Math.round(octets / 1024))} Ko`;

// Vignette d'une image de résultat : adresse signée demandée au serveur (une commande par image, seulement quand la rangée est
// dépliée), hauteur bornée, clic = agrandie ou réduite. Une adresse expirée est redemandée une fois ; une image qui n'est plus en
// mémoire du serveur (module réinstallé, fil rechargé, image trop ancienne) ou jamais servie le dit, sans rien afficher d'autre.
export function VignetteImage({ im, nom }: { im: ImageRes; nom: string }) {
  const commande = useCommandeMaire();
  const [url, setUrl] = useState<string | null>(null);
  const [perdue, setPerdue] = useState(false);
  const [refaite, setRefaite] = useState(false);
  const [grande, setGrande] = useState(false);
  const demander = () =>
    commande<{ adresse: string }>('maire.image_adresse', { cle: im.cle ?? '' }).then(
      (r) => setUrl(r.adresse),
      () => setPerdue(true),
    );
  useEffect(() => {
    if (im.cle) void demander();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [im.cle]);
  if (!im.cle) return <p className="vide vignette-absente">image ({ko(im.octets)}) non affichée</p>;
  if (perdue) return <p className="vide vignette-absente">image ({ko(im.octets)}) plus en mémoire</p>;
  if (!url) return <p className="vide vignette-absente">image…</p>;
  return (
    <button type="button" className={`vignette${grande ? ' grande' : ''}`} onClick={() => setGrande(!grande)} aria-label={`${grande ? 'réduire' : 'agrandir'} l’image de ${nom}`} aria-pressed={grande}>
      <img
        src={url}
        alt={`image de ${nom} (${ko(im.octets)})`}
        referrerPolicy="no-referrer"
        onError={() => {
          if (refaite) return setPerdue(true);
          setRefaite(true);
          void demander();
        }}
      />
    </button>
  );
}

const BOUTONS: [string, string, string][] = [
  ['↑', 'Up', 'flèche haut'],
  ['↓', 'Down', 'flèche bas'],
  ['←', 'Left', 'flèche gauche'],
  ['→', 'Right', 'flèche droite'],
  ['Entrée', 'Enter', 'Entrée'],
  ['Échap', 'Escape', 'Échap'],
  ['⇥', 'Tab', 'tabulation'],
  ['⇧⇥', 'BTab', 'tabulation arrière'],
  ['⌫', 'BSpace', 'retour arrière'],
  ['Espace', 'Space', 'espace'],
];

// La vue de l'écran interactif : l'écran du terminal en texte monospace, ses liens cliquables, les touches utiles. Elle n'existe
// que si le serveur dit l'écran ouvert (sujet `maire.ecran`) et se referme seule quand la commande se termine ; « fermer la vue »
// la replie sans rien taper, jusqu'à un autre écran. Chaque geste est une commande `maire.touches` : le serveur la refuse (409)
// hors écran de commande ; la page n'écrit rien ailleurs, et garde ce qui est tapé pour elle seule. Depuis #110 la vue s'ouvre aussi
// sur un écran de forme inconnue (`forme: 'inconnue'`) : les touches nommées y restent permises, le champ texte est grisé (le
// serveur ne tape aucun texte sur une forme inconnue). Une touche tenue n'envoie qu'une frappe ; un bouton est inactif pendant que
// sa commande est en vol.
export function VueEcran({ ecran }: { ecran?: EcranVue }) {
  const commande = useCommandeMaire();
  const vu = useSujetMaire<EcranVue>('maire.ecran');
  const v = ecran ?? vu;
  const [replie, setReplie] = useState<string | null>(null);
  const [texte, setTexte] = useState('');
  const [erreur, setErreur] = useState('');
  const [enVol, setEnVol] = useState(false); // une commande de la vue à la fois
  const lignes = useMemo(() => v?.lignes ?? [], [v]);
  const signature = useMemo(() => signatureEcran(lignes), [lignes]);
  const segments = useMemo(() => liensEcran(lignes, v?.largeur ?? 0), [lignes, v?.largeur]);
  // L'écran s'est refermé (la commande est finie) : le repli, le texte et l'erreur ne valent plus pour le prochain écran.
  const [ferme, setFerme] = useState(true);
  if (ferme !== !v?.ouvert) {
    setFerme(!v?.ouvert);
    if (!v?.ouvert) {
      setReplie(null);
      setTexte('');
      setErreur('');
    }
  }
  if (!v?.ouvert || replie === signature) return null;
  const taper = (a: { touche: string } | { texte: string }) => {
    setErreur('');
    setEnVol(true);
    commande('maire.touches', a)
      .catch((e: unknown) => setErreur(e instanceof Error ? e.message.replace(/^\d{3} /, '') : 'geste refusé'))
      .finally(() => setEnVol(false));
  };
  const inconnue = v.forme === 'inconnue';
  return (
    <section className="vue-ecran" aria-label="écran interactif du terminal du maire">
      <header>
        <b>Écran du terminal</b>
        <button type="button" className="ghost" onClick={() => setReplie(signature)}>
          fermer la vue
        </button>
      </header>
      <pre
        tabIndex={0}
        role="group"
        aria-label="écran du terminal du maire : flèches, Entrée, Échap et Espace sont transmis ; Tab quitte la vue"
        onKeyDown={(e) => {
          // un lien ou un bouton garde sa touche ; Tab quitte la vue ; aucune combinaison ; une touche tenue n'envoie rien de plus
          const t = toucheEnvoyee(e);
          if (t) taper({ touche: t });
        }}>
        {segments.map((ligne, i) => (
          <span className="l" key={i}>
            {ligne.map((s, k) =>
              s.lien ? (
                <a key={k} href={s.lien} target="_blank" rel="noopener noreferrer">
                  {s.texte}
                </a>
              ) : (
                s.texte
              ),
            )}
            {'\n'}
          </span>
        ))}
      </pre>
      <div className="touches" role="group" aria-label="touches">
        {BOUTONS.map(([libelle, touche, nom]) => (
          <button key={touche} type="button" aria-label={nom} disabled={enVol} onClick={() => taper({ touche })}>
            {libelle}
          </button>
        ))}
      </div>
      <form
        className="taper"
        onSubmit={(e) => {
          e.preventDefault();
          const t = texteATaper(texte);
          if (!t.trim()) return;
          taper({ texte: t });
          setTexte('');
        }}>
        <input
          type="text"
          value={texte}
          onChange={(e) => setTexte(e.target.value)}
          disabled={inconnue}
          aria-label="texte à taper dans le terminal du maire"
          placeholder={inconnue ? 'écran de forme inconnue : touches seulement' : 'texte ou code à coller'}
          autoComplete="off"
          spellCheck={false}
        />
        <button type="submit" disabled={inconnue || enVol || !texte.trim()}>
          taper
        </button>
      </form>
      {erreur ? (
        <p className="vide erreur" role="alert">
          {erreur}
        </p>
      ) : null}
    </section>
  );
}
