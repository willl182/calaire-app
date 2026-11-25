// Predicados puros sobre referencias de archivo (sin ctx de Convex), compartidos por Convex y
// por las páginas de Next. Desde la Ola F cada campo de archivo tiene dos hermanos: el
// `...StorageId` heredado (Convex Storage) y el `...ArchivoId` (objeto `archivos` en Drive).
// Exactamente uno está lleno; quien solo mire el primero ignora los archivos nuevos.

type Ref = string | null | undefined | { toString(): string }

/** El documento tiene archivo si tiene cualquiera de las dos referencias. */
export function tieneArchivoRef(storageId: Ref, archivoId: Ref) {
  return Boolean(storageId || archivoId)
}

type ConPrefijo<P extends string> = { [K in `${P}StorageId` | `${P}ArchivoId`]?: Ref }

/** `tieneArchivoCampo(acta, 'pdf')` = `acta.pdfStorageId || acta.pdfArchivoId`. */
export function tieneArchivoCampo<P extends string>(doc: ConPrefijo<P> | null | undefined, prefijo: P) {
  if (!doc) return false
  const campos = doc as Record<string, Ref>
  return tieneArchivoRef(campos[`${prefijo}StorageId`], campos[`${prefijo}ArchivoId`])
}

/** EVID-ENVIO (decisión 15): evaluación publicada con su informe PDF en cualquiera de los dos almacenes. */
export function informePublicadoDisponible(
  evaluacion: { estado?: string | null; informeStorageId?: Ref; informeArchivoId?: Ref } | null | undefined
) {
  return evaluacion?.estado === 'publicada' && tieneArchivoCampo(evaluacion, 'informe')
}
