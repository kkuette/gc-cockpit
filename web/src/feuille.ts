// Feuilles de style des modules : une seule balise par adresse, retirée avec son dernier utilisateur.
// Un onglet et ses sections (ou deux sections) d'un même module posent la même `index.css`.
export function registreFeuilles<T>(creer: (href: string) => T, retirer: (t: T) => void): (href: string) => () => void {
  const prises = new Map<string, { t: T; n: number }>();
  return (href) => {
    const p = prises.get(href) ?? { t: creer(href), n: 0 };
    prises.set(href, p);
    p.n++;
    let rendu = false;
    return () => {
      if (rendu) return;
      rendu = true;
      if (--p.n === 0) {
        prises.delete(href);
        retirer(p.t);
      }
    };
  };
}
