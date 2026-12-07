# Evaluación pre-cierre — Ola F — Claude Fable 5.2

| Sección | Nota (1-10) |
|---------|-------------|
| F1 | 8.3 |
| F2 | 7.8 |
| F3 | 7.5 |
| F4 | 8.2 |
| **Global (media)** | 7.95 |

## Alcance y método

- Árbol evaluado: rama `diag/F4-pendientes-archivos`, commit `0bd3a12`, en el worktree `/home/w421/.t3/worktrees/calaire-app/diag-F4-pendientes-archivos` (limpio, sin cambios locales). Todas las rutas `ruta:línea` de este documento son relativas a ese worktree.
- Comprobaciones ejecutadas una sola vez en el worktree, todas en verde:
  - `pnpm test`: 256 tests en 49 archivos de Vitest (más la batería de `node --test`), 0 fallos. El reporte F4 dice «256 en 51 archivos»; la cifra de tests coincide, la de archivos no (49).
  - `npx tsc --noEmit`: sin errores.
  - `pnpm lint`: sin errores.
  - `pnpm sgc:validate-documents`: «Documentos SGC nuevos validos: F-PSEA-19, F-PSEA-20 y F-PSEA-21».
- No se ejecutó `pnpm build`, `pnpm dev`, Convex, Playwright ni ninguna llamada a Drive. Por tanto **nada de lo que sigue está verificado en navegador ni contra Drive real**: los hallazgos salen de leer el código y de los tests con Drive simulado. Donde un hallazgo depende del comportamiento real de Drive o de un navegador, lo digo.
- Hecho a tener en cuenta (no es defecto de código): F4 son 9 commits sobre `4e0bcd7` que no están en `main`. `main` contiene F1–F3 **sin** las correcciones de seguridad; los críticos #1–#3 de la revisión previa siguen presentes allí hasta que se integre esta rama.
- Regresiones sobre las Olas A–E: no encontré ninguna. F4.7 movió tres módulos puros de `src/server/rondas/` a `src/lib/rondas/` dejando reexportaciones, y `tsc` más los tests de esas olas pasan.

---

## F1 · Servicio común de archivos

### Lo comprobado
- Tabla `archivos` (`convex/schema.ts:1013-1040`) con cuatro índices; funciones en `convex/archivos/index.ts`; servicio `src/server/files.ts` con `iniciarSubida`, `subirTrozo`, `confirmarSubida`, `urlDescarga`, `retirar`, `abrirDescarga`; rutas `GET /api/archivos/[id]` y `PUT /api/archivos/subidas/[uploadId]`; cliente `src/lib/subir-archivo.ts` y componente `src/components/ui/SubidaArchivo.tsx`.
- Los cuatro puntos del plan (servicio, sesión resumable, route handler con permisos de Convex y proxy, objeto `archivo` común) están hechos.

### Puntos fuertes
- El navegador nunca recibe la URL de sesión ni el id de Drive: solo `uploadId` y `/api/archivos/<id>`.
- Regla de lectura única (`puedeVerArchivo`, `convex/archivos/index.ts:80-91`) con permiso delegado al dominio para lo que se publica.
- Descarga en streaming con `Range`, `Content-Disposition` RFC 5987 sin inyección de cabeceras (`src/lib/archivos.ts:95-103`), `nosniff`, `no-store`, y en línea solo PDF e imágenes con CSP `sandbox`.
- Subida con validación de alineación a 256 KiB, avance estricto, tope de vueltas, reintento idempotente del último trozo y 410 para sesión caducada.
- Cuerpo acotado aunque falte `Content-Length` (`src/server/files-http.ts:17-43`).
- Buena cobertura unitaria del servicio (27 tests en `src/server/files.test.ts`).

### Hallazgos

**Importante**

