export const squash = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim();

// Key fact patterns are written without diacritics and run case-insensitive.
export const foldDiacritics = (s: string) =>
  squash(s.normalize('NFD').replace(/\p{Diacritic}/gu, ''));

export const sentencesOf = (prose: readonly string[]) =>
  prose.flatMap((p) => p.split(/(?<=[.;:])\s+/));

// A sentence that denies, reports or discards a claim is not asserting it (adversarial review, S0-04).
const notAsserted =
  /\b(no se|no hay|no es|no está|no consta|no fija|no trae|no permite|no puede|no corresponde|no aplica|no prueba|no tienen?|no sustenta|no sirve|sin evidencia|sin soporte|sin respaldo|sin fuente|ni|tampoco|la nota|las notas)\b|descart|otra dependencia|no vigente|superad|distractor|dej[oó] de regir|perdi[oó] (su )?vigencia|suposici/iu;

export const assertedSentences = (prose: readonly string[]) =>
  sentencesOf(prose).filter((sentence) => !notAsserted.test(sentence));
