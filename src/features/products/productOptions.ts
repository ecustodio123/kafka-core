import type { ProductOptions, Variant } from '../../types/database.ts'
import type { PreparedProductImage } from '../../services/productImagePreparation.ts'

export type Photo = { path: string; color: string | null; prepared?: PreparedProductImage; file?: File }
export type Color = { name: string; hex: string | null }
export type OptionsDraft = {
  initial: ProductOptions
  photos: Photo[]
  enabled: boolean
  sizes: string[]
  colors: Color[]
  variants: Variant[]
}
export const normalize = (value: string | null) => value?.trim().toLowerCase() ?? ''
export const combinationKey = (size: string | null, color: string | null) => JSON.stringify([normalize(size), normalize(color)])

export function optionsDraft(initial: ProductOptions): OptionsDraft {
  const variants = initial.variants ?? []
  const colors = new Map<string, Color>()
  const sizes = new Map<string, string>()
  for (const row of variants) {
    if (row.size) sizes.set(normalize(row.size), row.size)
    if (row.color) colors.set(normalize(row.color), { name: row.color, hex: row.color_hex })
  }
  const photos: Photo[] = initial.cover ? [{ path: initial.cover, color: null }] : []
  for (const image of initial.images) photos.push({ path: image.image_path, color: image.color })
  return { initial, photos, enabled: variants.length > 0, sizes: [...sizes.values()], colors: [...colors.values()], variants }
}

export function combinations(sizes: string[], colors: Color[], previous: Variant[]): Variant[] {
  if (!sizes.length && !colors.length) return []
  const old = new Map(previous.map(row => [combinationKey(row.size, row.color), row]))
  const result: Variant[] = []
  for (const shade of colors.length ? colors : [null]) {
    for (const size of sizes.length ? sizes : [null]) {
      const color = shade?.name ?? null
      const prior = old.get(combinationKey(size, color))
      result.push({ ...prior, size, color, color_hex: shade?.hex ?? null, available: prior?.available ?? true })
    }
  }
  return result
}

export function desiredVariants(draft: OptionsDraft) {
  if (!draft.initial.variants) return null
  const next = draft.enabled ? draft.variants : []
  return JSON.stringify(next) === JSON.stringify(draft.initial.variants) ? null : next
}

export function photoColors(draft: OptionsDraft) {
  return draft.enabled ? draft.colors : []
}

export function photoColor(draft: OptionsDraft, photo: Photo, index: number) {
  if (!index) return null
  if (draft.initial.variants === null || desiredVariants(draft) === null) return photo.color
  return photoColors(draft).find(c => normalize(c.name) === normalize(photo.color))?.name ?? null
}

export function photosChanged(draft: OptionsDraft) {
  const old = optionsDraft(draft.initial).photos
  return old.length !== draft.photos.length || draft.photos.some((photo, i) =>
    photo.prepared || old[i].path !== photo.path || old[i].color !== photoColor(draft, photo, i))
}