1. **La caché del vínculo binario↔registro se indexa solo por `driveFileId`** — `src/server/files.ts:168-176` (línea 170: `if (vinculos.has(driveFileId)) return true`).
   - Qué falla: la comprobación de `appProperties.calaireArchivoId === id` existe para que un registro con un `driveFileId` ajeno no sirva ese binario. Una vez que el archivo legítimo se descargó en una instancia, cualquier otro registro `archivos` que apunte al mismo `driveFileId` pasa la verificación sin consultar Drive. La defensa en profundidad del crítico #1 queda anulada justo para los archivos ya descargados.
   - Alcance real: hoy hace falta el secreto de servidor (o ser admin vía `marcarCopiadoADrive`, que además no valida el formato del id, `convex/archivos/index.ts:306-316`) para crear ese segundo registro, así que no es explotable por un participante. Es una segunda barrera rota, no una puerta abierta.
   - Verificación: test con dos registros A y B con el mismo `driveFileId`; descargar A y luego B; hoy B responde 200.
   - Corrección: clave `${id}:${driveFileId}`.

2. **Archivos `activo` sin vincular no se limpian nunca** — `convex/archivos/limpieza.ts:20` solo recorre `estado = 'pendiente'`.
   - Qué falla: la subida queda `activo` al terminar el último trozo, antes de que el dominio la registre. Si el usuario no envía el formulario, sube otro archivo encima, o falla el registro en una acción que no retira (ver F2-1 y F3-3), el binario queda en Drive y el registro activo para siempre. En el caso de ARL y casos son documentos con datos personales.
   - Verificación: `CampoArchivo.tsx:73-77` sobrescribe `subido.current` sin descartar el anterior; ningún job consulta `entidadId = null`.
   - Corrección: en el mismo cron, retirar y mandar a la papelera los `activo` con `entidadId` nulo y más de 24 h (requiere una action con Drive o una cola que procese Next); y descartar el archivo anterior en `CampoArchivo` al reemplazarlo.

**Menor**

3. **La reanudación confía en `bytesRecibidos` de Convex, no en el estado real de la sesión de Drive** — `src/server/google-drive.ts:358-377` no implementa la consulta de estado (`Content-Range: bytes */total`). Si Drive persiste el trozo pero falla `avanzarSubida` (`src/server/files.ts:320`), o completa el archivo y falla `confirmarSubida` (`src/server/files.ts:323`), el reintento reenvía desde un desplazamiento que Drive ya tiene. No pude comprobar cómo responde Drive (prohibido llamarlo); en el segundo caso el implementador ya reconoce que queda un binario sin registro. Corrección: ante 502 o desajuste, consultar el estado de la sesión y resincronizar.
4. **La caché de carpetas no caduca ni se invalida** — `src/server/files.ts:179`. Si alguien manda a la papelera una carpeta en Drive, la instancia sigue subiendo dentro de ella. Corrección: TTL o reintento con búsqueda nueva cuando Drive rechace el padre.
5. **Permiso cacheado 30 s tras despublicar** — `src/server/files.ts:123,147-161`. Un participante que descargó un documento puede seguir bajándolo hasta 30 s después de que el equipo lo despublique o retire desde el dominio (solo `retirar` de Next invalida, y solo en su instancia). Documentado por el implementador; aceptable, pero conviene bajarlo a 5–10 s o no cachear archivos `interna` publicados.
6. **Sin tiempo límite en las llamadas a Drive** — ningún `fetch` de `google-drive.ts` ni `files.ts` usa `AbortSignal`; una conexión colgada ocupa la función hasta el `maxDuration`.
7. **`GET /api/archivos/[id]` no tiene test propio** — solo se prueba el servicio; `src/app/api/archivos/[id]/` no contiene `route.test.ts` (sí lo tiene la ruta de subida).
8. **El tipo del archivo es el que declara el cliente** — no hay comprobación de firma del contenido. Con `nosniff`, `attachment` y CSP `sandbox` no es explotable en el navegador, pero un «PDF» puede no serlo. Corrección opcional: validar los primeros bytes del primer trozo.

---

## F2 · Archivos del SGC

### Lo comprobado
- Campos `...ArchivoId` junto a cada `...StorageId`; `convex/archivos/vinculo.ts` (`exigirArchivoNuevo`, `exigirMetadatos`, `urlDeRef`, `vincularArchivo`).
- `F20Control`, `ActaArchivos`, `InstrumentosEditor` y `FormularioRegistro` usan `<SubidaArchivo>`; definitivo de Drive y versión oficial usan `<CampoArchivo>`. El único `<input type="file">` restante fuera del componente es `FileInput.tsx`, usado para CSV que se procesan y no se almacenan.
- Lectura heredada: `urlDeRef` devuelve URL firmada de Storage cuando solo hay `storageId`.
- Regla de documentos oficiales coherente con el dominio: `consulta` solo ve documentos `publica` (`convex/sgc/shared.ts:163-169` frente a `convex/archivos/index.ts:66-77`).

