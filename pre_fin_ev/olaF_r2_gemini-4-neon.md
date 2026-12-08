# Evaluación pre-cierre — Ola F — segunda ronda — Gemini 4 Neon

| Sección | Nota (1-10) |
|---------|-------------|
| F1 | 9.0 |
| F2 | 9.2 |
| F3 | 9.0 |
| F4 | 8.0 |
| **Global (media)** | 8.80 |

---

## Alcance y comprobaciones de solo lectura ejecutadas

Evaluación independiente sobre el worktree `/home/w421/.t3/worktrees/calaire-app/fix-olaF-pre-fin`, rama `fix/olaF-pre-fin`, commit `838b6a2` (incluye los ajustes `0bd3a12..838b6a2` sobre F4).

Comprobaciones ejecutadas en el worktree:
- `git status -sb`: árbol limpio en `fix/olaF-pre-fin` (`838b6a2`).
- `pnpm lint`: salida `0` sin errores.
- `npx tsc --noEmit --incremental false`: salida `0` sin errores de tipos.
- `pnpm sgc:validate-documents`: salida `0` (`Documentos SGC nuevos validos: F-PSEA-19, F-PSEA-20 y F-PSEA-21.`).
- `pnpm test`: salida `0` — **68 archivos de prueba pasados (68), 466 pruebas pasadas (466)**.
- Carga directa en Node (`node -e "import('./convex/_lib/driveNode.ts')..."`, Node v26.5.0) para verificar la importación usada por `scripts/upload-sgc-document-versions.mjs`: **falló al parsear** con `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` (ver hallazgo importante en F4).
- Revisión manual de código fuente, esquema, rutas API, acciones de servidor, componentes de subida, cliente de Drive, crons de ciclo de vida, migración en 3 fases y reportes `_workspace/progreso/{F1,F2,F3,F4,F5,REVISION-F-gemini}.md`.
- Sin regresiones detectadas sobre las Olas A–E (frontera cliente/servidor cubierta por prueba AST en `src/frontera-cliente-servidor.test.ts`; descargas heredadas y proxy preservados; `next.config.ts` y `src/proxy.ts` coherentes).

---

## F1 — Servicio común de archivos y proxy de subida/descarga (Nota: 9.0)

### Resumen de lo comprobado
- Esquema `archivos` y sus 8 índices (`convex/schema.ts:1022-1064`), secreto compartido servidor a servidor con comparación en tiempo constante por SHA-256 XOR (`convex/archivos/servidor.ts`), y validación de `await exigirServidor(args.servidor)` en todas las mutaciones y consultas sensibles de `convex/archivos/index.ts`.
- Reglas de acceso (`evaluarAccesoArchivo`, `convex/archivos/index.ts:88-112`): separación entre permiso `'estable'` (cacheable brevemente en Next para ráfagas `Range`) y `'publicacion'` (nunca cacheado), restricción de `visibilidad: 'publica'` a `rondaId` + membresía de ronda, y delegación obligatoria al dominio para `sgcActasInicio`, `sgcDriveRecursos`, `ptEvaluaciones` y `documentoSgcVersiones`.
- Cliente de Google Drive en Next (`src/server/google-drive.ts`): cierre de SSRF (`esUrlSesionDrive` en Convex + `assertDriveSessionUrl` + `redirect: 'manual'` antes de cada `PUT`/consulta), desempate determinista de carpetas (`compararCarpetasDrive`), coalescencia de promesas en vuelo e invalidación ante 404/papelera en `carpetaArchivos`, y `fetchCabeceras` con timeout solo de cabeceras para streaming real.
- Proxy HTTP de subida y descarga (`src/server/files.ts`, `src/app/api/archivos/[id]/route.ts`, `src/app/api/archivos/subidas/[uploadId]/route.ts`, `src/app/_acciones/archivos.ts`, `src/proxy.ts`): verificación de `appProperties.calaireArchivoId` con caché compuesta `${id}:${driveFileId}`, soporte `Range`/`206`/`416` (`Content-Range`) y `Accept-Ranges` solo si el origen lo anuncia, `CSP: default-src 'none'; sandbox` + `X-Content-Type-Options: nosniff` + `TIPOS_EN_LINEA`, validación estricta de `X-Inicio-Trozo` (`/^\d+$/`) y lectura acotada por stream (`leerCuerpoConLimite`), idempotencia del último trozo, `X-Reintento-Trozo: 1`, `410` ante sesión caducada y exclusión de `/api/archivos/:path*` en `src/proxy.ts` para responder `401` JSON.
- Componentes de subida y cliente (`src/components/ui/SubidaArchivo.tsx`, `CampoArchivo.tsx`, `src/lib/subir-archivo.ts`): devolución de foco al cancelar, limpieza de `inputRef.current.value` al rechazar por tamaño, cumplimiento WCAG 2.5.3 (*Label in Name*), cancelación durante `iniciar`, reintentos exponenciales y limpieza de `FormData`.
- Ciclo de vida y crons (`convex/crons.ts`, `convex/archivos/limpieza.ts`, `convex/archivos/papelera.ts`): marcado de subidas abandonadas (> 24 h) a `fallido` con `papeleraPendiente: true`, retiro seguro de huérfanos sin vincular (> 24 h con fecha de corte `CORTE_HUERFANOS_MS`, verificación de referencias de dominio y autorreparación), y cola reintentable de papelera de Drive (`ESPERA_BUSQUEDA_DRIVE_MS = 30 min`, `MAX_INTENTOS_PAPELERA = 10`, inspección y reinicio manual).

