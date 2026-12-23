import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ImagePlus, Pencil, X } from 'lucide-react'
import { Toggle } from '../../components/Toggle'
import { getProductImageUrl } from '../../services/productImages'
import { combinations, normalize, photoColors, type OptionsDraft, type Photo } from './productOptions'

type Props = { draft: OptionsDraft; change: (next: OptionsDraft) => void }
const button = 'inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-100 disabled:opacity-40'
const input = 'min-w-0 rounded-md border border-slate-300 px-3 py-2 text-sm focus:ring-2 focus:ring-slate-200'
const icon = 'flex h-9 w-9 items-center justify-center rounded hover:bg-slate-100 disabled:opacity-30'
const palette = [
  ['Negro', '#161616'], ['Blanco', '#ffffff'], ['Azul', '#2563eb'], ['Rojo', '#dc2626'], ['Verde', '#15803d'], ['Rosa', '#f9a8d4'],
]
export function Preview({ photo }: { photo: Photo }) {
  const element = useRef<HTMLImageElement>(null)
  const blob = photo.prepared?.blob
  useEffect(() => {
    if (!blob || !element.current) return
    const local = URL.createObjectURL(blob)
    element.current.src = local
    return () => URL.revokeObjectURL(local)
  }, [blob])
  return <img className="aspect-square w-full rounded bg-slate-50 object-contain" alt=""
    ref={element} src={blob ? undefined : getProductImageUrl(photo.path)} />
}

export function Gallery({ draft, change, add, busy, selected, select }: Props & {
  add: (files: File[]) => void
  busy: boolean
  selected: number
  select: (index: number) => void
}) {
  const { photos } = draft
  const colors = photoColors(draft)
  const i = Math.max(0, Math.min(selected, photos.length - 1))
  const photo = photos[i]
  function move(to: number) {
    const next = [...photos]
    next.splice(to, 0, ...next.splice(i, 1))
    change({ ...draft, photos: next })
    select(to)
  }
  return <fieldset disabled={busy} className="min-w-0 space-y-3">
    <legend className="flex w-full justify-between font-semibold">
      Fotografías del producto <span className="text-sm font-normal text-slate-500">{photos.length}/5</span>
    </legend>
    <div className="grid grid-cols-5 gap-1.5">
      {photos.map((item, index) => <button type="button" key={item.prepared?.selectionId ?? item.path}
        className="relative overflow-hidden rounded-lg border border-slate-200 aria-pressed:ring-2 aria-pressed:ring-indigo-600"
        aria-pressed={index === i} aria-label={'Foto '+(index+1)} onClick={() => select(index)}>
        <Preview photo={item}/>
        {index === 0 && <span className="absolute inset-x-0 bottom-0 bg-slate-950/85 text-[10px] text-white">Portada</span>}
      </button>)}
      {photos.length > 0 && photos.length < 5 && <label className="flex aspect-square cursor-pointer items-center justify-center rounded-lg border border-dashed border-slate-400 focus-within:ring-2" title="Agregar fotografías">
        <ImagePlus size={20}/>
        <input className="sr-only" type="file" multiple accept="image/png,image/jpeg,image/webp" aria-label="Agregar fotografías"
          onChange={e => { const files = Array.from(e.target.files ?? []); e.target.value = ''; if (files.length) add(files) }} />
      </label>}
    </div>
    {photo && <div className="flex flex-wrap items-center gap-1 text-sm">
      {i > 0 && <button type="button" className={button} aria-label={`Usar foto ${i+1} como portada`} onClick={() => move(0)}>Hacer portada</button>}
      {i > 0 && colors.length > 0 && <select className={input+' max-w-full'} aria-label={'Color de foto '+(i+1)}
        value={colors.find(c => normalize(c.name) === normalize(photo.color))?.name ?? ''}
        onChange={event => change({ ...draft, photos: photos.map((p, index) => i === index ? { ...p, color: event.target.value || null } : p) })}>
        <option value="">Todos los colores</option>
        {colors.map(c => <option key={c.name}>{c.name}</option>)}
      </select>}
      <div className="ml-auto flex">
        {photos.length > 1 && <>
          <button type="button" className={icon} disabled={!i} aria-label={`Mover foto ${i+1} antes`} onClick={() => move(i-1)}><ArrowLeft size={16}/></button>
          <button type="button" className={icon} disabled={i===photos.length-1} aria-label={`Mover foto ${i+1} después`} onClick={() => move(i+1)}><ArrowRight size={16}/></button>
        </>}
        <button type="button" className={icon+' text-red-700'} aria-label={`Eliminar foto ${i+1}`}
          onClick={() => { select(0); change({ ...draft, photos: photos.filter((_, index) => index !== i) }) }}><X size={17}/></button>
      </div>
    </div>}
  </fieldset>
}