### Puntos fuertes
- Todas las altas exigen `archivoId` y rechazan `storageId` con un mensaje claro.
- `vincularArchivo` impide usar un archivo subido por otro usuario o moverlo entre registros.
- La visibilidad para participantes de F-PSEA-19 y de los definitivos reutiliza la misma regla que la interfaz.

### Hallazgos

**Importante**

1. **Tres de las cuatro acciones de registro del SGC dejan el archivo huérfano si el registro falla** — `src/app/(protected)/dashboard/rondas/[id]/sgc/_acciones/evidencias.ts:18-39`, `.../sgc/_acciones/drive.ts:137-162`, `src/app/(protected)/dashboard/sgc/documentos/actions.ts:102-135`.
   - Qué falla: toman el `archivo_id` ya subido y, si la mutación de Convex rechaza (serie inexistente, tipo no admitido, versión inválida), redirigen con el error sin llamar a `retirar`. Solo la acción de casos lo hace (`.../casos/actions.ts:70`). Además `CampoArchivo` limpia el id al enviar (`CampoArchivo.tsx:50-51`), así que el usuario debe volver a subir y el primero queda en Drive.
   - Verificación: enviar el formulario de versión oficial con un `documento_id` inválido tras subir el archivo; el registro `archivos` queda `activo` con `entidadId` nulo.
   - Corrección: `retirar(archivoId, { soloSinVincular: true })` en el `catch` de las tres acciones, o un ayudante común `registrarORetirar`.

2. **Los archivos reemplazados nunca se retiran; `retirarArchivoVinculado` es código muerto** — definido en `convex/archivos/vinculo.ts:98` y sin ningún llamador (`grep -rn retirarArchivoVinculado convex src`).
   - Qué falla: al reemplazar el PDF firmado de F-PSEA-19 (`convex/sgc/actaInicio.ts:224`), el definitivo de un recurso (`convex/sgc/drive.ts:586-588`) o al regenerar las exportaciones de F-PSEA-21 (`convex/sgc/instrumentosRonda.ts:367-369`, que crea PDF y XLSX nuevos en cada exportación), el archivo anterior queda `activo`, vinculado a la misma entidad y en Drive. Los participantes no lo ven (el resolver compara el id vigente), pero el equipo sí y Drive acumula copias. El reporte F2 afirma que «las invalidaciones limpian también los `...ArchivoId`»: limpian el campo, no el archivo.
   - Corrección: decidir por tipo si lo reemplazado se conserva como historial (versiones oficiales, evidencias) o se retira (exportaciones, definitivos, DOCX generados) y aplicarlo; borrar el ayudante si no se usa.

**Menor**

