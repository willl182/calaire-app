import { createHash } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
// F4: los archivos nuevos van a Google Drive (nunca a Convex Storage). Se reutiliza el
// cliente mínimo de Drive de Convex (Node ≥ 22.18 ejecuta TypeScript sin compilar).
import { carpetaArchivosDrive, driveConfigurado, moverAPapeleraDrive, subirArchivoDrive } from '../convex/_lib/driveNode.ts'
import { CARPETA_DOCUMENTOS_SGC, parsearSalidaConvexRun, subirYRegistrar, tipoDocumentoSgc } from './lib/sgc-document-versions.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const identity = JSON.stringify({
  subject: 'seed-sgc',
  tokenIdentifier: 'seed|sgc',
  email: 'seed@calaire.local',
  roles: ['admin_sgc'],
})
const deploymentArgs = process.argv.includes('--prod') ? ['--prod'] : []
// --refresh: registra una version nueva cuando el archivo del seed no coincide
// con el nombre de la version vigente (por ejemplo, al pasar de .md a .docx).
const refresh = process.argv.includes('--refresh')
const dryRun = process.argv.includes('--dry-run')
// Los documentos del SGC viven como DOCX en el repositorio calaire-ea_sgc; las rutas del
// seed (`01_bloque_general/...`) son relativas a esa carpeta. --fuente <dir> la cambia.
const indiceFuente = process.argv.indexOf('--fuente')
const fuenteSgc = indiceFuente >= 0 ? resolve(process.argv[indiceFuente + 1] ?? '') : resolve(root, '..', 'calaire-ea_sgc')

function runConvex(functionName, args) {
  // Limitación conocida: el CLI `convex run` instalado solo admite los argumentos JSON
  // como parámetro posicional en `argv` (sin lectura por stdin ni archivo), por lo que
  // `args.servidor` viaja en la línea de comandos del proceso hijo.
  const result = spawnSync('pnpm', ['exec', 'convex', 'run', ...deploymentArgs, functionName, JSON.stringify(args), '--identity', identity], {
    cwd: root,
    encoding: 'utf8',
  })
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    if (result.stderr) process.stderr.write(result.stderr)
    if (result.stdout) process.stderr.write(result.stdout)
    // Se lanza (no `process.exit`) para que la subida pueda compensar.
    throw new Error(`convex run ${functionName} terminó con código ${result.status ?? 1}.`)
  }
  return parsearSalidaConvexRun(result.stdout)
}

