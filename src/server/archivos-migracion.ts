import 'server-only'
import { fetchMutation, fetchQuery } from 'convex/nextjs'
import type { FunctionArgs, FunctionReturnType } from 'convex/server'
import { createHash, randomUUID } from 'node:crypto'
import { api } from '@/convex/_generated/api'
import type { Id } from '@/convex/_generated/dataModel'
import { MAX_BYTES_ARCHIVO_MIGRACION, MAX_BYTES_MIGRACION_DRIVE, motivoCopiaDiscordante } from '@/lib/archivos-migracion'
import { ArchivoError, carpetaArchivos, convex, PLAZO_BINARIO_MIGRACION_MS, servidor, subirBytesADrive } from '@/server/files'
import {
  getGoogleDriveFileMetadata,
  listGoogleDriveFileIdsByCalaireId,
  setGoogleDriveCalaireId,
  trashGoogleDriveFile,
} from '@/server/google-drive'

// Migración de archivos previos a Drive (fases 2 y 3, vínculos e inventario). El orden
// operativo completo está en la cabecera de `convex/archivos/migracion.ts`.

/**
 * I1: plazo común de la fase 2. Al cumplirse se abortan la lectura del original y las llamadas a
 * Drive del archivo en curso; los 60 s restantes del `maxDuration` de 300 s de la ruta quedan para
 * liberar el reclamo, descartar copias y responder.
 */
const PRESUPUESTO_FASE2_MS = 240_000
/** Peor caso de un archivo pequeño (reclamo, carpeta, búsqueda de copias, sesión y marcado). */
const PEOR_CASO_MINIMO_MS = 20_000
/** Ritmo mínimo supuesto para leer de Convex Storage y subir a Drive el mismo archivo: 1 MiB/s en total. */
const BYTES_POR_MS_PEOR_CASO = (1024 * 1024) / 1000

/**
 * N3: tras el plazo común solo se intentan, con su propio tope, la liberación del reclamo y el
 * descarte de una copia fallida. Sumado al plazo deja margen para responder con el cursor dentro
 * del `maxDuration` de 300 s.
 */
const MARGEN_CIERRE_MS = 20_000

/**
 * Espera `promesa` salvo que `signal` se aborte antes: entonces rechaza con su motivo. Para los
 * ayudantes que no admiten señal (carpetas): la petición sigue en curso, pero el lote no la espera.
 */
function conSenal<T>(promesa: Promise<T>, signal: AbortSignal): Promise<T> {
  promesa.catch(() => undefined)
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise<T>((resolver, rechazar) => {
    const alAbortar = () => rechazar(signal.reason)
    signal.addEventListener('abort', alAbortar, { once: true })
    promesa.then(
      (valor) => { signal.removeEventListener('abort', alAbortar); resolver(valor) },
      (error) => { signal.removeEventListener('abort', alAbortar); rechazar(error) },
    )
  })
}

/** Tiempo que debe quedar en el plazo común para empezar a copiar un archivo de `tamano` bytes. */
export function peorCasoCopiaMs(tamano: number, minimoMs = PEOR_CASO_MINIMO_MS) {
  return minimoMs + Math.ceil(Math.max(tamano, 0) / BYTES_POR_MS_PEOR_CASO)
}

/**
 * Lee un original de `_storage` calculando sus resúmenes sobre la marcha. Corta en cuanto el cuerpo
 * supera `tamano` y devuelve `null` si no mide exactamente eso. Sin `destino` no retiene el binario.
 * `signal` (plazo común de la fase 2) aborta también la lectura del cuerpo.
 */
async function leerOriginal(url: string, tamano: number, destino?: Uint8Array, signal?: AbortSignal) {
  const plazo = AbortSignal.timeout(PLAZO_BINARIO_MIGRACION_MS)
  const respuesta = await fetch(url, { signal: signal ? AbortSignal.any([plazo, signal]) : plazo })
  if (!respuesta.ok || !respuesta.body) throw new ArchivoError(502, `Convex Storage respondió ${respuesta.status}.`)
  const md5 = createHash('md5')
  const sha256 = createHash('sha256')
  const lector = respuesta.body.getReader()
  let leidos = 0
  for (;;) {
    const { done, value } = await lector.read()
    if (done) break
    if (leidos + value.byteLength > tamano) {
      await lector.cancel().catch(() => undefined)
      return null
    }
    destino?.set(value, leidos)
    md5.update(value)
    sha256.update(value)
    leidos += value.byteLength
  }
  return leidos === tamano ? { md5: md5.digest('hex'), sha256: sha256.digest('hex') } : null
}

type MotivoExclusionCopia = 'vacio' | 'supera_limite_tamano'

/** Única regla de elegibilidad de la fase 2, para que el ensayo en seco anuncie lo mismo que hará el real. */
function motivoExclusionCopia(tamano: number, topeArchivo: number): MotivoExclusionCopia | null {
  if (tamano <= 0) return 'vacio'
  return tamano > topeArchivo ? 'supera_limite_tamano' : null
}

type BucketEntidad = { pendientes: number; bytes: number; sinBinario: number }

function construirPorEntidad(
  pendientes: ReadonlyArray<{ entidadTipo: string | null; tamano: number }>,
  sinBinario: ReadonlyArray<{ entidadTipo: string | null }>,
): Record<string, BucketEntidad> {
  const porEntidad: Record<string, BucketEntidad> = {}
  for (const item of pendientes) {
    const clave = item.entidadTipo ?? 'sin_entidad'
    const bucket = porEntidad[clave] ?? { pendientes: 0, bytes: 0, sinBinario: 0 }
    bucket.pendientes += 1
    bucket.bytes += item.tamano
    porEntidad[clave] = bucket
  }
  for (const item of sinBinario) {
    const clave = item.entidadTipo ?? 'sin_entidad'
    const bucket = porEntidad[clave] ?? { pendientes: 0, bytes: 0, sinBinario: 0 }
    bucket.sinBinario += 1
    porEntidad[clave] = bucket
  }
  return porEntidad
}

type PendienteCopia = {
  archivoId: Id<'archivos'>
  nombre: string
  mimeType: string
  tamano: number
  rondaId: Id<'rondas'> | null
  rondaCodigo: string | null
  entidadTipo: string | null
  storageUrl: string | null
}

/** `cursorPrevio`: reanuda justo antes del archivo. Solo es exacto si el lote se recolectó de uno en uno. */
type PendienteConCursor = PendienteCopia & { cursorPrevio: string | null }

type SinBinarioCopia = {
  archivoId: Id<'archivos'>
  nombre: string
  entidadTipo: string | null
}

/**
 * Consume páginas de `heredadosPendientesDeCopia` (`.paginate()` en Convex, I1) aplicando
 * el corte por bytes acumulados en Next sin saltar ningún elemento ni inventar cursores.
 */
