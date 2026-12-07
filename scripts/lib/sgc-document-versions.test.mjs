import { spawnSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test, vi } from 'vitest'
import { TIPOS_ARCHIVO_ADMITIDOS, TIPOS_DOCUMENTO_SGC } from '../../src/lib/archivos.ts'
import { CARPETA_DOCUMENTOS_SGC, parsearSalidaConvexRun, subirYRegistrar, tipoDocumentoSgc } from './sgc-document-versions.mjs'

vi.mock('server-only', () => ({}))
vi.mock('@/server/rondas/rondas', () => ({ getRonda: vi.fn() }))

// Solo la lógica pura: el script nunca se ejecuta en las pruebas.
describe('upload-sgc-document-versions (lógica pura)', () => {
  test('stdout vacío de `convex run` (función que devuelve null) ⇒ null; JSON en otro caso', () => {
    expect(parsearSalidaConvexRun('')).toBeNull()
    expect(parsearSalidaConvexRun('\n')).toBeNull()
    expect(parsearSalidaConvexRun('"arch123"\n')).toBe('arch123')
    expect(parsearSalidaConvexRun('{"documentos":[]}')).toEqual({ documentos: [] })
    expect(() => parsearSalidaConvexRun('no es json')).toThrow()
  })

  test('solo tipos admitidos para documentos SGC: `.doc` y `.xls` se omiten antes de subir', () => {
    expect(tipoDocumentoSgc('docs/F-01.doc')).toBeNull()
    expect(tipoDocumentoSgc('docs/F-01.xls')).toBeNull()
    expect(tipoDocumentoSgc('docs/F-01.exe')).toBeNull()
    expect(tipoDocumentoSgc('docs/sin-extension')).toBeNull()
    expect(tipoDocumentoSgc('docs/F-01.DOCX')).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    for (const ruta of ['a.pdf', 'a.docx', 'a.xlsx', 'a.csv', 'a.md', 'a.txt', 'a.png', 'a.jpg', 'a.jpeg']) {
      const tipo = tipoDocumentoSgc(ruta)
      expect(TIPOS_DOCUMENTO_SGC).toContain(tipo)
      expect(TIPOS_ARCHIVO_ADMITIDOS).toContain(tipo)
    }
  })

  test('misma carpeta que la app: rutaTransversal("SGC", "Documentos")', async () => {
    const { rutaTransversal } = await import('../../src/server/archivos-rutas')
    expect(CARPETA_DOCUMENTOS_SGC).toEqual(rutaTransversal('SGC', 'Documentos'))
  })

  test('retiro confirmado ⇒ manda a la papelera de Drive y relanza el error original', async () => {
    const retirar = vi.fn(async () => ({ proveedor: 'drive', driveFileId: 'drive1', yaRetirado: false }))
    const papelera = vi.fn(async () => undefined)
    const fallo = new Error('Tipo no admitido')
    await expect(subirYRegistrar({
      subir: async () => ({ archivoId: 'arch1', driveFileId: 'drive1' }),
      registrar: () => { throw fallo },
      retirar,
      papelera,
      log: () => undefined,
    })).rejects.toBe(fallo)
    expect(retirar).toHaveBeenCalledWith('arch1')
    expect(papelera).toHaveBeenCalledWith('drive1')
  })

  test('registro con commit hecho + respuesta perdida + retiro rechazado ⇒ NO manda a la papelera, informa ambos ids y relanza', async () => {
    const falloCli = new Error('convex run sgc/index:registrarVersionOficial terminó con código 1.')
    const retirar = vi.fn(async () => { throw new Error('Permisos insuficientes para retirar este archivo.') })
    const papelera = vi.fn(async () => undefined)
    const log = vi.fn()
    await expect(subirYRegistrar({
      subir: async () => ({ archivoId: 'arch1', driveFileId: 'drive1' }),
      registrar: async () => { throw falloCli },
      retirar,
      papelera,
      log,
    })).rejects.toBe(falloCli)
    expect(retirar).toHaveBeenCalledWith('arch1')
    expect(papelera).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/arch1[\s\S]*drive1/), expect.any(Error))
  })

  test('fallo de confirmarArchivo con resultado incierto del retiro (null/sin confirmación) ⇒ NO manda a la papelera, informa ambos ids y relanza', async () => {
    const falloConfirmar = new Error('convex run archivos/index:confirmarArchivo terminó con código 1.')
    const retirar = vi.fn(async () => null)
    const papelera = vi.fn(async () => undefined)
    const log = vi.fn()
    await expect(subirYRegistrar({
      subir: async () => ({ archivoId: 'arch2', driveFileId: 'drive2' }),
      registrar: async () => { throw falloConfirmar },
      retirar,
      papelera,
      log,
    })).rejects.toBe(falloConfirmar)
    expect(retirar).toHaveBeenCalledWith('arch2')
    expect(papelera).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/arch2[\s\S]*drive2/), null)
  })

  test('si el retiro se confirma pero la papelera falla, el error original se sigue relanzando; con éxito no compensa', async () => {
    const fallo = new Error('registro')
    const papelera = vi.fn(async () => { throw new Error('drive caído') })
    const log = vi.fn()
    await expect(subirYRegistrar({
      subir: async () => ({ archivoId: 'arch1', driveFileId: 'drive1' }),
      registrar: async () => { throw fallo },
      retirar: async () => ({ proveedor: 'drive', driveFileId: null, yaRetirado: false }),
      papelera,
      log,
    })).rejects.toBe(fallo)
    expect(papelera).toHaveBeenCalledWith('drive1')
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/arch1[\s\S]*drive1/), expect.any(Error))

    const retirar = vi.fn()
    papelera.mockClear()
    await expect(subirYRegistrar({
      subir: async () => ({ archivoId: 'a', driveFileId: 'd' }),
      registrar: async () => 'ok',
      retirar,
      papelera,
    })).resolves.toBe('ok')
    expect(retirar).not.toHaveBeenCalled()
    expect(papelera).not.toHaveBeenCalled()
  })

  test('el script usa el adaptador, el filtro, la carpeta común y el secreto normalizado', () => {
    const fuente = readFileSync(new URL('../upload-sgc-document-versions.mjs', import.meta.url), 'utf8')
    expect(fuente).toContain('parsearSalidaConvexRun(result.stdout)')
    expect(fuente).not.toMatch(/JSON\.parse\(result\.stdout\)/)
    expect(fuente).toContain('carpetaArchivosDrive(CARPETA_DOCUMENTOS_SGC)')
    expect(fuente).toContain('tipoDocumentoSgc(filePath)')
    expect(fuente).toContain('subirYRegistrar(')
    expect(fuente).toContain("const servidor = process.env.ARCHIVOS_SERVER_SECRET?.trim() ?? ''")
    expect(fuente.match(/process\.env\.ARCHIVOS_SERVER_SECRET/g)).toHaveLength(1)
  })
})

