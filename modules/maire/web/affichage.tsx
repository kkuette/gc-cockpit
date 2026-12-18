// Le corps d'un message du maire, avec l'encadré de ce qui est « à l'affichage » (gc-cockpit#121, étape 1). Ce que le maire met entre les balises
// d'affichage n'est pas prononcé en mode appel : la page le montre dans un encadré. La même fonction `segmenter` (voix.ts) sert la parole et ce
// rendu, donc ce qui est silencieux à l'oral est exactement ce qui est encadré, à deux exceptions près : un bloc de code hors balise (tu, affiché comme
// du code) et la phrase en cours devant une fermeture sans ouverture (tue dans le doute, affichée comme du texte ordinaire, hors encadré).
// Nœuds React seulement : le markdown se rend comme partout ailleurs.
import { Markdown } from '@gc-cockpit/coeur';
import { segmenter } from './voix.ts';

type Liens = Parameters<typeof Markdown>[0]['liens'];

// Sans balise (le cas de tous les messages d'aujourd'hui), le rendu est EXACTEMENT celui d'avant : `<Markdown texte liens />`, rien autour.
export function CorpsMaire({ texte, liens }: { texte: string; liens?: Liens }) {
  if (!texte.includes('<')) return <Markdown texte={texte} liens={liens} />; // aucune balise possible : le chemin d'avant, sans analyse
  const brut = segmenter(texte);
  if (brut.every((s) => s.canal === 'voix' && !s.jeter)) return <Markdown texte={texte} liens={liens} />;
  // Les segments contigus du même canal sont réunis (le code littéral reste dans son texte : une clôture n'est jamais coupée en deux rendus).
  const segments: { canal: 'voix' | 'affichage'; texte: string }[] = [];
  for (const s of brut) {
    const dernier = segments[segments.length - 1];
    if (dernier && dernier.canal === s.canal) dernier.texte += s.texte;
    else segments.push({ canal: s.canal, texte: s.texte });
  }
  return (
    <>
      {segments.map((s, i) =>
        s.texte === '' ? null : s.canal === 'voix' ? (
          <Markdown key={i} texte={s.texte} liens={liens} />
        ) : (
          <div key={i} className="affichage" role="note" aria-label="à l’écran">
            <p className="affichage-titre">à l’écran</p>
            <Markdown texte={s.texte} />
          </div>
        ),
      )}
    </>
  );
}
