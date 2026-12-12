/**
 * Répartit des mentions d'utilisateurs en lots qui respectent les limites Discord d'un message :
 * au plus `maxUsers` mentions autorisées et un texte rendu d'au plus `maxLength` caractères.
 * Un lot contient toujours au moins une mention, même si elle seule dépasse la longueur.
 */
export function chunkUserMentions(
  userIds: readonly string[],
  renderContent: (mentions: string) => string,
  limits: { maxUsers: number; maxLength: number },
): string[][] {
  const chunks: string[][] = [];
  let currentChunk: string[] = [];
  for (const userId of userIds) {
    const candidateChunk = [...currentChunk, userId];
    const candidateContent = renderContent(candidateChunk.map((id) => `<@${id}>`).join(" "));
    if (
      currentChunk.length > 0 &&
      (candidateChunk.length > limits.maxUsers || candidateContent.length > limits.maxLength)
    ) {
      chunks.push(currentChunk);
      currentChunk = [userId];
    } else {
      currentChunk = candidateChunk;
    }
  }
  if (currentChunk.length > 0) chunks.push(currentChunk);
  return chunks;
}