function Dot({ hex }: { hex: string | null }) {
  return <span className="inline-block h-4 w-4 shrink-0 rounded-full border border-slate-300" style={{ backgroundColor: hex ?? 'transparent' }}/>
}

export function VariantFields({ draft, change }: Props) {
  const { colors, sizes, variants } = draft
  const [size, setSize] = useState('')
  const [color, setColor] = useState('')
  const [hex, setHex] = useState('#475569')
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState(false)
  const common = ['XS','S','M','L','XL','XXL']
  function resetColor() { setEditing(null); setColor(''); setHex('#475569') }
  function update(nextSizes: string[], nextColors: typeof colors) {
    const count = Math.max(1, nextSizes.length) * Math.max(1, nextColors.length)
    if (count > 30) { setError(`Serían ${count} combinaciones. El máximo es 30. Quita una talla o un color.`); return false }
    setError('')
    // A renamed color keeps its IDs. Adding its former name must create fresh rows.
    const removed = (draft.initial.variants ?? []).filter(v => !variants.some(row => row.id === v.id))
    const next = combinations(nextSizes, nextColors, [...removed, ...variants])
    const photos = draft.photos.map(p => p.color && !nextColors.some(c => normalize(c.name) === normalize(p.color)) ? { ...p, color: null } : p)
    change({ ...draft, sizes: nextSizes, colors: nextColors, variants: next, photos })
    return true
  }
  function addSize() {
    if (!size.trim()) return setError('Escribe una talla.')
    if (sizes.some(s => normalize(s) === normalize(size))) return setError('Esta talla ya está seleccionada.')
    if (update([...sizes, size.trim()], colors)) setSize('')
  }
  function addColor() {
    const name = color.trim()
    if (!name) return setError('Escribe el nombre del color.')
    if (colors.some(c => c.name !== editing && normalize(c.name) === normalize(name))) return setError('Este color ya está seleccionado.')
    if (editing) {
      const matches = (value: string | null) => normalize(value) === normalize(editing)
      change({ ...draft, colors: colors.map(c => matches(c.name) ? { name, hex } : c),
        variants: variants.map(v => matches(v.color) ? { ...v, color: name, color_hex: hex } : v),
        photos: draft.photos.map(p => matches(p.color) ? { ...p, color: name } : p) })
      setError(''); resetColor()
    } else if (update(sizes, [...colors, { name, hex }])) resetColor()
  }
  const selected = ' bg-indigo-50 border-indigo-400 text-indigo-800 hover:bg-indigo-100'
  return <div className="min-w-0 space-y-3">
    <Toggle label="Este producto tiene tallas o colores" checked={draft.enabled} onChange={enabled => change({ ...draft, enabled })}/>
    {draft.enabled && <div className="space-y-4 text-sm">
      <div className="space-y-2">
        <p className="font-semibold">Tallas <span className="font-normal text-slate-500">(opcional)</span></p>
        <div className="flex flex-wrap gap-2">
          {!sizes.length && <button type="button" className={button} onClick={() => update(['S','M','L'], colors)}>Usar S, M, L</button>}
          {[...common, ...sizes.filter(s => !common.includes(s.toUpperCase()))].map(s => {
            const active = sizes.some(v => normalize(v) === normalize(s))
            return <button key={s} type="button" aria-pressed={active} className={button+' max-w-full break-all'+(active ? selected : '')}
              onClick={() => update(active ? sizes.filter(v => normalize(v) !== normalize(s)) : [...sizes, s], colors)}>{s}{active && <X size={14}/>}</button>
          })}
        </div>
        <div className="flex flex-wrap gap-2">
          <input className={input+' w-36 grow sm:grow-0'} value={size} aria-label="Nueva talla" placeholder="Ej. 38 o Única"
            onChange={e => setSize(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addSize() } }}/>
          <button type="button" className={button} onClick={addSize}>+ Agregar talla</button>
        </div>
      </div>
      <div className="space-y-2">
        <p className="font-semibold">Colores <span className="font-normal text-slate-500">(opcional)</span></p>
        <div className="flex flex-wrap gap-2">
          {colors.map(c => <div key={c.name} className="flex max-w-full items-center gap-1 rounded-md border border-indigo-400 bg-indigo-50 pl-2 text-indigo-900">
            <Dot hex={c.hex}/><span className="break-all">{c.name}</span>
            <button type="button" className={icon} aria-label={'Editar color '+c.name} onClick={() => { setEditing(c.name); setColor(c.name); setHex(c.hex ?? '#475569') }}><Pencil size={14}/></button>
            <button type="button" className={icon} aria-label={'Quitar color '+c.name} onClick={() => {
              if (editing === c.name) resetColor()
              update(sizes, colors.filter(v => v !== c))
            }}><X size={15}/></button>
          </div>)}
          {palette.filter(([name]) => !colors.some(c => normalize(c.name) === normalize(name))).map(([name, value]) =>
            <button key={name} type="button" className={button} onClick={() => update(sizes,[...colors,{ name, hex:value }])}><Dot hex={value}/>{name}</button>)}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input className={input+' w-36 grow sm:grow-0'} aria-label="Nombre del color" placeholder="Ej. Terracota" value={color}
            onChange={e => setColor(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addColor() } }}/>
          <input className="h-9 w-10 cursor-pointer" type="color" aria-label="Elegir tono" value={hex} onChange={e => setHex(e.target.value)}/>
          <button className={button} type="button" onClick={addColor}>{editing ? 'Aplicar color' : '+ Agregar color'}</button>
          {editing && <button type="button" onClick={resetColor}>Cancelar edición</button>}
        </div>
      </div>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
        <p>{variants.filter(v => v.available).length} de {variants.length} combinaciones disponibles</p>
        {!!variants.length && <button type="button" className={button} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Ocultar disponibilidad' : 'Configurar disponibilidad'}</button>}
      </div>
      {expanded && <AvailabilityMatrix draft={draft} change={change}/>}
    </div>}
  </div>
}

