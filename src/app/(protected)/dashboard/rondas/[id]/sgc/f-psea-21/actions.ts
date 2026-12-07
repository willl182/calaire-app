'use server'

import { LIMITE_BYTES_EXPEDIENTE_ZIP, mensajeErrorArchivo } from '@/lib/archivos'

import { resolverDescargaSgc } from '@/server/sgc/descargas'
import { unstable_rethrow } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { canEditSgcMaestro, isAdmin, requireAuth } from '@/server/auth'
import {
  actualizarInstrumentoRonda,
  crearInstrumentoRonda,
  devolverRelacionInstrumentos,
  eliminarInstrumentoRonda,
  enviarRelacionInstrumentosAValidacion,
  getPanelSgc,
  getRelacionInstrumentosRonda,
  registrarExportacionesInstrumentos,
  registrarFotoInstrumentoRonda,
  retirarFotoInstrumentoRonda,
  validarRelacionInstrumentos,
} from '@/server/sgc'
import { crearInstrumentosPdf, crearInstrumentosXlsx } from '@/server/sgc/exports'
import { rutaDeRonda } from '@/server/archivos-rutas'
import { retirarArchivoHuerfano, retirarArchivosHuerfanos } from '@/server/archivos-compensacion'
import { iniciarSubidaSegura, leerContenidoDeUrl, retirar, subirArchivoServidor } from '@/server/files'

const path = (rondaId: string) => `/dashboard/rondas/${rondaId}/sgc/f-psea-21`

async function requireEditor() {
  const auth = await requireAuth()
  if (!canEditSgcMaestro(auth)) throw new Error('Rol sin permiso para editar F-PSEA-21.')
}

async function requireCoordinator() {
  const auth = await requireAuth()
  if (!isAdmin(auth)) throw new Error('Solo coordinacion puede validar F-PSEA-21.')
}

function campos(formData: FormData) {
  const tipo = String(formData.get('tipo') ?? '') as 'analizador' | 'aire_cero' | 'calibrador_dinamico' | 'cilindro' | 'otro'
  if (!['analizador', 'aire_cero', 'calibrador_dinamico', 'cilindro', 'otro'].includes(tipo)) throw new Error('Tipo de instrumento invalido.')
  return {
    tipo,
    codigoInterno: String(formData.get('codigo_interno') ?? ''),
    marca: String(formData.get('marca') ?? ''),
    modelo: String(formData.get('modelo') ?? ''),
    serialIdentificacion: String(formData.get('serial_identificacion') ?? ''),
    observaciones: String(formData.get('observaciones') ?? ''),
  }
}

export async function guardarInstrumentoAction(rondaId: string, formData: FormData) {
  await requireEditor()
  const itemId = String(formData.get('item_id') ?? '')
  const relacionId = String(formData.get('relacion_id') ?? '')
  if (itemId) await actualizarInstrumentoRonda(itemId, campos(formData))
  else await crearInstrumentoRonda(relacionId, campos(formData))
  revalidatePath(path(rondaId))
}

export async function eliminarInstrumentoAction(rondaId: string, itemId: string) {
  try {
    await requireEditor()
    await eliminarInstrumentoRonda(itemId)
    revalidatePath(path(rondaId))
    return { ok: true as const }
  } catch (error) {
    unstable_rethrow(error)
    return { ok: false as const, error: mensajeErrorArchivo(error, 'No fue posible eliminar el instrumento.') }
  }
}

/** F2: prepara la subida por trozos de una foto de instrumento (JPEG o PNG, máx. 10 MB). */
export async function iniciarSubidaF21Action(rondaId: string, meta: { nombre: string; mimeType: string; tamano: number }) {
  try {
    await requireEditor()
    return await iniciarSubidaSegura({
      ...meta,
      tiposPermitidos: ['image/jpeg', 'image/png'],
      tamanoMaximo: 10 * 1024 * 1024,
      destino: { visibilidad: 'interna', rondaId, ruta: await rutaDeRonda(rondaId, 'SGC', 'F-PSEA-21', 'Fotos') },
    })
  } catch (error) {
    unstable_rethrow(error)
    return { ok: false as const, error: mensajeErrorArchivo(error, 'No fue posible preparar la subida de la foto.') }
  }
}

export async function registrarFotoF21Action(rondaId: string, args: { itemId: string; tipoFoto: 'general' | 'placa_serial'; archivoId: string; fileName: string; contentType: string; size: number }) {
  try {
    await requireEditor()
    await registrarFotoInstrumentoRonda(args)
  } catch (error) {
    unstable_rethrow(error)
    await retirarArchivoHuerfano(args.archivoId, 'f-psea-21/foto')
    return { ok: false as const, error: mensajeErrorArchivo(error, 'No fue posible registrar la foto.') }
  }
  revalidatePath(path(rondaId))
  return { ok: true as const }
}

export async function retirarFotoF21Action(rondaId: string, itemId: string, tipoFoto: 'general' | 'placa_serial') {
  try {
    await requireEditor()
    const archivoRetirado = await retirarFotoInstrumentoRonda(itemId, tipoFoto)
    // El retiro lógico + `papeleraPendiente` ya ocurrió en la mutación; aquí intentamos
    // mandar a la papelera de Drive de inmediato (si falla, el cron reintenta).
    if (archivoRetirado) await retirar(archivoRetirado).catch((error) => console.error('[F-PSEA-21] no se retiró la foto', error))
    revalidatePath(path(rondaId))
    return { ok: true as const }
  } catch (error) {
    unstable_rethrow(error)
    return { ok: false as const, error: mensajeErrorArchivo(error, 'No fue posible retirar la foto.') }
  }
}