function localPathForSource(source) {
  let clean = source?.trim()
  if (!clean || /^https?:\/\//.test(clean)) return null
  const maestroMatch = clean.match(/Maestro:\s*([^;]+)/i)
  if (maestroMatch) clean = maestroMatch[1].trim()
  if (clean === 'calaire-app' || clean.startsWith('calaire-app /')) return null
  return join(fuenteSgc, clean)
}

/**
 * Sube el archivo a Drive (`Archivos de la aplicación / Transversal / SGC / Documentos`, la
 * misma carpeta que la app) como `archivo` interno pendiente, ligado por appProperties.
 * Variables: `GOOGLE_DRIVE_*` del entorno (se carga `.env.local` si existe).
 */
async function uploadToDrive(filePath, contentType, servidor) {
  const bytes = await readFile(filePath)
  const nombre = basename(filePath)
  const carpetaId = await carpetaArchivosDrive(CARPETA_DOCUMENTOS_SGC)
  const archivoId = runConvex('archivos/index:crearArchivoPendiente', {
    servidor,
    nombre,
    mimeType: contentType,
    tamano: bytes.byteLength,
    driveFolderId: carpetaId,
    visibilidad: 'interna',
    entidadTipo: 'documentoSgcVersiones',
  })
  try {
    const subido = await subirArchivoDrive({ nombre, mimeType: contentType, bytes: new Uint8Array(bytes), carpetaId, appProperties: { calaireArchivoId: archivoId } })
    return { archivoId, driveFileId: subido.driveFileId, tamano: subido.tamano, bytes }
  } catch (error) {
    // Sin binario en Drive: basta con retirar el registro pendiente.
    try { runConvex('archivos/index:retirarArchivo', { servidor, archivoId, soloSinVincular: true }) } catch { /* el cron lo marcará fallido */ }
    throw error
  }
}

async function main() {
  const envLocal = join(root, '.env.local')
  if (existsSync(envLocal) && !process.argv.includes('--prod')) process.loadEnvFile(envLocal)
  if (!dryRun && !driveConfigurado()) {
    throw new Error('Configure GOOGLE_DRIVE_ROOT_FOLDER_ID y las credenciales GOOGLE_DRIVE_* para subir a Google Drive.')
  }
  // F4: el secreto compartido de servidor se normaliza una sola vez para validación y llamadas.
  const servidor = process.env.ARCHIVOS_SERVER_SECRET?.trim() ?? ''
  if (!dryRun && servidor.length < 32) {
    throw new Error('Configure ARCHIVOS_SERVER_SECRET (el mismo valor que en Convex) para registrar los archivos.')
  }
  const seed = JSON.parse(await readFile(join(root, 'dev/import/documentos_sgc.seed.json'), 'utf8'))
  const maestro = runConvex('sgc/index:listSgcMaestro', {
    ambito: null,
    familia: null,
    estado: null,
    modoDiligenciamiento: null,
    texto: null,
  })
  const byCode = new Map(maestro.documentos.map((doc) => [doc.codigo, doc]))
  const vigenteByDoc = new Map(
    maestro.versiones.filter((item) => item.vigente).map((item) => [item.documentoId, item.vigente]),
  )
  const nextVersionByDoc = new Map()
  for (const item of maestro.versiones) {
    if (!item.vigente) continue
    const current = nextVersionByDoc.get(item.documentoId) ?? 1
    nextVersionByDoc.set(item.documentoId, Math.max(current, (item.vigente.version ?? 0) + 1))
  }

  const summary = { uploaded: 0, replaced: 0, skippedWithVersion: 0, skippedSameFile: 0, skippedNoFile: 0, skippedUnsupported: 0 }
  for (const item of seed) {
    const doc = byCode.get(item.codigo)
    if (!doc) continue
    const vigente = vigenteByDoc.get(doc._id)
    if (vigente && !refresh) {
      summary.skippedWithVersion += 1
      continue
    }
    const filePath = localPathForSource(item.ubicacionFuente)
    if (!filePath || !existsSync(filePath) || !statSync(filePath).isFile()) {
      summary.skippedNoFile += 1
      continue
    }
    if (vigente && vigente.fileName === basename(filePath)) {
      summary.skippedSameFile += 1
      continue
    }
    const contentType = tipoDocumentoSgc(filePath)
    if (!contentType) {
      summary.skippedUnsupported += 1
      continue
    }
    if (dryRun) {
      console.log(`[dry-run] ${item.codigo}: ${vigente ? `${vigente.fileName} -> ` : ''}${basename(filePath)}`)
      if (vigente) summary.replaced += 1
      else summary.uploaded += 1
      continue
    }
    await subirYRegistrar({
      subir: () => uploadToDrive(filePath, contentType, servidor),
      registrar: ({ archivoId, driveFileId, tamano, bytes }) => {
        runConvex('archivos/index:confirmarArchivo', { servidor, archivoId, driveFileId, tamano })
        const hash = createHash('sha256').update(bytes).digest('hex')
        runConvex('sgc/index:registrarVersionOficial', {
          documentoId: doc._id,
          version: nextVersionByDoc.get(doc._id) ?? 1,
          estado: 'vigente',
          archivoId,
          fileName: basename(filePath),
          contentType,
          size: bytes.byteLength,
          hash,
          resumenCambios: vigente
            ? `Version oficial actualizada al formato editable (${basename(filePath)}) desde calaire-ea_sgc.`
            : 'Version vigente precargada desde calaire-ea_sgc.',
          elaboradoPor: null,
          revisadoPor: null,
          aprobadoPor: null,
          fechaRevision: null,
          fechaAprobacion: null,
          fechaVigencia: null,
        })
      },
      retirar: (archivoId) => runConvex('archivos/index:retirarArchivo', { servidor, archivoId, soloSinVincular: true }),
      papelera: (driveFileId) => moverAPapeleraDrive(driveFileId),
    })
    if (vigente) summary.replaced += 1
    else summary.uploaded += 1
    console.log(`${vigente ? 'Replaced' : 'Uploaded'} ${item.codigo}: ${basename(filePath)}`)
  }
  console.log(JSON.stringify(summary, null, 2))
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
