# Evaluación pre-cierre — Ola F — tercera ronda — claude-opus-5.5

| Sección | Nota (1-10) |
|---------|-------------|
| F1 | 8.6 |
| F2 | 8.3 |
| F3 | 8.2 |
| F4 | 8.3 |
| **Global (media)** | 8.35 |

Árbol evaluado: rama `fix/olaF-pre-fin`, commit `7985793`, en el worktree `/home/w421/.t3/worktrees/calaire-app/fix-olaF-pre-fin`. Contrasté el código de `src/`, `convex/`, `scripts/` y `tests` con `DIAGNOSTICO.md` §4.6, el plan §7, los reportes `F1.md`–`F5.md` y `REVISION-F-gemini.md`. Siguiendo el brief, no leí ninguna otra evaluación de `pre_fin_ev/`.

## Comprobaciones ejecutadas (solo lectura)

| Comprobación | Resultado |
|---|---|
| `pnpm test` (una ejecución) | 71/71 archivos y 557/557 pruebas, código 0, 6,51 s. Coincide con lo que afirma F5. |
| `pnpm lint` | Código 0. |
| `npx tsc --noEmit --incremental false` | Código 0 (solo un aviso de configuración de npm). |
| `pnpm sgc:validate-documents` | Código 0. Valida F-PSEA-19, F-PSEA-20 y F-PSEA-21. |
| `git status` después de ejecutarlas | El árbol sigue limpio. |
| Búsqueda de `generateUploadUrl` / `storage.store` en `convex/` y `src/` (sin pruebas ni generados) | Ninguna coincidencia. Las únicas escrituras sobre `_storage` son los `ctx.storage.delete` de la depuración (`convex/archivos/index.ts:1073`, `:1190`, `:1303`). |

No ejecuté migraciones, `convex run/dev/deploy`, `build`, e2e ni llamadas a Drive, como exige el brief.

---

## F1 — Servicio común de archivos

### Qué comprobé
- **`src/server/files.ts` (742 líneas).**
  - `iniciarSubida` valida nombre, tipo, tamaño y carpeta, invalida la ruta si el padre devuelve 404 y retira el pendiente si falla la sesión (`:295-356`).
  - `subirTrozo` cubre la idempotencia del último trozo, la consulta `bytes */total` y la recuperación por `calaireArchivoId` tras un 404/410. Valida el avance y la firma inicial (`:389-464`).
  - `retirar` aplica la papelera reintentable (`:482-513`).
  - `abrirDescarga`/`servirAcceso` verifican el vínculo de `appProperties` y responden con `attachment`, `nosniff`, `no-store` y `Range`/`Content-Range`/`Accept-Ranges` del origen (`:521-572`, `:685-692`).
- **`convex/archivos/servidor.ts`.** Secreto compartido de 32 caracteres o más, comparado en tiempo constante sobre SHA-256. Todas las funciones públicas de `convex/archivos/index.ts` empiezan con `exigirServidor`.
- **`convex/archivos/index.ts:120-150`.** `evaluarAccesoArchivo` devuelve el origen `equipo` o `participante`. Solo se cachea el del equipo (`:465`, `files.ts:175`).
- **`src/lib/subir-archivo.ts`.** Tope absoluto de peticiones, espera exponencial con `signal`, 409 con `recibidos`, 410 sin reintento y descarte si se cancela durante el inicio.
- **`src/server/files-http.ts:21-46`.** Cuerpo acotado aunque falte `Content-Length`. `src/app/api/archivos/subidas/[uploadId]/route.ts:13` exige `X-Inicio-Trozo` con `^\d{1,15}$`.
- **`src/components/ui/SubidaArchivo.tsx`.** Foco en «Cancelar» al empezar la subida y devolución del foco al terminar o cancelar. Estado «registrando» enfocable y sin botón de cancelar, `role=status`/`alert`, nombre accesible que empieza por el texto visible (WCAG 2.5.3) y descarte del archivo si `onSubido` falla.