async function recolectarLoteFase2(args: {
  cursorInicial: string | null
  limiteItems: number
  limiteBytes: number
  topeArchivo: number
  unoAUno: boolean
  /** N3: `true` si ya no queda plazo para pedir otra página (se devuelve el cursor actual). */
  sinTiempo: () => boolean
}) {
  const copiable = (item: PendienteCopia) => motivoExclusionCopia(item.tamano, args.topeArchivo) === null
  const pendientes: PendienteConCursor[] = []
  const sinBinario: SinBinarioCopia[] = []
  let revisados = 0
  let bytesAcumulados = 0
  let detenidoPorBytes = false
  let cursorActual: string | null = args.cursorInicial
  let terminado = false
  let detenidoPorTiempo = false

  const consumirPaginaUnoAUno = async () => {
    while (pendientes.length + sinBinario.length < args.limiteItems) {
      if (args.sinTiempo()) {
        detenidoPorTiempo = true
        return
      }
      const pagina = await convex((token) =>
        fetchQuery(
          api.archivos.index.heredadosPendientesDeCopia,
          { servidor: servidor(), limite: 1, cursor: cursorActual },
          { token },
        ),
      )
      const itemsPagina = pagina.pendientes ?? []
      const sinBinPagina = pagina.sinBinario ?? []

      if (itemsPagina.length === 1) {
        const item = itemsPagina[0]!
        if (
          copiable(item) &&
          bytesAcumulados > 0 &&
          bytesAcumulados + item.tamano > args.limiteBytes
        ) {
          detenidoPorBytes = true
          terminado = false
          return
        }
        if (copiable(item)) bytesAcumulados += item.tamano
        pendientes.push({ ...item, cursorPrevio: cursorActual })
      }
      for (const sb of sinBinPagina) sinBinario.push(sb)
      revisados += pagina.revisados ?? itemsPagina.length + sinBinPagina.length

      const siguienteCursor: string | null = pagina.cursor ?? null
      const fin = pagina.terminado === true || siguienteCursor === null
      if (fin) {
        cursorActual = null
        terminado = true
        return
      }
      if (siguienteCursor === cursorActual) {
        cursorActual = null
        terminado = true
        return
      }
      cursorActual = siguienteCursor
    }
  }

  if (args.unoAUno) await consumirPaginaUnoAUno()
  else while (pendientes.length + sinBinario.length < args.limiteItems) {
    if (args.sinTiempo()) {
      detenidoPorTiempo = true
      break
    }
    const restantes = args.limiteItems - (pendientes.length + sinBinario.length)
    const pagina = await convex((token) =>
      fetchQuery(
        api.archivos.index.heredadosPendientesDeCopia,
        { servidor: servidor(), limite: Math.min(restantes, 20), cursor: cursorActual },
        { token },
      ),
    )
    const itemsPagina = pagina.pendientes ?? []
    const sinBinPagina = pagina.sinBinario ?? []
    const bytesPagina = itemsPagina
      .filter(copiable)
      .reduce((acc, p) => acc + p.tamano, 0)

    const excedeTope = bytesAcumulados + bytesPagina > args.limiteBytes
    if (excedeTope && (itemsPagina.length > 1 || bytesAcumulados > 0)) {
      if (itemsPagina.length === 1 && bytesAcumulados > 0) {
        detenidoPorBytes = true
        terminado = false
        break
      }
      await consumirPaginaUnoAUno()
      break
    }

    for (const item of itemsPagina) {
      if (copiable(item)) bytesAcumulados += item.tamano
      pendientes.push({ ...item, cursorPrevio: cursorActual })
    }
    for (const sb of sinBinPagina) sinBinario.push(sb)
    revisados += pagina.revisados ?? itemsPagina.length + sinBinPagina.length

    const siguienteCursor: string | null = pagina.cursor ?? null
    const fin = pagina.terminado === true || siguienteCursor === null
    if (fin) {
      cursorActual = null
      terminado = true
      break
    }
    if (siguienteCursor === cursorActual) {
      cursorActual = null
      terminado = true
      break
    }
    cursorActual = siguienteCursor
  }

  return {
    pendientes,
    sinBinario,
    revisados,
    detenidoPorBytes,
    detenidoPorTiempo,
    cursor: terminado ? null : cursorActual,
    terminado,
  }
}

/**
 * Fase 2 de la migración: copia a Drive los archivos heredados ya enlazados
 * (`proveedor: 'convex'`) y cambia su proveedor. `dryRun = true` por defecto: solo inventaría.
 * Conserva el `storageId` (el borrado es explícito en fase 3). Solo administración.
 * Reclama cada copia antes de subir, verifica MD5/SHA-256 contra Drive (con fallback `files.get`,
 * I2), relee Convex antes de mandar a la papelera si `marcarCopiadoADrive` falla (B2),
 * usa rutas legibles por código de ronda y limita bytes acumulados con cursores exactos (I1).
 * Antes de subir busca una copia previa en Drive y la adopta si sus bytes son los del original.
 * Al agotar `presupuestoMs` corta el lote y devuelve el cursor del primer archivo sin procesar.
 */
