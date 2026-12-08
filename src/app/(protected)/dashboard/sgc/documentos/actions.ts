'use server'

import { revalidatePath } from 'next/cache'
import { redirect, unstable_rethrow } from 'next/navigation'
import { canEditSgcMaestro, requireAuth } from '@/server/auth'
import { requireHttpUrl } from '@/lib/safe-url'
import {
  crearRegistroSgc,
  registrarVersionOficial,
  upsertDocumentoMaestro,
  type DocumentoSgc,
  type DocumentoSgcVersion,
  type RegistroSgc,
} from '@/server/sgc'
import { rutaTransversal } from '@/server/archivos-rutas'
import { retirarArchivoHuerfano } from '@/server/archivos-compensacion'
import { iniciarSubidaSegura, infoArchivoSubido } from '@/server/files'
import { inferirMimeType, mensajeErrorArchivo, TIPOS_DOCUMENTO_SGC } from '@/lib/archivos'

function parseText(formData: FormData, key: string) {
  return String(formData.get(key) ?? '').trim()
}

function parseNullable(formData: FormData, key: string) {
  return parseText(formData, key) || null
}

async function requireSgcEditor() {
  const auth = await requireAuth()
  if (!canEditSgcMaestro(auth)) redirect('/denied?reason=role')
}

function parseFamilia(value: string, codigo = ''): NonNullable<DocumentoSgc['familia']> {
  if (value === 'DG' || value === 'P' || value === 'I' || value === 'F' || value === 'OTRO') return value
  // Formulario simplificado: sin familia explícita se deduce del prefijo del código (F-PSEA-19 → F).
  const prefijo = codigo.trim().toUpperCase().split(/[-_\s.]/)[0]
  if (prefijo === 'DG' || prefijo === 'P' || prefijo === 'I' || prefijo === 'F') return prefijo
  return 'OTRO'
}

function parseEstadoDocumento(value: string): DocumentoSgc['estado'] {
  if (value === 'borrador' || value === 'vigente' || value === 'obsoleto' || value === 'en_revision') return value
  return 'borrador'
}

function parseModo(value: string): NonNullable<DocumentoSgc['modoDiligenciamiento']> {
  if (value === 'no_diligenciable' || value === 'solo_archivo' || value === 'ui_nativo' || value === 'ui_nativo_exportable') return value
  return 'no_diligenciable'
}

function parseVisibilidad(value: string): NonNullable<DocumentoSgc['visibilidad']> {
  if (value === 'interna' || value === 'participantes' || value === 'publica') return value
  return 'interna'
}

function parseModoControl(value: string): NonNullable<DocumentoSgc['modoControl']> {
  if (value === 'app_oficial' || value === 'externo_referenciado' || value === 'mixto') return value
  return 'app_oficial'
}

function parseEstadoVersion(value: string): DocumentoSgcVersion['estado'] {
  if (value === 'vigente' || value === 'reemplazada' || value === 'retirada') return value
  return 'vigente'
}

function parseEntidadTipo(value: string): RegistroSgc['entidadTipo'] {
  if (value === 'ronda' || value === 'equipo' || value === 'proveedor' || value === 'auditoria' || value === 'caso' || value === 'transversal') return value
  return 'transversal'
}

function redirectDocument(documentoId: string, key: 'success' | 'error', message: string): never {
  redirect(`/dashboard/sgc/documentos/${documentoId}?${key}=${encodeURIComponent(message)}`)
}

export async function guardarDocumentoMaestroAction(formData: FormData) {
  await requireSgcEditor()
  const documentoId = parseNullable(formData, 'documento_id')
  let id: string
  try {
    id = String(await upsertDocumentoMaestro({
      documentoId,
      codigo: parseText(formData, 'codigo'),
      nombre: parseText(formData, 'nombre'),
      familia: parseFamilia(parseText(formData, 'familia'), parseText(formData, 'codigo')),
      ambito: parseText(formData, 'ambito') || 'PEA / ISO 17043',
      proceso: parseText(formData, 'proceso') || 'SGC',
      subproceso: parseNullable(formData, 'subproceso'),
      estado: parseEstadoDocumento(parseText(formData, 'estado')),
      modoDiligenciamiento: parseModo(parseText(formData, 'modo_diligenciamiento')),
      visibilidad: parseVisibilidad(parseText(formData, 'visibilidad')),
      modoControl: parseModoControl(parseText(formData, 'modo_control')),
      fuenteEditableUrl: requireHttpUrl(parseNullable(formData, 'fuente_editable_url'), 'La URL editable externa'),
      responsable: parseText(formData, 'responsable') || 'Coordinacion SGC',
      retencion: parseNullable(formData, 'retencion'),
      ubicacionFuente: parseNullable(formData, 'ubicacion_fuente'),
      notas: parseNullable(formData, 'notas'),
    }))
  } catch (error) {
    if (documentoId) redirectDocument(documentoId, 'error', error instanceof Error ? error.message : 'No fue posible guardar el documento.')
    redirect(`/dashboard/sgc/documentos?error=${encodeURIComponent(error instanceof Error ? error.message : 'No fue posible guardar el documento.')}`)
  }
  revalidatePath('/dashboard/sgc/documentos')
  redirectDocument(id, 'success', 'Documento maestro guardado.')
}