### Puntos fuertes
- Defensa en profundidad muy sólida: secreto servidor a servidor, validación de `appProperties.calaireArchivoId` antes de servir binarios, cierre de SSRF en Convex y Next, y `sandbox` CSP en descargas en línea.
- Manejo maduro de streaming, `Range`/`206`/`416`, idempotencia del último trozo y reanudación tras cortes de red.
- Ciclo de vida completo con cola de papelera persistente y verificación fail-closed antes de retirar huérfanos.

### Hallazgos

#### Menor
1. **`buscarReferenciasDominio` omite `ptEvaluaciones.csvArchivoId` (y falta el índice `by_csvArchivoId`)**
   - **Ubicación:** `convex/archivos/limpieza.ts:72-145`, `convex/schema.ts:137-155` (en contraste con `convex/archivos/migracion.ts:103-112`).
   - **Qué falta:** `ptEvaluaciones` declara `csvArchivoId` y la fase 1 de migración (`migracion.ts:106-112`) enlaza `csvStorageId` a `csvArchivoId`, pero `convex/schema.ts:151-155` no define `.index('by_csvArchivoId', ['csvArchivoId'])` y `buscarReferenciasDominio` en `limpieza.ts` comprueba los demás 16 campos `*ArchivoId` pero omite `ptEvaluaciones.csvArchivoId`. Actualmente no provoca falsos retiros porque `crearArchivoHeredado` siempre fija `entidadId` y no existen altas nuevas de CSV en Drive, pero deja el único hueco en la red de seguridad de huérfanos.
   - **Cómo verificarlo:** Comparar los campos `*ArchivoId` en `convex/schema.ts` con la lista de consultas en `buscarReferenciasDominio` (`convex/archivos/limpieza.ts:72-145`).
   - **Corrección concreta:** Añadir `.index('by_csvArchivoId', ['csvArchivoId'])` a `ptEvaluaciones` en `convex/schema.ts` y agregar la consulta correspondiente en `buscarReferenciasDominio` (`convex/archivos/limpieza.ts`).

2. **`validarFirma` no verifica la firma binaria de `image/webp`**
   - **Ubicación:** `src/server/files.ts:355-366` frente a `src/lib/archivos.ts:26,72`.
   - **Qué falta:** `image/webp` está en `TIPOS_ARCHIVO_ADMITIDOS` y en `TIPOS_EN_LINEA` (`?ver=1`), pero `FIRMAS_ARCHIVO` solo valida PNG, JPEG, DOCX, XLSX (y PDF aparte), dejando pasar cualquier contenido declarado como `image/webp`. Está mitigado en descarga por `CSP: default-src 'none'; sandbox` y `X-Content-Type-Options: nosniff`.
   - **Cómo verificarlo:** Revisar `FIRMAS_ARCHIVO` y `validarFirma` en `src/server/files.ts:355-366`.
   - **Corrección concreta:** Validar cabecera WebP (`bytes.byteLength >= 12` con `RIFF` en 0..3 y `WEBP` en 8..11) dentro de `validarFirma` y añadir un caso de prueba en `src/server/files.test.ts`.

3. **`subirArchivoServidor` no descarta inmediatamente el `uploadId` pendiente si falla un trozo intermedio**
   - **Ubicación:** `src/server/files.ts:604-618`.
   - **Qué falta:** Si `subirTrozo` lanza un error a mitad de la subida (p. ej. 502 de Drive en el segundo trozo), `subirArchivoServidor` no llama a `retirarSubida(uploadId)` en un `catch`, dejando el registro en `estado: 'pendiente'` hasta que el cron de 24 h lo marque `fallido`.
   - **Cómo verificarlo:** Revisar `subirArchivoServidor` en `src/server/files.ts:604-618`: `iniciarSubida` limpia en caso de fallo interno, pero el bucle `for` posterior carece de `try/catch`.
   - **Corrección concreta:** Envolver el bucle de `subirTrozo` en `try/catch` y llamar a `await retirarSubida(uploadId)` antes de relanzar el error.