export async function copiarHeredadosADrive(
  opciones: {
    dryRun?: boolean
    limite?: number
    cursor?: string | null
    maxBytes?: number
    maxBytesArchivo?: number
    presupuestoMs?: number
    /** Solo pruebas: mínimo del peor caso por archivo. */
    peorCasoMinimoMs?: number
  } = {},
) {
  const inicio = Date.now()
  const {
    dryRun = true,
    limite = 20,
    cursor = null,
    maxBytes = MAX_BYTES_MIGRACION_DRIVE,
    maxBytesArchivo = MAX_BYTES_ARCHIVO_MIGRACION,
    presupuestoMs = PRESUPUESTO_FASE2_MS,
    peorCasoMinimoMs = PEOR_CASO_MINIMO_MS,
  } = opciones
  const limiteItems = Math.min(Math.max(Math.trunc(limite), 1), 100)
  const limiteBytes =
    typeof maxBytes === 'number' && Number.isFinite(maxBytes) && maxBytes > 0
      ? Math.min(Math.trunc(maxBytes), MAX_BYTES_MIGRACION_DRIVE)
      : MAX_BYTES_MIGRACION_DRIVE

  const topeArchivo = Math.min(maxBytesArchivo, limiteBytes)
  // N3: el plazo común cubre también la recolección del lote, las carpetas y la papelera.
  const plazo = inicio + presupuestoMs
  const senalPlazo = AbortSignal.timeout(Math.max(plazo - Date.now(), 0))

  // En real se recolecta de uno en uno para tener el cursor exacto de cada archivo. No se pide
  // otra página si lo que queda del plazo no alcanza para copiar ni el archivo más pequeño.
  const lote = await recolectarLoteFase2({
    cursorInicial: cursor, limiteItems, limiteBytes, topeArchivo, unoAUno: !dryRun,
    sinTiempo: () => plazo - Date.now() < peorCasoMinimoMs,
  })
  const sinBinario = [...lote.sinBinario]
  const excluidos: Array<{ archivoId: Id<'archivos'>; nombre: string; tamano: number; motivo: MotivoExclusionCopia }> = []
  const pendientes: Array<PendienteConCursor & { storageUrl: string }> = []
  for (const archivo of lote.pendientes) {
    const { archivoId, nombre, tamano, entidadTipo, storageUrl } = archivo
    const motivo = motivoExclusionCopia(tamano, topeArchivo)
    if (!storageUrl) sinBinario.push({ archivoId, nombre, entidadTipo })
    else if (motivo) excluidos.push({ archivoId, nombre, tamano, motivo })
    else pendientes.push({ ...archivo, storageUrl })
  }
  const comun = {
    fase: 2 as const,
    revisados: lote.revisados,
    detenidoPorBytes: lote.detenidoPorBytes,
    sinBinario,
    excluidos,
    fueraDeAlcance: { superaLimiteTamano: excluidos.filter((e) => e.motivo === 'supera_limite_tamano').length },
  }
  const resumenComun = {
    pendientes: pendientes.length,
    sinBinario: sinBinario.length,
    excluidos: excluidos.length,
    superaLimiteTamano: comun.fueraDeAlcance.superaLimiteTamano,
    porEntidad: construirPorEntidad(pendientes, sinBinario),
  }

  if (dryRun) {
    return {
      ...comun,
      dryRun: true,
      cursor: lote.cursor,
      terminado: lote.terminado,
      detenidoPorTiempo: lote.detenidoPorTiempo,
      pendientes: pendientes.map(({ archivoId, nombre, mimeType, tamano, rondaId, rondaCodigo, entidadTipo }) => (
        { archivoId, nombre, mimeType, tamano, rondaId, rondaCodigo: rondaCodigo ?? null, entidadTipo }
      )),
      copiados: [] as string[],
      omitidos: [] as string[],
      fallidos: [] as Array<{ archivoId: string; error: string; driveFileId?: string }>,
      reconciliar: [] as Array<{ archivoId: string; driveFileId: string; motivo: string }>,
      descarteIncierto: [] as Array<{ archivoId: string; driveFileId: string }>,
      reclamosSinLiberar: [] as string[],
      interrumpido: null as string | null,
      resumen: {
        ...resumenComun,
        bytes: pendientes.reduce((t, p) => t + p.tamano, 0),
        copiados: 0,
        omitidos: 0,
        fallidos: 0,
        reconciliar: 0,
        descarteIncierto: 0,
      },
    }
  }

  const ejecucionId = randomUUID()
  const copiados: string[] = []
  const omitidos: string[] = []
  const fallidos: Array<{ archivoId: string; error: string; driveFileId?: string }> = []
  const reconciliar: Array<{ archivoId: string; driveFileId: string; motivo: string }> = []
  /** I2: copias cuya petición de papelera falló o expiró: pudo llegar a Drive. Su reclamo caduca por TTL. */
  const descarteIncierto: Array<{ archivoId: string; driveFileId: string }> = []
  let bytesProcesados = 0
  /** Primer archivo que no se alcanzó a procesar (o que se interrumpió) dentro del plazo común. */
  let corte: PendienteConCursor | null = null
  let interrumpido: string | null = null
  /** N3: reclamos que no se pudieron liberar a tiempo: caducan por TTL (`RECLAMO_COPIA_TTL_MS`). */
  const reclamosSinLiberar: string[] = []
  /** Tope de lo que se hace tras el plazo común (liberar el reclamo y descartar una copia fallida). */
  const senalCierre = () => AbortSignal.timeout(Math.max(plazo + MARGEN_CIERRE_MS - Date.now(), 0))

  // Solo tras confirmar el marcado: hasta entonces cualquiera de las copias puede ser la buena.
  async function descartarDuplicadas(archivoId: string, duplicadas: readonly string[]) {
    for (const driveFileId of duplicadas) {
      // N3: con el plazo agotado no se espera a Drive; la duplicada es una copia válida.
      if (senalPlazo.aborted) {
        reconciliar.push({ archivoId, driveFileId, motivo: 'Copia duplicada no descartada: plazo agotado.' })
        continue
      }
      try {
        await trashGoogleDriveFile(driveFileId, { signal: senalPlazo })
      } catch (e) {
        console.error('[archivos] no se pudo mandar una copia duplicada a la papelera de Drive', e)
        reconciliar.push({ archivoId, driveFileId, motivo: 'No se pudo enviar la copia duplicada a la papelera.' })
      }
    }
  }

  for (const archivo of pendientes) {
    // I1: no empieza un archivo si lo que queda del plazo no cubre su peor caso.
    if (plazo - Date.now() < peorCasoCopiaMs(archivo.tamano, peorCasoMinimoMs)) {
      corte = archivo
      break
    }

    const reclamo = await convex((token) =>
      fetchMutation(
        api.archivos.index.reclamarCopiaADrive,
        { servidor: servidor(), archivoId: archivo.archivoId, ejecucionId },
        { token },
      ),
    )
    if (!reclamo?.reclamado) {
      omitidos.push(archivo.archivoId)
      continue
    }

    let subidoFileId: string | null = null
    let intentoConfirmar = false
    let adoptada = false
    const duplicadas: string[] = []
    try {
      const bytes = new Uint8Array(archivo.tamano)
      const original = await leerOriginal(archivo.storageUrl, archivo.tamano, bytes, senalPlazo)
      if (!original) throw new Error('El tamaño descargado no coincide.')
      bytesProcesados += bytes.byteLength
      const { md5: md5Local, sha256: sha256Local } = original

      // Una ejecución cortada entre la subida y el marcado deja su copia en Drive: se adopta.
      let previa: Awaited<ReturnType<typeof getGoogleDriveFileMetadata>> = null
      for (const driveFileId of await listGoogleDriveFileIdsByCalaireId(archivo.archivoId, { signal: senalPlazo })) {
        const meta = await getGoogleDriveFileMetadata(driveFileId, { signal: senalPlazo })
        if (!meta || meta.trashed === true) continue
        // Sin `trashed` no se puede afirmar que siga fuera de la papelera: ni se adopta ni se sube otra.
        if (meta.trashed !== false) throw new Error('Copia previa en Drive con estado de papelera desconocido.')
        if (
          meta.appProperties.calaireArchivoId !== archivo.archivoId ||
          meta.size !== archivo.tamano ||
          !verificarResumenesDrive(original, meta)
        ) {
          reconciliar.push({ archivoId: archivo.archivoId, driveFileId, motivo: 'Copia previa en Drive que no coincide con el original.' })
        } else if (previa) {
          duplicadas.push(driveFileId)
        } else {
          previa = meta
        }
      }

      const rutaCarpeta = archivo.rondaId
        ? ['Migrados', 'Rondas', archivo.rondaCodigo ?? archivo.rondaId, archivo.entidadTipo ?? 'otros']
        : ['Migrados', 'Transversal', archivo.entidadTipo ?? 'otros']
      const carpeta = previa?.parents[0] ?? await conSenal(carpetaArchivos(rutaCarpeta), senalPlazo)
      adoptada = previa !== null
      const subido = previa
        ? { fileId: previa.id, size: archivo.tamano, md5Checksum: previa.md5Checksum, sha256Checksum: previa.sha256Checksum }
        : await subirBytesADrive({
            nombre: archivo.nombre,
            mimeType: archivo.mimeType,
            bytes,
            carpeta,
            archivoId: archivo.archivoId,
            signal: senalPlazo,
          })
      subidoFileId = subido.fileId

      // I2: si la respuesta resumable no incluye checksums, consultar files.get antes de rechazar.
      let md5Drive = subido.md5Checksum ?? null
      let sha256Drive = subido.sha256Checksum ?? null
      let sizeDrive = subido.size
      if (!sha256Drive && !md5Drive) {
        const metaDrive = await getGoogleDriveFileMetadata(subido.fileId, { signal: senalPlazo })
        if (metaDrive && metaDrive.trashed === false) {
          md5Drive = metaDrive.md5Checksum
          sha256Drive = metaDrive.sha256Checksum
          if (metaDrive.size !== null) sizeDrive = metaDrive.size
        }
      }

      if (!sha256Drive && !md5Drive) {
        throw new Error('Google Drive no devolvió resumen de integridad (MD5/SHA-256) ni en la subida ni al consultar metadatos.')
      }
      if (sizeDrive !== archivo.tamano) {
        throw new Error('El tamaño confirmado por Google Drive no coincide con el original.')
      }
      if (sha256Drive && sha256Drive.toLowerCase() !== sha256Local) {
        throw new Error('El resumen SHA-256 en Drive no coincide con el original.')
      }
      if (md5Drive && md5Drive.toLowerCase() !== md5Local) {
        throw new Error('El resumen MD5 en Drive no coincide con el original.')
      }
      // I2: una copia adoptada pudo ir a la papelera (p. ej. un descarte incierto de otra ejecución)
      // o cambiar de vínculo desde que se listó. Se relee justo antes de marcarla.
      if (previa) {
        const actual = await getGoogleDriveFileMetadata(previa.id, { signal: senalPlazo })
        if (
          !actual ||
          actual.trashed !== false ||
          actual.appProperties.calaireArchivoId !== archivo.archivoId ||
          actual.size !== archivo.tamano ||
          !verificarResumenesDrive(original, actual)
        ) {
          throw new Error('La copia previa cambió en Drive (papelera, vínculo o contenido) antes de marcarla.')
        }
      }

      intentoConfirmar = true
      await convex((token) =>
        fetchMutation(
          api.archivos.index.marcarCopiadoADrive,
          {
            servidor: servidor(),
            archivoId: archivo.archivoId,
            driveFileId: subido.fileId,
            driveFolderId: carpeta,
            tamano: sizeDrive,
            ejecucionId,
            md5: md5Local,
            sha256: sha256Local,
          },
          { token },
        ),
      )
      copiados.push(archivo.archivoId)
      await descartarDuplicadas(archivo.archivoId, duplicadas)
    } catch (error) {
      if (senalPlazo.aborted && !intentoConfirmar) {
        // I1: plazo agotado a mitad de archivo. Una subida ya completa queda en Drive con su vínculo y
        // la adopta el reintento; aquí solo se libera el reclamo y se devuelve el cursor previo.
        const liberado = await conSenal(convex((token) =>
          fetchMutation(
            api.archivos.index.liberarReclamoCopia,
            { servidor: servidor(), archivoId: archivo.archivoId, ejecucionId },
            { token },
          ),
        ), senalCierre()).catch(() => false)
        if (!liberado) reclamosSinLiberar.push(archivo.archivoId)
        corte = archivo
        interrumpido = archivo.archivoId
        break
      }
      if (subidoFileId && intentoConfirmar) {
        // B2: si marcarCopiadoADrive pudo haberse aplicado antes de perderse la respuesta,
        // releer Convex antes de mandar el binario a la papelera de Drive.
        let estadoActual: { estado: string; proveedor: string; driveFileId: string | null } | null = null
        let errorRelectura: unknown = null
        try {
          estadoActual = await convex((token) =>
            fetchQuery(
              api.archivos.index.estadoArchivoMigracion,
              { servidor: servidor(), archivoId: archivo.archivoId },
              { token },
            ),
          )
        } catch (e) {
          errorRelectura = e
        }

        if (
          !errorRelectura &&
          estadoActual?.estado === 'activo' &&
          estadoActual.proveedor === 'drive' &&
          estadoActual.driveFileId === subidoFileId
        ) {
          copiados.push(archivo.archivoId)
          await descartarDuplicadas(archivo.archivoId, duplicadas)
          continue
        }

        if (errorRelectura || estadoActual?.proveedor !== 'convex') {
          const motivo = errorRelectura
            ? 'No se pudo releer el estado en Convex.'
            : `Estado incierto en Convex (${estadoActual ? `${estadoActual.proveedor}/${estadoActual.estado}` : 'inexistente'}).`
          reconciliar.push({ archivoId: archivo.archivoId, driveFileId: subidoFileId, motivo })
          fallidos.push({ archivoId: archivo.archivoId, driveFileId: subidoFileId, error: motivo })
          continue
        }
      }

      // Revoca el derecho a confirmar antes de tocar Drive: una mutación en tránsito puede llegar tarde.
      // Si hay que descartar la subida, el reclamo se traspasa y no se suelta hasta terminar, para que
      // otra ejecución no adopte una copia que va a la papelera. Una copia adoptada se conserva.
      const aDescartar = adoptada ? null : subidoFileId
      const descarteId = aDescartar ? `${ejecucionId}:descarte` : undefined
      const liberado = await convex((token) =>
        fetchMutation(
          api.archivos.index.liberarReclamoCopia,
          { servidor: servidor(), archivoId: archivo.archivoId, ejecucionId, ...(descarteId ? { traspasarA: descarteId } : {}) },
          { token },
        ),
      ).catch(() => false)
      if (aDescartar && descarteId) {
        if (!liberado) {
          const motivo = 'No se pudo confirmar la liberación del reclamo de copia.'
          reconciliar.push({ archivoId: archivo.archivoId, driveFileId: aDescartar, motivo })
          fallidos.push({ archivoId: archivo.archivoId, driveFileId: aDescartar, error: motivo })
          continue
        }
        let descartada = false
        try {
          await trashGoogleDriveFile(aDescartar, { signal: senalCierre() })
          descartada = true
        } catch (e) {
          // I2: tras un error o un tiempo de espera la petición pudo llegar a Drive. El reclamo del
          // descarte NO se libera: caduca por TTL, y la adopción relee `trashed` antes de marcar.
          console.error('[archivos] no se pudo mandar copia fallida a la papelera de Drive', e)
          descarteIncierto.push({ archivoId: archivo.archivoId, driveFileId: aDescartar })
          reconciliar.push({ archivoId: archivo.archivoId, driveFileId: aDescartar, motivo: 'Descarte incierto: no se confirmó el envío de la copia a la papelera.' })
        }
        if (descartada) {
          await convex((token) =>
            fetchMutation(
              api.archivos.index.liberarReclamoCopia,
              { servidor: servidor(), archivoId: archivo.archivoId, ejecucionId: descarteId },
              { token },
            ),
          ).catch(() => false)
        }
      }
      fallidos.push({
        archivoId: archivo.archivoId,
        error: error instanceof Error ? error.message.replace(/https?:\/\/[^\s]+/gi, '[URL omitida]') : 'Error desconocido.',
      })
    }
  }

  return {
    ...comun,
    dryRun: false,
    cursor: corte ? corte.cursorPrevio : lote.cursor,
    terminado: corte ? false : lote.terminado,
    detenidoPorTiempo: corte !== null || lote.detenidoPorTiempo,
    reclamosSinLiberar,
    pendientes: [],
    copiados,
    omitidos,
    fallidos,
    reconciliar,
    descarteIncierto,
    interrumpido,
    resumen: {
      ...resumenComun,
      bytes: bytesProcesados,
      copiados: copiados.length,
      omitidos: omitidos.length,
      fallidos: fallidos.length,
      reconciliar: reconciliar.length,
      descarteIncierto: descarteIncierto.length,
    },
  }
}

