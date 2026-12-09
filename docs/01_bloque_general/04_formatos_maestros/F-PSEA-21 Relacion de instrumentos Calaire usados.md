# F-PSEA-21: Relacion de instrumentos Calaire usados

**Codigo:** F-PSEA-21  
**Tipo documental:** Formato / Registro  
**Nombre:** Relacion de instrumentos Calaire usados  
**Version:** 1.0  
**Fecha:** 2026-07-25  
**Estado:** Activo  
**Requisitos normativos:** ISO/IEC 17043:2023 4.2 (confidencialidad), 6.1 y 6.3 (recursos, instalaciones y equipamiento), 7.3 (produccion y manejo del item), 8.4 (control de registros); ISO/IEC 17025:2017 6.4 (equipamiento) y 7.5 (registros tecnicos)  
**Procedimientos que lo gobiernan:** `P-PSEA-06` (preparacion y control del item), `P-PSEA-03` (control de registros), `P-PSEA-19` (confidencialidad operativa; documento interno no publicable)

---

## 1. Objetivo

Registrar de forma nativa, trazable y validada los instrumentos propios de Calaire usados en una ronda, sin confundirlos con equipos reportados por participantes en F-PSEA-04.

## 2. Alcance

Aplica a los instrumentos de Calaire usados en la preparación, generación, medición o verificación de una ronda. El registro copia los datos a la ronda y no depende de cambios posteriores en las fichas maestras.

## 3. Documentos de referencia

- P-PSEA-01 Protocolo general EA
- P-PSEA-03 Control de registros y evidencias del PEA
- P-PSEA-06 Preparacion y control del item de ensayo gaseoso
- P-PSEA-20 Competencia y autorizacion operativa del PEA
- F-PSEA-19 Acta de inicio de ronda
- F-PSEA-04 Equipos e instrumentos

## 4. Distribucion minima

- Cuatro analizadores.
- Un sistema de aire cero.
- Un calibrador dinámico.
- Un cilindro.
- Se permiten instrumentos adicionales.

## 5. Campos por instrumento

| Campo | Requisito |
|---|---|
| Tipo | Analizador, aire cero, calibrador dinámico, cilindro u otro. |
| Codigo interno | Identificador institucional. |
| Marca | Marca declarada. |
| Modelo | Modelo declarado. |
| Serial / identificacion | Identificación única visible. |
| Foto general | Imagen nueva de la ronda. |
| Foto de placa / serial | Imagen nueva y legible. |
| Observaciones | Notas operativas; no incluye estado técnico. |

## 6. Flujo

`borrador` → `pendiente_validacion` → `validado`

Cuando el coordinador devuelve el registro: `requiere_ajustes` → `pendiente_validacion`.

Toda edición posterior a la validación invalida la aprobación previa y las exportaciones vigentes.

## 7. Responsabilidades

| Rol | Responsabilidad |
|---|---|
| Técnico operativo | Registrar instrumentos, identificación, fotos y observaciones; enviar a validación. |
| Coordinador | Validar distribución mínima, identificación y fotos. |
| Gestor SGC | Conservar exportaciones PDF/XLSX y auditoría. |

## 8. Exportaciones

- PDF: tabla, metadatos, ambas fotos por instrumento y datos de validación.
- XLSX: datos tabulares, nombres o referencias de fotos, revisión y validación.
- Cada exportación queda vinculada a la revisión actual del registro.

## 9. Completitud y visibilidad

La completitud exige la distribución mínima, los campos obligatorios, dos fotos por ítem y el estado `validado`. El documento es crítico, no bloquea el cierre y tiene visibilidad interna forzada.

## 10. Limites

- No contiene campo de estado técnico.
- No reutiliza fotos de rondas anteriores.
- No puede publicarse a participantes.
