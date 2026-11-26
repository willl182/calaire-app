'use node'

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import QRCode from 'qrcode'
import { v } from 'convex/values'
import { internalAction } from '../_generated/server'
import { internal } from '../_generated/api'
import type { Id } from '../_generated/dataModel'
import {
  carpetaArchivosDrive,
  driveConfigurado,
  esErrorCarpetaPadreInvalida,
  MENSAJE_DRIVE_NO_CONFIGURADO,
  moverAPapeleraDrive,
  subirArchivoDrive,
} from '../_lib/driveNode'


/**
 * B2: ante un error tras intentar `markResultDrive`, relee el estado autoritativo antes
 * de mandar `driveFileId` a la papelera de Drive. Solo devuelve `'papelera'` cuando confirma
 * que el archivo NO quedó `activo` con ese `driveFileId`.
 */
export async function decidirAccionTrasErrorConfirmacion(args: {
  driveFileId: string
  releerEstado: () => Promise<{
    archivoEstado: string | null
    archivoDriveFileId: string | null
  }>
}): Promise<'ya_confirmado' | 'papelera' | 'incierto'> {
  try {
    const estado = await args.releerEstado()
    if (estado.archivoEstado === 'activo' && estado.archivoDriveFileId === args.driveFileId) {
      return 'ya_confirmado'
    }
    if (estado.archivoEstado && estado.archivoEstado !== 'activo') {
      return 'papelera'
    }
    return 'incierto'
  } catch {
    return 'incierto'
  }
}

function ascii(value: string) { return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, '') }

/**
 * Resuelve/crea la carpeta de certificados de la ronda UNA sola vez antes de
 * lanzar el lote, guarda su id en `rondas` y programa cada certificado pasando
 * ese `driveFolderId` (evita carreras de carpetas y retrasos arbitrarios).
 */
export const prepareBatch = internalAction({
  args: { rondaId: v.id('rondas'), certificateIds: v.array(v.id('ptCertificados')) },
  handler: async (ctx, { rondaId, certificateIds }): Promise<string | null> => {
    if (!certificateIds.length) return null
    const ronda = await ctx.runQuery(internal.pt.certificates.getRondaFolderInfo, { rondaId })
    if (!ronda) return null
    let driveFolderId = ronda.certificadosDriveFolderId
    if (!driveFolderId) {
      if (!driveConfigurado()) {
        await ctx.runMutation(internal.pt.certificates.scheduleCertificatesBatch, {
          certificateIds,
          errorCarpeta: MENSAJE_DRIVE_NO_CONFIGURADO,
        })
        return null
      }
      try {
        const resuelta = await carpetaArchivosDrive(['Rondas', ronda.codigo, 'Certificados'])
        driveFolderId =
          (await ctx.runMutation(internal.pt.certificates.saveRondaCertificatesFolder, {
            rondaId,
            driveFolderId: resuelta,
          })) ?? resuelta
      } catch (error) {
        await ctx.runMutation(internal.pt.certificates.scheduleCertificatesBatch, {
          certificateIds,
          errorCarpeta:
            error instanceof Error
              ? error.message.slice(0, 500)
              : 'No fue posible preparar la carpeta de certificados en Google Drive.',
        })
        return null
      }
    }
    await ctx.runMutation(internal.pt.certificates.scheduleCertificatesBatch, {
      certificateIds,
      driveFolderId,
    })
    return driveFolderId
  },
})

