// QR del ticket (formato OT1, qr/FORMATO.md). La PWA de barra usa
// verificarYDescifrar, camposRetiro e importarPrivadaBarra.
// firmarYCifrar e importarPrivadaFirma son SOLO para pruebas.
export { verificarYDescifrar, camposRetiro } from "./verificar"
export type { MotivoRechazo, ResultadoQr, TicketVerificado, OpcionesVerificacion } from "./verificar"
export { importarPrivadaBarra, importarPrivadaFirma, instanteMs } from "./llaves"
export type { LlaveQrPublica, LlavesBarra } from "./llaves"
export { firmarYCifrar } from "./firmar"
export type { LlavesCaja, FijosDePrueba } from "./firmar"
export {
  PREFIJO_QR,
  VERSION_QR,
  VENTANA_RETIRO_MS,
  MAX_ITEMS,
  MAX_CARACTERES_QR,
  centavosATexto,
} from "./formato"
export type { ContenidoTicket, ItemTicket } from "./formato"
