// Markdown rendu en nœuds React, jamais en HTML : un HTML présent dans le texte reste du
// texte, un lien n'est actif qu'en http(s).
import { lexer, type Token, type Tokens } from 'marked';
import { useState, type ReactNode } from 'react';

const sur = (href: string) => /^https?:\/\//i.test(href);

// Liens posés par l'APPELANT : texte exact → ancre `#…`. Le texte du markdown ne fabrique jamais une ancre : un
// `[x](#a)` écrit dans le message reste inactif, seule la table de l'appelant (venue du serveur) en pose.
export type Liens = ReadonlyMap<string, string>;
export type Morceau = string | { texte: string; ancre: string };

const CAR_CHEMIN = /[A-Za-z0-9_~/-]/;
// Un caractère de chemin juste avant ou après une clé la rend inutilisable (`plan.md` dans `/x/plan.md` ou
// `a.md.bak`). Un point final de phrase ou un `:` sans chiffre ne prolonge pas le chemin ; `:12` oui (le suffixe
// `:ligne` est pris dans la clé).
function colle(t: string, i: number, apres: boolean): boolean {
  const c = t[i];
  if (c === undefined) return false;
  if (CAR_CHEMIN.test(c)) return true;
  if (!apres) return c === '.';
  const n = t[i + 1];
  return (c === '.' && n !== undefined && CAR_CHEMIN.test(n)) || (c === ':' && n !== undefined && /[0-9]/.test(n));
}

// Découpe `texte` aux occurrences des clés de `liens`, la plus longue d'abord. Pure : testée à part.
export function poserLiens(texte: string, liens: Liens | undefined): Morceau[] {
  if (!liens || liens.size === 0) return [texte];
  const cles = [...liens.keys()].filter((k) => k && liens.get(k)?.startsWith('#')).sort((a, b) => b.length - a.length);
  const out: Morceau[] = [];
  let debut = 0;
  let i = 0;
  while (i < texte.length) {
    const cle = cles.find((k) => texte.startsWith(k, i) && !colle(texte, i - 1, false) && !colle(texte, i + k.length, true));
    if (!cle) {
      i++;
      continue;
    }
    if (i > debut) out.push(texte.slice(debut, i));
    out.push({ texte: cle, ancre: liens.get(cle) as string });
    i += cle.length;
    debut = i;
  }
  if (debut < texte.length) out.push(texte.slice(debut));
  return out;
}

function avecLiens(texte: string, liens: Liens | undefined): ReactNode {
  const m = poserLiens(texte, liens);
  if (m.length === 1 && typeof m[0] === 'string') return texte;
  return m.map((x, i) => (typeof x === 'string' ? x : <a key={i} href={x.ancre}>{x.texte}</a>));
}

function enLigne(tokens: Token[] | undefined, liens?: Liens): ReactNode[] {
  return (tokens ?? []).map((t, i) => {
    switch (t.type) {
      case 'strong':
        return <strong key={i}>{enLigne((t as Tokens.Strong).tokens, liens)}</strong>;
      case 'em':
        return <em key={i}>{enLigne((t as Tokens.Em).tokens, liens)}</em>;
      case 'del':
        return <del key={i}>{enLigne((t as Tokens.Del).tokens, liens)}</del>;
      case 'codespan':
        return <code key={i}>{avecLiens((t as Tokens.Codespan).text, liens)}</code>;
      case 'br':
        return <br key={i} />;
      case 'link': {
        const l = t as Tokens.Link;
        return sur(l.href) ? (
          <a key={i} href={l.href} target="_blank" rel="noopener noreferrer">
            {enLigne(l.tokens)}
          </a>
        ) : (
          <span key={i}>{l.text}</span>
        );
      }
      case 'text': {
        const x = t as Tokens.Text;
        return x.tokens ? <span key={i}>{enLigne(x.tokens, liens)}</span> : avecLiens(x.text.replace(/&amp;|&lt;|&gt;|&quot;|&#39;/g, decoder), liens);
      }
      case 'escape':
        return (t as Tokens.Escape).text;
      default:
        return t.raw; // html, image… : le texte brut
    }
  });
}

const ENTITES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
function decoder(e: string): string {
  return ENTITES[e] ?? e;
}

// « copier » : un refus du presse-papiers (ou son absence) ne change rien, sans rejet non traité.
function Code({ texte }: { texte: string }) {
  const [copie, setCopie] = useState(false);
  return (
    <div className="md-code">
      <button
        type="button"
        onClick={() => void navigator.clipboard?.writeText(texte).then(() => setCopie(true), () => {})}
        aria-label="copier le code"
      >
        {copie ? 'copié ✓' : 'copier'}
      </button>
      <pre>
        <code>{texte}</code>
      </pre>
    </div>
  );
}

function blocs(tokens: Token[], liens?: Liens): ReactNode[] {
  return tokens.map((t, i) => {
    switch (t.type) {
      case 'heading': {
        const h = t as Tokens.Heading;
        const N = `h${Math.min(6, h.depth + 2)}` as 'h3';
        return <N key={i}>{enLigne(h.tokens, liens)}</N>;
      }
      case 'paragraph':
        return <p key={i}>{enLigne((t as Tokens.Paragraph).tokens, liens)}</p>;
      case 'list': {
        const l = t as Tokens.List;
        const L = l.ordered ? 'ol' : 'ul';
        return (
          <L key={i}>
            {l.items.map((it, j) => (
              <li key={j}>{blocs(it.tokens, liens)}</li>
            ))}
          </L>
        );
      }
      case 'blockquote':
        return <blockquote key={i}>{blocs((t as Tokens.Blockquote).tokens, liens)}</blockquote>;
      case 'code':
        return <Code key={i} texte={(t as Tokens.Code).text} />;
      case 'hr':
        return <hr key={i} />;
      case 'table': {
        const tb = t as Tokens.Table;
        return (
          <table key={i}>
            <thead>
              <tr>
                {tb.header.map((c, j) => (
                  <th key={j}>{enLigne(c.tokens, liens)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tb.rows.map((r, j) => (
                <tr key={j}>
                  {r.map((c, k) => (
                    <td key={k}>{enLigne(c.tokens, liens)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        );
      }
      case 'text': {
        const x = t as Tokens.Text;
        return <span key={i}>{x.tokens ? enLigne(x.tokens, liens) : avecLiens(x.text, liens)}</span>;
      }
      case 'space':
        return null;
      default:
        return <p key={i}>{t.raw}</p>;
    }
  });
}

export function Markdown({ texte, liens }: { texte: string; liens?: Liens }) {
  return <div className="md">{blocs(lexer(texte), liens)}</div>;
}