3. **Exportaciones generadas en el servidor sin limpieza ante fallo** — `.../sgc/f-psea-21/actions.ts:142-157` sube PDF y luego XLSX; si falla el segundo o el registro, el primero queda activo y sin vincular. Igual en `.../sgc/f-psea-19/actions.ts:57`.
4. **`upsertDriveRecurso` no contrasta tipo y tamaño del definitivo con el registro** — `convex/sgc/drive.ts:534-588`: guarda `fileName`, `contentType` y `size` tal como llegan. La acción de Next los toma de Convex, así que hoy son correctos, pero la mutación es pública para gestores y quedó fuera de `exigirMetadatos` (hallazgo #16).
5. **`documentoSgcAnexos` y `registrosSgc` solo tienen el esquema preparado; evidencias no tiene formulario** — el plan pedía migrar esas tablas. No hay flujo de subida que migrar (comprobado: `subirEvidenciaAction` e `iniciarSubidaEvidenciaAction` solo se reexportan en `.../sgc/actions.ts:38-39`), así que es correcto, pero es «preparado», no «hecho».

---

## F3 · PT, certificados, fichas, casos y migración de `_storage`

### Lo comprobado
- Informe PT: `registrarInformeGeneral` exige `archivoId`, valida metadatos y lo vincula; visible a participantes solo con la evaluación publicada.
- Casos: validación del caso antes de tocar Drive, carpeta por `caso.codigo`, archivo del mismo participante, retiro si falla el registro.
- ARL: PDF de hasta 10 MB del mismo participante; lo heredado solo se conserva.
- Certificados: generación en action `'use node'`, registro `pendiente` antes de subir, `fallido` con mensaje claro si Convex no tiene Drive. Ya no existe `storage.store` ni `generateUploadUrl` en `convex/` (comprobado con `grep`; hay además un test guardián).
- Migración: fase 1 en `convex/archivos/migracion.ts`, fase 2 en `copiarHeredadosADrive` y `POST /api/admin/archivos/migrar-heredados`.

### Puntos fuertes
- La fase 1 es idempotente, por lotes, con ensayo en seco fiable y conserva `storageId`, de modo que revertir es trivial.
- Las reglas de visibilidad de lo migrado replican las del dominio (certificado y ARL `participante`, informe e instrumentos `interna` con resolver).
- La fase 2 no bloquea el lote por fallos permanentes y exige admin en Next y en Convex.

### Hallazgos

**Importante**

1. **La migración de lo heredado no está ejecutada ni cerrada de extremo a extremo** — `convex/archivos/migracion.ts`, `src/server/files.ts:537-566`.
   - Qué falta: (a) no se ejecutó en ningún entorno, ni siquiera en seco, así que no hay inventario de cuántos archivos hay ni cuántos carecen de binario; (b) la copia solo compara el tamaño (`files.ts:554` y `convex/archivos/index.ts:313`), no un resumen del contenido, aunque Drive devuelve `md5Checksum`; (c) no existe el paso de borrado de `_storage` tras verificar, por lo que «Drive como único almacén» no se alcanza para lo heredado; (d) si `marcarCopiadoADrive` falla tras subir, el binario queda en Drive sin registro y la siguiente pasada lo duplica.
   - Lo heredado sigue legible, que es lo que exige la regla del producto; por eso no es bloqueante.
   - Corrección: ejecutar el ensayo en seco en dev y adjuntar el resultado; comparar SHA-256 o MD5; añadir un paso explícito y separado de borrado con ensayo en seco; mandar a la papelera el binario si falla el marcado.

2. **Los PDF de ARL reemplazados o eliminados quedan activos y en Drive** — `convex/fichas/index.ts:450-452` y `486-488` borran las filas de acompañantes y las reinsertan; `validarArchivosArl` (`393-419`) vincula el archivo nuevo, pero nadie retira el anterior.
   - Qué falla: al cambiar el PDF de un acompañante o quitar al acompañante, el archivo viejo sigue `activo`, con visibilidad `participante` y vinculado a la ficha: el participante puede seguir descargándolo por su URL y el documento con datos personales permanece en Drive.
   - Verificación: guardar acompañantes con el archivo A, volver a guardar con B; `archivos` A sigue `activo`.
   - Corrección: en ambas mutaciones, retirar los `seguridadSocialArlArchivoId` que estaban y ya no están, y mandarlos a la papelera desde la acción de Next.

3. **`uploadPtReportAction` no retira el archivo si el registro falla, y reemplazar el informe deja el anterior activo** — `src/app/(protected)/dashboard/rondas/[id]/resultados/actions.ts:34-48` y `convex/pt/scores.ts:155`.

**Menor**

4. **La carrera de carpetas de certificados está mitigada por tiempo, no eliminada** — `convex/pt/scores.ts:189` arranca el primero y retrasa el resto 5 s; `convex/_lib/driveNode.ts:83-97` vuelve a buscar y usa la más antigua. Si el primero tarda más de 5 s (hasta tres niveles de carpeta, cada uno con búsqueda, creación y búsqueda) o falla, los demás compiten; la corrección depende de que el listado de Drive ya refleje la carpeta ajena. No verificable sin Drive. Corrección robusta: resolver la carpeta una vez en una action previa y pasar su id al lote, o guardarla en la ronda.
5. **Certificado subido pero no confirmado** — `convex/pt/certificate_generation.ts:40-43`: si `markResultDrive` falla o devuelve `null`, el PDF queda en Drive y el reintento sube otro.
6. **La carpeta de migrados usa el id de Convex de la ronda** — `src/server/files.ts:555` (`['Migrados', archivo.rondaId ?? 'Transversal', ...]`): ilegible para quien abra Drive; el resto de rutas usa el código de la ronda.
7. **El CSV de puntajes anuncia 5 MB pero no puede pasar de 4 MB** — `resultados/actions.ts:20` comprueba `> 5 MB`, mientras `next.config.ts` limita el cuerpo a 4 MB; entre 4 y 5 MB el usuario recibe un error genérico de Next en lugar del mensaje propio.
8. **`adminIniciarSubidaArlAction` no comprueba que la ronda esté activa antes de subir** — `.../participantes/[pid]/ficha/actions.ts:61-79` (la del participante sí, `registro/actions.ts:102-103`). La mutación lo rechaza después, dejando el archivo sin vincular.

---

## F4 · Pendientes y seguridad

### Lo comprobado
- Cada paso F4.0–F4.7 y F4.S1–S4 contrastado con el código y sus tests. Detalle por hallazgo en la tabla siguiente.
- Secreto servidor a servidor: las nueve funciones de `convex/archivos/index.ts` y las cuatro de `convex/agent/archivos.ts` llaman a `exigirServidor` antes de cualquier lectura; comparación en tiempo constante sobre SHA-256; falla cerrado si falta la variable (`convex/archivos/servidor.ts:25-33`).
- SSRF: `esUrlSesionDrive` se aplica al guardar, al recibir de Drive y antes de cada `fetch`.
- Frontera cliente/servidor: test que recorre importaciones por valor desde cada `'use client'`.

### Puntos fuertes
- Los tres críticos están cerrados con tests que simulan al participante llamando a Convex directamente (`convex/archivos-seguridad.test.ts`).
- Decisiones justificadas y razonables: secreto compartido en lugar de la clave de despliegue de Convex; certificados que fallan en vez de caer a Storage.
- Test guardián contra nuevas escrituras en Convex Storage.
- El reporte F4 es fiel al código en lo sustancial y declara sus propios riesgos.

### Hallazgos

**Importante**

1. **Sin integrar y sin ninguna verificación en navegador ni contra Drive** — reconocido en `F4.md`. Lo no comprobado incluye justo lo más delicado: que `?ver=1` muestre PDF con `Content-Security-Policy: sandbox` (`src/server/files.ts:420`); el propio implementador advierte que Chrome puede negarse a abrir el visor en un documento aislado. Si ocurre, la vista en línea de PDF queda rota en el navegador más usado. Corrección: probarlo en Chrome y Firefox antes de integrar; si falla, servir PDF como descarga o mostrarlo en un visor propio.
2. **`.env.example` no menciona `ARCHIVOS_SERVER_SECRET`** — el archivo lista las diez variables `GOOGLE_DRIVE_*` y no el secreto, que es el paso de despliegue del que depende toda subida y descarga (falla cerrado). Corrección: añadirlo con la instrucción de ponerlo igual en Convex.
3. **Caché del vínculo por `driveFileId`** — ver F1-1; debilita la defensa añadida para el crítico #1.

**Menor**

4. **El script de documentos SGC pasa el secreto por la línea de comandos** — `scripts/upload-sgc-document-versions.mjs:38-39,78-89` lo incluye en los argumentos de `convex run`, visibles en la lista de procesos de la máquina del operador.
5. **`convex/_generated/api.d.ts` editado a mano** — declarado; `tsc` pasa, pero debe regenerarse al integrar.
6. **Accesibilidad de `SubidaArchivo`, pendiente de #17** — al empezar la subida el `<input>` enfocado pasa a `disabled` (`SubidaArchivo.tsx:99`) y el foco no se mueve al botón «Cancelar» que aparece; según el navegador, el usuario de teclado pierde el foco. No verificado en navegador. Corrección: enfocar «Cancelar» al iniciar.
7. **`CampoArchivo` tras un envío fallido** — limpia el id (`CampoArchivo.tsx:50-51`) pero `SubidaArchivo` sigue mostrando «se subió correctamente»; al reintentar aparece «Suba el archivo antes de continuar». Los tests del componente solo comprueban el marcado estático (no hay jsdom), así que el bloqueo del envío y el foco no tienen prueba automática.
8. **Evidencias de agentes limitadas a 4 MB** frente a los 10 MB de la aplicación (`src/server/agent-router/archivos.ts:20`); declarado.
9. **`registrarEvidenciaArchivo` duplica la lógica de `registrarEvidenciaVersion`** — `convex/agent/archivos.ts:73-85` frente a `convex/sgc/evidencias.ts:108-130`; dos copias que pueden divergir.

---

## Estado de los hallazgos #1–#17 de `REVISION-F-gemini.md`

| # | Hallazgo | Estado | Evidencia |
|---|----------|--------|-----------|
| 1 | IDOR de Drive y XSS por mutaciones públicas | Cerrado, con una debilidad | `exigirServidor` en todas las funciones; lista blanca de tipo y tamaño (`index.ts:117-120`); formato de `driveFileId` (`:209`); `appProperties` verificado en la descarga; CSP `sandbox` y en línea solo PDF e imágenes (`files.ts:413-420`). Debilidad: caché del vínculo por `driveFileId` (`files.ts:170`). |
| 2 | SSRF por `registrarSesionSubida` | Cerrado | `esUrlSesionDrive` en `index.ts:167`, `google-drive.ts` al crear la sesión y `:360` antes del `fetch`; test con seis URL maliciosas. |
| 3 | Fuga de `driveSesionUrl`, `driveFileId`, `storageUrl` | Cerrado | `sesionSubida` y `accesoArchivo` exigen el secreto (`index.ts:176,254`); `infoArchivoSubido` no devuelve ids (`files.ts:434-440`). |
| 4 | Participante retira archivos ya enviados | Cerrado | `index.ts:232-238`: quien no es gestor solo retira lo propio sin vincular. Desviación declarada y razonable respecto de «solo pendiente». |
| 5 | Definitivo SGC retirado sigue descargable | Cerrado, salvo 30 s | `index.ts:34-39` usa `esRecursoVisibleParaParticipante` y compara el id; queda la ventana del permiso cacheado (F1-5). |
| 6 | Vías que aún escriben en Convex Storage | Cerrado | Sin `storage.store` ni `generateUploadUrl` en `convex/` (grep y test guardián); certificados fallan sin Drive (`certificate_generation.ts:36`); agentes suben a Drive; la ruta antigua responde con error. |
| 7 | Rol `consulta` con 404 y `.md`/`.txt` rechazados | Cerrado | `index.ts:66-77,83`; `TIPOS_DOCUMENTO_SGC` e `inferirMimeType` en `documentos/actions.ts:138-147`. |
| 8 | Caso: sube antes de validar | Cerrado | `casos/actions.ts:30-38,46,62,70`. |
| 9 | Bucle con 308 sin avance; heredados de 0 bytes | Cerrado | `files.ts:316-319,464,474-476,524,549`; `subir-archivo.ts:37-41,80-81`. |
| 10 | Idempotencia del último trozo y sesión caducada | Cerrado | `index.ts:182`; `files.ts:287-290,305-309`; `subir-archivo.ts:64-68`. |
| 11 | `X-Inicio-Trozo` ausente y cuerpo sin límite | Cerrado | `subidas/[uploadId]/route.ts:13-16`; `files-http.ts:17-43`. |
| 12 | Carrera de carpetas y búsqueda defectuosa en `driveNode` | Parcial | Coalescencia en vuelo y «la más antigua» (`files.ts:181-221`); `driveNode.ts:79` ya no crea si la búsqueda falla, usa unidad compartida y sanea nombres. Queda: el lote de certificados depende de un retraso de 5 s (`scores.ts:189`) y la caché de carpetas no se invalida si se borra la carpeta. |
| 13 | `dryRun` sin `sinBinario`; fase 2 atascable | Cerrado | `migracion.ts:155,174`; paginación con cursor (`index.ts:278-303`, `files.ts:537-566`). |
| 14 | Server actions limitadas a 1 MB | Cerrado | Cuatro formularios pasan a `<CampoArchivo>`; `next.config.ts` fija 4 MB para lo que queda. Resta la incoherencia del CSV de 5 MB (F3-7). |
| 15 | El proxy redirige `/api/archivos/*` en vez de 401 | Cerrado en código, sin probar en vivo | `src/proxy.ts:17`; los handlers responden 401 con `withAuth()`. |
| 16 | Validación inconsistente de tipo y tamaño | Parcial | `exigirMetadatos` en casos, informe PT, evidencias, versión oficial y documentos; ARL exige PDF ≤ 10 MB (`fichas/index.ts:413`). Fuera: `upsertDriveRecurso` (`sgc/drive.ts:534-588`). |
| 17 | Accesibilidad y estado de `SubidaArchivo` | Parcial | Foco al cancelar (`SubidaArchivo.tsx:78-82`), limpieza del selector (`:47`), nombre accesible (`:85`) y descarte del huérfano (`:65-68`) hechos. Quedan: foco al empezar la subida, estado tras envío fallido en `CampoArchivo` y huérfano al reemplazar. |

---

## Fidelidad de los reportes de avance

- F1, F2 y F3 describen correctamente lo que hay. Las limitaciones que declaraban (cron ausente, límite de las server actions, API de agentes, carpetas duplicadas) las cerró F4.
- Imprecisiones encontradas:
  - F2: «las invalidaciones limpian también los `...ArchivoId`» sugiere que el archivo se retira; solo se vacía el campo (F2-2).
  - F4: «51 archivos» de test frente a 49 observados.
  - F4 da por «hecho» #12 y #17, que aquí quedan como parciales.
- Las mediciones de tiempos de F4.1 y la prueba real de F1.5 se hicieron con scripts fuera del repositorio; no son reproducibles ni las pude contrastar.

---

## Qué haría falta para un 9 o más

Por orden de prioridad:

1. **Integrar F4 en `main` y probar en navegador contra el Drive de desarrollo**: subida de más de 4,5 MB en un caso, descarga y `?ver=1` de PDF en Chrome y Firefox, certificado, ARL, API de agentes, y expiración de sesión durante una subida. Sin esto, la nota de F4 no puede pasar de 8 y pico.
2. **Cerrar el ciclo de vida de los archivos** (afecta a F1, F2 y F3):
   - retirar en el `catch` de las acciones de evidencias, definitivo, versión oficial e informe PT;
   - retirar lo reemplazado donde no sea historial (ARL, definitivos, exportaciones F-PSEA-21, DOCX F-PSEA-19, informe PT) y usar o borrar `retirarArchivoVinculado`;
   - ampliar el cron a los `activo` sin vincular de más de 24 h, con papelera en Drive;
   - descartar el archivo anterior en `CampoArchivo` al reemplazarlo.
3. **Corregir la caché del vínculo** a `${id}:${driveFileId}` y validar el formato del id en `marcarCopiadoADrive`.
4. **Completar la migración**: ensayo en seco en dev con su resultado adjunto, verificación por resumen del contenido, limpieza del binario si falla el marcado, carpeta por código de ronda y un paso separado de borrado de `_storage`.
5. **Carpeta de certificados determinista**: resolverla una vez antes del lote y pasar su id, en lugar de depender del retraso de 5 s.
6. **Resincronizar con la sesión de Drive** ante un fallo intermedio (consulta de estado) y añadir tiempo límite a las llamadas a Drive.
7. **Despliegue**: `ARCHIVOS_SERVER_SECRET` en `.env.example`, secreto del script por variable de entorno y no por argumento, regenerar `_generated/api.d.ts`.
8. **Pruebas**: test de `GET /api/archivos/[id]`, pruebas de comportamiento de `SubidaArchivo` y `CampoArchivo` con un DOM simulado (bloqueo del envío, foco, cancelación) y un e2e mínimo de subida y descarga.
9. **Detalles**: `exigirMetadatos` en `upsertDriveRecurso`, foco en «Cancelar» al iniciar la subida, límite coherente del CSV de puntajes, ronda activa en `adminIniciarSubidaArlAction`.