### Puntos fuertes
- Separación clara entre Next (secreto + token del usuario) y Convex (identidad + autorización por entidad). El navegador nunca ve `driveFileId`, la URL de sesión ni la URL firmada.
- El vínculo binario↔registro (`appProperties.calaireArchivoId`, `files.ts:190-199`) cierra de raíz la lectura arbitraria de Drive.
- La protección contra SSRF está a la vez al guardar la URL (`esUrlSesionDrive`, `index.ts:234`) y al usarla (`google-drive.ts:417`, `:435`), con `redirect: 'manual'`.
- Las pruebas de comportamiento sobre el handler de descarga (200/206/416/401) y los componentes con DOM simulado son sólidas.

### Hallazgos

**Importantes**
1. **Carrera de carpetas homónimas entre instancias (sin resolver).** En `src/server/files.ts:212-220` y `convex/_lib/driveNode.ts:149-165`, buscar y crear siguen siendo dos llamadas separadas. Dentro de una instancia se comparte la promesa en vuelo (`files.ts:235-253`), pero dos lambdas de Vercel (o una lambda y la action de Convex) que resuelven la misma ruta nueva pueden crear dos carpetas. La relectura «adopta la más antigua» solo hace converger a las llamadas siguientes: los binarios ya subidos quedan repartidos entre carpetas.
   - *Cómo verificarlo:* leer las líneas citadas. Ninguna prueba simula dos instancias, porque `limpiarCacheCarpetas` reinicia el estado de una sola.
   - *Corrección:* persistir en Convex un registro `carpetasDrive` por ruta canónica, con reserva transaccional (mutación que reserva la ruta, crea en Drive y confirma), igual que ya se hace con `rondas.certificadosDriveFolderId`. Alternativa: reconciliar después moviendo los hijos a la carpeta canónica.
2. **El permiso del equipo sobrevive hasta 30 s a un retiro hecho desde otra instancia.** `files.ts:145` y `:175-178` cachean el acceso del equipo. `olvidarPermisos` (`:165`) solo limpia la instancia que ejecuta `retirar`. Está documentado en F5, pero sigue siendo una revocación diferida para archivos internos (actas, ARL vistas por el equipo).
   - *Corrección:* bajar el TTL a unos 5 s o guardar en la caché la versión del registro (`_creationTime` + `estado`) y revalidarla con una consulta ligera.

**Menores**
3. **DOCX y XLSX comparten firma (`PK`).** `files.ts:362-363`: un `.xlsx` declarado como DOCX (o al revés) pasa la validación. El riesgo es bajo porque la descarga es `attachment` + `nosniff`.
   - *Corrección:* inspeccionar el directorio central del ZIP y exigir `word/document.xml` o `xl/workbook.xml` en el primer trozo, o al menos `[Content_Types].xml`.
4. **Traducción de errores de Convex por expresiones regulares amplias.** `files.ts:93` convierte en 403 cualquier mensaje que contenga «acceso». `files.ts:97` convierte en 404 los errores de validación de argumentos («Validator», «ArgumentValidationError»), lo que oculta fallos de contrato como «Archivo no encontrado». Es frágil de mantener ahora que existen `errorArchivo` y `ConvexError` estructurados.
   - *Corrección:* devolver solo errores estructurados desde Convex y, para el resto, responder 500 con registro en log.
5. **`leerBinarioHeredado` y `leerArchivo` materializan el cuerpo entero sin tope propio** (`files.ts:638-641`, `:737-742`). Los consumidores (ZIP, fotos de F-PSEA-21) comprueban el presupuesto después de cada lectura (`expediente.zip/route.ts:56-63`). Con los límites de dominio (15 MB por documento de caso) el riesgo está acotado, pero el servicio común no se protege solo.
   - *Corrección:* añadir `maxBytes` a `leerContenidoDeUrl`/`leerArchivo` y cortar el stream al superarlo.

---

## F2 — SGC