export async function enviarValidacionF21Action(rondaId: string, relacionId: string, tecnicoNombre: string) {
  await requireEditor()
  await enviarRelacionInstrumentosAValidacion(relacionId, tecnicoNombre)
  revalidatePath(path(rondaId))
}

export async function validarF21Action(rondaId: string, relacionId: string, coordinadorNombre: string) {
  await requireCoordinator()
  await validarRelacionInstrumentos(relacionId, coordinadorNombre)
  revalidatePath(path(rondaId))
}

export async function devolverF21Action(rondaId: string, relacionId: string, observacion: string) {
  await requireCoordinator()
  await devolverRelacionInstrumentos(relacionId, observacion)
  revalidatePath(path(rondaId))
}

async function descargarFoto(url: string | null | undefined, contentType: string | null | undefined) {
  if (!url || !['image/jpeg', 'image/png'].includes(contentType ?? '')) {
    throw new Error('Cada instrumento debe tener fotos JPEG o PNG disponibles para exportar.')
  }
  const bytes = await (async () => {
    const fotoHeredada = url.match(/^\/api\/sgc\/archivos\/foto\/([^/]+)\/(general|placa_serial)$/)
    if (!fotoHeredada) return leerContenidoDeUrl(url)
    const foto = await resolverDescargaSgc('foto', fotoHeredada[1], fotoHeredada[2])
    const origen = foto?.archivoId ? `/api/archivos/${foto.archivoId}` : foto?.storageUrl
    if (!origen || foto?.mimeType !== contentType) throw new Error('La foto cambió durante la exportación.')
    return leerContenidoDeUrl(origen)
  })().catch((error) => {
    unstable_rethrow(error)
    throw new Error('No fue posible descargar una foto de instrumento.')
  })
  return {
    bytes,
    contentType: contentType as 'image/jpeg' | 'image/png',
  }
}

export async function generarExportacionesF21Action(rondaId: string) {
  const subidos: string[] = []
  try {
    await requireEditor()
    const [relacion, panel] = await Promise.all([getRelacionInstrumentosRonda(rondaId), getPanelSgc(rondaId)])
    if (!relacion || !panel) throw new Error('Relación o ronda no disponible.')
    if (relacion.estado !== 'validado') throw new Error('Valide la relacion antes de exportar.')
    let bytesFotos = 0
    const items = []
    for (const item of relacion.items) {
      const fotoGeneral = await descargarFoto(item.fotoGeneralUrl, item.fotoGeneralContentType)
      bytesFotos += fotoGeneral.bytes.byteLength
      if (bytesFotos > LIMITE_BYTES_EXPEDIENTE_ZIP) {
        return { ok: false as const, error: 'Las fotos superan el límite total de 50 MB para exportar F-PSEA-21.' }
      }
      const fotoPlaca = await descargarFoto(item.fotoPlacaUrl, item.fotoPlacaContentType)
      bytesFotos += fotoPlaca.bytes.byteLength
      if (bytesFotos > LIMITE_BYTES_EXPEDIENTE_ZIP) {
        return { ok: false as const, error: 'Las fotos superan el límite total de 50 MB para exportar F-PSEA-21.' }
      }
      items.push({ ...item, fotoGeneral, fotoPlaca })
    }
    const data = {
      rondaCodigo: panel.ronda.codigo,
      rondaNombre: panel.ronda.nombre,
      revision: relacion.revision,
      tecnicoNombre: relacion.tecnicoNombre,
      coordinadorNombre: relacion.coordinadorNombre,
      items,
    }
    const outputs = {
      pdf: { bytes: await crearInstrumentosPdf(data), contentType: 'application/pdf', fileName: `F-PSEA-21_${panel.ronda.codigo}_rev${relacion.revision}.pdf` },
      xlsx: { bytes: await crearInstrumentosXlsx(data.items), contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', fileName: `F-PSEA-21_${panel.ronda.codigo}_rev${relacion.revision}.xlsx` },
    }
    const almacenados = {} as Record<keyof typeof outputs, { archivoId: string; fileName: string; contentType: string; size: number }>
    const ruta = await rutaDeRonda(rondaId, 'SGC', 'F-PSEA-21')
    for (const tipo of ['pdf', 'xlsx'] as const) {
      const output = outputs[tipo]
      const { archivoId } = await subirArchivoServidor({
        nombre: output.fileName,
        mimeType: output.contentType,
        contenido: output.bytes,
        destino: { visibilidad: 'interna', rondaId, ruta },
      })
      subidos.push(archivoId)
      almacenados[tipo] = { archivoId, fileName: output.fileName, contentType: output.contentType, size: output.bytes.byteLength }
    }
    await registrarExportacionesInstrumentos({
      relacionId: relacion._id,
      revision: relacion.revision,
      pdf: almacenados.pdf,
      xlsx: almacenados.xlsx,
    })
    revalidatePath(path(rondaId))
    return { ok: true as const }
  } catch (error) {
    unstable_rethrow(error)
    await retirarArchivosHuerfanos(subidos, 'f-psea-21/exportaciones')
    return { ok: false as const, error: mensajeErrorArchivo(error, 'No fue posible generar las exportaciones de F-PSEA-21.') }
  }
}
