// Spanish, keyed by the English text. One file per part of the app, so parts can be translated side by side.
//
// Style: neutral Latin American Spanish, "tú", as short and plain as the English. Brand and plan names stay as they
// are (TampaTalent Pro, Passport, Business). Use the same word for the same thing everywhere:
//   booking → reserva · to book → reservar · talent (a person) → talento (pl. talentos) · client → cliente
//   package → paquete · quote → cotización · service fee → tarifa de servicio · trip fee → cargo por traslado
//   payout → pago · refund → reembolso · deposit → depósito · held (money) → retenido · release → liberar
//   profile → perfil · messages → mensajes · sign in → iniciar sesión · join → unirte · team (staff) → equipo
//   review → reseña · recommendation → recomendación · shortlist → lista de favoritos · lesson → clase
//   lesson pack → paquete de clases · gig → evento · gig call → convocatoria · venue → local · area → zona
//   report (abuse) → reportar / reporte · verified → verificado · cancellation policy → política de cancelación
//   Flexible / Moderate / Strict → Flexible / Moderada / Estricta · instant book → reserva inmediata
import { DATA, LEGAL } from './data.ts';
import { EDITING } from './editing.ts';
import { PROFILES } from './profiles.ts';
import { SHELL } from './shell.ts';
import { TEAM } from './team.ts';
import { WORK } from './work.ts';

export const ES: Record<string, string> = { ...SHELL, ...PROFILES, ...EDITING, ...WORK, ...TEAM, ...LEGAL };
/** Names that come from data (not literals in the code), looked up with tData(). */
export const ES_DATA: Record<string, string> = DATA;