### Qué comprobé
- **Definitivos (`convex/sgc/drive.ts:544-656`).** Rechazan `storageId` nuevo, contrastan metadatos con `exigirMetadatos`, vinculan con `vincularArchivo` y retiran el definitivo anterior solo si su dueño es el mismo recurso.
- **Acta F-PSEA-19 (`convex/sgc/actaInicio.ts:154-246`).** Conserva el PDF firmado, retira el DOCX regenerable y crea un registro propio para el PDF heredado desplazado (`convex/archivos/migracion.ts:231`).
- **F-PSEA-21.**
  - `convex/sgc/instrumentosRonda.ts:213-223`: no se puede compartir una foto entre campos y la foto anterior se retira.
  - `.../f-psea-21/actions.ts:156-215`: exportaciones con lectura secuencial, tope de 50 MB, subida desde el servidor y compensación con `retirarArchivosHuerfanos`.
- **Versiones oficiales (`convex/sgc/maestro.ts:374`, `:421`).** Límite de 10 MiB en Convex y vínculo al documento. El rol `consulta` accede a los documentos públicos por `documentoSgcPublicoParaConsulta` (`convex/archivos/index.ts:96-108`).
- **Visibilidad para participantes.** `definitivoSgcVisibleParaParticipante` (`convex/sgc/shared.ts:204-217`) comprueba el estado de la ronda, el catálogo de códigos, el estado y la publicación del recurso, y equipara acta y recurso por original o huella (`:184-202`).
- **Descargas heredadas (`src/server/sgc/descargas.ts`).** Pasan por `consultarDescarga` (secreto + token): la URL firmada se resuelve en el servidor.

### Puntos fuertes
- El ciclo de vida está explícito y documentado (`convex/archivos/vinculo.ts:136-152`): qué se conserva como historial y qué se retira al reemplazarse, con la guarda del dueño para referencias compartidas.
- Los formularios compensan el archivo huérfano cuando falla el registro y no se tragan la `redirect()` de Next (`unstable_rethrow`, `esRedirectNext`).

### Hallazgos

**Importantes**
1. **Alcance de F2 incompleto respecto al plan y al diagnóstico.** El plan §7 F2 incluye `registrosSgc` y `documentoSgcAnexos`, y el DIAGNOSTICO §4.6 lista 13 tablas.
   - Para anexos y registros solo existen el esquema `...ArchivoId`, la migración (`convex/archivos/migracion.ts:84-90`) y la búsqueda inversa en la limpieza (`limpieza.ts:160-168`). No hay ninguna acción ni componente de subida (`grep -rl registrosSgc src` solo encuentra `src/server/files.test.ts`).
   - Las evidencias SGC perdieron sus acciones del portal en `0698a29` (`.../sgc/actions.ts:1`) y quedan accesibles solo por la API de agentes, con un cuerpo máximo de 4 MiB (`src/server/agent-router/archivos.ts:21`) frente a los 10 MB que admite la app.
   - *Corrección:* `SubidaArchivo` + `iniciarSubida*Action` para anexos, registros y evidencias. En agentes, sesión resumable con trozos (el mismo `/api/archivos/subidas`) para superar los 4 MiB.
2. **Historial del PDF firmado de F-PSEA-19 sin acceso visible.** Los PDF desplazados se conservan como registros `activo` (`actaInicio.ts:155`, `:240`), pero ninguna vista ni ruta los lista. La política «se conserva como historial» no tiene uso práctico y el equipo no puede auditar una sustitución.
   - *Corrección:* una consulta `historialActa` y su listado en `ActaArchivos.tsx`.

**Menores**
3. **La descarga oficial sigue bajo el middleware de WorkOS.** `src/proxy.ts:7-20` deja fuera de la autenticación del middleware las rutas `/api/...`, pero no `/dashboard/sgc/documentos/[id]/versiones/[versionId]/download`. Sin sesión, el middleware redirige antes de que el handler devuelva su 401 JSON. Además, una versión sin archivo responde con `redirect` (`download/route.ts:25`) y no con 404.
   - *Corrección:* mover el handler a `/api/sgc/documentos/...`, o añadir la ruta a `unauthenticatedPaths` y responder 404 JSON.