4. **`retirarHuerfanosSinVincular` pagina sin cursor y puede quedar bloqueado ante 200 registros ambiguos/incompletos**
   - **Ubicación:** `convex/archivos/limpieza.ts:154-239`.
   - **Qué falta:** `listarSinVincularEnRango` toma siempre los primeros `LOTE = 200` documentos del índice `by_estado_proveedor_entidadId_confirmadoAt`. Si se acumulasen 200 registros con `ambigua` o `verificacionIncompleta` al inicio del rango, `retirados === 0 && reparados === 0` detiene el encadenamiento (`limpieza.ts:232`) y los huérfanos posteriores quedarían sin procesar hasta resolver los primeros.
   - **Cómo verificarlo:** Inspeccionar `listarSinVincularEnRango` (`limpieza.ts:154-166`) y la condición de continuación (`limpieza.ts:232`).
   - **Corrección concreta:** Avanzar por cursor (`confirmadoAt` o `.paginate()`) cuando el lote no se vacía completamente o registrar una alerta explícita cuando `referenciadoSinVincular + omitidosPorVerificacion === LOTE`.

---

## F2 — Integración SGC (Nota: 9.2)

### Resumen de lo comprobado
- Migración completa a Drive de todos los flujos SGC: evidencias (`_acciones/evidencias.ts`, `convex/sgc/evidencias.ts`), definitivos de recursos Drive (`_acciones/drive.ts`, `DriveDocumentalSgc.tsx`, `F20Control.tsx`, `convex/sgc/drive.ts`), Acta de Inicio F-PSEA-19 (`f-psea-19/{actions.ts,page.tsx,ActaArchivos.tsx}`, `convex/sgc/actaInicio.ts`), Relación de Instrumentos F-PSEA-21 (`f-psea-21/{actions.ts,page.tsx,InstrumentosEditor.tsx}`, `convex/sgc/instrumentosRonda.ts`), versiones oficiales de documentos SGC (`dashboard/sgc/documentos/{actions.ts,[id]/page.tsx,[id]/versiones/[versionId]/download/route.ts}`, `convex/sgc/documentos.ts`, `convex/sgc/maestro.ts`), y proxy de archivos SGC (`src/app/api/sgc/archivos/[tipo]/[id]/[archivo]/route.ts`, `src/server/sgc/descargas.ts`).
- Regla común de visibilidad de definitivos (`src/server/sgc/drive-visibility.ts`, `convex/sgc/shared.ts:178-196`): bloquea F-PSEA-20, carpetas y estados `retirado`/`reemplazado`/`no_aplica`, y `mismoBinarioActaRecurso` cubre el doble `archivoId` posmigración de F-PSEA-19.
- Acceso de rol `consulta` a versiones oficiales públicas (`documentoSgcPublicoParaConsulta` en `convex/archivos/index.ts:73-82`) y admisión de `.md`/`.txt` mediante `TIPOS_DOCUMENTO_SGC` en `iniciarSubidaVersionOficialAction`.
- Compensación de archivos huérfanos (`src/server/archivos-compensacion.ts`) comprobando `descartado: true` afirmativo antes de avisar o descartar.
- API de agentes (`src/server/agent-router/{archivos.ts,index.ts}`, `convex/agent/{index.ts,archivos.ts,sgc.ts,sgcMutations.ts}`): enrutado correcto a `anyApi.agent.index`, subida a Drive, inserción compartida vía `insertarVersionEvidenciaVigente`, rechazo de `storageId` nuevo y descargas por `/api/archivos/<id>`.

### Puntos fuertes
- Coherencia end-to-end entre UI (trozos vía `SubidaArchivo`/`CampoArchivo`), server actions, validaciones Convex y proxy de descarga.
- Cierre limpio de permisos para F-PSEA-19 posmigración (`mismoBinarioActaRecurso`), definitivos retirados (`definitivoSgcVisibleParaParticipante`) y rol `consulta`.
- Ruta de agentes alineada con el resto del SGC (sin escribir en `_storage` y compartiendo lógica de versionado).

### Hallazgos

#### Menor
1. **`registrarVersionOficialConfig` en `convex/sgc/maestro.ts` no valida el tope de 10 MB en Convex**
   - **Ubicación:** `convex/sgc/maestro.ts:375-386` (en contraste con `convex/sgc/documentos.ts:210` y `src/app/(protected)/dashboard/sgc/documentos/actions.ts:144`).
   - **Qué falta:** Mientras `registrarDocumentoSgcVersionConfig` (`documentos.ts:210`) rechaza archivos mayores a `10 * 1024 * 1024` bytes y `iniciarSubidaVersionOficialAction` (`actions.ts:144`) aplica el mismo límite en Next, `registrarVersionOficialConfig` (`maestro.ts:375-386`) no comprueba `args.size > 10 * 1024 * 1024` (solo queda protegido por el tope global de 100 MiB en `crearArchivoPendiente`).
   - **Cómo verificarlo:** Comparar `convex/sgc/documentos.ts:209-214` con `convex/sgc/maestro.ts:375-382`.
   - **Corrección concreta:** Añadir `if (args.size > 10 * 1024 * 1024) throw new Error('El archivo excede el limite de 10 MB.')` en `registrarVersionOficialConfig`.

