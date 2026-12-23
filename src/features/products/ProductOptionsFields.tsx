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
function Preview({ photo }: { photo: Photo }) {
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

export function Gallery({ draft, change, add, busy }: Props & { add: (files: File[]) => void; busy: boolean }) {
  const { photos } = draft
  const colors = photoColors(draft)
  function move(from: number, to: number) {
    const next = [...photos]
    next.splice(to, 0, ...next.splice(from, 1))
    change({ ...draft, photos: next })
  }
  return <fieldset disabled={busy} className="min-w-0 space-y-2">
    <legend className="flex w-full justify-between text-sm font-semibold text-slate-700">
      Fotografías del producto <span className="text-xs font-normal tabular-nums">{photos.length}/5</span>
    </legend>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
      {photos.map((photo, i) => <div className="min-w-0 rounded-lg border border-slate-200 p-1.5" key={photo.prepared?.selectionId ?? photo.path}>
        <Preview photo={photo} />
        {i === 0 ? <p className="mt-1 rounded bg-slate-950 py-2 text-center text-xs font-medium text-white">Principal</p>
          : <button type="button" className="mt-1 w-full rounded border border-slate-300 py-2 text-xs hover:bg-slate-50"
            aria-label={`Usar foto ${i+1} como portada`} onClick={() => move(i, 0)}>Hacer principal</button>}
        <div className="flex justify-between">
          <button type="button" className={icon} disabled={!i} aria-label={`Mover foto ${i+1} antes`} onClick={() => move(i, i-1)}><ArrowLeft size={16}/></button>
          <button type="button" className={icon} disabled={i===photos.length-1} aria-label={`Mover foto ${i+1} después`} onClick={() => move(i, i+1)}><ArrowRight size={16}/></button>
          <button type="button" className={icon+' text-red-700'} aria-label={`Eliminar foto ${i+1}`}
            onClick={() => change({ ...draft, photos: photos.filter((_, index) => index !== i) })}><X size={17}/></button>
        </div>
        {i > 0 && colors.length > 0 && <select className="w-full rounded border border-slate-300 py-2 text-xs"
          aria-label={`Color de foto ${i+1}`} value={colors.find(c => normalize(c.name) === normalize(photo.color))?.name ?? ''}
          onChange={event => change({ ...draft, photos: photos.map((p, index) => i === index ? { ...p, color: event.target.value || null } : p) })}>
          <option value="">Todos los colores</option>
          {colors.map(c => <option key={c.name}>{c.name}</option>)}
        </select>}
      </div>)}
      {photos.length > 0 && photos.length < 5 && <label className="flex min-h-28 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 text-sm text-slate-600 hover:bg-slate-50 focus-within:ring-2">
        <ImagePlus size={20}/>Agregar
        <input className="sr-only" type="file" multiple accept="image/png,image/jpeg,image/webp" aria-label="Agregar fotografías"
          onChange={e => { const files = Array.from(e.target.files ?? []); e.target.value = ''; if (files.length) add(files) }} />
      </label>}
    </div>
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
  const selected = ' bg-slate-900 text-white hover:bg-slate-800'
  return <div className="min-w-0 space-y-3 lg:col-span-2">
    <Toggle label="Este producto tiene tallas o colores" checked={draft.enabled} onChange={enabled => change({ ...draft, enabled })}/>
    {draft.enabled && <div className="space-y-4 rounded-md border border-slate-200 p-3 text-sm">
      <div className="space-y-2">
        <p className="font-semibold">Tallas <span className="font-normal text-slate-500">(opcional)</span></p>
        <div className="flex flex-wrap gap-2">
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
          {colors.map(c => <div key={c.name} className="flex max-w-full items-center gap-1 rounded-md border border-slate-400 pl-2">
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
      {expanded && <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {variants.map((row,i) => <label key={i} className="flex min-w-0 items-center gap-2 rounded border border-slate-200 p-2.5">
          <input type="checkbox" className="h-4 w-4 shrink-0 accent-slate-950" checked={row.available}
            onChange={() => change({ ...draft, variants: variants.map(v => v === row ? { ...v, available: !v.available } : v) })}/>
          {row.color && <Dot hex={row.color_hex}/>}<span className="break-all">{[row.size,row.color].filter(Boolean).join(' / ')}</span>
        </label>)}
      </div>}
    </div>}
  </div>
}
