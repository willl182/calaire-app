# Evaluación pre-cierre — Ola F — tercera ronda — gemini-4-neon

| Sección | Nota (1-10) |
|---------|-------------|
| F1 | 8.5 |
| F2 | 8.5 |
| F3 | 8.0 |
| F4 | 8.5 |
| **Global (media)** | 8.38 |

## Contexto y verificaciones ejecutadas

- **Código revisado:** rama `fix/olaF-pre-fin`, commit `7985793`, worktree limpio (`/home/w421/.t3/worktrees/calaire-app/fix-olaF-pre-fin`).
- **Comprobaciones automáticas ejecutadas (solo lectura):**
  - `npx tsc --noEmit`: OK (exit 0).
  - `pnpm lint`: OK (exit 0).
  - `pnpm sgc:validate-documents`: OK (`Documentos SGC nuevos validos: F-PSEA-19, F-PSEA-20 y F-PSEA-21.`).
  - `pnpm test`: OK — **71/71** archivos de prueba y **557/557** tests en verde (8.69 s).
  - Búsqueda estática (`rg`) sobre `src/`, `convex/` y `scripts/`: cero llamadas productivas a `storage.store(` o `storage.generateUploadUrl(`.
- **Lo NO ejecutado en esta evaluación (y pendiente antes de cierre en producción):** `pnpm build`, despliegues reales de Convex/Next, llamadas reales a Google Drive API v3 (OAuth / Service Account / Shared Drive), autenticación real WorkOS, pruebas E2E en navegador real y ejecución en seco/real de la migración de `_storage` contra datos reales.

---

## F1 — Servicio común de archivos en Google Drive (esquema, permisos, subida por trozos, descarga, ciclo de vida y UI)

**Nota: 8.5 / 10**

### Resumen de lo verificado
Se revisaron el esquema (`convex/schema.ts`), la capa de autorización y secreto servidor-a-servidor (`convex/archivos/servidor.ts`, `convex/archivos/vinculo.ts`, `convex/archivos/index.ts`), los crons de limpieza y papelera reintentable (`convex/archivos/limpieza.ts`, `convex/archivos/papelera.ts`, `convex/crons.ts`), el servicio Next y cliente Drive (`src/server/files.ts`, `src/server/files-http.ts`, `src/server/google-drive.ts`, `src/server/archivos-compensacion.ts`, `src/server/archivos-rutas.ts`), los route handlers (`src/app/api/archivos/[id]/route.ts`, `src/app/api/archivos/subidas/[uploadId]/route.ts`, `src/proxy.ts`), el cliente de trozos (`src/lib/archivos.ts`, `src/lib/subir-archivo.ts`) y los componentes de UI (`src/components/ui/SubidaArchivo.tsx`, `src/components/ui/CampoArchivo.tsx`).

### Puntos fuertes
- **Cierre de frontera Next ↔ Convex:** `exigirServidor` (`convex/archivos/servidor.ts`) valida `ARCHIVOS_SERVER_SECRET` (mínimo 32 caracteres, comparación en tiempo constante SHA-256 + XOR) en todas las mutaciones/queries de `convex/archivos/index.ts` y resolvers de descarga; el test AST en `src/server/sin-convex-storage.test.ts:51-72` impide regresiones.
- **Seguridad HTTP y Drive:** SSRF cerrado con `esUrlSesionDrive` al guardar, antes del `PUT` y en consultas de estado, junto con `redirect: 'manual'` (`src/server/google-drive.ts:399-435`); XSS inline eliminado sirviendo siempre `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff` + `Cache-Control: private, no-store` (`src/server/files.ts:566`, `src/app/api/archivos/[id]/route.ts`); verificación de `appProperties.calaireArchivoId` con caché indexada por `${id}:${driveFileId}` (`src/server/files.ts:190`).
- **Robustez de subida por trozos:** `X-Inicio-Trozo` validado estrictamente con `/^\d+$/`, cuerpo acotado por stream (`leerCuerpoAcotado`), validación de firmas mágicas (`validarFirma`), validación estricta de progreso `308`, idempotencia en el último trozo y recuperación de `404`/`410` vía `findGoogleDriveFileByCalaireId`.
- **Ciclo de vida y limpieza:** crons diarios para subidas pendientes abandonadas (>24 h) y huérfanos activos de Drive (>24 h desde `CORTE_HUERFANOS_MS`, verificando los 17 índices de dominio incluyendo `ptEvaluaciones.by_csvArchivoId` con paginación por cursor) y worker cada 15 min de papelera reintentable con 3 búsquedas vacías espaciadas antes de cerrar por ausencia.
- **UI accesible:** `SubidaArchivo.tsx` y `CampoArchivo.tsx` devuelven el foco al selector tras cancelar/terminar (WCAG 2.4.3), ocultan Cancelar durante `registrando`, cumplen WCAG 2.5.3 (*Label in Name*), limpian el `input` al rechazar por tamaño y descartan archivos huérfanos si falla `onSubido`.

### Hallazgos