export type MotivoRechazoDrive =
  | 'en_papelera'
  | 'papelera_desconocida'
  | 'no_existe'
  | 'resumen_distinto'
  | 'tamano_distinto'
  | 'sin_vinculo'
  | 'error_drive'
  | 'referencia_discordante'
  | 'sha256_sin_verificar'

function verificarResumenesDrive(
  esperado: { md5: string | null; sha256: string | null },
  driveMeta: { md5Checksum: string | null; sha256Checksum: string | null },
): boolean {
  const mEsp = esperado.md5?.toLowerCase() ?? null
  const sEsp = esperado.sha256?.toLowerCase() ?? null
  const mDrv = driveMeta.md5Checksum?.toLowerCase() ?? null
  const sDrv = driveMeta.sha256Checksum?.toLowerCase() ?? null
  const cmpMd5 = mEsp !== null && mDrv !== null ? mEsp === mDrv : null
  const cmpSha256 = sEsp !== null && sDrv !== null ? sEsp === sDrv : null
  if (cmpMd5 === false || cmpSha256 === false) return false
  return cmpMd5 === true || cmpSha256 === true
}

/**
 * Fase 3 de la migración: borrado verificado en dos pasos de binarios originales
 * en `_storage`.
 * 1) Consulta candidatos elegibles en Convex (`candidatosDepuracionStorage`).
 * 2) Verifica CADA candidato en Google Drive (`files.get`: no en papelera, tamaño, resumen y
 *    `appProperties.calaireArchivoId === archivoId`), tanto en modo seco como en modo real.
 * 3) Solo en modo real (`dryRun: false`) envía los verificados con su comprobante a
 *    `depurarStorageMigrado`, que revalida todas las condiciones antes de `ctx.storage.delete`.
 *
 * Con `reverificarSinResumen: true` (M3), NO borra nada: contrasta copias pre-Hito-4 contra
 * `_storage` y Drive y (si `dryRun: false`) registra sus resúmenes para habilitar fase 3 futura.
 */