export const generate = internalAction({
  args: {
    certificateId: v.id('ptCertificados'),
    intento: v.optional(v.number()),
    driveFolderId: v.optional(v.string()),
  },
  handler: async (ctx, { certificateId, intento, driveFolderId }): Promise<null> => {
    const intentoActivo = await ctx.runMutation(internal.pt.certificates.markGenerating, {
      certificateId,
      ...(intento !== undefined ? { intento } : {}),
    })
    if (!intentoActivo) return null
    let archivoId: Id<'archivos'> | null = null
    let subidoDriveFileId: string | null = null
    let intentoConfirmar = false
    try {
      const data = await ctx.runQuery(internal.pt.certificates.getGenerationData, { certificateId })
      if (!data) throw new Error('Datos del certificado no disponibles.')
      const verifyUrl = `${process.env.SITE_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? 'https://calaire.unal.edu.co'}/certificados/${certificateId}/verificar`
      const qrDataUrl = await QRCode.toDataURL(verifyUrl, { margin: 1, width: 240 })
      const pdf = await PDFDocument.create(), page = pdf.addPage([842, 595]), font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold)
      page.drawRectangle({ x: 28, y: 28, width: 786, height: 539, borderColor: rgb(0.05, 0.35, 0.55), borderWidth: 3 })
      page.drawText('CERTIFICADO DE PARTICIPACION', { x: 170, y: 485, size: 26, font: bold, color: rgb(0.05, 0.3, 0.5) })
      page.drawText('CALAIRE - Universidad Nacional de Colombia', { x: 255, y: 450, size: 12, font })
      page.drawText(ascii(`Certifica que ${data.laboratory}`), { x: 90, y: 385, size: 17, font: bold })
      page.drawText(ascii(`Codigo de participante: ${data.participantCode}`), { x: 90, y: 350, size: 13, font })
      page.drawText(ascii(`participo en ${data.ronda.nombre} (${data.ronda.codigo}).`), { x: 90, y: 315, size: 14, font })
      page.drawText(ascii(`Contaminantes: ${data.pollutants.join(', ') || 'segun alcance de la ronda'}.`), { x: 90, y: 282, size: 12, font })
      page.drawText('Este certificado acredita exclusivamente la participacion y no implica un desempeno satisfactorio.', { x: 90, y: 225, size: 11, font, color: rgb(0.45, 0.18, 0.05) })
      page.drawText(ascii(`Emitido: ${new Date().toISOString().slice(0, 10)}`), { x: 90, y: 170, size: 11, font })
      const qr = await pdf.embedPng(qrDataUrl); page.drawImage(qr, { x: 650, y: 70, width: 120, height: 120 }); page.drawText('Verificacion', { x: 675, y: 55, size: 9, font })
      const bytes = new Uint8Array(await pdf.save())
      // F4: Drive es el único almacén. Sin credenciales en Convex el certificado queda
      // `fallido` con un mensaje claro (reintento manual tras configurar); nunca va a Convex Storage.
      if (!driveConfigurado()) throw new Error(MENSAJE_DRIVE_NO_CONFIGURADO)
      const nombre = `certificado-${data.ronda.codigo}-${data.participantCode}.pdf`
      const carpetaGuardada = driveFolderId ?? data.ronda.certificadosDriveFolderId
      let carpetaId = carpetaGuardada
      const usoCarpetaGuardada = Boolean(carpetaGuardada)
      if (!carpetaId) {
        const resuelta = await carpetaArchivosDrive(['Rondas', data.ronda.codigo, 'Certificados'])
        carpetaId =
          (await ctx.runMutation(internal.pt.certificates.saveRondaCertificatesFolder, {
            rondaId: data.ronda.id,
            driveFolderId: resuelta,
          }).catch(() => null)) ?? resuelta
      }
      archivoId = await ctx.runMutation(internal.pt.certificates.crearArchivoCertificado, {
        certificateId,
        nombre,
        tamano: bytes.byteLength,
        driveFolderId: carpetaId,
        intento: intentoActivo,
      })
      if (!archivoId) return null

      const subir = (targetFolderId: string) =>
        subirArchivoDrive({
          nombre,
          mimeType: 'application/pdf',
          bytes,
          carpetaId: targetFolderId,
          appProperties: { calaireArchivoId: archivoId! },
        })

      // I3: si la carpeta guardada en `rondas` fue borrada (404) o enviada a la papelera,
      // invalidarla, resolver la carpeta una vez y reintentar la subida.
      const reintentarConCarpetaNueva = async (carpetaObsoleta: string) => {
        await ctx.runMutation(internal.pt.certificates.clearRondaCertificatesFolder, {
          rondaId: data.ronda.id,
          expectedDriveFolderId: carpetaObsoleta,
        })
        const nueva = await carpetaArchivosDrive(['Rondas', data.ronda.codigo, 'Certificados'])
        const guardada =
          (await ctx.runMutation(internal.pt.certificates.saveRondaCertificatesFolder, {
            rondaId: data.ronda.id,
            driveFolderId: nueva,
          }).catch(() => null)) ?? nueva
        const reintentado = await subir(guardada)
        if (reintentado.trashed) {
          await moverAPapeleraDrive(reintentado.driveFileId).catch(() => {})
          throw new Error('La carpeta de certificados resuelta en Google Drive está en la papelera.')
        }
        return reintentado
      }

      let subido: Awaited<ReturnType<typeof subir>>
      try {
        subido = await subir(carpetaId)
        if (subido.trashed) {
          await moverAPapeleraDrive(subido.driveFileId).catch(() => {})
          if (!usoCarpetaGuardada) {
            throw new Error('La carpeta de certificados resuelta en Google Drive está en la papelera.')
          }
          subido = await reintentarConCarpetaNueva(carpetaId)
        }
      } catch (errorSubida) {
        if (usoCarpetaGuardada && esErrorCarpetaPadreInvalida(errorSubida)) {
          subido = await reintentarConCarpetaNueva(carpetaId)
        } else {
          throw errorSubida
        }
      }

      subidoDriveFileId = subido.driveFileId
      intentoConfirmar = true
      const confirmado = await ctx.runMutation(internal.pt.certificates.markResultDrive, {
        certificateId,
        archivoId,
        driveFileId: subido.driveFileId,
        driveFolderId: subido.driveFolderId,
        tamano: subido.tamano,
        intento: intentoActivo,
      })
      if (!confirmado) {
        // La confirmación no se aplicó (intento perdedor o archivo pendiente caducado):
        // mandar a la papelera el binario recién subido para no dejar huérfanos en Drive.
        await moverAPapeleraDrive(subido.driveFileId).catch(() => {})
      }
    } catch (error) {
      if (subidoDriveFileId) {
        if (intentoConfirmar && archivoId) {
          const decision = await decidirAccionTrasErrorConfirmacion({
            driveFileId: subidoDriveFileId,
            releerEstado: () =>
              ctx.runQuery(internal.pt.certificates.getConfirmationState, {
                certificateId,
                archivoId: archivoId!,
              }),
          })
          if (decision === 'ya_confirmado') {
            // Confirmado ya en Convex: NO mandar a la papelera ni marcar fallido.
            return null
          }
          if (decision === 'papelera') {
            await moverAPapeleraDrive(subidoDriveFileId).catch(() => {})
          } else {
            console.error(
              `[pt.certificates] estado incierto tras markResultDrive; no se envía a papelera (certificateId=${certificateId}, archivoId=${archivoId}, driveFileId=${subidoDriveFileId})`,
              error,
            )
          }
        } else {
          await moverAPapeleraDrive(subidoDriveFileId).catch(() => {})
        }
      }
      await ctx.runMutation(internal.pt.certificates.markFailed, {
        certificateId,
        error: error instanceof Error ? error.message.slice(0, 500) : 'Error de generación.',
        intento: intentoActivo,
        ...(archivoId ? { archivoId } : {}),
        ...(subidoDriveFileId ? { driveFileId: subidoDriveFileId } : {}),
      }).catch(() => {})
    }
    return null
  },
})
