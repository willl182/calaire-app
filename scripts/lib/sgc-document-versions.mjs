// Lógica pura de `scripts/upload-sgc-document-versions.mjs`, separada para probarla
// sin ejecutar el script (ni Convex ni Google Drive).
import { TIPOS_DOCUMENTO_SGC, TIPOS_ARCHIVO_ADMITIDOS } from '../../src/lib/archivos.ts'

/** Misma carpeta que la app: `rutaTransversal('SGC', 'Documentos')` (bajo «Archivos de la aplicación»). */
export const CARPETA_DOCUMENTOS_SGC = ['Transversal', 'SGC', 'Documentos']

// Tipos por extensión; solo cuentan los que admiten `archivos` y las versiones oficiales SGC.
const TIPO_POR_EXTENSION = new Map([
  ['.csv', 'text/csv'],
  ['.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'],
  ['.md', 'text/markdown'],
  ['.pdf', 'application/pdf'],
  ['.png', 'image/png'],
  ['.txt', 'text/plain'],
  ['.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
])

/**
 * Tipo del documento SGC o `null` si no se admite (p. ej. `.doc`, `.xls`): se filtra
 * antes de subir para no dejar en Drive un binario que luego rechaza `registrarVersionOficial`.
 */
export function tipoDocumentoSgc(ruta) {
  const punto = ruta.lastIndexOf('.')
  if (punto < 0) return null
  const tipo = TIPO_POR_EXTENSION.get(ruta.slice(punto).toLowerCase())
  if (!tipo) return null
  return TIPOS_DOCUMENTO_SGC.includes(tipo) && TIPOS_ARCHIVO_ADMITIDOS.includes(tipo) ? tipo : null
}

/**
 * Salida de `convex run`: no imprime nada cuando la función devuelve `null`
 * (p. ej. `archivos/index:confirmarArchivo`), así que stdout vacío con código 0 ⇒ `null`.
 */
export function parsearSalidaConvexRun(stdout) {
  const texto = (stdout ?? '').trim()
  return texto ? JSON.parse(texto) : null
}

function retiroConfirmado(resultado) {
  return Boolean(resultado && typeof resultado === 'object' && typeof resultado.yaRetirado === 'boolean')
}

/**
 * Sube y registra; si `confirmarArchivo` o `registrarVersionOficial` fallan tras subir,
 * intenta retirar el registro (`soloSinVincular`). Solo manda el binario a la papelera de
 * Drive cuando el retiro en Convex quedó confirmado: si el retiro es rechazado o su
 * resultado es incierto, conserva el binario e informa ambos ids para reconciliación
 * manual. Siempre relanza el error original.
 */
export async function subirYRegistrar({ subir, registrar, retirar, papelera, log = console.error }) {
  const subido = await subir()
  try {
    return await registrar(subido)
  } catch (error) {
    let confirmado = false
    try {
      const resultado = await retirar(subido.archivoId)
      confirmado = retiroConfirmado(resultado)
      if (!confirmado) {
        log(
          `[sgc] resultado incierto al retirar el archivo ${subido.archivoId}; se conserva el binario en Drive (${subido.driveFileId ?? 'sin driveFileId'}) para reconciliación manual:`,
          resultado,
        )
      }
    } catch (e) {
      log(
        `[sgc] no se confirmó el retiro del archivo ${subido.archivoId}; se conserva el binario en Drive (${subido.driveFileId ?? 'sin driveFileId'}) para reconciliación manual:`,
        e,
      )
    }
    if (confirmado && subido.driveFileId) {
      await Promise.resolve()
        .then(() => papelera(subido.driveFileId))
        .catch((e) =>
          log(
            `[sgc] archivo ${subido.archivoId} retirado, pero no se pudo mandar a la papelera ${subido.driveFileId} (reconciliación manual):`,
            e,
          ),
        )
    }
    throw error
  }
}