4. **Fotos de F-PSEA-21: el presupuesto agregado se comprueba después de cada lectura completa** (`f-psea-21/actions.ts:164-173`). Con el tope de dominio por foto el riesgo es bajo, pero se repite el patrón del hallazgo F1-5.

---

## F3 — PT, certificados, fichas/ARL, casos y migración de `_storage`

### Qué comprobé
- **Casos.**
  - `ronda/[codigo]/casos/actions.ts:32-44` valida que el caso exista, sea del participante, pertenezca a la ronda y esté en un estado editable antes de tocar Drive. La carpeta usa `caso.codigo`.
  - `convex/pt/cases.ts:272-298` reconoce la misma versión al reintentar, rechaza un archivo de otra categoría o caso con 409, valida metadatos y vincula con `vincularArchivo`.
  - El ZIP aplica un presupuesto agregado (`expediente.zip/route.ts:41-63`).
- **Informe PT.** `dashboard/rondas/[id]/resultados/actions.ts:39-71` sube por trozos y compensa. `convex/pt/scores.ts:157-159` vincula el nuevo informe y retira el desplazado. El resolver `ptEvaluaciones` exige `publicada` y `informeArchivoId === archivo._id` (`convex/archivos/index.ts:64-68`).
- **Certificados.**
  - `convex/pt/certificate_generation.ts:51-90`: `prepareBatch` persiste la carpeta y falla sin Drive (`MENSAJE_DRIVE_NO_CONFIGURADO`): ya no recurre a `ctx.storage.store`.
  - `convex/pt/certificate_generation.ts:91-200`: intento exclusivo y cola de papelera para las copias descartadas.
  - `convex/pt/certificates.ts:300-320`: registro `pendiente` con `entidadTipo` y `entidadId`.
- **Fichas/ARL.** `convex/fichas/index.ts:443-499` impide registrar un `storageId` nuevo, deriva los metadatos de `archivos`, exige PDF de 10 MB como máximo y retira los ARL desvinculados (`:502-518`). `ronda/[codigo]/registro/actions.ts:118-145` exige ronda activa antes de iniciar la subida.
- **Migración (`convex/archivos/migracion.ts`, `src/server/archivos-migracion.ts`, `src/app/api/admin/archivos/migrar-heredados/route.ts`).**
  - Fase 1 por tabla, también en seco.
  - Fase 2 con reclamo, adopción de copias previas por huellas, tope por archivo y por lote, y plazo de 240 s dentro de `maxDuration = 300`.
  - Fase 3 coteja el SHA-256 de cada copia y comprueba las referencias inversas y los enlaces persistidos.
  - Inventario de solo lectura y borrado por identificador con confirmación literal.
  - Reconciliación de `calaireArchivoId` con evidencia de contenido o tupla aprobada.
  - La ruta exige `application/json` (defensa CSRF) y el rol `admin`.

### Puntos fuertes
- La migración es conservadora: nunca borra sin comprobar SHA-256 copia↔original, sin revisar las referencias de dominio y los enlaces persistidos, y sin una espera mínima. Lo ambiguo bloquea.
- Los certificados ya no tienen ninguna vía a Convex Storage. Las carreras simuladas de generación están cubiertas en `convex/archivos-pt.test.ts`.

### Hallazgos