export async function registrarVersionOficialAction(formData: FormData) {
  await requireSgcEditor()
  const documentoId = parseText(formData, 'documento_id')
  const archivoId = parseText(formData, 'archivo_id')
  try {
    if (!documentoId) throw new Error('Selecciona un documento.')
    // F4 (punto 2): subido por trozos con `iniciarSubidaVersionOficialAction`; nombre, tipo y
    // tamaño salen del registro en Convex. F4 (#7): admite Markdown y texto plano.
    const uploaded = await infoArchivoSubido(archivoId)
    const file = { name: uploaded.nombre, size: uploaded.tamano }
    const mimeType = uploaded.mimeType
    await registrarVersionOficial({
      documentoId,
      version: Number(parseText(formData, 'version')) || null,
      estado: parseEstadoVersion(parseText(formData, 'estado')),
      archivoId: uploaded.archivoId,
      fileName: file.name,
      contentType: mimeType,
      size: file.size,
      hash: null,
      resumenCambios: parseText(formData, 'resumen_cambios') || 'Version oficial registrada.',
      elaboradoPor: parseNullable(formData, 'elaborado_por'),
      revisadoPor: parseNullable(formData, 'revisado_por'),
      aprobadoPor: parseNullable(formData, 'aprobado_por'),
      fechaRevision: parseNullable(formData, 'fecha_revision'),
      fechaAprobacion: parseNullable(formData, 'fecha_aprobacion'),
      fechaVigencia: parseNullable(formData, 'fecha_vigencia'),
    })
  } catch (error) {
    unstable_rethrow(error)
    await retirarArchivoHuerfano(archivoId, 'sgc/documentos')
    const mensaje = mensajeErrorArchivo(error, 'No fue posible registrar la versión oficial.')
    if (documentoId) redirectDocument(documentoId, 'error', mensaje)
    redirect(`/dashboard/sgc/documentos?error=${encodeURIComponent(mensaje)}`)
  }
  revalidatePath(`/dashboard/sgc/documentos/${documentoId}`)
  redirectDocument(documentoId, 'success', 'Version oficial registrada.')
}

/** F4 (punto 2 y #7): prepara la subida por trozos de una versión oficial (admite .md y .txt). */
export async function iniciarSubidaVersionOficialAction(meta: { nombre: string; mimeType: string; tamano: number }) {
  try {
    await requireSgcEditor()
    return await iniciarSubidaSegura({
      ...meta,
      mimeType: inferirMimeType(meta.nombre, meta.mimeType),
      tiposPermitidos: TIPOS_DOCUMENTO_SGC,
      tamanoMaximo: 10 * 1024 * 1024,
      destino: { visibilidad: 'interna', entidadTipo: 'documentoSgcVersiones', ruta: rutaTransversal('SGC', 'Documentos') },
    })
  } catch (error) {
    unstable_rethrow(error)
    return { ok: false as const, error: mensajeErrorArchivo(error, 'No fue posible preparar la subida de la versión oficial.') }
  }
}

export async function crearRegistroDerivadoAction(formData: FormData) {
  await requireSgcEditor()
  const documentoId = parseText(formData, 'documento_id')
  try {
    if (!documentoId) throw new Error('Selecciona un documento.')
    await crearRegistroSgc({
      documentoId,
      versionBaseId: parseNullable(formData, 'version_base_id'),
      codigo: parseText(formData, 'codigo'),
      nombre: parseText(formData, 'nombre'),
      entidadTipo: parseEntidadTipo(parseText(formData, 'entidad_tipo')),
      rondaId: parseNullable(formData, 'ronda_id'),
      entidadRef: parseNullable(formData, 'entidad_ref'),
      externalSystem: parseText(formData, 'external_system') === 'pt_app' ? 'pt_app' : null,
      externalRef: parseNullable(formData, 'external_ref'),
      externalUrl: requireHttpUrl(parseNullable(formData, 'external_url'), 'La URL externa contextual'),
      externalLabel: parseNullable(formData, 'external_label'),
    })
  } catch (error) {
    if (documentoId) redirectDocument(documentoId, 'error', error instanceof Error ? error.message : 'No fue posible crear el registro derivado.')
    redirect(`/dashboard/sgc/documentos?error=${encodeURIComponent(error instanceof Error ? error.message : 'No fue posible crear el registro derivado.')}`)
  }
  revalidatePath(`/dashboard/sgc/documentos/${documentoId}`)
  redirectDocument(documentoId, 'success', 'Registro derivado creado.')
}