export async function depurarStorageHeredado(
  opciones: {
    dryRun?: boolean
    limite?: number
    cursor?: string | null
    antiguedadMinimaDias?: number
    reverificarSinResumen?: boolean
  } = {},
) {
  const {
    dryRun = true,
    limite = 10,
    cursor = null,
    antiguedadMinimaDias = 7,
    reverificarSinResumen = false,
  } = opciones
  if (!Number.isFinite(antiguedadMinimaDias) || antiguedadMinimaDias < 1) {
    throw new ArchivoError(400, 'antiguedadMinimaDias debe ser un número mayor o igual a 1.')
  }

  // Tras los archivos activos, el mismo cursor recorre los originales de retirados y fallidos.
  const inactivos = cursor?.match(/^inactivos:(retirado|fallido):(.*)$/)
  if (inactivos) {
    if (reverificarSinResumen) throw new ArchivoError(400, 'La reverificación no recorre archivos retirados.')
    const estado = inactivos[1] as 'retirado' | 'fallido'
    const { cursor: siguiente, terminado, ...pagina } = await convex((token) =>
      fetchMutation(
        api.archivos.index.depurarStorageInactivo,
        { servidor: servidor(), estado, dryRun, limite, cursor: inactivos[2] || null, antiguedadMinimaDias },
        { token },
      ),
    )
    const ultima = terminado && estado === 'fallido'
    return {
      fase: 3 as const,
      modo: 'inactivos' as const,
      estado,
      antiguedadMinimaDias,
      ...pagina,
      cursor: ultima ? null : terminado ? 'inactivos:fallido:' : `inactivos:${estado}:${siguiente ?? ''}`,
      terminado: ultima,
    }
  }

  const lote = await convex((token) =>
    fetchQuery(
      api.archivos.index.candidatosDepuracionStorage,
      { servidor: servidor(), limite, cursor, antiguedadMinimaDias },
      { token },
    ),
  )

  if (reverificarSinResumen) {
    const reverificables: Array<{ archivoId: Id<'archivos'>; driveFileId: string; tamano: number; md5: string; sha256: string }> = []
    const reverificados: Array<Id<'archivos'>> = []
    const rechazadosDrive: Array<{ archivoId: Id<'archivos'>; driveFileId: string; motivo: MotivoRechazoDrive; detalle?: string }> = []

    for (const cand of lote.candidatosReverificacion ?? []) {
      try {
        const meta = await getGoogleDriveFileMetadata(cand.driveFileId)
        if (!meta) {
          rechazadosDrive.push({ archivoId: cand.archivoId, driveFileId: cand.driveFileId, motivo: 'no_existe' })
          continue
        }
        if (meta.trashed !== false) {
          rechazadosDrive.push({ archivoId: cand.archivoId, driveFileId: cand.driveFileId, motivo: meta.trashed ? 'en_papelera' : 'papelera_desconocida' })
          continue
        }
        if (meta.appProperties.calaireArchivoId !== cand.archivoId) {
          rechazadosDrive.push({ archivoId: cand.archivoId, driveFileId: cand.driveFileId, motivo: 'sin_vinculo' })
          continue
        }
        if (meta.size === null || meta.size !== cand.tamano || meta.size !== cand.tamanoStorage) {
          rechazadosDrive.push({ archivoId: cand.archivoId, driveFileId: cand.driveFileId, motivo: 'tamano_distinto' })
          continue
        }
        if (!cand.storageUrl) {
          rechazadosDrive.push({ archivoId: cand.archivoId, driveFileId: cand.driveFileId, motivo: 'error_drive', detalle: 'Sin URL de Convex Storage.' })
          continue
        }
        const original = await leerOriginal(cand.storageUrl, cand.tamano)
        if (!original) {
          rechazadosDrive.push({ archivoId: cand.archivoId, driveFileId: cand.driveFileId, motivo: 'tamano_distinto' })
          continue
        }
        const { md5: md5Local, sha256: sha256Local } = original
        if (!verificarResumenesDrive(original, meta)) {
          rechazadosDrive.push({ archivoId: cand.archivoId, driveFileId: cand.driveFileId, motivo: 'resumen_distinto' })
          continue
        }
        if (dryRun) {
          reverificables.push({ archivoId: cand.archivoId, driveFileId: meta.id, tamano: meta.size, md5: md5Local, sha256: sha256Local })
        } else {
          await convex((token) =>
            fetchMutation(
              api.archivos.index.registrarVerificacionDrive,
              {
                servidor: servidor(),
                archivoId: cand.archivoId,
                driveFileId: meta.id,
                tamanoVerificado: meta.size!,
                md5: md5Local,
                sha256: sha256Local,
              },
              { token },
            ),
          )
          reverificados.push(cand.archivoId)
        }
      } catch (error) {
        console.error('[archivos] falló la reverificación de la copia', error)
        rechazadosDrive.push({
          archivoId: cand.archivoId,
          driveFileId: cand.driveFileId,
          motivo: 'error_drive',
          ...(error instanceof ArchivoError ? { detalle: error.message } : {}),
        })
      }
    }

    return {
      fase: 3 as const,
      modo: 'reverificacion' as const,
      dryRun,
      antiguedadMinimaDias: lote.antiguedadMinimaDias,
      revisados: lote.revisados,
      reverificables: dryRun ? reverificables : [],
      reverificados,
      rechazadosDrive,
      fueraDeAlcance: lote.fueraDeAlcance,
      cursor: lote.cursor,
      terminado: lote.terminado,
    }
  }

  type Comprobante = FunctionArgs<typeof api.archivos.index.depurarStorageMigrado>['verificados'][number]
  type Miembro = (typeof lote.candidatos)[number]['archivosRequeridos'][number]
  type Rechazo = { archivoId: Id<'archivos'>; driveFileId: string; motivo: MotivoRechazoDrive }
  type Resultado = FunctionReturnType<typeof api.archivos.index.depurarStorageMigrado>

  async function verificarCopia(archivo: Miembro): Promise<{ comprobante: Comprobante } | { rechazo: Rechazo }> {
    const rechazo = (motivo: MotivoRechazoDrive) => ({
      rechazo: { archivoId: archivo.archivoId, driveFileId: archivo.driveFileId, motivo },
    })
    try {
      const meta = await getGoogleDriveFileMetadata(archivo.driveFileId)
      if (!meta) return rechazo('no_existe')
      if (meta.trashed === true) return rechazo('en_papelera')
      // Sin `trashed` no se puede afirmar que la copia siga fuera de la papelera.
      if (meta.trashed !== false) return rechazo('papelera_desconocida')
      if (meta.id !== archivo.driveFileId || meta.appProperties.calaireArchivoId !== archivo.archivoId) return rechazo('sin_vinculo')
      if (meta.size === null || meta.size !== archivo.tamano) return rechazo('tamano_distinto')
      if (!verificarResumenesDrive(archivo, meta)) return rechazo('resumen_distinto')
      return {
        comprobante: {
          archivoId: archivo.archivoId,
          driveFileId: meta.id,
          tamanoVerificado: meta.size,
          md5Verificado: meta.md5Checksum,
          sha256Verificado: meta.sha256Checksum,
          appPropertyArchivoId: meta.appProperties.calaireArchivoId,
        },
      }
    } catch (error) {
      console.error('[archivos] falló la verificación de la copia', error)
      return rechazo('error_drive')
    }
  }

  const omitidosDrive: Record<MotivoRechazoDrive, number> = {
    en_papelera: 0,
    papelera_desconocida: 0,
    no_existe: 0,
    resumen_distinto: 0,
    tamano_distinto: 0,
    sin_vinculo: 0,
    error_drive: 0,
    referencia_discordante: 0,
    sha256_sin_verificar: 0,
  }
  const grupos = new Map(lote.candidatos.map((c) => [c.storageId, c]))
  // Igual que en Convex: máximo 20 comprobantes por mutación, sin partir un binario entre lotes.
  const limiteComprobantes = 20
  const lotes: Array<typeof lote.candidatos> = []
  let gruposDelLote: typeof lote.candidatos = []
  let miembros = new Set<Id<'archivos'>>()
  for (const grupo of grupos.values()) {
    const nuevos = grupo.archivosRequeridos.filter((a) => !miembros.has(a.archivoId)).length
    if (miembros.size + nuevos > limiteComprobantes) {
      lotes.push(gruposDelLote)
      gruposDelLote = []
      miembros = new Set()
    }
    gruposDelLote.push(grupo)
    for (const archivo of grupo.archivosRequeridos) miembros.add(archivo.archivoId)
  }
  if (gruposDelLote.length) lotes.push(gruposDelLote)

  const rechazadosDrive = new Map<Id<'archivos'>, Rechazo>()
  const gruposRechazados: Array<{ storageId: Id<'_storage'>; archivoIds: Array<Id<'archivos'>>; motivos: Rechazo[] }> = []
  const elegibles: Array<Pick<Miembro, 'archivoId' | 'driveFileId' | 'nombre' | 'entidadTipo' | 'tamano' | 'copiadoADriveAt'> & { storageId: Id<'_storage'> }> = []
  const resultado: Resultado = {
    borrados: [],
    sinBinarioIds: [],
    rechazadosRevalidacion: [],
    omitidos: { ...lote.omitidos, sinBinarioStorage: 0 },
    bytesRecuperables: 0,
    porEntidad: {},
  }
  async function aplicarLote(storageIds: Array<Id<'_storage'>>, comprobantes: Map<Id<'archivos'>, Comprobante>) {
    const real = await convex((token) =>
      fetchMutation(
        api.archivos.index.depurarStorageMigrado,
        { servidor: servidor(), antiguedadMinimaDias, verificados: [...comprobantes.values()], storageIds },
        { token },
      ),
    )
    resultado.borrados.push(...real.borrados)
    resultado.sinBinarioIds.push(...real.sinBinarioIds)
    resultado.rechazadosRevalidacion.push(...real.rechazadosRevalidacion)
    resultado.bytesRecuperables += real.bytesRecuperables
    for (const clave of Object.keys(resultado.omitidos) as Array<keyof Resultado['omitidos']>) {
      resultado.omitidos[clave] += real.omitidos[clave]
    }
    for (const [entidad, realBucket] of Object.entries(real.porEntidad)) {
      const bucket = resultado.porEntidad[entidad] ?? { elegibles: 0, borrados: 0, bytes: 0 }
      bucket.elegibles += realBucket.elegibles
      bucket.borrados += realBucket.borrados
      bucket.bytes += realBucket.bytes
      resultado.porEntidad[entidad] = bucket
    }
  }

  for (const gruposDelLote of lotes) {
    const miembros = new Map(gruposDelLote.flatMap((grupo) => grupo.archivosRequeridos.map((a) => [a.archivoId, a])))
    // Verifica el lote en paralelo para acortar la ventana entre files.get y la mutación.
    const comprobaciones = new Map(await Promise.all([...miembros.values()].map(async (a) =>
      [a.archivoId, await verificarCopia(a)] as const,
    )))
    const comprobantes = new Map<Id<'archivos'>, Comprobante>()
    const storageIds: Array<Id<'_storage'>> = []

    for (const grupo of gruposDelLote) {
      const { storageId, tamanoStorage, sha256Storage, archivosRequeridos, archivosPendientes } = grupo
      const verificados: Comprobante[] = []
      const motivos: Rechazo[] = []
      for (const { archivoId, driveFileId, sha256 } of archivosRequeridos) {
        let verificacion = comprobaciones.get(archivoId)!
        if (sha256Storage && 'comprobante' in verificacion) {
          const motivo = motivoCopiaDiscordante(sha256Storage, [sha256, verificacion.comprobante.sha256Verificado])
          if (motivo) verificacion = { rechazo: { archivoId, driveFileId, motivo } }
        }
        if ('rechazo' in verificacion) {
          const { rechazo } = verificacion
          motivos.push(rechazo)
          if (!rechazadosDrive.has(archivoId)) omitidosDrive[rechazo.motivo] += 1
          rechazadosDrive.set(archivoId, rechazo)
        } else {
          verificados.push(verificacion.comprobante)
        }
      }
      if (motivos.length) {
        gruposRechazados.push({ storageId, archivoIds: archivosRequeridos.map((a) => a.archivoId), motivos })
        continue
      }

      if (!dryRun) {
        for (const comprobante of verificados) comprobantes.set(comprobante.archivoId, comprobante)
        storageIds.push(storageId)
        continue
      }
      if (tamanoStorage === null) {
        resultado.sinBinarioIds.push(...archivosPendientes)
        continue
      }
      resultado.bytesRecuperables += tamanoStorage
      const pendientes = new Set(archivosPendientes)
      for (const [i, archivo] of archivosRequeridos.filter((a) => pendientes.has(a.archivoId)).entries()) {
        const { archivoId, driveFileId, nombre, entidadTipo, tamano, copiadoADriveAt } = archivo
        elegibles.push({ archivoId, storageId, driveFileId, nombre, entidadTipo, tamano, copiadoADriveAt })
        const claveEntidad = entidadTipo ?? 'sin_entidad'
        const bucket = resultado.porEntidad[claveEntidad] ?? { elegibles: 0, borrados: 0, bytes: 0 }
        bucket.elegibles += 1
        if (i === 0) bucket.bytes += tamanoStorage
        resultado.porEntidad[claveEntidad] = bucket
      }
    }

    if (storageIds.length) await aplicarLote(storageIds, comprobantes)
  }

  resultado.omitidos.sinBinarioStorage = resultado.sinBinarioIds.length
  const totalOmitidos = Object.values(resultado.omitidos).reduce((total, valor) => total + valor, 0) +
    gruposRechazados.reduce((total, grupo) => total + grupo.archivoIds.length, 0)
  return {
    fase: 3 as const,
    dryRun,
    antiguedadMinimaDias: lote.antiguedadMinimaDias,
    revisados: lote.revisados,
    elegibles,
    borrados: resultado.borrados,
    sinBinarioIds: resultado.sinBinarioIds,
    rechazadosDrive: [...rechazadosDrive.values()],
    gruposRechazados,
    rechazadosRevalidacion: resultado.rechazadosRevalidacion,
    bloqueadosDominio: lote.bloqueadosDominio,
    omitidos: resultado.omitidos,
    omitidosDrive,
    fueraDeAlcance: lote.fueraDeAlcance,
    resumen: {
      elegibles: dryRun ? elegibles.length : resultado.borrados.length,
      borrados: resultado.borrados.length,
      bytesRecuperables: resultado.bytesRecuperables,
      omitidos: totalOmitidos,
      rechazadosDrive: rechazadosDrive.size,
      porEntidad: resultado.porEntidad,
    },
    cursor: lote.terminado ? 'inactivos:retirado:' : lote.cursor,
    terminado: false,
  }
}