1. **[importante] Ventana residual de 30 s en la caché de permisos para rol `equipo`**
   - **Ubicación:** `src/server/files.ts:169-186` y `convex/archivos/index.ts:446`
   - **Qué falla o falta:** `accesoConCache` cachea durante 30 s el permiso cuando `accesoArchivo` devuelve `cacheable: true` (rol `equipo`). Aunque para participantes y `consulta` ya se revalida en cada petición, si un archivo se retira desde Convex o desde otra instancia serverless, o si un miembro del equipo pierde permisos, la instancia con caché caliente puede seguir sirviéndolo durante hasta 30 s.
   - **Cómo verificar:** Revisar `accesoConCache` en `src/server/files.ts:169-186` (invocado por `abrirDescarga` en `line 524`) y comprobar que la invalidación solo corre en memoria local cuando la mutación pasa por la misma instancia.
   - **Corrección concreta:** Restringir la caché únicamente a peticiones de continuación `Range` (`bytes=N-` con `N > 0`) —revalidando siempre la primera lectura sin `Range` o con `bytes=0-`— o reducir el TTL a ≤ 5 s y documentar el trade-off en la guía operativa.

2. **[menor] Carrera de duplicación de carpetas en Drive entre instancias concurrentes**
   - **Ubicación:** `src/server/files.ts:212-246` y `convex/_lib/driveNode.ts:149-167`
   - **Qué falla o falta:** `buscarOCrearCarpeta` deduplica promesas en vuelo solo dentro del proceso de una instancia de Next (`enVuelo`), y `carpeta` en `driveNode.ts` realiza búsqueda seguida de creación sin coordinación distribuida. Dos subidas simultáneas a una carpeta nueva (p. ej. `Rondas/<codigo>/Casos/<caso>`) desde dos instancias serverless distintas pueden crear carpetas homónimas en Drive.
   - **Cómo verificar:** Inspeccionar `buscarOCrearCarpeta` / `carpetaArchivos` en `src/server/files.ts:212-246` y `carpeta` en `convex/_lib/driveNode.ts:149-167`.
   - **Corrección concreta:** Persistir las carpetas resueltas en una tabla ligera de Convex indexada por ruta lógica (análoga a `rondas.certificadosDriveFolderId`), o consolidar mediante una mutación de reserva antes de crear en Drive.

3. **[menor] Validación de firma mágica incompleta para OOXML y texto multiparte**
   - **Ubicación:** `src/server/files.ts:366-380,416`
   - **Qué falla o falta:** `validarFirma` comprueba únicamente la cabecera ZIP `0x50 0x4b` tanto para `.docx` como para `.xlsx` (un ZIP cualquiera o un `.docx` renombrado a `.xlsx` pasa la comprobación), y para `text/csv`, `text/markdown` y `text/plain` solo busca bytes `0x00` en el primer trozo (`inicio === 0`).
   - **Cómo verificar:** Leer `validarFirma` en `src/server/files.ts:366-380` y su invocación condicionada a `inicio === 0` en `line 416`.
   - **Corrección concreta:** Comprobar ausencia de bytes NUL (y UTF-8 válido) también en trozos subsiguientes para tipos `text/*`; para OOXML, documentar la limitación o validar la estructura ZIP en los flujos que procesan el binario en servidor.

4. **[menor] Falta de prueba de humo real contra Google Drive y WorkOS**
   - **Ubicación:** Todo el flujo de `src/server/files.ts` y `src/server/google-drive.ts`
   - **Qué falla o falta:** El ciclo completo de subida resumable multiparte (`308`, `Content-Range`, recuperación `404`/`410`), descarga con `Range` y papelera por `appProperties` solo ha sido verificado con mocks en Vitest.
   - **Cómo verificar:** Ejecutar una subida > 4 MiB, una cancelación a mitad de subida y una descarga `Range` en un entorno conectado a Drive y WorkOS reales.
   - **Corrección concreta:** Incluir un checklist ejecutable de smoke test manual o E2E en staging antes de cerrar la ola.

---

## F2 — Migración de archivos del SGC

**Nota: 8.5 / 10**

### Resumen de lo verificado
Se revisaron todos los módulos SGC en Convex (`convex/sgc/shared.ts`, `actaInicio.ts`, `evidencias.ts`, `documentos.ts`, `expediente.ts`, `instrumentosRonda.ts`, `maestro.ts`, `drive.ts`), la capa de descargas (`src/server/sgc/descargas.ts`, `src/app/api/sgc/archivos/[tipo]/[id]/[archivo]/route.ts`, `src/app/(protected)/dashboard/sgc/documentos/[id]/versiones/[versionId]/download/route.ts`), las acciones y vistas de F-PSEA-19, F-PSEA-20, F-PSEA-21, expediente Drive y maestro documental (`DriveDocumentalSgc.tsx`, `F20Control.tsx`, `ActaArchivos.tsx`, `InstrumentosEditor.tsx`, `sgc/documentos/[id]/page.tsx`) y el script de carga (`scripts/upload-sgc-document-versions.mjs` y `scripts/lib/sgc-document-versions.mjs`).

