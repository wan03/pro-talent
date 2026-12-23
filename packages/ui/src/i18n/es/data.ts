// Names that come from data (looked up with tData()) live in @tt/contract (names-es.ts), so the server's words use
// them too.
import { NAMES_ES } from '@tt/contract/core';

export const DATA: Record<string, string> = NAMES_ES;

/** The legal pages' own words (legal.tsx), looked up with t(); the pages themselves are legal/es/*.md. */
export const LEGAL: Record<string, string> = {
  'Terms': 'Términos',
  'Privacy': 'Privacidad',
  'Cancellations': 'Cancelaciones',
  'Payments': 'Pagos',
  'For pros': 'Para profesionales',
  'company name': 'nombre de la empresa',
  'business address': 'dirección de la empresa',
  'contact email': 'correo de contacto',
  'copyright agent': 'agente de derechos de autor',
  'no refund': 'no hay reembolso',
  '{pct}% of the price back': 'se devuelve el {pct}% del precio',
  '{name} (the default)': '{name} (la predeterminada)',
  '**{name}:** cancel more than {days} days before the date for the full price back; after that, {late}.':
    '**{name}:** cancela más de {days} días antes de la fecha y se devuelve el precio completo; después, {late}.',
  'Both plans are free while the service launches; we tell you before charging starts.':
    'Ambos planes son gratis mientras el servicio arranca; te avisamos antes de empezar a cobrar.',
  'Not decided yet': 'Aún no se ha decidido',
  '{what}: to be set': '{what}: por definir',
  'Page not found': 'Página no encontrada',
  'Read the terms': 'Lee los términos',
  'Policies': 'Políticas',
};