**Importantes**
1. **Todos los archivos de Drive subidos con F1–F3 (ya en `main`) devolverán 404 al desplegar F4 hasta reconciliarlos a mano, archivo por archivo.**
   - En `34af03f`, `git grep calaireArchivoId` no da ningún resultado: F1–F3 nunca escribió esa propiedad.
   - `verificarVinculo` (`src/server/files.ts:190-199`) exige la propiedad, y `servirAcceso` responde 404 si falta (`:542-545`).
   - La reconciliación automática exige un resumen guardado, que F1–F3 no guardaba (`src/server/archivos-migracion.ts:1084-1093`). Por tanto, *todos* esos archivos acaban en `revisionManual` y necesitan tuplas aprobadas, con un máximo de 20 por petición (`migrar-heredados/route.ts:95-121`).
   - Si `main` ya sirve a usuarios, el corte F4 supone una ventana de indisponibilidad (certificados, ARL, actas, informes) proporcional al trabajo manual.
   - *Corrección:* añadir un modo «confirmado por el propio servicio»: Drive devuelve `md5Checksum` y el registro tiene `driveFileId` confirmado por `confirmarArchivo` antes del corte. Se puede fijar automáticamente cuando el `driveFileId` del registro es único, el archivo está en `driveFolderId`, el nombre y el tamaño coinciden y `createdTime` cae dentro de `[subidoAt, confirmadoAt]`, guardando a la vez el md5 de Drive. Ese `driveFileId` no lo puso un atacante: hasta F4 solo lo escribía `subirTrozo` en el servidor, con la salvedad del hallazgo #1 de Gemini.
   - Otra opción es ensayar la fase en el entorno real antes del despliegue y estimar el volumen.
2. **La migración no se ha ejecutado en ningún entorno, ni siquiera en seco** (F5 §«No verificado»). Se desconocen los volúmenes, los binarios faltantes, la paginación real de `_storage` y los límites de lectura de los barridos de enlaces (hasta 2000 filas por tabla). La fase 2 materializa hasta 64 MiB por archivo y 200 MiB por lote en una función de Next (`src/server/archivos-migracion.ts:24-90`).
   - *Corrección:* ejecutar la fase 1 y la fase 2 en seco en desarrollo o *staging* y adjuntar los informes, y bajar `maxBytes` por defecto a un valor medido contra la memoria real de la función.
3. **El vínculo ARL no exige quién subió el archivo ni su tipo de entidad.** `convex/fichas/index.ts:477-489` acepta cualquier `archivos` activo, PDF, del mismo `rondaParticipanteId` y sin `entidadId`, y lo vincula con `ctx.db.patch` en lugar de `vincularArchivo`. Por ejemplo, un PDF de un caso PT recién subido y aún sin registrar (`entidadTipo: 'sgcCasos'`, `entidadId: null`) puede declararse como ARL. Después `addDocumentVersion` fallaría con 409 por «otro registro». Es un cruce de dominios sin impacto de confidencialidad (mismo participante), pero rompe la regla «un archivo pertenece a un solo registro» y la coherencia de `entidadTipo`.
   - *Corrección:* exigir `!archivo.entidadTipo || archivo.entidadTipo === 'fichasRegistro'` y usar `vincularArchivo`. Si el equipo sube en nombre del participante, comprobar `isViewerIdentity` o `subidoPor`.

**Menores**
4. **El resolver `ptEvaluaciones` no compara `evaluacion.rondaId` con `archivo.rondaId`** (`convex/archivos/index.ts:64-68`). Hoy no es explotable porque solo escribe el administrador y `vincularArchivo` fija la ronda (`scores.ts:157`), pero falta esa defensa en profundidad, como ya tienen `sgcDriveRecursos` y `sgcActasInicio`.
5. **La visibilidad migrada de `ptInformes` queda congelada** (`convex/archivos/migracion.ts:126-138`): un informe se migra como `participante` o `publica` según `publicado` en el momento de la fase 1, y no existe resolver de dominio para `ptInformes`. Hoy la tabla no tiene mutaciones, así que el impacto es nulo, pero si se reactivara no habría revocación.
6. **Los ARL subidos no comprueban que la ficha siga en `borrador`** (`registro/actions.ts:118-145`, solo `assertRondaActiva`). Tras enviar la ficha se pueden crear pendientes que nunca se vincularán. Los limpia el cron, pero ocupan Drive hasta 24 h.

---

## F4 — Pendientes y seguridad

