// À importer AVANT `prismjs` (coloration.ts le fait) : Prism lit `window.Prism.manual` à son chargement, et sans lui il
// surligne de lui-même tout `code[class*=language-]` de la page partagée (dont les blocs du Markdown du cœur), au
// chargement du document. La coloration du lecteur ne passe que par `Prism.tokenize`, rendue en nœuds React.
(globalThis as { Prism?: unknown }).Prism = { manual: true };