/** Motivos que impiden fijar el vínculo incluso con aprobación explícita (condiciones duras). */
export type MotivoVinculo =
  | 'sin_drive_file_id'
  | 'no_existe'
  | 'en_papelera'
  | 'papelera_desconocida'
  | 'vinculo_ajeno'
  | 'tamano_distinto'
  | 'resumen_distinto'
  | 'binario_compartido'
  | 'otro_binario_vinculado'
  | 'no_elegible'
  | 'sin_resumen_drive'
  | 'aprobacion_drive_file_id_distinto'
  | 'aprobacion_resumen_distinto'
  | 'en_curso_otra_ejecucion'
  | 'verificacion_posterior_fallida'
  | 'vinculo_en_conflicto'
  | 'lote_detenido'
  | 'error_drive'

/** Motivos que impiden fijarlo automáticamente: requieren revisión y aprobación explícita. */
export type MotivoRevisionVinculo =
  | 'carpeta_distinta'
  | 'nombre_distinto'
  | 'sin_fecha_drive'
  | 'fecha_fuera_de_ventana'
  | 'resumen_distinto'
  | 'resumen_no_comparable'
  | 'sin_evidencia_de_contenido'

/**
 * Aprobación explícita de un caso de `revisionManual`, ligada al binario revisado: se copia del
 * informe en seco (`revisionManual[].aprobacion`). `sha256` es obligatorio si Drive lo devuelve.
 */
export type AprobacionVinculo = {
  archivoId: Id<'archivos'>
  driveFileId: string
  md5: string
  sha256?: string | null
}

/** Margen alrededor de `subidoAt`/`confirmadoAt` en el que debe caer el `createdTime` de Drive. */
export const VENTANA_VINCULO_MS = 10 * 60 * 1000