*(Nota: el script CLI de carga masiva de versiones SGC `scripts/upload-sgc-document-versions.mjs` presenta un fallo importante al ejecutarse con Node debido a cambios en `convex/_lib/driveNode.ts`; dado que su migración y verificación pertenecen explícitamente al bloque F4/F5, el hallazgo se contabiliza y detalla en **F4** para no penalizar dos veces el mismo defecto.)*

---

## F3 — PT, certificados, fichas/ARL, casos y migración de `_storage` (Nota: 9.0)

### Resumen de lo comprobado
- **Resultados PT e informe general:** `src/app/(protected)/dashboard/rondas/[id]/resultados/actions.ts`, `src/server/rondas/resultados.ts`, `convex/pt/scores.ts`, `src/app/(protected)/ronda/[codigo]/resultados/informe/route.ts`. Subida por trozos (máx. 20 MB PDF), compensación en caso de fallo, retiro del informe anterior al reemplazar y acceso delegado a `publicadoPorEntidad.ptEvaluaciones`.
- **Certificados PT:** `convex/pt/certificates.ts`, `convex/pt/certificate_generation.ts`, `convex/_lib/driveNode.ts`, `src/app/(protected)/ronda/[codigo]/resultados/certificado/route.ts`. Sin fallback a `ctx.storage.store`, carpeta `Certificados` resuelta y persistida una vez en `rondas.certificadosDriveFolderId` mediante `prepareBatch` (con invalidación automática ante 404/papelera), reserva exclusiva de `intentoActivo`, TTL de 10 min (`GENERACION_TTL_MS`), lotes de 200 (`TAMANO_LOTE_CERTIFICADOS`), relectura autoritativa tras error en `markResultDrive` (`decidirAccionTrasErrorConfirmacion`, B2) y resumen/reintento por ronda (`getRoundCertificatesSummary`, `retryRoundCertificates`).
- **Fichas y soportes ARL:** `convex/fichas/index.ts`, `src/app/api/fichas/[fichaId]/acompanantes/[acompananteId]/arl/route.ts`, `src/app/(protected)/ronda/[codigo]/registro/{actions.ts,FormularioRegistro.tsx}`, `src/app/(protected)/dashboard/rondas/[id]/participantes/[pid]/ficha/{actions.ts,FichaAdminEditor.tsx}`. Subida por trozos a Drive (máx. 10 MB PDF), derivación de metadatos desde `archivos` (`validarYNormalizarArchivosArl`), prohibición de mezclar `archivoId` con `storageId` ajeno, retiro de ARL reemplazados/eliminados (`retirarArlDesvinculados`) y cero exposición de URLs firmadas al cliente (heredados servidos vía proxy Next).
- **Casos PT y expediente ZIP:** `convex/pt/cases.ts`, `src/app/(protected)/ronda/[codigo]/casos/{actions.ts,[casoId]/documentos/[versionId]/route.ts,[casoId]/expediente.zip/route.ts}`, `src/app/(protected)/dashboard/rondas/[id]/casos/[casoId]/documentos/[versionId]/route.ts`. Validación previa de caso/pertenencia/estado antes de tocar Drive (`casoParaSubida`), carpeta nombrada con `caso.codigo`, compensación si falla el registro, y tope agregado de 50 MB en `expediente.zip` (`LIMITE_BYTES_EXPEDIENTE_ZIP`) tanto por tamaño declarado como leído.
- **Migración en 3 fases:** `convex/archivos/migracion.ts`, `convex/migrations.ts`, `convex/archivos/index.ts:460-1002`, `src/server/files.ts:740-1470`, `src/app/api/admin/archivos/migrar-heredados/route.ts`. Fase 1 idempotente con `dryRun` fiable (`sinBinario` y `superaLimiteTamano`) e inventario global paginable (`resumenMigracionTodasLasTablas`); Fase 2 con `.paginate()` + manejo de `SplitRequired`, corte por bytes sin saltar elementos, reserva atómica con TTL (`reclamarCopiaADrive`), verificación MD5/SHA-256 con fallback `files.get`, y relectura B2 antes de enviar a papelera; Fase 3 en dos pasos con rol `admin` estricto, `candidatosDepuracionStorage`, verificación en Drive por miembro de grupo, `verificarReferenciasStorage` indexado y fail-closed en las 17 referencias de dominio, `depurarStorageMigrado` con revalidación atómica y flujo `reverificarSinResumen` sin borrado.

### Puntos fuertes
- Diseño sobresaliente de la migración en 3 fases: protección de binarios compartidos entre múltiples tablas, revalidación atómica antes de `ctx.storage.delete`, gestión de `SplitRequired` y `reverificarSinResumen` para regularizar copias previas.
- Generación de certificados altamente resiliente frente a carreras de carpetas, trabajos duplicados y pérdida de respuesta tras `markResultDrive`.
- Flujos de ARL y casos bien cerrados, sin fugas de URLs firmadas ni creación prematura de carpetas en Drive.

### Hallazgos

