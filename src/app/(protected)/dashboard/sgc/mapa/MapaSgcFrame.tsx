'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

const families = [
  { value: 'Todos', label: 'Familia: todas' },
  { value: 'DG', label: 'DG' },
  { value: 'P', label: 'P' },
  { value: 'I', label: 'I' },
  { value: 'F', label: 'F' },
  { value: 'OUT', label: 'Fuera' },
]

const states = [
  'Todos',
  'Mantener',
  'Elaborado',
  'Actualizar',
  'Implementado',
  'Elaborar',
  'Parcial',
  'Preliminar',
]

const routes = [
  { value: '', label: 'Ruta: ninguna' },
  { value: 'data', label: 'Flujo de datos' },
  { value: 'he', label: 'H/E' },
  { value: 'planning', label: 'Planificación' },
  { value: 'round', label: 'Estructura' },
  { value: 'sgc', label: 'Cierre SGC' },
  { value: 'update', label: 'Elaboración' },
]

const legend = [
  { label: 'DG', className: 'border-warning bg-warning-soft' },
  { label: 'P', className: 'border-line-strong bg-surface-muted' },
  { label: 'I', className: 'border-special bg-special-soft' },
  { label: 'F', className: 'border-success-strong bg-success-soft' },
  { label: 'Fuera', className: 'border-danger bg-danger-soft' },
]

type MapaSgcFrameProps = {
  src: string
  title: string
}

export function MapaSgcFrame({ src, title }: MapaSgcFrameProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const [search, setSearch] = useState('')
  const [family, setFamily] = useState('Todos')
  const [state, setState] = useState('Todos')
  const [route, setRoute] = useState('')

  const postControls = useCallback(
    (resetSelection = true) => {
      iframeRef.current?.contentWindow?.postMessage(
        {
          type: 'sgc-map-controls',
          search,
          family,
          state,
          route: route || null,
          resetSelection,
        },
        window.location.origin,
      )
    },
    [family, route, search, state],
  )

  useEffect(() => {
    postControls()
  }, [postControls])

  return (
    <>
      <section className="sgc-filters">
        <div className="flex flex-wrap items-center gap-2 text-xs">
        <input
          className="min-h-[44px] min-w-48 flex-1 rounded-md border border-[var(--border)] bg-white px-2 text-xs focus:border-[var(--focus-outline)]"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          aria-label="Buscar código o relación"
          placeholder="Buscar código o relación"
          type="search"
        />
        <select className="min-h-[44px] rounded-md border border-[var(--border)] bg-white px-2 text-xs" aria-label="Familia" value={family} onChange={(event) => setFamily(event.target.value)}>
          {families.map((item) => (
            <option key={item.value} value={item.value}>{item.label}</option>
          ))}
        </select>
        <select className="min-h-[44px] rounded-md border border-[var(--border)] bg-white px-2 text-xs" aria-label="Estado" value={state} onChange={(event) => setState(event.target.value)}>
          {states.map((item) => (
            <option key={item} value={item}>{item === 'Todos' ? 'Estado: todos' : item}</option>
          ))}
        </select>
        <select className="min-h-[44px] rounded-md border border-[var(--border)] bg-white px-2 text-xs" aria-label="Ruta" value={route} onChange={(event) => setRoute(event.target.value)}>
          {routes.map((item) => (
            <option key={item.value} value={item.value}>{item.label}</option>
          ))}
        </select>
        <button
          className="min-h-[44px] rounded-md border border-[var(--border)] bg-white px-3 text-xs font-semibold hover:border-[var(--pt-primary)]"
          type="button"
          onClick={() => {
            setSearch('')
            setFamily('Todos')
            setState('Todos')
            setRoute('')
          }}
        >
          Limpiar
        </button>
        <div className="ml-auto flex items-center gap-2 text-[11px] font-semibold text-[var(--foreground-muted)]">
          {legend.map((item) => (
            <span key={item.label} className="inline-flex items-center gap-1">
              <i className={`h-3 w-3 rounded border ${item.className}`} aria-hidden="true" />
              {item.label}
            </span>
          ))}
        </div>
        </div>
      </section>
      <section className="card min-w-0 overflow-hidden p-0">
        <iframe
          ref={iframeRef}
          className="h-[calc(100vh-24rem)] min-h-[620px] w-full bg-white"
          src={src}
          title={title}
          onLoad={() => postControls(false)}
        />
      </section>
    </>
  )
}