### Puntos fuertes
- **Unificación total hacia Drive:** todas las mutaciones SGC rechazan `storageId` con `MENSAJE_STORAGE_RECHAZADO`, aplican `exigirArchivoNuevo` + `exigirMetadatos` + `vincularArchivo` y validan tamaños/tipos en servidor (incluyendo el límite de 10 MiB en `convex/sgc/maestro.ts:374`).
- **Formularios migrados a subida por trozos:** F-PSEA-19 PDF firmado, F-PSEA-20, definitivos del expediente Drive, fotos de F-PSEA-21 y versiones oficiales del maestro SGC usan `SubidaArchivo`/`CampoArchivo`, eliminando el techo de 1–4 MB de Server Actions.
- **Correcciones de rondas previas confirmadas:** `F-PSEA-19` usa `tieneArchivoRef`; `F-PSEA-21` valida `exportacionVigente` e impide reutilizar el mismo `archivoId` en foto general y foto de placa (`convex/sgc/instrumentosRonda.ts`); `EVID-ENVIO` evalúa `tieneArchivo`; rol `consulta` puede descargar versiones oficiales de documentos `publica` y se aceptan `.md`/`.txt` (#7 cerrado).
- **Compensación en generación de servidor:** los generadores de DOCX (F-PSEA-19) y PDF/XLSX (F-PSEA-21) retiran el archivo huérfano si falla el registro en Convex.

### Hallazgos

1. **[importante] Ruta de descarga del maestro documental interceptada por `authkitProxy` y con contrato de error inconsistente**
   - **Ubicación:** `src/app/(protected)/dashboard/sgc/documentos/[id]/versiones/[versionId]/download/route.ts:11-26` y `src/proxy.ts:6-20`
   - **Qué falla o falta:** El handler devuelve `401` JSON si `!auth.user` (`line 12`), pero `/dashboard/sgc/documentos/.../download` **no** está en `unauthenticatedPaths` de `src/proxy.ts:6-20`, de modo que `authkitProxy` intercepta las peticiones sin sesión y redirige a `/login` antes de llegar al handler. Además, si la versión no tiene archivo, responde con `redirect(...)` (`line 25`) en lugar del `404` JSON uniforme que usa `/api/sgc/archivos/[tipo]/[id]/[archivo]`.
   - **Cómo verificar:** Comparar `src/proxy.ts:14-18` (que solo exime `/api/sgc/:path*`) con `download/route.ts:11-26` y `src/app/api/sgc/archivos/[tipo]/[id]/[archivo]/route.ts`.
   - **Corrección concreta:** Unificar la descarga de versiones oficiales bajo `/api/sgc/archivos/documento/[id]/[versionId]` (o añadir la ruta a `unauthenticatedPaths` y alinear su contrato de respuestas cuando falta sesión o archivo).

2. **[importante] Cobertura de UI incompleta para evidencias SGC, `documentoSgcAnexos` y `registrosSgc`**
   - **Ubicación:** `src/app/(protected)/dashboard/rondas/[id]/sgc/actions.ts:34-39`, `src/app/(protected)/dashboard/sgc/documentos/[id]/page.tsx:167-194` y `convex/schema.ts`
   - **Qué falla o falta:** Las acciones UI de subida de evidencias fueron retiradas en `actions.ts:34-39` (quedando solo la vía de API de agentes, limitada a 4 MiB); y aunque `documentoSgcAnexos` y `registrosSgc` ya tienen `archivoId` en esquema y en `MIGRACION_ARCHIVOS`, no disponen de flujo de subida/descarga en la interfaz del maestro documental.
   - **Cómo verificar:** Inspeccionar las exportaciones de `src/app/(protected)/dashboard/rondas/[id]/sgc/actions.ts` y los formularios de `src/app/(protected)/dashboard/sgc/documentos/[id]/page.tsx`.
   - **Corrección concreta:** Confirmar formalmente en el alcance de Ola F si estas tres superficies quedan fuera de UI hasta la siguiente fase; si los usuarios deben subir evidencias SGC > 4 MiB desde el panel, reincorporar el formulario usando `<SubidaArchivo>`.

3. **[menor] `scripts/upload-sgc-document-versions.mjs` pasa el secreto por `argv` y no marca papelera pendiente ante fallo de red en `subirArchivoDrive`**
   - **Ubicación:** `scripts/upload-sgc-document-versions.mjs:25-31,66-74` y `convex/archivos/vinculo.ts:138-140`
   - **Qué falla o falta:** (a) `runConvex` pasa `ARCHIVOS_SERVER_SECRET` dentro de `JSON.stringify(args)` en la línea de comandos del proceso hijo (limitación documentada del CLI `convex run`, visible en la tabla de procesos local); (b) si `subirArchivoDrive` falla por caída de red justo después de que Drive creó el binario, el `catch` (`line 71-73`) invoca `retirarArchivo` con `driveFileId: null` y `driveSesionUrl: null`. Como `requierePapeleraDrive` (`vinculo.ts:138`) devuelve `false` en ese caso, el registro queda retirado sin `papeleraPendiente: true` y el cron no buscará ese posible binario huérfano por `calaireArchivoId`.
   - **Cómo verificar:** Revisar `uploadToDrive` (`upload-sgc-document-versions.mjs:55-75`) frente a `requierePapeleraDrive` (`convex/archivos/vinculo.ts:138-140`).
   - **Corrección concreta:** Permitir en `retirarArchivo` un indicador opcional (p. ej. `revisarDriveSiPendiente: true`) que marque `papeleraPendiente: true` cuando la subida directa pudo haberse completado antes del error de red.

4. **[menor] Acumulación en memoria de fotos en exportación F-PSEA-21 antes de evaluar el tope de 50 MiB**
   - **Ubicación:** `src/app/(protected)/dashboard/rondas/[id]/sgc/f-psea-21/actions.ts:154-175`
   - **Qué falla o falta:** Cada foto se descarga completa en memoria (`Buffer`) antes de sumar `bytesFotos` y comprobar el tope de 50 MiB (acotado por el límite individual de 10 MiB por foto, con pico potencial ~60 MiB).
   - **Cómo verificar:** Inspeccionar líneas `163-175` de `f-psea-21/actions.ts`.
   - **Corrección concreta:** Precomprobar el tamaño acumulado a partir de los metadatos `size`/`tamano` antes de descargar los binarios desde Drive.

---

## F3 — Migración de archivos PT, fichas de registro y migración de `_storage` heredado

**Nota: 8.0 / 10**

### Resumen de lo verificado
Se revisaron certificados PT (`convex/pt/certificate_generation.ts`, `convex/pt/certificates.ts`, `convex/_lib/driveNode.ts`), evaluaciones y casos PT (`convex/pt/scores.ts`, `convex/pt/cases.ts`), fichas ARL (`convex/fichas/index.ts`, `FormularioRegistro.tsx`, `FichaAdminEditor.tsx`), descargas de casos/informes/certificados (`casos/[casoId]/documentos/[versionId]/route.ts`, `expediente.zip/route.ts`, `resultados/certificado/route.ts`, `resultados/informe/route.ts`, `api/fichas/.../arl/route.ts`) y la pila completa de migración y reconciliación de `_storage` (`convex/archivos/migracion.ts`, `convex/archivos/index.ts:500-1430`, `convex/migrations.ts`, `src/server/archivos-migracion.ts`, `src/lib/archivos-migracion.ts`, `src/app/api/admin/archivos/migrar-heredados/route.ts`), con atención especial a los cambios del commit `4d95546`.

### Puntos fuertes
- **Cero escrituras a Convex Storage en PT y fichas:** ARL, documentos de casos, informes generales PT y certificados PDF escriben exclusivamente en Google Drive; el fallback silencioso a `ctx.storage.store` en certificados fue eliminado.
- **Emisión resiliente de certificados:** reserva exclusiva `intentoActivo` con TTL de 10 min, carpeta `rondas.certificadosDriveFolderId` persistida una sola vez (omitida de `proyectarRonda`), programación en lotes de 200, envío a cola de papelera de copias perdedoras o fallidas y UI administrativa con resumen y botón de reintento.
- **Ingeniería defensiva de la migración de `_storage`:** separación clara en reconciliación de vínculos + Fase 1 + Fase 2 + reverificación + Fase 3 (activos e inactivos) + inventario de solo lectura + borrado aprobado por ID; `dryRun` por defecto; paginación exacta con `.paginate()`; reclamo por archivo con TTL; presupuesto de tiempo global de Fase 2 con margen de cierre (`PRESUPUESTO_FASE2_MS` + `MARGEN_CIERRE_MS`); verificación de SHA-256 contra `_storage` antes de borrar; escaneo fail-closed de enlaces persistidos decodificados (`CAMPOS_ENLACE_STORAGE`); protección de PDFs firmados heredados (`conservarPdfActaHeredado`).

### Hallazgos

1. **[importante] Comprobación estricta `versionDespues !== versionAntes + 1` en reconciliación de vínculos puede disparar falsos conflictos en Google Drive real**
   - **Ubicación:** `src/server/archivos-migracion.ts:1218-1228` y `src/server/google-drive.ts:555-580`
   - **Qué falla o falta:** En `reconciliarVinculosDrive -> escribir`, tras `setGoogleDriveCalaireId` (`PATCH appProperties`), la verificación posterior exige `versionDespues !== versionAntes + 1` (`line 1223`). Sin embargo, la API v3 de Google Drive define `files.version` como un número *monotónicamente creciente* que refleja cualquier cambio en el servidor (incluidos procesos internos de indexación o metadatos no visibles al usuario), sin garantizar que un `files.update` de `appProperties` incremente exactamente en `+1`. En Drive real, cualquier incremento `> 1` marcará `vinculo_en_conflicto` y **detendrá todo el lote** aunque `calaireArchivoId === archivoId` y `trashed === false` sean correctos.
   - **Cómo verificar:** Leer `escribir` en `src/server/archivos-migracion.ts:1213-1231` y ejecutar `fase: 'vinculos'` contra un archivo real en Google Drive (en especial recién subido o en Shared Drive).
   - **Corrección concreta:** Mantener `encontrado !== archivoId` (o cambio inesperado en `size`/`md5Checksum` o `versionDespues <= versionAntes`) como conflicto bloqueante; si `encontrado === archivoId`, `trashed === false` y contenido/resumen sin cambios pero `versionDespues > versionAntes + 1`, registrarlo como advertencia auditable sin abortar el lote.

2. **[importante] `GET /ronda/[codigo]/resultados/informe` deja llamadas de auth y Convex fuera de `try/catch`**
   - **Ubicación:** `src/app/(protected)/ronda/[codigo]/resultados/informe/route.ts:6-16`
   - **Qué falla o falta:** A diferencia de `certificado/route.ts` (que envuelve toda la petición en `try/catch` con `respuestaError`), `informe/route.ts` ejecuta `requireAuth()`, `getRondaByCodigo(codigo)` y `getMyPtReport(ronda.id)` fuera del bloque `try/catch`. Un error transitorio de Convex o de autenticación produce un `500` sin el formato uniforme de errores del servicio de archivos.
   - **Cómo verificar:** Comparar `src/app/(protected)/ronda/[codigo]/resultados/informe/route.ts:6-16` con `src/app/(protected)/ronda/[codigo]/resultados/certificado/route.ts`.
   - **Corrección concreta:** Envolver desde `requireAuth()` hasta `respuestaDesdeUrl(...)` dentro del `try/catch` y responder con `respuestaError(error)`.

3. **[importante] Migración de `_storage` y emisión en lote de certificados sin prueba real en staging**
   - **Ubicación:** `src/server/archivos-migracion.ts`, `convex/archivos/migracion.ts`, `convex/pt/certificate_generation.ts`
   - **Qué falla o falta:** El commit `4d95546` (sin revisión posterior hasta esta ronda) introdujo reglas complejas en `reconciliarVinculosDrive`, `analizarEnlaceStorage` y el presupuesto de Fase 2 que únicamente se han validado contra mocks. Igualmente, `certificate_generation.ts` en Convex Node (`driveNode.ts`) no ha sido ejecutado contra Google Drive real (Shared Drive / OAuth).
   - **Cómo verificar:** Ejecutar en staging/preproducción: (a) generación de un lote real de certificados PT y reintento, y (b) `fase: 'vinculos'` (seco y real), Fase 1/2/3 en seco sobre una copia real de datos antes del despliegue a producción.
   - **Corrección concreta:** Completar un ensayo documentado en entorno staging con Drive real antes de correr la migración en producción.

4. **[menor] Parámetro `ahora?: number` expuesto al cliente en query/mutation públicas de certificados**
   - **Ubicación:** `convex/pt/certificates.ts:436,466`
   - **Qué falla o falta:** `getRoundCertificatesSummary` y `retryRoundCertificates` (públicas, con `requireAdminIdentity`) todavía aceptan un argumento `ahora?: number` pensado para tests (a diferencia de `archivos/index.ts`, donde se retiró el reloj inyectable de las funciones públicas). Un caller admin podría inyectar un `ahora` futuro y forzar la reprogramación de certificados que aún están generándose legítimamente.
   - **Cómo verificar:** Inspeccionar `args` en `convex/pt/certificates.ts:436` y `466`.
   - **Corrección concreta:** Usar siempre `Date.now()` en las funciones públicas y extraer helpers puros o `internalQuery`/`internalMutation` si se necesita inyectar reloj en pruebas.

5. **[menor] Defensa en profundidad en `publicadoPorEntidad.ptEvaluaciones` y detalles menores de F3**
   - **Ubicación:** `convex/archivos/index.ts:65-68`, `src/app/(protected)/ronda/[codigo]/casos/[casoId]/expediente.zip/route.ts:55-68` y `convex/archivos/migracion.ts:520-521`
   - **Qué falla o falta:** (a) `publicadoPorEntidad.ptEvaluaciones` no comprueba explícitamente `evaluacion.rondaId === archivo.rondaId` (sí lo hacen `sgcDriveRecursos` y `sgcActasInicio`); (b) `expediente.zip/route.ts:55-61` carga cada binario en memoria antes de comprobar el tope acumulado de 50 MiB (pico potencial ~65 MiB por el tope de 15 MiB/archivo); (c) el comentario en `convex/archivos/migracion.ts:520-521` afirma que `limpieza.ts` omite `ptEvaluaciones.csvArchivoId`, cuando `6d6a0cb` ya lo añadió en `convex/archivos/limpieza.ts:74-77`.
   - **Cómo verificar:** Revisar cada línea citada.
   - **Corrección concreta:** Añadir `evaluacion.rondaId === archivo.rondaId` en `convex/archivos/index.ts:67`, validar tamaño acumulado previo en `expediente.zip/route.ts` y actualizar el comentario en `migracion.ts:520-521`.

---

## F4 — API de agentes, barreras de cierre, pruebas, configuración y documentación

**Nota: 8.5 / 10**

### Resumen de lo verificado
Se revisaron la API de archivos para agentes (`convex/agent/archivos.ts`, `convex/agent/sgc.ts`, `convex/agent/sgcMutations.ts`, `convex/agent/index.ts`, `convex/agent/shared.ts`, `src/server/agent-router/archivos.ts`, `src/server/agent-router/index.ts`, `src/app/agent/v1/[...path]/route.ts`, `_workspace/api/AGENT_API.md`), los tests de barrera (`src/server/sin-convex-storage.test.ts`, `src/frontera-cliente-servidor.test.ts`) y la configuración de despliegue y entorno (`.env.example`, `next.config.ts`, `vitest.config.ts`).

### Puntos fuertes
- **Barreras automáticas sólidas:** `sin-convex-storage.test.ts` verifica (1) cero `storage.store`/`generateUploadUrl` en `convex/**`, (2) que todo handler que llame a `storage.getUrl`/`urlDeRef` ejecute `await exigirServidor(...)` como primera sentencia, y (3) que todas las variables `GOOGLE_DRIVE_*` y `ARCHIVOS_SERVER_SECRET` existan en `.env.example`. `frontera-cliente-servidor.test.ts` cubre imports estáticos, re-exports e `import('...')` dinámicos literales desde `'use client'` hacia `@/server/*` o `server-only`.
- **API de agentes migrada a Drive con compensación segura:** `POST /agent/v1/sgc/evidencias/:serieId/archivo` valida `X-Nombre-Archivo`, firma mágica, tamaño (≤ 4 MiB), scope `calaire.agent.admin` y secreto de servidor; solo manda el binario a papelera si Convex confirma el descarte (`descartarArchivoEvidencia`). `GET .../archivo` sirve Drive y heredados con `Range`, `GET .../download-url` nunca expone URLs firmadas de Storage, y la ruta legada `POST .../evidencias/version` rechaza `storageId` explícitamente.
- **Documentación y configuración alineadas:** `_workspace/api/AGENT_API.md`, `.env.example` y `next.config.ts` (`serverActions.bodySizeLimit: '4mb'`) coinciden exactamente con la implementación.
- **Suite completa en verde:** 71 archivos, 557 tests, `tsc`, `lint` y validación de documentos SGC sin errores.

### Hallazgos

1. **[importante] Sin validación integrada de cierre (build de producción + smoke/E2E con servicios reales)**
   - **Ubicación:** Verificación de cierre de Ola F (entorno de despliegue Next + Convex + Google Drive + WorkOS)
   - **Qué falla o falta:** Aunque la cobertura unitaria y de contrato es alta (557 tests), toda la integración con Google Drive, WorkOS y la API de agentes sobre red real sigue sin haberse ejecutado de extremo a extremo. Tampoco existe evidencia en la rama de un `pnpm build` reciente ni de un smoke test contra Drive real tras los commits `6d6a0cb` y `4d95546`.
   - **Cómo verificar:** Ejecutar `pnpm build` y un recorrido real en staging cubriendo subida/descarga usuario, descarga `consulta`, emisión de certificados, `POST`/`GET` de agente con `Bearer` real y migración en seco.
   - **Corrección concreta:** Ejecutar y registrar en `_workspace/progreso/` un acta breve de smoke test real (staging) + `pnpm build` antes de dar por cerrada la Ola F.

2. **[menor] `accesoEvidenciaDefinition` solicita `ctx.storage.getUrl` incluso cuando `proveedor === 'drive'`**
   - **Ubicación:** `convex/agent/archivos.ts:150-159`
   - **Qué falla o falta:** Cuando un registro de evidencia ya fue migrado a Drive en Fase 2 (`proveedor === 'drive'`) pero aún conserva `storageId` hasta Fase 3, `accesoEvidenciaDefinition` sigue llamando a `ctx.storage.getUrl(archivo.storageId)` en cada descarga (a diferencia de `accesoArchivo` en `convex/archivos/index.ts:448`, que exige `archivo.proveedor === 'convex'`). Aunque `servirAcceso` sirve desde Drive y la URL no sale del servidor, realiza trabajo innecesario y diverge de la regla común.
   - **Cómo verificar:** Comparar `convex/agent/archivos.ts:156` con `convex/archivos/index.ts:448`.
   - **Corrección concreta:** Cambiar a `storageUrl: archivo.proveedor === 'convex' && archivo.storageId ? await ctx.storage.getUrl(archivo.storageId) : null`.

3. **[menor] `registrarEvidenciaArchivoDefinition` no persiste `sha256` en la tabla `archivos`**
   - **Ubicación:** `convex/agent/archivos.ts:71-73` y `src/server/agent-router/archivos.ts:79-82`
   - **Qué falla o falta:** `subirEvidenciaAgente` calcula el SHA-256 (`hash`) y lo envía a `registrarEvidenciaArchivo`, pero este solo lo guarda en `sgcEvidenciaVersiones` y no en `archivos.sha256` (ni `md5`).
   - **Cómo verificar:** Revisar `ctx.db.patch(args.archivoId, ...)` en `convex/agent/archivos.ts:71-73`.
   - **Corrección concreta:** Persistir `...(args.hash ? { sha256: args.hash } : {})` en el registro `archivos` al confirmarlo.

4. **[menor] Brecha de tamaño (4 MiB vs. 10 MiB) para evidencias SGC sin alternativa de UI**
   - **Ubicación:** `src/server/agent-router/archivos.ts:19` y `convex/agent/archivos.ts:19`
   - **Qué falla o falta:** El límite de cuerpo en Vercel acota la subida binaria de agentes a `4 MiB` (`MAXIMO_CUERPO_AGENTE`), mientras el dominio SGC admite hasta `10 MiB` (`TAMANO_MAXIMO_EVIDENCIA`). Al haberse retirado el formulario UI de evidencias en ronda 3, actualmente no existe camino en la app para subir una evidencia SGC de entre 4 y 10 MiB.
   - **Cómo verificar:** Comparar `MAXIMO_CUERPO_AGENTE` (`4 MiB`) en `agent-router/archivos.ts:19` con `TAMANO_MAXIMO_EVIDENCIA` (`10 MiB`) en `convex/agent/archivos.ts:19`.
   - **Corrección concreta:** Documentar si 4 MiB es suficiente para evidencias de agentes o, si se requieren archivos de 4–10 MiB, exponer subida por trozos en agentes o reincorporar el formulario `<SubidaArchivo>` en el panel SGC.

---

## Estado de los hallazgos #1 a #17 de `_workspace/progreso/REVISION-F-gemini.md`

| # | Hallazgo original | Estado | Evidencia en código (`fix/olaF-pre-fin` @ `7985793`) |
|---:|---|---|---|
| 1 | IDOR lectura arbitraria en Drive y XSS vía `crearArchivoPendiente`/`confirmarArchivo` públicas | **cerrado** | `exigirServidor` (`ARCHIVOS_SERVER_SECRET` ≥ 32, tiempo constante) en `convex/archivos/servidor.ts` y `convex/archivos/index.ts:146-470`; validación de `mimeType` y `tamano` en `crearArchivoPendiente` (`index.ts:151-155`); `calaireArchivoId` verificado en `src/server/files.ts:190`; `GET /api/archivos/[id]` siempre `attachment` + `nosniff` sin `?ver=1` (`src/server/files.ts:566`). |
| 2 | SSRF autenticado vía `registrarSesionSubida` | **cerrado** | `exigirServidor` + `esUrlSesionDrive` en `convex/archivos/index.ts:229-240`, doble comprobación en `src/server/google-drive.ts:399,432` y `redirect: 'manual'` (`google-drive.ts:415,434`). |
| 3 | Filtración de `driveSesionUrl`, `driveFileId` y `storageUrl` vía `sesionSubida`/`accesoArchivo` | **cerrado** | `exigirServidor` como primera sentencia en `sesionSubida` (`index.ts:250`), `accesoArchivo` (`index.ts:429`) y todos los resolvers de descarga, verificado por AST en `src/server/sin-convex-storage.test.ts:51-72`; `storageUrl` solo cuando `proveedor === 'convex'` (`index.ts:448`). |
| 4 | Participante puede retirar archivos ya vinculados/enviados | **cerrado** | `exigirPermisoRetiro` (`convex/archivos/index.ts:127-137`) bloquea retiro a no gestores si `archivo.entidadId` existe o `subidoPor !== identity.subject`; `retirarArchivo` exige `exigirServidor` (`index.ts:333`). |
| 5 | Participante descarga documento SGC definitivo retirado/reemplazado/`no_aplica` | **cerrado** | `publicadoPorEntidad.sgcDriveRecursos` (`convex/archivos/index.ts:59-63`) delega a `definitivoSgcVisibleParaParticipante` (`convex/sgc/shared.ts`), verificando estado, `tipo !== 'carpeta'`, `rondaId` y `definitivo.archivoId === archivo._id`. |
| 6 | Vías activas que aún escribían en Convex Storage | **cerrado** | Cero usos productivos de `storage.store`/`generateUploadUrl` (`src/server/sin-convex-storage.test.ts:34-38`); fallback de certificados eliminado (`convex/pt/certificate_generation.ts`); `registrarDocumentoSgcVersion` migrado a `archivoId` (`src/server/sgc/documentos.ts:97-116`); API de agentes migrada a Drive (`src/server/agent-router/archivos.ts`) y ruta vieja rechazada (`convex/agent/sgcMutations.ts:235-248`). |
| 7 | Regresión SGC maestro: rol `consulta` 404 en públicos y rechazo de `.md`/`.txt` | **cerrado** | `documentoSgcPublicoParaConsulta` (`convex/archivos/index.ts:87-98`) + `getDocumentoSgcVersionDescarga` (`convex/sgc/maestro.ts`); `iniciarSubidaVersionOficialAction` pasa `TIPOS_DOCUMENTO_SGC` incluyendo `.md`/`.txt`. |
| 8 | `uploadCaseDocumentAction` creaba carpetas/archivos antes de validar caso | **cerrado** | `iniciarSubidaCasoAction` (`src/app/(protected)/ronda/[codigo]/casos/actions.ts`) valida pertenencia y estado editable antes de subir, usa `caso.codigo` y compensa con `retirarArchivoHuerfano` en error. |
| 9 | Bucle infinito ante `308` sin avance y fallo con heredados de 0 bytes | **cerrado** | Validación de avance estricto (`validarProgresoDrive`) y tope de iteraciones en `src/server/files.ts` y `src/lib/subir-archivo.ts`; archivos vacíos excluidos con `motivoExclusionCopia` (`src/server/archivos-migracion.ts:75-78`). |
| 10 | Falta de idempotencia en último trozo y mal manejo de `404`/`410` | **cerrado** | Reintento del último trozo devuelve `{ completo: true, archivoId, url }` si ya está `activo` para el subidor (`src/server/files.ts`); `404`/`410` intenta recuperación por `findGoogleDriveFileByCalaireId` y si no existe retira y responde `410` sin reintentos en cliente (`src/lib/subir-archivo.ts`). |
| 11 | `PUT /api/archivos/subidas/[uploadId]` aceptaba `X-Inicio-Trozo` ausente como `0` y sin cota de stream | **cerrado** | Validación estricta `/^\d+$/` en `src/app/api/archivos/subidas/[uploadId]/route.ts` y lectura acotada por stream con `leerCuerpoAcotado` (`src/server/files-http.ts`). |
| 12 | Carrera al crear carpetas en Drive (crítica en certificados) y búsqueda defectuosa en `driveNode.ts` | **parcial** | Resuelta la parte crítica en certificados (`rondas.certificadosDriveFolderId` + `prepareBatch`), corregido `driveNode.ts` (`!busqueda.ok`, Shared Drive, saneamiento) y añadida coalescencia en vuelo en `src/server/files.ts:227-246`. Queda **parcial** por ausencia de coordinación entre instancias serverless concurrentes para el resto de carpetas (`files.ts:212-246`, `driveNode.ts:149-167`). |
| 13 | Migración `_storage`: `dryRun` no informaba `sinBinario` y fase 2 podía atascarse | **cerrado** | `procesarFilasTabla` (`convex/archivos/migracion.ts:229,249`) comprueba `ctx.db.system.get(storageId)` también en `dryRun`; fase 2 usa `.paginate()` con `cursor` exacto y presupuesto de tiempo/bytes (`convex/archivos/index.ts:510`, `src/server/archivos-migracion.ts:122`). |
| 14 | Subidas por Server Action limitadas a 1 MB por defecto en Next.js | **cerrado** | Todos los flujos de subida de archivos fueron migrados a subida por trozos (`SubidaArchivo`/`CampoArchivo`) y `next.config.ts:8` fija `experimental.serverActions.bodySizeLimit: "4mb"` para formularios residuales (CSV PT). |
| 15 | `authkitProxy` interceptaba `/api/archivos/*` redirigiendo a `/login` en vez de `401` JSON | **parcial** | Resuelto para `/api/archivos/:path*`, `/api/admin/archivos/:path*`, `/api/sgc/:path*` y `/api/fichas/:path*` en `src/proxy.ts:14-18`. Queda **parcial** porque `/dashboard/sgc/documentos/[id]/versiones/[versionId]/download` (`download/route.ts:12`) espera devolver `401` JSON pero sigue fuera de `unauthenticatedPaths`. |
| 16 | Validación inconsistente de `metadata.contentType` y `metadata.size` al vincular archivos | **cerrado** | `exigirMetadatos` (`convex/archivos/vinculo.ts`) aplicado en todos los dominios PT, fichas (`application/pdf` y ≤ 10 MiB) y SGC (incluyendo 10 MiB en `maestro.ts:374`). |
| 17 | Accesibilidad y manejo de estado en `SubidaArchivo` | **cerrado** | Foco devuelto al selector al cancelar/terminar (`src/components/ui/SubidaArchivo.tsx:66-114`), `limpiarSelector()` en exceso de tamaño (`line 125`), WCAG 2.5.3 label-in-name, estado `registrando` sin botón Cancelar y descarte automático vía `descartarArchivoSubidoAction` ante fallo en `onSubido`. |

---

## Qué haría falta para un 9 o más

Lista priorizada de cambios concretos para llevar las cuatro secciones por encima de 9 y cerrar la Ola F con confianza operativa:

1. **Corregir la comprobación `versionDespues !== versionAntes + 1` en `reconciliarVinculosDrive` (`src/server/archivos-migracion.ts:1223`):** no detener el lote por falsos conflictos cuando `calaireArchivoId === archivoId`, `trashed === false` y los metadatos de contenido (`size`/`md5Checksum`) no cambiaron aunque Google Drive haya incrementado `version` en más de 1. *(Sube F3 de 8.0 a ~8.8+.)*
2. **Ejecutar una verificación real de extremo a extremo en staging (con Google Drive real, Convex real, WorkOS real y `pnpm build`):** validar subida por trozos > 4 MiB, descarga `Range`, generación en lote y reintento de certificados PT, subida/descarga por API de agentes y ensayo en seco (`vinculos` + Fases 1/2/3 + `inventario`) sobre datos reales. *(Cierra la brecha operativa común a F1–F4.)*
3. **Alinear los dos route handlers con manejo inconsistente:**
   - Envolver `requireAuth()`, `getRondaByCodigo` y `getMyPtReport` dentro de `try/catch` con `respuestaError` en `src/app/(protected)/ronda/[codigo]/resultados/informe/route.ts:6-16`.
   - Mover `/dashboard/sgc/documentos/[id]/versiones/[versionId]/download` bajo `/api/sgc/archivos/...` (o eximirla en `src/proxy.ts` y alinear su contrato de error).
4. **Acotar la ventana de 30 s en la caché de permisos de equipo (`src/server/files.ts:169-186`):** aplicar la caché solo a peticiones de continuación `Range` (`bytes=N-` con `N > 0`), o bajar TTL a ≤ 5 s documentando el compromiso.
5. **Limpieza fina de higiene y consistencia (rápida, bajo riesgo):**
   - Retirar el argumento público `ahora?: number` de `getRoundCertificatesSummary` y `retryRoundCertificates` (`convex/pt/certificates.ts:436,466`).
   - Condicionar `storageUrl` a `archivo.proveedor === 'convex'` en `convex/agent/archivos.ts:156` y persistir `sha256` en `archivos` en `convex/agent/archivos.ts:71-73`.
   - Añadir `evaluacion.rondaId === archivo.rondaId` en `convex/archivos/index.ts:67` y actualizar el comentario obsoleto de `convex/archivos/migracion.ts:520-521`.
   - Documentar explícitamente (o habilitar con `<SubidaArchivo>`) la decisión de alcance sobre evidencias SGC > 4 MiB, `documentoSgcAnexos` y `registrosSgc` en UI.