/** `true`/`false` si algún resumen es comparable; `null` si ninguno lo es. */
function comparaResumenes(
  esperado: { md5: string | null; sha256: string | null },
  driveMeta: { md5Checksum: string | null; sha256Checksum: string | null },
): boolean | null {
  const pares: Array<[string | null, string | null]> = [[esperado.md5, driveMeta.md5Checksum], [esperado.sha256, driveMeta.sha256Checksum]]
  const comparables = pares.filter((par): par is [string, string] => Boolean(par[0] && par[1]))
  if (!comparables.length) return null
  return comparables.every(([a, b]) => a.toLowerCase() === b.toLowerCase())
}

/**
 * Reconciliación de vínculos: los binarios subidos antes de la Ola F4 no llevan
 * `appProperties.calaireArchivoId` y la descarga los rechaza. Nunca reemplaza un vínculo existente.
 * En seco por defecto.
 *
 * Condiciones duras (siempre): existe, `trashed === false` (un `trashed` ausente es desconocido y
 * se rechaza), sin `calaireArchivoId`, mismo tamaño, ningún otro registro (en cualquier estado) con
 * ese `driveFileId` y ningún otro binario de Drive ya ligado al registro. En la aprobación
 * explícita, además, un resumen guardado que Drive contradice (`resumen_distinto`) se rechaza.
 *
 * Fijación AUTOMÁTICA (B4, N2) solo con evidencia de contenido: el registro guarda `md5` o `sha256`
 * y coincide con el de Drive, además de carpeta padre = `driveFolderId`, nombre = `nombre` y
 * `createdTime` entre `subidoAt - 10 min` y `confirmadoAt + 10 min`. Sin resumen guardado
 * (lo normal en lo subido con F1–F3) va a `revisionManual` con `sin_evidencia_de_contenido`: dos
 * archivos distintos pueden coincidir en nombre, carpeta, tamaño y fecha.
 *
 * `revisionManual` lleva los datos de Drive para decidir (nombre, tamaño, `createdTime`, carpetas,
 * resúmenes) y qué condiciones fallaron. La aprobación (`aprobados`) es una lista de tuplas
 * `{ archivoId, driveFileId, md5, sha256? }` tomadas de ese informe; en real se exige que el
 * `driveFileId` del registro y el resumen ACTUAL de Drive sean los aprobados, además de las
 * condiciones duras.
 *
 * Concurrencia: esta fase exige ejecutarse con la aplicación SIN tráfico de subidas y sin otra
 * ejecución concurrente de la propia fase. Cada archivo se reclama en Convex (`reclamarVinculoDrive`,
 * caduca por TTL) antes de releerlo y escribir. Drive no ofrece aquí una escritura condicional, así
 * que entre la relectura y el `PATCH` otra escritura podría fijar un vínculo y ser pisada. La
 * verificación posterior lo detecta comparando el valor y la `version` de Drive (debe ser la leída
 * + 1, la de nuestra única escritura): si no cuadra, informa `vinculo_en_conflicto` con ambos
 * valores y DETIENE el lote (en real se procesa de uno en uno). El cursor devuelto repite la misma
 * página tras la reconciliación manual.
 */