#### Menor
1. **Binarios descartados en la generación de certificados no entran en la cola reintentable `papeleraPendiente`**
   - **Ubicación:** `convex/pt/certificates.ts:241-251,304-315` y `convex/pt/certificate_generation.ts:199,215,224`.
   - **Qué falla:** Cuando `markFailed` o `markResultDrive` (`retirarDescartado`) marcan un `archivo` con `driveFileId` como `retirado` (por intento perdedor, archivo pendiente caducado o fallo posterior a la subida), no asignan `papeleraPendiente: true` / `papeleraIntentos: 0`. La acción `certificate_generation.ts` solo intenta un `moverAPapeleraDrive(subidoDriveFileId).catch(() => {})` sin persistir el error; si Drive falla transitoriamente en ese instante, el PDF descartado queda huérfano en Drive de forma permanente sin ser reintentado por `procesarPapeleraPendiente`.
   - **Cómo verificarlo:** Revisar los `ctx.db.patch` de `archivos` en `markFailed` (`certificates.ts:244-250`) y `retirarDescartado` (`certificates.ts:306-313`), y los `.catch(() => {})` de `certificate_generation.ts:199,215,224`.
   - **Corrección concreta:** Marcar `papeleraPendiente: true, papeleraIntentos: 0, papeleraError: null` al retirar un registro con `driveFileId` en `markFailed` y `retirarDescartado`, y solo llamar a `marcarPapeleraCompletada` cuando `moverAPapeleraDrive` tenga éxito en `certificate_generation.ts` (o delegar el envío a papelera directamente en la cola `procesarPapeleraPendiente`).

2. **Duplicación de clases de error HTTP en `convex/_lib/driveNode.ts`**
   - **Ubicación:** `convex/_lib/driveNode.ts:38-44` (`DriveNodeHttpError`) y `convex/_lib/driveNode.ts:256-264` (`DriveHttpError`).
   - **Qué falla:** El mismo archivo declara dos clases de error casi idénticas (`DriveNodeHttpError` lanzada por `buscarArchivosPorCalaireId` y `moverAPapeleraDrive`; `DriveHttpError` lanzada por `subirArchivoDrive` y comprobada por `esErrorCarpetaPadreInvalida`). Además de la duplicación innecesaria, ambas emplean *parameter properties* que rompen la ejecución bajo Node strip-only (ver hallazgo importante en F4).
   - **Cómo verificarlo:** Comparar líneas `38-44` y `256-264` de `convex/_lib/driveNode.ts`.
   - **Corrección concreta:** Unificar ambas clases en una única clase `DriveNodeHttpError` (exportando alias si algún test importa `DriveHttpError`), declarando `readonly status: number` como propiedad explícita de clase en lugar de *parameter property*.

3. **Simetría de validación de `rondaId` en `publicadoPorEntidad.ptEvaluaciones`**
   - **Ubicación:** `convex/archivos/index.ts:46-50` frente a `convex/archivos/index.ts:40-44,51-55`.
   - **Qué falta:** Mientras `sgcDriveRecursos` y `sgcActasInicio` comprueban explícitamente `recurso.rondaId !== archivo.rondaId` y `acta.rondaId !== archivo.rondaId`, `ptEvaluaciones` no verifica `evaluacion.rondaId === archivo.rondaId`. Aunque `registrarInformeGeneral` y `migracion.ts` fijan `rondaId` consistentemente, conviene mantener la misma defensa en profundidad en los tres resolvers.
   - **Cómo verificarlo:** Comparar `convex/archivos/index.ts:40-55`.
   - **Corrección concreta:** Añadir `evaluacion.rondaId === archivo.rondaId` en la condición de `publicadoPorEntidad.ptEvaluaciones`.

---

## F4 — Pendientes de Ola F, cierre de seguridad, script de carga y pruebas (Nota: 8.0)

