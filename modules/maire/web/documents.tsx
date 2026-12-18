// Chemins cités ouvrables dans le lecteur (module `documents`, gc-cockpit#65). La page relève dans un message ou dans
// une action les chaînes qui ont l'air d'un chemin (fil.ts, `cheminsCandidats`), les envoie à `documents.resoudre` avec
// le dossier de travail de la session, et ne retient que ce que LE SERVEUR a retenu (sous une racine déclarée, fichier
// ordinaire, pas un secret) : ces chaînes deviennent des liens `#documents/…` et le message porte, dessous, au plus 3
// cartes (même borne que les planches). Une chaîne refusée, une liste de racines vide ou le module absent : le texte reste
// tel quel, sans erreur ni appel visible. Le maire ne lit jamais lui-même un fichier. Le lien est dans le texte du
// message ; la carte, elle, est toujours posée pour un chemin retenu, même quand le lien n'est pas posable (chemin coupé
// par la syntaxe markdown).
import { useEffect, useMemo, useState } from 'react';
import { commande, poserLiens, type Liens, type Morceau } from '@gc-cockpit/coeur';
import { useSujetMaire } from './choix.tsx';
import { AUCUNE, ancreDoc, type CarteDoc, citer, type Citations, type Resoudre } from './citations.ts';
import { cheminsCandidats } from './fil.ts';
export type { CarteDoc };

// Le module absent ou en panne : on ne le redemande pas à chaque message pendant 30 s.
let absentJusqua = 0;
const resoudreReel: Resoudre = async (args) => {
  if (Date.now() < absentJusqua) throw new Error('absent');
  try {
    return await commande<CarteDoc[]>('documents.resoudre', args);
  } catch (e) {
    absentJusqua = Date.now() + 30_000;
    throw e;
  }
};

// Un cache par page : clé = texte et dossier de travail, un seul appel par message (même en vol), les anciens messages
// rendus de nouveau (« charger plus », changement d'onglet) ne scintillent pas.
const cache = new Map<string, Citations>();
const enVol = new Map<string, Promise<Citations>>();
const MAX_CACHE = 500;

export function useCitations(texte: string, ts?: string, actif = true): Citations {
  const cwd = useSujetMaire<{ cwd?: string; sid?: string | null }>('maire.etat');
  const dossier = cwd?.cwd;
  const session = cwd?.sid ?? undefined;
  const cle = `${dossier ?? ''}\0${texte}`;
  const [recu, setRecu] = useState<{ cle: string; c: Citations } | null>(null);
  const memo = actif ? cache.get(cle) : AUCUNE;
  useEffect(() => {
    if (!actif || cache.has(cle) || cheminsCandidats(texte).length === 0) return;
    let vivant = true;
    let p = enVol.get(cle);
    if (!p) {
      const ms = ts && Number.isFinite(Date.parse(ts)) ? String(Date.parse(ts)) : undefined;
      p = citer(resoudreReel, texte, dossier, { ...(session ? { session } : {}), ...(ms ? { ts: ms } : {}) }).then((c) => {
        enVol.delete(cle);
        if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value as string);
        if (c !== AUCUNE) cache.set(cle, c); // un échec n'est pas retenu : le module peut arriver
        return c;
      });
      enVol.set(cle, p);
    }
    void p.then((c) => vivant && setRecu({ cle, c }));
    return () => {
      vivant = false;
    };
  }, [cle, texte, dossier, session, ts, actif]);
  return memo ?? (recu?.cle === cle ? recu.c : AUCUNE);
}

// Le texte d'une action (son `desc`) avec ses chemins retenus en liens. Sans lien : le texte tel quel.
export function TexteLie({ texte, liens }: { texte: string; liens: Liens }) {
  const m: Morceau[] = useMemo(() => poserLiens(texte, liens), [texte, liens]);
  if (m.length === 1 && typeof m[0] === 'string') return <>{texte}</>;
  return (
    <>
      {m.map((x, i) =>
        typeof x === 'string' ? (
          x
        ) : (
          <a key={i} href={x.ancre} onClick={(e) => e.stopPropagation()}>
            {x.texte}
          </a>
        ),
      )}
    </>
  );
}

const tailleLisible = (n: number) => (n < 1024 ? `${n} o` : n < 1024 * 1024 ? `${Math.round(n / 1024)} Kio` : `${(n / 1024 / 1024).toFixed(1)} Mio`);

// Carte sous un message : type, nom, taille, et le lien d'ouverture. Le chemin résolu est dans l'infobulle (un chemin
// relatif d'un ancien message se résout avec le dossier de travail ACTUEL de la session).
export function CarteDocument({ c }: { c: CarteDoc }) {
  return (
    <a className="carte-doc" href={ancreDoc(c.chemin, c.ligne)} title={c.chemin}>
      <span className="type-doc">{c.type}</span>
      <span className="nom-doc">{c.nom}</span>
      <span className="taille-doc">{tailleLisible(c.taille)}</span>
    </a>
  );
}

// Outils dont le `desc` est un chemin (Read, Edit, Write…) : seuls ceux-là demandent une résolution.
export const OUTILS_FICHIER = new Set(['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