### Qué comprobé
- Los hallazgos #1–#17 de la revisión de Gemini, uno por uno (tabla abajo).
- Los nueve commits de F4 y los ajustes de `0bd3a12..7985793`, en especial `6d6a0cb` (línea A) y `4d95546` (línea B), que el propio F5 reconoce sin revisión independiente posterior.
- `7ff5f2e` deja `by_csvArchivoId` definido una sola vez (`convex/schema.ts:153`).
- Los crons de abandono, huérfanos y papelera (`convex/crons.ts:11-20`) y la cola de papelera con tres búsquedas vacías espaciadas (`convex/archivos/limpieza.ts:445`).
- La fidelidad de F5: los números de prueba coinciden con mi ejecución (557/557). Las referencias de línea que revisé (`files.ts:190`, `:366`, `:709`; `index.ts:429`; `schema.ts:153`; `fichas/index.ts:445`) apuntan al código descrito. Los «parcial» y «no abordado» de F5 son honestos (carpetas, DOCX/XLSX, `argv` del importador, 4 MiB de agentes).

### Puntos fuertes
- Los tres críticos (#1–#3) quedan cerrados de forma robusta: secreto de servidor en cada función, vínculo `appProperties` y lista de destinos para las URL de sesión.
- La regla «ningún archivo nuevo en Convex Storage» está protegida por una prueba de guarda estática (`src/server/sin-convex-storage.test.ts`) y por `exigirArchivoNuevo` en cada dominio.
- F5 es un reporte de avance especialmente transparente: indica qué quedó sin revisión, sin entorno y sin ejecutar.

### Hallazgos

**Importantes**
1. **Dos commits sustanciales sin revisión independiente y nada verificado en entorno real.** `6d6a0cb` toca 51 archivos (810+/382−) y `4d95546` 9 archivos (861+/153−) de la lógica más delicada: errores estructurados, reintentos de Drive, borrado y vínculos. El propio F5 declara que no tuvieron revisión posterior. Tampoco se probaron Drive real (MD5/SHA-256 de subidas reanudables, incremento de `version` del que depende la detección de conflictos, consistencia de los listados) ni WorkOS real con las nuevas `unauthenticatedPaths`.
   - *Corrección:* revisión independiente de ambos commits y un ensayo de humo en desarrollo: subida reanudable de 10 MB, descarga con `Range`, expiración de sesión y un `PATCH` de `appProperties` comprobando el incremento de `version`.
2. **#12 sigue parcial:** véase F1-1. Los certificados persisten la carpeta, pero la primera resolución concurrente y el resto de flujos pueden duplicarla.
3. **F4 y los ajustes siguen fuera de `main`** (no es un defecto de código, pero condiciona el cierre). Junto con F3-1, el despliegue exige una secuencia operativa (reconciliar → abrir) que aún no se ha ensayado.

**Menores**
4. **El secreto de servidor viaja en `argv` del importador SGC** (`scripts/upload-sgc-document-versions.mjs:25-29`). Es visible en `ps` para otros usuarios del host.
   - *Corrección:* una `internalMutation` invocada con `convex run` (sin `servidor`), o una `httpAction` con el secreto en una cabecera leída del entorno.
5. **Fecha de corte fija en el cron de huérfanos** (`convex/archivos/limpieza.ts:21`, `CORTE_HUERFANOS_MS = 2026-11-26`). Como F4 no se ha desplegado, la fecha no coincide con el corte real. Es inocuo porque `buscarReferenciasDominio` protege lo referenciado, pero conviene que sea configurable (variable de entorno) o igual a la fecha real de despliegue.
6. **El límite de 4 MiB de la API de agentes** (`src/server/agent-router/archivos.ts:21`) y el endpoint antiguo, que devuelve 400, siguen siendo un cambio de contrato para integradores, sin un mecanismo para archivos mayores (véase F2-1).

---

## Estado de los hallazgos #1–#17 de `REVISION-F-gemini.md`

| # | Estado | Evidencia |
|---|---|---|
| 1 | **Cerrado** | `exigirServidor` en `crearArchivoPendiente`/`confirmarArchivo` (`convex/archivos/index.ts:166`, `:306`). Valida tipo, tamaño y nombre en Convex (`:172-177`). `driveFileId` con formato validado (`:314`). Vínculo `calaireArchivoId` obligatorio al servir (`src/server/files.ts:190-199`, `:542-545`). Descarga siempre `attachment` + `nosniff` (`:564-570`, `src/lib/archivos.ts:117-125`). Ya no existe vista en línea. |
| 2 | **Cerrado** | `esUrlSesionDrive` al guardar (`index.ts:234`) y antes de cada `PUT` de trozo o de estado (`google-drive.ts:417`, `:435`), con `redirect: 'manual'`. La sesión creada se valida también al recibirla (`google-drive.ts:398`). |
| 3 | **Cerrado** | `sesionSubida` y `accesoArchivo` exigen secreto (`index.ts:256`, `:429`). La URL firmada solo se resuelve en el servidor (`src/server/sgc/descargas.ts`). Los ids de Drive no salen de Next. |
| 4 | **Cerrado** | `exigirPermisoRetiro` (`index.ts:150-160`): quien no pertenece al equipo solo retira un archivo propio sin `entidadId`. `soloSinVincular` aplica la misma condición también al equipo. |
| 5 | **Cerrado** | El resolver `sgcDriveRecursos` exige `definitivo.archivoId === archivo._id` y `definitivoSgcVisibleParaParticipante` (estado, publicación, ronda) (`index.ts:56-62`, `convex/sgc/shared.ts:204-217`). El permiso del participante no se cachea (`files.ts:175`). |
| 6 | **Cerrado** | No queda ningún `generateUploadUrl` ni `storage.store` (búsqueda en `convex/` y `src/`). El certificado sin Drive falla (`certificate_generation.ts:58-64`, `:140`). `exigirArchivoNuevo` y el rechazo de `storageId` nuevo en todos los dominios (`vinculo.ts:66-69`, `fichas/index.ts:453`, `drive.ts:545-547`). Guarda estática en `src/server/sin-convex-storage.test.ts`. |
| 7 | **Cerrado** | `documentoSgcPublicoParaConsulta` (`index.ts:96-108`). Tipos SGC con Markdown y texto en el inicio de la subida (`src/app/(protected)/dashboard/sgc/documentos/actions.ts:143`). |
| 8 | **Cerrado** | `casoParaSubida` antes de Drive y carpeta con `caso.codigo` (`ronda/[codigo]/casos/actions.ts:32-60`). Retiro condicional si falla el registro (`:77`). |
| 9 | **Cerrado** | Avance estricto y tope de vueltas en el servidor (`files.ts:455-462`, `:619-635`, `:709-713`, `:723-731`) y en el cliente (`subir-archivo.ts:142-145`, `:200-203`). Los archivos vacíos se excluyen (`files.ts:717`, `archivos-migracion.ts:90`). |
| 10 | **Cerrado** | El último trozo es idempotente (`index.ts:262`, `files.ts:396-399`). Ante 404/410, busca el binario por `calaireArchivoId` y, si no aparece, responde 410 sin reintento (`files.ts:431-446`, `subir-archivo.ts:178-182`). |
| 11 | **Cerrado** | Cabecera obligatoria con expresión regular (`subidas/[uploadId]/route.ts:13-14`). `leerCuerpoAcotado` corta el stream (`files-http.ts:21-46`). |
| 12 | **Parcial** | Certificados: carpeta persistida por ronda (`certificate_generation.ts:51-90`). `driveNode` comprueba `busqueda.ok` y la unidad compartida (`driveNode.ts:127-139`). Promesas compartidas por instancia en Next (`files.ts:235-253`). Sigue la carrera buscar→crear entre instancias (`files.ts:212-220`, `driveNode.ts:149-165`). |
| 13 | **Cerrado** (en código) | La fase 1 en seco informa `sinBinario`. La fase 2 pagina con cursor y comparte criterios de exclusión entre seco y real (`archivos-migracion.ts:90`, pruebas en `archivos-migracion.test.ts:216`). No se ha ejecutado en ningún entorno (véase F3-2). |
| 14 | **Cerrado** | Los formularios de archivo usan trozos (`SubidaArchivo`/`CampoArchivo`). `bodySizeLimit: "4mb"` solo para lo que aún va por server action (`next.config.ts:4-8`). CSV de 3 MiB como máximo (`src/lib/archivos.ts:10`). |
| 15 | **Cerrado** (para `/api/*`) | `unauthenticatedPaths` incluye `/api/archivos`, `/api/admin/archivos`, `/api/sgc` y `/api/fichas` (`src/proxy.ts:15-19`). `tokenUsuario` devuelve 401 JSON (`files.ts:118-123`). La descarga oficial bajo `/dashboard` sigue con redirección (F2-3). Falta probarlo con WorkOS real. |
| 16 | **Cerrado** | `exigirMetadatos` (`vinculo.ts:85-94`) en casos (`cases.ts:286`), definitivos (`drive.ts:556`), fotos (`instrumentosRonda.ts:213`) y versiones (`maestro.ts:374`). ARL: PDF de 10 MB como máximo y metadatos tomados del registro (`fichas/index.ts:483-497`). Comprueba la firma inicial salvo DOCX/XLSX (F1-3). |
| 17 | **Cerrado** (en DOM simulado) | Foco al cancelar y al terminar, limpieza del selector al rechazar por tamaño, WCAG 2.5.3 y descarte del archivo si falla `onSubido` (`SubidaArchivo.tsx:132-176`, `:186-190`). Pruebas en `SubidaArchivo.test.tsx`. Falta probarlo en un navegador real. |

---

## Regresiones sobre las Olas A–E

Con las suites completas en verde, `lint` y `tsc` sin errores no detecté ninguna regresión verificable. Dos observaciones de comportamiento:
- **El CSV de puntajes PT ya no se archiva.** `importPtScoresAction` lo procesa como texto (`resultados/actions.ts:19-37`) y `csvArchivoId` solo se rellena al migrar lo heredado. Si la trazabilidad del CSV original formaba parte de un requisito del SGC (Olas C/D), se ha perdido ese registro para las importaciones nuevas.
- **El cambio de contrato de la API de agentes** (4 MiB y endpoint antiguo con 400) afecta a los integradores de la ola que la introdujo.

---

## Qué haría falta para un 9 o más

1. **Corte F4 sin 404 masivos (F3-1).** Fijación automática de `calaireArchivoId` para los registros confirmados por el propio servicio antes del corte, guardando el md5 de Drive. Ensayo en seco en desarrollo y volumen estimado antes de desplegar.
2. **Revisión independiente de `6d6a0cb` y `4d95546` y ensayo de humo en desarrollo** con Drive y WorkOS reales: subida reanudable, `Range`, expiración de sesión, incremento de `version` tras un `PATCH` y papelera (F4-1).
3. **Ejecutar en seco la migración en desarrollo/staging** (fases 1, 2 y 3, inventario) y adjuntar los informes. Calibrar `maxBytes` según la memoria real (F3-2).
4. **Carpetas canónicas con reserva en Convex** para cerrar #12 entre instancias y entre Next y la action de Convex (F1-1).
5. **Interfaz de subida para evidencias, anexos y registros SGC**, y subida por trozos en la API de agentes para superar los 4 MiB (F2-1, F4-6).
6. **Vínculo ARL mediante `vincularArchivo`** con comprobación de `entidadTipo` (F3-3) y comprobación de `rondaId` en el resolver `ptEvaluaciones` (F3-4).
7. **Revocación del equipo más corta o validada por versión** (F1-2), y errores de Convex solo estructurados, sin expresiones regulares (F1-4).
8. **Endurecimientos menores:** firma DOCX/XLSX por contenido del ZIP (F1-3), `maxBytes` en `leerContenidoDeUrl` (F1-5), historial visible del acta (F2-2), descarga oficial fuera del middleware o con 404 JSON (F2-3), secreto del importador fuera de `argv` (F4-4) y fecha de corte configurable (F4-5).
