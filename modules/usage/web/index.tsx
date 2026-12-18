// Onglet Usage : une carte par fenêtre (barre, pourcentage, remise à zéro), ou la consigne quand il n'y a rien à montrer.
import { Carte, useSujet, Vide, type OngletsModule } from '@gc-cockpit/coeur';

// Forme du sujet `usage.detail`, redéclarée : importer ../serveur.ts ferait entrer releve.ts (node:fs) dans le typage du navigateur.
interface Detail {
  fenetres: { cle: string; libelle: string; pourcentage: number | null; remise: string; passee: boolean }[];
  releve: string | null;
  ancien: boolean;
  consigne: string | null;
}

function Usage() {
  const d = useSujet<Detail>('usage.detail');
  if (!d) return <Vide />;
  if (d.consigne) return <Vide>{d.consigne}</Vide>;
  return (
    <div className="cartes">
      {d.fenetres.map((f) => {
        const lu = f.pourcentage === null ? 'remise à zéro' : `${f.pourcentage} %`;
        return (
          <Carte key={f.cle} titre={f.libelle}>
            <progress max={100} value={f.pourcentage ?? 0} aria-label={f.libelle} aria-valuetext={lu} />
            <p>{lu}</p>
            <p>{f.passee ? `remise à zéro faite ${f.remise}` : `remise à zéro : ${f.remise}`}</p>
          </Carte>
        );
      })}
      {d.releve ? <p className="vide">{`relevé à ${d.releve}${d.ancien ? ' (ancien)' : ''}`}</p> : null}
    </div>
  );
}

export const onglets: OngletsModule = { usage: Usage };