### Resumen de lo comprobado
- Verificación uno a uno de los 17 hallazgos de `_workspace/progreso/REVISION-F-gemini.md` (#1–#17): **todos los 17 están cerrados en el código actual** (ver tabla detallada abajo).
- Comprobación de reglas transversales y guardas automáticas:
  - `src/server/sin-convex-storage.test.ts`: garantiza cero `storage.store(` / `storage.generateUploadUrl(` en `convex/**`, verifica por AST que todo handler que invoca `urlDeRef` o `.storage.getUrl` comience con `await exigirServidor(`, y valida la paridad de `.env.example` con las variables usadas en código.
  - `src/frontera-cliente-servidor.test.ts`: garantiza por AST que ningún módulo `'use client'` arrastre valores de `@/server/*` o `server-only` (incluyendo `import('...')` dinámicos).
  - `next.config.ts`: fija `experimental.serverActions.bodySizeLimit: '4mb'` y todos los formularios de documentos/evidencias/informes/casos/ARL pasan por subida por trozos.
- Inspección de `scripts/upload-sgc-document-versions.mjs`, `scripts/lib/sgc-document-versions.mjs`, `scripts/lib/sgc-document-versions.test.mjs`, `package.json` y `convex/_lib/driveNode.ts`.
- Contraste de fidelidad de `_workspace/progreso/F1.md`–`F5.md` frente al código real.

### Puntos fuertes
- Cierre completo y verificable de los 17 hallazgos de `REVISION-F-gemini.md`, incluyendo los 3 críticos de seguridad y los 5 altos.
- Suite de pruebas extensa y bien orientada a regresiones reales (**68 archivos, 466 pruebas**, incluyendo pruebas AST de frontera cliente/servidor, prohibición de escrituras en `_storage` y obligatoriedad de `exigirServidor`, además de tests con DOM simulado para `SubidaArchivo` y `CampoArchivo`).
- Documentación operativa y variables de entorno (`.env.example`, `F5.md`) claras sobre pasos manuales de despliegue y migración.

### Hallazgos

#### Importante
1. **`pnpm sgc:upload-document-versions` (`scripts/upload-sgc-document-versions.mjs`) falla al arrancar bajo Node por sintaxis TS incompatible y un `import` sin extensión en `convex/_lib/driveNode.ts`**
   - **Ubicación:** `package.json:23`, `scripts/upload-sgc-document-versions.mjs:9`, `convex/_lib/driveNode.ts:4,39,258`.
   - **Qué falla:** `package.json:23` ejecuta el cargador oficial de versiones SGC con `node scripts/upload-sgc-document-versions.mjs`, que en la línea 9 importa directamente `../convex/_lib/driveNode.ts` confiando en el soporte strip-only de TypeScript en Node ≥ 22.18. Sin embargo, los ajustes de la rama `0bd3a12..838b6a2` introdujeron dos incompatibilidades fatales para Node en `convex/_lib/driveNode.ts`:
     1. **Parameter properties en dos constructores:** `DriveNodeHttpError` (`driveNode.ts:39`) y `DriveHttpError` (`driveNode.ts:258`) usan `constructor(public readonly status: number, message: string)`, sintaxis que Node rechaza inmediatamente en modo strip-only con `SyntaxError [ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX]: TypeScript parameter property is not supported in strip-only mode`.
     2. **Importación ESM sin extensión:** `driveNode.ts:4` hace `import { compararCarpetasDrive } from '../../src/lib/archivos'` (sin `.ts`). Incluso tras eliminar las *parameter properties*, Node ESM falla con `ERR_MODULE_NOT_FOUND` (a diferencia de `scripts/lib/sgc-document-versions.mjs:3`, que sí incluye `.ts`).
     - Como consecuencia, `pnpm sgc:upload-document-versions` (incluso con `--dry-run`) aborta antes de ejecutar `main()`. Ni `tsc`, ni `eslint`, ni Vitest detectaron esta regresión porque transpilan TypeScript en lugar de ejecutar el módulo bajo Node nativo.
   - **Cómo reproducirlo / verificarlo:** En el worktree, ejecutar en solo lectura:
     ```bash
     node --input-type=module -e "await import('./convex/_lib/driveNode.ts')"
     ```
     Resultado observado (Node v26.5.0):
     `SyntaxError [ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX]: TypeScript parameter property is not supported in strip-only mode` en `convex/_lib/driveNode.ts:39`.
   - **Corrección concreta:**
     1. En `convex/_lib/driveNode.ts`, reemplazar `constructor(public readonly status: number, ...)` por declaración explícita de campo (`readonly status: number;` + `this.status = status`) y unificar `DriveNodeHttpError`/`DriveHttpError`.
     2. Resolver la importación en `convex/_lib/driveNode.ts:4` de forma compatible tanto con Node ESM como con el bundler de Convex (p. ej. usar extensión `.ts` si Convex y `tsc` con `allowImportingTsExtensions` lo admiten, o extraer un módulo compartido `.mjs` / copiar el comparador trivial de 3 líneas en `driveNode.ts` para no depender de resolución sin extensión en Node).
     3. Verificar que `node --input-type=module -e "import('./convex/_lib/driveNode.ts')"` carga sin error.

#### Menor
1. **Cobertura insuficiente en `scripts/lib/sgc-document-versions.test.mjs` y desfase en `F5.md`**
   - **Ubicación:** `scripts/lib/sgc-document-versions.test.mjs:100-110`, `_workspace/progreso/F5.md` (sección H3/verificación).
   - **Qué falta:** El test de `upload-sgc-document-versions` solo lee el archivo `.mjs` como texto plano (`readFileSync`) y prueba `sgc-document-versions.mjs` de forma aislada bajo Vitest; no comprueba que Node pueda cargar el grafo de importaciones real del script (`driveNode.ts` incluido). Por eso `F5.md` dio por verificada la robustez del script pese a que los cambios en `driveNode.ts` lo habían roto en ejecución con `node`.
   - **Cómo verificarlo:** Revisar `scripts/lib/sgc-document-versions.test.mjs:100-110`.
   - **Corrección concreta:** Añadir una prueba en `sgc-document-versions.test.mjs` que ejecute un subproceso `node --input-type=module -e "await import('./convex/_lib/driveNode.ts')"` (sin llamar a Drive ni a Convex) y verifique código de salida `0`.

---

## Estado de los hallazgos #1–#17 de `REVISION-F-gemini.md`

| # | Hallazgo de `REVISION-F-gemini.md` | Estado | Evidencia en el código (`838b6a2`) |
|---|------------------------------------|--------|------------------------------------|
| 1 | IDOR y XSS almacenado vía `crearArchivoPendiente` + `confirmarArchivo` públicos | **cerrado** | `exigirServidor` (`convex/archivos/servidor.ts`, `convex/archivos/index.ts:137-271`), validación de `esTipoArchivoAdmitido` y `TAMANO_MAXIMO_POR_DEFECTO`, verificación de `appProperties.calaireArchivoId` (`src/server/files.ts:183-206`), y `CSP: default-src 'none'; sandbox` + `TIPOS_EN_LINEA` (`src/server/files.ts:498-521`). |
| 2 | SSRF autenticado vía `registrarSesionSubida` | **cerrado** | `registrarSesionSubida` exige `exigirServidor` y `esUrlSesionDrive` (`convex/archivos/index.ts:207-220`); `google-drive.ts:406,425` vuelve a validar `assertDriveSessionUrl` y usa `redirect: 'manual'`. |
| 3 | Filtración de `driveSesionUrl`, `driveFileId` y `storageUrl` vía `sesionSubida` y `accesoArchivo` | **cerrado** | Ambas exigen `exigirServidor` (`convex/archivos/index.ts:226,417`); prueba AST en `src/server/sin-convex-storage.test.ts:41-61` verifica que todo lector con `urlDeRef`/`storage.getUrl` ejecute `await exigirServidor(` al inicio. |
| 4 | Participante puede retirar archivos ya vinculados/enviados | **cerrado** | `exigirPermisoRetiro` (`convex/archivos/index.ts:127-135`) prohíbe a no gestores retirar si `archivo.entidadId` existe o `subidoPor !== identity.subject`, y `soloSinVincular` nunca permite retirar archivos vinculados. |
| 5 | Participante descarga definitivo SGC tras retirado/reemplazado/`no_aplica` | **cerrado** | `publicadoPorEntidad.sgcDriveRecursos` y `sgcActasInicio` (`convex/archivos/index.ts:40-55`) delegan en `definitivoSgcVisibleParaParticipante` (`convex/sgc/shared.ts:186-196`), que usa `esRecursoVisibleParaParticipante`. |
| 6 | Vías activas escribiendo nuevos archivos en Convex Storage | **cerrado** | Eliminado fallback `ctx.storage.store` en `convex/pt/certificate_generation.ts:129`; eliminadas las 4 mutaciones `generateUploadUrl`; `exigirArchivoNuevo` rechaza `storageId` en dominios; API de agentes migrada a Drive (`src/server/agent-router/archivos.ts`); blindado por `src/server/sin-convex-storage.test.ts`. |
| 7 | Regresión SGC oficial: rol `consulta` recibe 404 y rechazo de `.md`/`.txt` | **cerrado** | `documentoSgcPublicoParaConsulta` (`convex/archivos/index.ts:73-82`) autoriza rol `consulta` en documentos públicos; `iniciarSubidaVersionOficialAction` (`src/app/(protected)/dashboard/sgc/documentos/actions.ts:142-149`) usa `TIPOS_DOCUMENTO_SGC` (incluye `.md`/`.txt`). |
| 8 | `uploadCaseDocumentAction` crea carpetas/archivos en Drive antes de validar el caso | **cerrado** | `casoParaSubida` (`src/app/(protected)/ronda/[codigo]/casos/actions.ts:27-37`) valida ronda, participante, pertenencia y estado editable antes de `iniciarSubidaSegura`, usa `caso.codigo` y retira el huérfano en `catch` (`actions.ts:70-74`). |
| 9 | Bucle infinito en `308` sin avance y fallo con archivos de 0 bytes en fase 2 | **cerrado** | Avance estricto y `maximoVueltas` en `src/server/files.ts:436-455,610-618,718-724` y `src/lib/subir-archivo.ts`; archivos heredados `tamano <= 0` se registran como fallidos sin enviar `Content-Range` inválido (`src/server/files.ts:953-956`). |
| 10 | Falta de idempotencia en reintento del último trozo y mal manejo de `404`/`410` | **cerrado** | `sesionSubida` devuelve `{ completo: true, tamano }` para archivos ya activos del mismo subidor (`convex/archivos/index.ts:235-238`); `subirTrozo` responde `completo` si coincide el fin (`src/server/files.ts:378-381`) y traduce `404`/`410` de Drive a `410` descartando la subida pendiente (`files.ts:428-433`). |
| 11 | `PUT /api/archivos/subidas/[uploadId]` acepta `X-Inicio-Trozo` ausente como `0` y no acota cuerpo sin `Content-Length` | **cerrado** | `src/app/api/archivos/subidas/[uploadId]/route.ts` exige `/^\d+$/` en `x-inicio-trozo` y lee el cuerpo en streaming con tope `TAMANO_TROZO` (`leerCuerpoConLimite`). |
| 12 | Carrera de carpetas en certificados en lote y búsqueda defectuosa en `driveNode.ts` | **cerrado** | `prepareBatch` resuelve y guarda `rondas.certificadosDriveFolderId` una vez antes del lote (`convex/pt/certificate_generation.ts:44-84`); `driveNode.ts` verifica `!busqueda.ok`, soporta `GOOGLE_DRIVE_SHARED_DRIVE_ID`, sanea segmentos y desempata con `compararCarpetasDrive`; `files.ts` coalescea promesas en vuelo. |
| 13 | Migración `_storage`: `dryRun` no informa `sinBinario` y fase 2 se atasca en fallos permanentes | **cerrado** | `procesarFilasTabla` consulta `ctx.db.system.get(storageId)` también en `dryRun` (`convex/archivos/migracion.ts:214-240`); fase 2 pagina con `.paginate()` + `SplitRequired` + corte por bytes sin saltar elementos (`convex/archivos/index.ts:499-586`, `src/server/files.ts:785-895`). |
| 14 | Subidas por Server Action limitadas a 1 MB por defecto | **cerrado** | Los 5 formularios migrados a `<SubidaArchivo>` / `<CampoArchivo>` por trozos de 4 MiB y `next.config.ts:8` fija `serverActions: { bodySizeLimit: "4mb" }`. |
| 15 | `authkitProxy` intercepta `/api/archivos/*` en vez de devolver `401` JSON | **cerrado** | `src/proxy.ts` incluye `/api/archivos/:path*` en `unauthenticatedPaths`; `withAuth()` en `src/server/files.ts` devuelve `401` JSON. |
| 16 | Validación inconsistente de `contentType` y `size` al vincular archivos | **cerrado** | `exigirMetadatos` y `validarYNormalizarArchivosArl` contrastan tipo y tamaño reales de `archivos` en `cases.ts`, `scores.ts`, `fichas/index.ts`, `evidencias.ts`, `maestro.ts`, `documentos.ts`, `actaInicio.ts`, `drive.ts` e `instrumentosRonda.ts` *(salvo el detalle menor del tope de 10 MB en `maestro.ts`)*. |
| 17 | Accesibilidad y manejo de estado en `SubidaArchivo` | **cerrado** | Foco devuelto al input al cancelar, limpieza de `inputRef.current.value` en rechazo por tamaño, WCAG 2.5.3 (*Label in Name*) en etiquetas accesibles y compensación si falla `onSubido` (`src/components/ui/SubidaArchivo.tsx`, `CampoArchivo.tsx`). |

---

## Qué haría falta para un 9 o más

La media global actual es **8.80**, con F1 (9.0), F2 (9.2) y F3 (9.0) ya en nivel de producción. El único punto que impide superar el 9 global (y llevar F4 ≥ 9) es la regresión en el script de carga SGC introducida en `convex/_lib/driveNode.ts`. Lista priorizada:

1. **(Prioridad 1 — corrige el único hallazgo importante y sube F4 y la media por encima de 9):** Reparar `convex/_lib/driveNode.ts` para que sea cargable directamente por Node strip-only desde `scripts/upload-sgc-document-versions.mjs`:
   - Reemplazar las *parameter properties* (`public readonly status: number`) en líneas `39` y `258` por campos de clase explícitos y unificar `DriveNodeHttpError` / `DriveHttpError`.
   - Resolver el `import` sin extensión `../../src/lib/archivos` (`driveNode.ts:4`) para que funcione tanto en Node ESM como en el bundler de Convex.
   - Añadir en `scripts/lib/sgc-document-versions.test.mjs` una prueba smoke de carga real con `node --input-type=module` sobre `convex/_lib/driveNode.ts` para impedir futuras regresiones.
2. **(Prioridad 2 — mejoras menores de cierre limpio):**
   - Marcar `papeleraPendiente: true` al retirar registros `archivos` con `driveFileId` en `convex/pt/certificates.ts` (`markFailed` y `retirarDescartado`) para que los PDF descartados entren en la cola reintentable de papelera si falla el borrado inmediato.
   - Añadir `.index('by_csvArchivoId', ['csvArchivoId'])` a `ptEvaluaciones` en `convex/schema.ts` y comprobarlo en `buscarReferenciasDominio` (`convex/archivos/limpieza.ts`).
   - Añadir el tope `10 * 1024 * 1024` en `registrarVersionOficialConfig` (`convex/sgc/maestro.ts`), la firma binaria de `image/webp` en `validarFirma` (`src/server/files.ts`), el descarte en `catch` dentro de `subirArchivoServidor` (`src/server/files.ts`) y la comprobación `evaluacion.rondaId === archivo.rondaId` en `convex/archivos/index.ts`.
