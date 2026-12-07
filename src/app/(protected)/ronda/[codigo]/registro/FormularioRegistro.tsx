'use client'

import { useState, useCallback } from 'react'
import Link from 'next/link'
import { LogoUnal } from '@/components/LogoUnal'
import type { FichaCompleta, AcompananteInput, AnalizadorInput, InstrumentoInput } from '@/server/rondas/fichas'
import type { EstadoRonda } from '@/server/rondas'
import {
  guardarCampoFichaAction,
  guardarListasAction,
  iniciarSubidaArlAction,
  enviarFichaFinalAction,
  cerrarSesionParticipanteAction,
} from './actions'
import { SubidaArchivo } from '@/components/ui/SubidaArchivo'
import { SubmitButton } from '@/components/ui/SubmitButton'

const ANALITOS = ['CO', 'SO2', 'O3', 'NO', 'NO2'] as const

type Props = {
  codigoRonda: string
  rondaCodigo: string
  rondaEstado: EstadoRonda
  participanteCodigo: string | null
  participanteEmail: string
  ficha: FichaCompleta
  soloLectura: boolean
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

function FieldSaveIndicator({ state }: { state: SaveState }) {
  if (state === 'saving') return <span className="text-xs text-[var(--foreground-muted)]">Guardando…</span>
  if (state === 'saved') return <span className="text-xs text-success-strong">✓ Guardado</span>
  if (state === 'error') return <span className="text-xs text-danger-strong">Error al guardar</span>
  return null
}

function SectionHeader({ title, description }: { title: string; description?: string }) {
  return (
    <div className="border-b border-[var(--border)] pb-3">
      <h3 className="text-sm font-semibold uppercase tracking-[0.14em] text-[var(--foreground-muted)]">{title}</h3>
      {description && <p className="mt-1 text-sm text-[var(--foreground-muted)]">{description}</p>}
    </div>
  )
}

function isAffirmative(value: string) {
  return ['si', 'sí', 'true', '1', 'yes'].includes(value.trim().toLowerCase())
}

export default function FormularioRegistro({ codigoRonda, rondaCodigo, rondaEstado, participanteCodigo, participanteEmail, ficha: fichaInicial, soloLectura }: Props) {
  const [fieldStates, setFieldStates] = useState<Record<string, SaveState>>({})

  // Dynamic lists
  const [acompanantes, setAcompanantes] = useState<AcompananteInput[]>(
    fichaInicial.acompanantes.map((acompanante) => ({
      sort_order: acompanante.sort_order,
      nombre_completo: acompanante.nombre_completo,
      documento_identidad: acompanante.documento_identidad,
      correo: acompanante.correo,
      telefono: acompanante.telefono,
      rol: acompanante.rol,
      seguridad_social_arl_storage_id: acompanante.seguridad_social_arl_storage_id,
      seguridad_social_arl_archivo_id: acompanante.seguridad_social_arl_archivo_id ?? null,
      seguridad_social_arl_file_name: acompanante.seguridad_social_arl_file_name,
      seguridad_social_arl_content_type: acompanante.seguridad_social_arl_content_type,
      seguridad_social_arl_size: acompanante.seguridad_social_arl_size,
      seguridad_social_arl_url: acompanante.seguridad_social_arl_url,
    }))
  )
  const [analizadores, setAnalizadores] = useState<AnalizadorInput[]>(
    fichaInicial.analizadores.map(({ sort_order, analito, fabricante, modelo, numero_serie, metodo_epa, fecha_ultima_calibracion, tipo_verificacion, incertidumbre_declarada, unidad_salida }) => ({
      sort_order, analito, fabricante, modelo, numero_serie, metodo_epa, fecha_ultima_calibracion, tipo_verificacion, incertidumbre_declarada, unidad_salida,
    }))
  )
  const [instrumentos, setInstrumentos] = useState<InstrumentoInput[]>(
    fichaInicial.instrumentos.map(({ sort_order, equipo, marca_modelo, numero_serie, cantidad }) => ({
      sort_order, equipo, marca_modelo, numero_serie, cantidad,
    }))
  )

  const [listSaving, setListSaving] = useState(false)
  const [listSaved, setListSaved] = useState(false)
  const [listError, setListError] = useState<string | null>(null)
  const [arlCaducadoPorFila, setArlCaducadoPorFila] = useState<Record<number, string>>({})

  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submitErrores, setSubmitErrores] = useState<string[]>([])
  const [enviado, setEnviado] = useState(fichaInicial.estado === 'enviado')

  const disabled = soloLectura
  const puedeCargarDatos = rondaEstado === 'activa' && enviado

  const guardarCampo = useCallback(
    async (field: string, value: string | boolean | null) => {
      if (disabled) return
      setFieldStates((prev) => ({ ...prev, [field]: 'saving' }))
      try {
        const result = await guardarCampoFichaAction(codigoRonda, field, value)
        setFieldStates((prev) => ({ ...prev, [field]: result.ok ? 'saved' : 'error' }))
      } catch {
        setFieldStates((prev) => ({ ...prev, [field]: 'error' }))
      }
    },
    [codigoRonda, disabled]
  )
  const handleBlur = (field: string, value: string) => guardarCampo(field, value || null)
  const handleCheckboxChange = (field: string, checked: boolean) => guardarCampo(field, checked)

  const handleGuardarListas = async () => {
    setListSaving(true)
    setListSaved(false)
    setListError(null)
    try {
      const result = await guardarListasAction(codigoRonda, acompanantes, analizadores, instrumentos)
      if (result.ok) {
        setListSaved(true)
        return
      }
      setListError(result.error ?? 'Error al guardar listas')
      const caducado = result.archivoArlCaducado
      if (caducado) {
        const filasCaducadas = acompanantes
          .filter((a) => a.seguridad_social_arl_archivo_id === caducado)
          .map((a) => [a.sort_order, caducado] as const)
        setArlCaducadoPorFila((prev) => ({ ...prev, ...Object.fromEntries(filasCaducadas) }))
        setAcompanantes((prev) => prev.map((a) => a.seguridad_social_arl_archivo_id === caducado ? {
          ...a,
          seguridad_social_arl_archivo_id: null,
          seguridad_social_arl_storage_id: null,
          seguridad_social_arl_file_name: null,
          seguridad_social_arl_content_type: null,
          seguridad_social_arl_size: null,
          seguridad_social_arl_url: null,
        } : a))
      }
    } catch {
      setListError('No fue posible guardar las listas. Intente de nuevo.')
    } finally {
      setListSaving(false)
    }
  }

  const handleAcompanantePdfSubido = (idx: number, archivo: { archivoId: string; url: string; nombre: string; mimeType: string; tamano: number }) => {
    setAcompanantes((prev) => prev.map((a, i) => i === idx ? {
      ...a,
      seguridad_social_arl_storage_id: null,
      seguridad_social_arl_archivo_id: archivo.archivoId,
      seguridad_social_arl_file_name: archivo.nombre,
      seguridad_social_arl_content_type: archivo.mimeType,
      seguridad_social_arl_size: archivo.tamano,
      seguridad_social_arl_url: archivo.url,
    } : a))
    setListSaved(false)
  }

  const handleEnviar = async () => {
    setSubmitting(true)
    setSubmitError(null)
    setSubmitErrores([])
    try {
      const result = await enviarFichaFinalAction(codigoRonda)
      if (result.ok) setEnviado(true)
      else if (result.errores) setSubmitErrores(result.errores)
      else setSubmitError(result.error ?? 'Error al enviar')
    } catch {
      setSubmitError('No fue posible enviar la ficha. Intente de nuevo.')
    } finally {
      setSubmitting(false)
    }
  }

  const inputClass = `rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--foreground)] outline-none ring-0 w-full ${disabled ? 'opacity-60 cursor-not-allowed' : ''}`
  const labelClass = 'grid gap-1 text-sm text-[var(--foreground-muted)]'

  return (
    <div className="min-h-screen bg-[var(--background)] px-6 py-8">
      <div className="mx-auto flex max-w-7xl flex-col gap-6">

        {/* Encabezado */}
        <header className="header-bar px-8 py-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="flex items-center gap-6">
              <LogoUnal height={64} />
              <div className="space-y-0.5">
                <h1 className="text-xl font-bold text-[var(--foreground)]">
                  CALAIRE-APP <span className="font-medium text-[var(--foreground-muted)]">Ensayos de Aptitud</span>
                </h1>
                <p className="text-base font-medium text-[var(--pt-primary-dark)]">
                  Gases Contaminantes Criterio
                </p>
                <p className="text-sm text-[var(--foreground-muted)]">
                  Laboratorio CALAIRE · Universidad Nacional de Colombia — Sede Medellín
                </p>
                <p className="text-sm text-[var(--foreground-muted)]">
                  {participanteEmail} · Participante
                </p>
              </div>
            </div>
          </div>
        </header>

        <section className="card flex flex-col gap-4 p-6 md:flex-row md:items-center md:justify-between">
          <div className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--foreground-muted)]">
              F-PSEA-05A v0.1
            </p>
            <h2 className="text-lg font-semibold text-[var(--foreground)]">
              Hoja de Registro del Participante
            </h2>
            <p className="text-sm font-medium text-[var(--pt-primary-dark)]">
              Ronda: {rondaCodigo} {participanteCodigo && `· Participante: ${participanteCodigo}`}
            </p>
            {enviado && (
              <div className="mt-2 inline-flex items-center gap-2 rounded-full bg-success-soft px-3 py-1 text-xs font-semibold text-success-strong">
                Ficha enviada ✓
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 md:justify-end">
            {puedeCargarDatos ? (
              <Link href={`/ronda/${codigoRonda}`} className="btn-primary">
                Cargar datos →
              </Link>
            ) : (
              <span
                className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-2 text-sm font-semibold text-[var(--foreground-muted)]"
                title={enviado ? 'La carga se habilita cuando la ronda esté activa.' : 'Envíe la ficha para habilitar la carga de datos.'}
              >
                Cargar datos
              </span>
            )}
            <form action={cerrarSesionParticipanteAction}>
              <SubmitButton className="btn-outline">
                Cerrar sesión
              </SubmitButton>
            </form>
          </div>
        </section>

        {/* Sección 2: Datos del participante */}
        <section className="card grid gap-5 p-6">
          <SectionHeader
            title="Datos del participante"
            description="Información del laboratorio responsable de los ensayos."
          />
          <div className="grid gap-4 md:grid-cols-2">
            {([
              ['nit_laboratorio', 'NIT del laboratorio'],
              ['correo_laboratorio', 'Correo del laboratorio'],
              ['nombre_laboratorio', 'Nombre del laboratorio'],
              ['nombre_responsable', 'Nombre del responsable'],
              ['cargo', 'Cargo'],
              ['ciudad', 'Ciudad'],
              ['departamento', 'Departamento'],
              ['telefono', 'Teléfono'],
            ] as const).map(([field, label]) => (
              <label key={field} className={labelClass}>
                <span className="flex items-center justify-between">
                  {label}
                  <FieldSaveIndicator state={fieldStates[field] ?? 'idle'} />
                </span>
                <input
                  type="text"
                  className={inputClass}
                  defaultValue={fichaInicial[field] ?? ''}
                  disabled={disabled}
                  onBlur={(e) => handleBlur(field, e.target.value)}
                />
              </label>
            ))}
          </div>
        </section>

        {/* Sección 3: Personal acompañante */}
        <section className="card grid gap-5 p-6">
          <SectionHeader
            title="Personal acompañante"
            description="Personas adicionales que participarán en la ronda de ensayo."
          />
          {acompanantes.length === 0 && (
            <p className="text-sm text-[var(--foreground-muted)]">Sin acompañantes registrados.</p>
          )}
          <div className="grid gap-3">
            {acompanantes.map((item, idx) => (
              <div key={idx} className="grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-4 md:grid-cols-3">
                <label className={labelClass}>
                  <span>Nombre completo</span>
                  <input
                    type="text"
                    className={inputClass}
                    value={item.nombre_completo}
                    disabled={disabled}
                    onChange={(e) => {
                      setAcompanantes((prev) => prev.map((a, i) => i === idx ? { ...a, nombre_completo: e.target.value } : a))
                      setListSaved(false)
                    }}
                  />
                </label>
                <label className={labelClass}>
                  <span>Documento de identidad</span>
                  <input
                    type="text"
                    className={inputClass}
                    value={item.documento_identidad}
                    disabled={disabled}
                    onChange={(e) => {
                      setAcompanantes((prev) => prev.map((a, i) => i === idx ? { ...a, documento_identidad: e.target.value } : a))
                      setListSaved(false)
                    }}
                  />
                </label>
                <label className={labelClass}>
                  <span>Correo</span>
                  <input
                    type="email"
                    className={inputClass}
                    value={item.correo ?? ''}
                    disabled={disabled}
                    onChange={(e) => {
                      setAcompanantes((prev) => prev.map((a, i) => i === idx ? { ...a, correo: e.target.value } : a))
                      setListSaved(false)
                    }}
                  />
                </label>
                <label className={labelClass}>
                  <span>Teléfono</span>
                  <input
                    type="tel"
                    className={inputClass}
                    value={item.telefono ?? ''}
                    disabled={disabled}
                    onChange={(e) => {
                      setAcompanantes((prev) => prev.map((a, i) => i === idx ? { ...a, telefono: e.target.value } : a))
                      setListSaved(false)
                    }}
                  />
                </label>
                <label className={labelClass}>
                  <span className="flex items-center justify-between">
                    Rol
                    {!disabled && (
                      <button
                        type="button"
                        className="text-xs text-danger-strong hover:text-danger-strong"
                        onClick={() => {
                          setAcompanantes((prev) => prev.filter((_, i) => i !== idx).map((a, i) => ({ ...a, sort_order: i + 1 })))
                          setListSaved(false)
                        }}
                      >
                        Quitar
                      </button>
                    )}
                  </span>
                  <input
                    type="text"
                    className={inputClass}
                    value={item.rol}
                    disabled={disabled}
                    onChange={(e) => {
                      setAcompanantes((prev) => prev.map((a, i) => i === idx ? { ...a, rol: e.target.value } : a))
                      setListSaved(false)
                    }}
                  />
                </label>
                <div className={`${labelClass} md:col-span-2`}>
                  <span>PDF seguridad social y ARL</span>
                  <SubidaArchivo
                    key={arlCaducadoPorFila[item.sort_order] ?? 'arl'}
                    accept="application/pdf,.pdf"
                    ariaLabel={`PDF de seguridad social y ARL del acompañante ${idx + 1}`}
                    etiqueta="Elegir PDF"
                    tamanoMaximo={10 * 1024 * 1024}
                    disabled={disabled}
                    iniciar={(meta) => iniciarSubidaArlAction(codigoRonda, meta)}
                    onSubido={(archivo) => handleAcompanantePdfSubido(idx, archivo)}
                  />
                  {item.seguridad_social_arl_archivo_id && !listSaved && (
                    <span className="text-xs text-[var(--foreground-muted)]">Guarde las listas para conservar el PDF en la ficha.</span>
                  )}
                  {item.seguridad_social_arl_file_name && (
                    <span className="text-xs text-[var(--foreground-muted)]">
                      {item.seguridad_social_arl_url ? (
                        <a className="underline" href={item.seguridad_social_arl_url} target="_blank" rel="noreferrer">
                          {item.seguridad_social_arl_file_name}
                        </a>
                      ) : item.seguridad_social_arl_file_name}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
          {!disabled && (
            <button
              type="button"
              className="btn-outline self-start"
              onClick={() => {
                setAcompanantes((prev) => [...prev, {
                  sort_order: prev.length + 1,
                  nombre_completo: '',
                  documento_identidad: '',
                  correo: '',
                  telefono: '',
                  rol: '',
                  seguridad_social_arl_storage_id: null,
                  seguridad_social_arl_archivo_id: null,
                  seguridad_social_arl_file_name: null,
                  seguridad_social_arl_content_type: null,
                  seguridad_social_arl_size: null,
                  seguridad_social_arl_url: null,
                }])
                setListSaved(false)
              }}
            >
              + Agregar acompañante
            </button>
          )}
        </section>

        {/* Sección 4: Analizadores declarados */}
        <section className="card grid gap-5 p-6">
          <SectionHeader
            title="Analizadores declarados"
            description="Equipos analizadores que se utilizarán durante la ronda."
          />
          {analizadores.length === 0 && (
            <p className="text-sm text-[var(--foreground-muted)]">Sin analizadores registrados.</p>
          )}
          <div className="grid gap-4">
            {analizadores.map((item, idx) => (
              <div key={idx} className="grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
                    Analizador {idx + 1}
                  </span>
                  {!disabled && (
                    <button
                      type="button"
                      className="text-xs text-danger-strong hover:text-danger-strong"
                      onClick={() => {
                        setAnalizadores((prev) => prev.filter((_, i) => i !== idx).map((a, i) => ({ ...a, sort_order: i + 1 })))
                        setListSaved(false)
                      }}
                    >
                      Quitar
                    </button>
                  )}
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <label className={labelClass}>
                    <span>Analito</span>
                    <select
                      className={inputClass}
                      value={item.analito}
                      disabled={disabled}
                      onChange={(e) => {
                        setAnalizadores((prev) => prev.map((a, i) => i === idx ? { ...a, analito: e.target.value } : a))
                        setListSaved(false)
                      }}
                    >
                      <option value="">Seleccionar…</option>
                      {ANALITOS.map((a) => <option key={a} value={a}>{a}</option>)}
                    </select>
                  </label>
                  <label className={labelClass}>
                    <span>Fabricante</span>
                    <input type="text" className={inputClass} value={item.fabricante} disabled={disabled}
                      onChange={(e) => { setAnalizadores((prev) => prev.map((a, i) => i === idx ? { ...a, fabricante: e.target.value } : a)); setListSaved(false) }} />
                  </label>
                  <label className={labelClass}>
                    <span>Modelo</span>
                    <input type="text" className={inputClass} value={item.modelo} disabled={disabled}
                      onChange={(e) => { setAnalizadores((prev) => prev.map((a, i) => i === idx ? { ...a, modelo: e.target.value } : a)); setListSaved(false) }} />
                  </label>
                  <label className={labelClass}>
                    <span>Número de serie</span>
                    <input type="text" className={inputClass} value={item.numero_serie} disabled={disabled}
                      onChange={(e) => { setAnalizadores((prev) => prev.map((a, i) => i === idx ? { ...a, numero_serie: e.target.value } : a)); setListSaved(false) }} />
                  </label>
                  <label className={labelClass}>
                    <span>Método EPA</span>
                    <input type="text" className={inputClass} value={item.metodo_epa} disabled={disabled}
                      onChange={(e) => { setAnalizadores((prev) => prev.map((a, i) => i === idx ? { ...a, metodo_epa: e.target.value } : a)); setListSaved(false) }} />
                  </label>
                  <label className={labelClass}>
                    <span>Fecha última calibración</span>
                    <input type="date" className={inputClass} value={item.fecha_ultima_calibracion ?? ''} disabled={disabled}
                      onChange={(e) => { setAnalizadores((prev) => prev.map((a, i) => i === idx ? { ...a, fecha_ultima_calibracion: e.target.value || null } : a)); setListSaved(false) }} />
                  </label>
                  <label className={labelClass}>
                    <span>Tipo de verificación</span>
                    <input type="text" className={inputClass} value={item.tipo_verificacion} disabled={disabled}
                      onChange={(e) => { setAnalizadores((prev) => prev.map((a, i) => i === idx ? { ...a, tipo_verificacion: e.target.value } : a)); setListSaved(false) }} />
                  </label>
                  <label className={labelClass}>
                    <span>Incertidumbre estimada</span>
                    <span className={`${inputClass} flex items-center justify-between ${disabled ? '' : 'cursor-pointer hover:border-[var(--pt-primary)]'}`}>
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={isAffirmative(item.incertidumbre_declarada)}
                        disabled={disabled}
                        onChange={(e) => {
                          setAnalizadores((prev) => prev.map((a, i) => i === idx ? { ...a, incertidumbre_declarada: e.target.checked ? 'si' : 'no' } : a))
                          setListSaved(false)
                        }}
                      />
                      <span className="text-[var(--foreground-muted)]">Seleccionar</span>
                      <span className={`min-w-10 rounded-full px-2.5 py-0.5 text-center text-xs font-semibold ${isAffirmative(item.incertidumbre_declarada) ? 'bg-success-soft text-success-strong' : 'bg-[var(--surface-muted)] text-[var(--foreground-muted)]'}`}>
                        {isAffirmative(item.incertidumbre_declarada) ? 'Sí' : 'No'}
                      </span>
                    </span>
                  </label>
                  <label className={labelClass}>
                    <span>Unidad de salida</span>
                    <input type="text" className={inputClass} value={item.unidad_salida} disabled={disabled}
                      onChange={(e) => { setAnalizadores((prev) => prev.map((a, i) => i === idx ? { ...a, unidad_salida: e.target.value } : a)); setListSaved(false) }} />
                  </label>
                </div>
              </div>
            ))}
          </div>
          {!disabled && (
            <button
              type="button"
              className="btn-outline self-start"
              onClick={() => {
                setAnalizadores((prev) => [
                  ...prev,
                  { sort_order: prev.length + 1, analito: '', fabricante: '', modelo: '', numero_serie: '', metodo_epa: '', fecha_ultima_calibracion: null, tipo_verificacion: '', incertidumbre_declarada: 'no', unidad_salida: '' },
                ])
                setListSaved(false)
              }}
            >
              + Agregar analizador
            </button>
          )}
        </section>

        {/* Sección 5: Instrumentos auxiliares */}
        <section className="card grid gap-5 p-6">
          <SectionHeader
            title="Instrumentos auxiliares"
            description="Equipos de apoyo utilizados en la ronda."
          />
          {instrumentos.length === 0 && (
            <p className="text-sm text-[var(--foreground-muted)]">Sin instrumentos registrados.</p>
          )}
          <div className="grid gap-3">
            {instrumentos.map((item, idx) => (
              <div key={idx} className="grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-4 md:grid-cols-4">
                <label className={labelClass}>
                  <span>Equipo</span>
                  <input type="text" className={inputClass} value={item.equipo} disabled={disabled}
                    onChange={(e) => { setInstrumentos((prev) => prev.map((a, i) => i === idx ? { ...a, equipo: e.target.value } : a)); setListSaved(false) }} />
                </label>
                <label className={labelClass}>
                  <span>Marca / Modelo</span>
                  <input type="text" className={inputClass} value={item.marca_modelo} disabled={disabled}
                    onChange={(e) => { setInstrumentos((prev) => prev.map((a, i) => i === idx ? { ...a, marca_modelo: e.target.value } : a)); setListSaved(false) }} />
                </label>
                <label className={labelClass}>
                  <span>Número de serie</span>
                  <input type="text" className={inputClass} value={item.numero_serie} disabled={disabled}
                    onChange={(e) => { setInstrumentos((prev) => prev.map((a, i) => i === idx ? { ...a, numero_serie: e.target.value } : a)); setListSaved(false) }} />
                </label>
                <label className={labelClass}>
                  <span className="flex items-center justify-between">
                    Cantidad
                    {!disabled && (
                      <button type="button" className="text-xs text-danger-strong hover:text-danger-strong"
                        onClick={() => { setInstrumentos((prev) => prev.filter((_, i) => i !== idx).map((a, i) => ({ ...a, sort_order: i + 1 }))); setListSaved(false) }}>
                        Quitar
                      </button>
                    )}
                  </span>
                  <input type="number" min="1" className={inputClass} value={item.cantidad} disabled={disabled}
                    onChange={(e) => { setInstrumentos((prev) => prev.map((a, i) => i === idx ? { ...a, cantidad: Number(e.target.value) || 1 } : a)); setListSaved(false) }} />
                </label>
              </div>
            ))}
          </div>
          {!disabled && (
            <button
              type="button"
              className="btn-outline self-start"
              onClick={() => {
                setInstrumentos((prev) => [...prev, { sort_order: prev.length + 1, equipo: '', marca_modelo: '', numero_serie: '', cantidad: 1 }])
                setListSaved(false)
              }}
            >
              + Agregar instrumento
            </button>
          )}
        </section>

        {/* Sección 6: Logística */}
        <section className="card grid gap-5 p-6">
          <SectionHeader title="Logística" />
          <div className="grid gap-4 md:grid-cols-2">
            <label className={labelClass}>
              <span className="flex items-center justify-between">
                Tipo de transporte
                <FieldSaveIndicator state={fieldStates['transporte'] ?? 'idle'} />
              </span>
              <select className={inputClass} defaultValue={fichaInicial.transporte ?? ''}
                disabled={disabled}
                onChange={(e) => handleBlur('transporte', e.target.value)}>
                <option value="">Seleccionar…</option>
                {fichaInicial.transporte && fichaInicial.transporte !== 'propio' && fichaInicial.transporte !== 'empresarial' && (
                  <option value={fichaInicial.transporte}>{fichaInicial.transporte} (valor anterior)</option>
                )}
                <option value="propio">Propio</option>
                <option value="empresarial">Empresarial</option>
              </select>
            </label>
            <label className={labelClass}>
              <span className="flex items-center justify-between">
                Día de llegada de equipos
                <FieldSaveIndicator state={fieldStates['dia_llegada'] ?? 'idle'} />
              </span>
              <input type="date" className={inputClass} defaultValue={fichaInicial.dia_llegada ?? ''}
                disabled={disabled}
                onBlur={(e) => handleBlur('dia_llegada', e.target.value)} />
              <span className="text-xs text-[var(--foreground-muted)]">Aplica para equipos fuera de Medellín</span>
            </label>
            <label className={labelClass}>
              <span className="flex items-center justify-between">
                Hora estimada de llegada
                <FieldSaveIndicator state={fieldStates['hora_llegada'] ?? 'idle'} />
              </span>
              <input type="time" className={inputClass} defaultValue={fichaInicial.hora_llegada ?? ''}
                disabled={disabled}
                onBlur={(e) => handleBlur('hora_llegada', e.target.value)} />
            </label>
          </div>
          <label className={labelClass}>
            <span className="flex items-center justify-between">
              Observaciones de logística
              <FieldSaveIndicator state={fieldStates['observaciones'] ?? 'idle'} />
            </span>
            <textarea
              rows={3}
              className={`${inputClass} resize-none`}
              defaultValue={fichaInicial.observaciones ?? ''}
              disabled={disabled}
              onBlur={(e) => handleBlur('observaciones', e.target.value)}
            />
          </label>
          <label className={labelClass}>
            <span className="flex items-center justify-between">
              Justificación de cambio de equipo
              <FieldSaveIndicator state={fieldStates['justificacion_cambio_equipo'] ?? 'idle'} />
            </span>
            <textarea
              rows={3}
              className={`${inputClass} resize-none`}
              defaultValue={fichaInicial.justificacion_cambio_equipo ?? ''}
              disabled={disabled}
              onBlur={(e) => handleBlur('justificacion_cambio_equipo', e.target.value)}
            />
          </label>
        </section>

        {/* Sección 7: Declaraciones */}
        <section className="card grid gap-5 p-6">
          <SectionHeader
            title="Declaraciones"
            description="El participante declara y acepta las siguientes condiciones."
          />
          <div className="grid gap-4">
            {([
              ['dec_datos_correctos', 'Los datos consignados en esta ficha son correctos y verificables.'],
              ['dec_acepta_condiciones', 'Acepto las condiciones de participación en la ronda de ensayo de aptitud.'],
              ['dec_compromisos', 'Me comprometo a seguir los procedimientos establecidos durante el ensayo.'],
              ['dec_procedimientos_calaire', 'Seguiré los procedimientos internos de Calaire para el desarrollo de la prueba de aptitud.'],
              ['dec_firma_autorizada', 'El responsable registrado está autorizado por la dirección del laboratorio.'],
            ] as const).map(([field, texto]) => (
              <label key={field} className="flex items-start gap-3 text-sm text-[var(--foreground)]">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-[var(--border)]"
                  defaultChecked={fichaInicial[field]}
                  disabled={disabled}
                  onChange={(e) => handleCheckboxChange(field, e.target.checked)}
                />
                <span className="flex-1">{texto}</span>
                <FieldSaveIndicator state={fieldStates[field] ?? 'idle'} />
              </label>
            ))}
          </div>
          <label className={labelClass}>
            <span className="flex items-center justify-between">
              Nombre del responsable autorizado
              <FieldSaveIndicator state={fieldStates['nombre_firma'] ?? 'idle'} />
            </span>
            <input
              type="text"
              className={inputClass}
              defaultValue={fichaInicial.nombre_firma ?? ''}
              disabled={disabled}
              onBlur={(e) => handleBlur('nombre_firma', e.target.value)}
            />
          </label>
        </section>

        {/* Sección 8: Acciones */}
        {!soloLectura && (
          <section className="card grid gap-5 p-6">
            <SectionHeader title="Acciones" />

            {/* Guardar listas */}
            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                className="btn-outline"
                disabled={listSaving}
                onClick={handleGuardarListas}
              >
                {listSaving ? 'Guardando…' : 'Guardar datos temporalmente'}
              </button>
              {listSaved && <span className="text-sm text-success-strong">✓ Listas guardadas</span>}
              {listError && <span role="alert" className="text-sm text-danger-strong">{listError}</span>}
            </div>

            {/* Submit */}
            {enviado ? (
              <div className="rounded-xl border border-success-border bg-success-soft px-4 py-3 text-sm font-semibold text-success-strong">
                Ficha enviada correctamente. Puede seguir editando mientras la ronda esté abierta.
              </div>
            ) : (
              <div className="grid gap-4">
                {submitErrores.length > 0 && (
                  <div className="rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger-strong">
                    <p className="font-semibold mb-2">Complete los siguientes campos obligatorios:</p>
                    <ul className="list-inside list-disc space-y-1">
                      {submitErrores.map((e, i) => <li key={i}>{e}</li>)}
                    </ul>
                  </div>
                )}
                {submitError && (
                  <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger-strong">
                    {submitError}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={submitting}
                    onClick={handleEnviar}
                  >
                    {submitting ? 'Enviando…' : 'Enviar ficha →'}
                  </button>
                  <p className="text-xs text-[var(--foreground-muted)]">
                    El envío confirma que los datos son correctos y habilita la carga de resultados.
                  </p>
                </div>
              </div>
            )}
          </section>
        )}

      </div>
    </div>
  )
}