test('Node carga los dos módulos del script sin transpilación', () => {
  const driveNode = new URL('../../convex/_lib/driveNode.ts', import.meta.url)
  const versiones = new URL('./sgc-document-versions.mjs', import.meta.url)
  const codigo = `await import(${JSON.stringify(driveNode.href)}); await import(${JSON.stringify(versiones.href)})`
  const resultado = spawnSync(process.execPath, ['--input-type=module', '-e', codigo], { encoding: 'utf8', timeout: 10_000 })
  expect(resultado.error).toBeUndefined()
  expect(resultado.status, resultado.stderr).toBe(0)
})

test('el script parsea y sus imports relativos apuntan a archivos con extensión explícita', () => {
  const script = new URL('../upload-sgc-document-versions.mjs', import.meta.url)
  const resultado = spawnSync(process.execPath, ['--check', fileURLToPath(script)], { encoding: 'utf8', timeout: 10_000 })
  expect(resultado.error).toBeUndefined()
  expect(resultado.status, resultado.stderr).toBe(0)

  const fuente = readFileSync(script, 'utf8')
  const imports = [...fuente.matchAll(/^import\s+(?:[^'"]*?\bfrom\s+)?['"](\.[^'"]+)['"]/gm)].map((coincidencia) => coincidencia[1])
  expect(imports).toEqual(expect.arrayContaining(['../convex/_lib/driveNode.ts', './lib/sgc-document-versions.mjs']))
  for (const ruta of imports) {
    expect(extname(ruta), ruta).toMatch(/^\.(?:mjs|js|ts|json)$/)
    expect(statSync(new URL(ruta, script)).isFile(), ruta).toBe(true)
  }
})