export async function reconciliarVinculosDrive(
  opciones: { dryRun?: boolean; limite?: number; cursor?: string | null; aprobados?: AprobacionVinculo[] } = {},
) {
  const { dryRun = true, limite = 20, cursor = null, aprobados } = opciones
  const modo = aprobados ? ('aprobados' as const) : ('automatico' as const)
  const aprobacionPorId = new Map<Id<'archivos'>, AprobacionVinculo>()
  for (const aprobacion of aprobados ?? []) {
    const previa = aprobacionPorId.get(aprobacion.archivoId)
    if (previa && JSON.stringify(previa) !== JSON.stringify(aprobacion)) {
      throw new ArchivoError(400, 'Un mismo archivoId aparece aprobado con datos distintos.')
    }
    aprobacionPorId.set(aprobacion.archivoId, aprobacion)
  }
  const lote = await convex((token) =>
    fetchQuery(
      api.archivos.index.vinculosDrivePorReconciliar,
      aprobados ? { servidor: servidor(), archivoIds: [...aprobacionPorId.keys()] } : { servidor: servidor(), limite, cursor },
      { token },
    ),
  )
  type Item = (typeof lote.archivos)[number]
  type Meta = NonNullable<Awaited<ReturnType<typeof getGoogleDriveFileMetadata>>>

  /** La tupla aprobada debe describir el binario que hay AHORA en Drive para ese registro. */
  function motivoAprobacion(archivo: Item, meta: Meta): MotivoVinculo | null {
    const aprobada = aprobacionPorId.get(archivo.archivoId)
    if (!aprobada) return 'no_elegible'
    if (archivo.driveFileId !== aprobada.driveFileId || meta.id !== aprobada.driveFileId) return 'aprobacion_drive_file_id_distinto'
    const md5 = meta.md5Checksum?.toLowerCase() ?? null
    if (!md5) return 'sin_resumen_drive'
    if (md5 !== aprobada.md5.toLowerCase()) return 'aprobacion_resumen_distinto'
    if ((meta.sha256Checksum?.toLowerCase() ?? null) !== (aprobada.sha256?.toLowerCase() ?? null)) return 'aprobacion_resumen_distinto'
    return null
  }

  function motivoDuro(archivo: Item, meta: Meta | null): MotivoVinculo | 'correcto' | null {
    if (!meta || meta.id !== archivo.driveFileId) return 'no_existe'
    if (meta.trashed === true) return 'en_papelera'
    if (meta.trashed !== false) return 'papelera_desconocida'
    const vinculo = meta.appProperties.calaireArchivoId
    if (vinculo !== undefined) return vinculo === archivo.archivoId ? 'correcto' : 'vinculo_ajeno'
    if (meta.size !== archivo.tamano) return 'tamano_distinto'
    if (archivo.compartido) return 'binario_compartido'
    if (modo !== 'aprobados') return null
    if (comparaResumenes(archivo, meta) === false) return 'resumen_distinto'
    return motivoAprobacion(archivo, meta)
  }

  function motivosRevision(archivo: Item, meta: Meta): MotivoRevisionVinculo[] {
    const motivos: MotivoRevisionVinculo[] = []
    if (!archivo.driveFolderId || !meta.parents.includes(archivo.driveFolderId)) motivos.push('carpeta_distinta')
    if (meta.name !== archivo.nombre) motivos.push('nombre_distinto')
    const creado = meta.createdTime ? Date.parse(meta.createdTime) : Number.NaN
    if (!Number.isFinite(creado)) motivos.push('sin_fecha_drive')
    else {
      const desde = archivo.subidoAt - VENTANA_VINCULO_MS
      const hasta = (archivo.confirmadoAt ?? archivo.subidoAt) + VENTANA_VINCULO_MS
      if (creado < desde || creado > hasta) motivos.push('fecha_fuera_de_ventana')
    }
    // N2: sin un resumen guardado no hay evidencia de que los bytes sean los del registro.
    if (!archivo.md5 && !archivo.sha256) motivos.push('sin_evidencia_de_contenido')
    else {
      const resumen = comparaResumenes(archivo, meta)
      if (resumen === false) motivos.push('resumen_distinto')
      if (resumen === null) motivos.push('resumen_no_comparable')
    }
    return motivos
  }

  type DatosDrive = { nombre: string | null; tamano: number | null; createdTime: string | null; carpetas: string[]; md5: string | null; sha256: string | null }
  const datosDrive = (meta: Meta): DatosDrive => ({
    nombre: meta.name, tamano: meta.size, createdTime: meta.createdTime, carpetas: meta.parents, md5: meta.md5Checksum, sha256: meta.sha256Checksum,
  })
  /** Tupla para `aprobados`, solo si Drive devuelve MD5 (sin él no se puede ligar al binario). */
  const tuplaAprobacion = (archivoId: Id<'archivos'>, meta: Meta): AprobacionVinculo | null =>
    meta.md5Checksum ? { archivoId, driveFileId: meta.id, md5: meta.md5Checksum, ...(meta.sha256Checksum ? { sha256: meta.sha256Checksum } : {}) } : null

  let correctos = 0
  const porVincular: Array<{ archivoId: Id<'archivos'>; driveFileId: string; nombre: string; drive: DatosDrive }> = []
  const vinculados: Array<Id<'archivos'>> = []
  const revisionManual: Array<{
    archivoId: Id<'archivos'>
    driveFileId: string
    nombre: string
    motivo: MotivoRevisionVinculo
    motivos: MotivoRevisionVinculo[]
    registro: { nombre: string; tamano: number; driveFolderId: string | null; subidoAt: number; confirmadoAt: number | null; md5: string | null; sha256: string | null }
    drive: DatosDrive
    aprobacion: AprobacionVinculo | null
  }> = []
  const rechazados: Array<{ archivoId: Id<'archivos'>; driveFileId: string | null; nombre: string; motivo: MotivoVinculo }> = []
  for (const archivoId of lote.noElegibles ?? []) rechazados.push({ archivoId, driveFileId: null, nombre: '', motivo: 'no_elegible' })
  /** N2: escritura que la verificación posterior no puede atribuir solo a esta ejecución. */
  let conflicto: {
    archivoId: Id<'archivos'>
    driveFileId: string
    esperado: Id<'archivos'>
    encontrado: string | null
    versionAntes: number | null
    versionDespues: number | null
  } | null = null

  /** Aplica las comprobaciones a unos metadatos; devuelve `true` si el binario sigue siendo vinculable. */
  function evaluar(archivo: Item, driveFileId: string, meta: Meta | null) {
    const { archivoId, nombre } = archivo
    const duro = motivoDuro(archivo, meta)
    if (duro === 'correcto') {
      correctos += 1
      return false
    }
    if (duro) {
      rechazados.push({ archivoId, driveFileId, nombre, motivo: duro })
      return false
    }
    const revision = modo === 'automatico' ? motivosRevision(archivo, meta!) : []
    if (revision.length) {
      revisionManual.push({
        archivoId,
        driveFileId,
        nombre,
        motivo: revision[0]!,
        motivos: revision,
        registro: {
          nombre: archivo.nombre, tamano: archivo.tamano, driveFolderId: archivo.driveFolderId ?? null, subidoAt: archivo.subidoAt,
          confirmadoAt: archivo.confirmadoAt ?? null, md5: archivo.md5, sha256: archivo.sha256,
        },
        drive: datosDrive(meta!),
        aprobacion: tuplaAprobacion(archivoId, meta!),
      })
      return false
    }
    return true
  }

  const ejecucionId = randomUUID()

  async function escribir(archivo: Item, driveFileId: string) {
    const { archivoId, nombre } = archivo
    // Relectura inmediatamente antes de escribir: si otra escritura fijó un vínculo, no se pisa.
    const previo = await getGoogleDriveFileMetadata(driveFileId)
    if (!evaluar(archivo, driveFileId, previo)) return
    await setGoogleDriveCalaireId(driveFileId, archivoId)
    const despues = await getGoogleDriveFileMetadata(driveFileId)
    const encontrado = despues ? (despues.appProperties.calaireArchivoId ?? null) : null
    const versionAntes = previo!.version
    const versionDespues = despues?.version ?? null
    // Solo nuestra escritura entre ambas lecturas: mismo valor y versión exactamente +1.
    if (encontrado !== archivoId || versionAntes === null || versionDespues !== versionAntes + 1) {
      conflicto = { archivoId, driveFileId, esperado: archivoId, encontrado, versionAntes, versionDespues }
      rechazados.push({ archivoId, driveFileId, nombre, motivo: 'vinculo_en_conflicto' })
      return
    }
    if (despues!.trashed !== false) {
      rechazados.push({ archivoId, driveFileId, nombre, motivo: 'verificacion_posterior_fallida' })
      return
    }
    vinculados.push(archivoId)
  }

  async function procesar(archivo: Item) {
    const { archivoId, driveFileId, nombre } = archivo
    if (conflicto) {
      rechazados.push({ archivoId, driveFileId, nombre, motivo: 'lote_detenido' })
      return
    }
    try {
      if (!driveFileId) {
        rechazados.push({ archivoId, driveFileId, nombre, motivo: 'sin_drive_file_id' })
        return
      }
      const meta = await getGoogleDriveFileMetadata(driveFileId)
      if (!evaluar(archivo, driveFileId, meta)) return
      // Otro binario ya ligado a este registro haría ambigua la descarga.
      if ((await listGoogleDriveFileIdsByCalaireId(archivoId)).some((id) => id !== driveFileId)) {
        rechazados.push({ archivoId, driveFileId, nombre, motivo: 'otro_binario_vinculado' })
        return
      }
      if (dryRun) {
        porVincular.push({ archivoId, driveFileId, nombre, drive: datosDrive(meta!) })
        return
      }
      // Exclusión entre ejecuciones concurrentes de esta fase.
      const reclamo = await convex((token) =>
        fetchMutation(api.archivos.index.reclamarVinculoDrive, { servidor: servidor(), archivoId, ejecucionId }, { token }),
      )
      if (!reclamo.reclamado) {
        rechazados.push({ archivoId, driveFileId, nombre, motivo: reclamo.motivo === 'en_curso' ? 'en_curso_otra_ejecucion' : 'no_elegible' })
        return
      }
      try {
        await escribir(archivo, driveFileId)
      } finally {
        await convex((token) =>
          fetchMutation(api.archivos.index.liberarReclamoVinculo, { servidor: servidor(), archivoId, ejecucionId }, { token }),
        ).catch(() => false) // Si no se libera, caduca por TTL.
      }
    } catch (error) {
      console.error('[archivos] falló la reconciliación del vínculo', error)
      rechazados.push({ archivoId, driveFileId, nombre, motivo: 'error_drive' })
    }
  }
  // En real, de uno en uno: un conflicto detiene el lote antes de la siguiente escritura.
  const paralelo = dryRun ? 5 : 1
  for (let i = 0; i < lote.archivos.length; i += paralelo) await Promise.all(lote.archivos.slice(i, i + paralelo).map(procesar))

  const detenido = conflicto !== null
  return {
    fase: 'vinculos' as const,
    modo,
    dryRun,
    revisados: lote.archivos.length,
    correctos,
    porVincular,
    vinculados,
    revisionManual,
    rechazados,
    conflicto,
    detenidoPorConflicto: detenido,
    // Detenido: se repite la misma página tras la reconciliación manual (lo ya fijado cuenta como correcto).
    cursor: detenido ? (modo === 'aprobados' ? null : cursor) : lote.cursor,
    terminado: detenido ? false : lote.terminado,
  }
}

/**
 * Inventario de binarios de `_storage` sin referencia. SOLO LECTURA. La lista es materia de
 * revisión humana: ver la cabecera de `convex/archivos/migracion.ts`.
 */
export async function inventariarStorage(opciones: { limite?: number; cursor?: string | null } = {}) {
  const resultado = await convex((token) =>
    fetchQuery(api.archivos.index.inventarioStorage, { servidor: servidor(), ...opciones }, { token }),
  )
  return { fase: 'inventario' as const, ...resultado }
}

/**
 * Borra los binarios sin referencia que el operador aprobó por identificador. En seco por defecto;
 * Convex revalida cada uno antes de borrarlo y devuelve el resultado por id.
 */
export async function borrarStorageSinReferencia(opciones: {
  storageIds: string[]
  dryRun?: boolean
  confirmacion?: string
  antiguedadMinimaDias?: number
}) {
  const { storageIds, ...resto } = opciones
  const resultado = await convex((token) =>
    fetchMutation(
      api.archivos.index.borrarStorageSinReferencia,
      { servidor: servidor(), storageIds: storageIds as Array<Id<'_storage'>>, ...resto },
      { token },
    ),
  )
  return { fase: 'borrar_sin_referencia' as const, ...resultado }
}
