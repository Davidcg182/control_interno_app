import type { PlanSignerDto } from '@app/audits/contracts';

// Completes «Firma…» and «la…».
export const signerNames: Record<PlanSignerDto, string> = {
  lead_auditor: 'del auditor líder',
  process_owner: 'del líder del proceso',
};

const listFormat = new Intl.ListFormat('es-CO');

export const signerList = (signers: PlanSignerDto[], article = '') =>
  listFormat.format(signers.map((signer) => `${article}${signerNames[signer]}`));
