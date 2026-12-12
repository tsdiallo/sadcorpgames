/**
 * Une seule sonde PostgreSQL en vol, même si les appels HTTP expirent avant
 * l'obtention d'une connexion. Une panne ne doit pas saturer la file du pool.
 */
export function createReadinessProbe(query: () => Promise<unknown>, timeoutMs = 2000) {
  let pending: Promise<boolean> | undefined;
  return async (): Promise<boolean> => {
    pending ??= Promise.resolve()
      .then(query)
      .then(
        () => true,
        () => false,
      )
      .finally(() => {
        pending = undefined;
      });
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    try {
      return await Promise.race([pending, timeout]);
    } finally {
      clearTimeout(timer);
    }
  };
}

/** Les requêtes HTTP en cours peuvent encore créer des salles. Les laisser finir avant
 * la dernière écriture. Attendre les deux magasins même si l'un échoue. */
export async function drainServer(
  network: Promise<void>[],
  stores: { flush(): Promise<void> }[],
  closePool: () => Promise<void>,
): Promise<void> {
  const results = await Promise.allSettled(network);
  results.push(...(await Promise.allSettled(stores.map(async (store) => store.flush()))));
  await closePool();
  for (const result of results) {
    if (result.status === 'rejected') throw result.reason;
  }
}
