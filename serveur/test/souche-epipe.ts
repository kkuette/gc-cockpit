// Souche de test (gc-cockpit#81, B6), chargée par `--import` dans l'hôte de module : les envois `publier` échouent comme
// quand le cœur est parti en cours d'écriture. Node passe l'erreur au rappel s'il y en a un ; sinon il l'émet sur
// `process` (exception non rattrapée, pile complète dans le journal), ce que la souche reproduit.
const vrai = process.send?.bind(process) as ((m: unknown, rappel?: unknown) => boolean) | undefined;
(process as { send: unknown }).send = (m: { t?: string }, rappel?: (e: Error | null) => void) => {
  if (m?.t !== 'publier') return vrai?.(m, rappel);
  const erreur = Object.assign(new Error('write EPIPE'), { code: 'EPIPE', syscall: 'write' });
  setImmediate(() => (rappel ? rappel(erreur) : process.emit('error' as never, erreur as never)));
  return true;
};