export function AvailabilityMatrix({ draft, change }: Props) {
  const { variants, sizes, colors } = draft
  const columns = sizes.length ? sizes : [null]
  const rows = colors.length ? colors : [null]
  return <div className="min-w-0 space-y-2 text-sm">
    <div className="overflow-auto">
      <table className="w-full border-separate border-spacing-1 text-center">
        <thead><tr><th className="text-left">{colors.length ? 'Color' : 'Talla'}</th>
          {columns.map(size => <th key={size} className="min-w-11 break-all">{size ?? 'Disponible'}</th>)}
        </tr></thead>
        <tbody>{rows.map(color => <tr key={color?.name ?? ''}>
          <th scope="row" className="text-left font-medium"><span className="flex items-center gap-1 break-all">
            {color && <Dot hex={color.hex}/>}{color?.name ?? 'General'}</span></th>
          {columns.map(size => {
            const row = variants.find(v => normalize(v.size) === normalize(size) && normalize(v.color) === normalize(color?.name ?? null))
            return <td key={size}>{row ? <label className="relative block cursor-pointer">
              <input type="checkbox" className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0" checked={row.available}
                aria-label={[row.size,row.color].filter(Boolean).join(' / ')}
                onChange={() => change({ ...draft, variants: variants.map(v => v === row ? { ...v, available: !v.available } : v) })}/>
              <span aria-hidden className="block rounded-md bg-slate-100 py-2.5 font-bold text-slate-500 peer-checked:bg-emerald-100 peer-checked:text-emerald-800 peer-focus-visible:ring-2">{row.available ? '✓' : '−'}</span>
            </label> : 'N/A'}</td>
          })}
        </tr>)}</tbody>
      </table>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs text-slate-600">✓ Disponible · − Agotado</span>
      <button type="button" className={button} onClick={() => change({ ...draft, variants: variants.map(v => ({ ...v, available: true })) })}>Habilitar todas</button>
    </div>
  </div>
}
