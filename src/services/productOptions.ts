import { getSupabaseClient } from '../lib/supabase'
import type { Product, ProductOptions, Store, Variant } from '../types/database'
import { withProductDeadline } from './productCompatibility'
import { prepareImageOperation, type ProductImageOperation } from './productImageOperation'
import { upload, verify } from './productImages'
import { getProduct } from './products'
import { getStoreFeatures } from './storeFeatures'
import { combinationKey, desiredVariants, photoColor, type OptionsDraft } from '../features/products/productOptions'

export async function readOptions(product: Product, variantsEnabled: boolean): Promise<ProductOptions> {
  const client = getSupabaseClient()
  const [images, variants] = await withProductDeadline(signal => Promise.all([
    client.from('product_images').select('id,image_path,position,color')
      .eq('store_id', product.store_id).eq('product_id', product.id).order('position').order('id').abortSignal(signal),
    variantsEnabled ? client.from('product_variants').select('id,size,color,color_hex,available')
      .eq('store_id', product.store_id).eq('product_id', product.id).order('id').abortSignal(signal) : null,
  ]))
  const text = (value: unknown) => value === null || typeof value === 'string'
  if (images.error || !Array.isArray(images.data) || images.data.some(row =>
    !Number.isSafeInteger(row?.id) || !Number.isInteger(row.position) || typeof row.image_path !== 'string'
    || !row.image_path.trim() || !text(row.color))
    || variants?.error || (variantsEnabled && (!Array.isArray(variants?.data) || variants.data.some(row =>
      !Number.isSafeInteger(row?.id) || !text(row.size) || !text(row.color) || !text(row.color_hex)
      || (!row.size && !row.color) || typeof row.available !== 'boolean')))) {
    throw new Error('No se pudo cargar la configuración del producto. Vuelve a abrirlo.')
  }
  return { cover: product.image_path, images: images.data, variants: variants?.data ?? null }
}

// Keep candidate paths across retries. A timed-out upload may still have reached Storage.
export type Uploads = Map<string, ProductImageOperation>
export async function saveOptions(store: Store, product: Product, draft: OptionsDraft, uploads: Uploads) {
  if (product.store_id !== store.id) throw new Error('Revisa la tienda seleccionada.')
  const photos: { image_path: string; color: string | null }[] = []
  for (const [index, photo] of draft.photos.entries()) {
    let path = photo.path
    if (photo.prepared) {
      const file = photo.prepared
      const op = uploads.get(file.selectionId) ?? prepareImageOperation(store.owner_user_id ?? 'unassigned',
        store.id, product, store.slug, file, null)
      uploads.set(file.selectionId, op)
      if (!op.uploadConfirmed) {
        if (op.uploadAttempted) {
          const status = await verify(op)
          if (status === 'match') op.uploadConfirmed = true
          else if (status !== 'absent') throw new Error('No se pudo verificar la foto. Vuelve a intentarlo o selecciona la foto otra vez.')
        }
        if (!op.uploadConfirmed) {
          op.uploadAttempted = true
          try { await upload(op, file.blob) } catch {
            if (await verify(op) !== 'match') throw new Error('No se confirmó la foto ' + (index + 1) + '. Vuelve a guardar.')
          }
          op.uploadConfirmed = true
        }
      }
      path = op.candidatePath
    }
    photos.push({ image_path: path, color: photoColor(draft, photo, index) })
  }
  const variants = desiredVariants(draft)
  const cover = photos[0]?.image_path ?? null
  let conflict = false
  try {
    const result = await withProductDeadline(signal => getSupabaseClient().rpc('save_product_options', {
      p_store: store.id, p_product: product.id, p_expected: draft.initial, p_photos: photos, p_variants: variants,
    }).abortSignal(signal))
    if (!result.error && result.data === true) return { ...product, image_path: cover }
    conflict = result.error?.code === 'PT409'
    if (result.error && !conflict && result.status >= 400 && result.status < 500) {
      throw new OptionsRejected('No se pudieron guardar los cambios. Recarga el producto y comprueba los permisos de la tienda.')
    }
  } catch (error) {
    if (error instanceof OptionsRejected) throw error
    // An interrupted response may have committed. Read before reporting success.
  }

  const saved = await getProduct(store.id, product.id)
  if (saved?.store_id === store.id && saved.id === product.id && saved.image_path === cover) {
    // RLS hides variants when the feature is off. An empty result alone cannot confirm deletion.
    if (variants?.length === 0 && !(await getStoreFeatures(store.id))?.variants_enabled) {
      throw new Error('No se pudo comprobar la disponibilidad. Recarga la tienda.')
    }
    const current = await readOptions(saved, variants !== null)
    if (current.images.length === photos.length - (cover ? 1 : 0)
      && current.images.every((img, i) => img.image_path === photos[i+1].image_path && img.color === photos[i+1].color)
      && (!variants || sameVariants(variants, current.variants ?? []))) return saved
  }
  throw new Error(conflict ? 'Otra sesión modificó este producto. Recarga el listado antes de editarlo.'
    : 'No se confirmaron los cambios. Revisa la conexión y vuelve a guardar.')
}

class OptionsRejected extends Error {}

function sameVariants(expected: Variant[], current: Variant[]) {
  const rows = new Map(current.map(v => [combinationKey(v.size, v.color), v]))
  return expected.length === current.length && expected.every(v => {
    const row = rows.get(combinationKey(v.size, v.color))
    return row && (!v.id || v.id === row.id) && v.available === row.available && v.color_hex === row.color_hex
      && v.color === row.color && v.size === row.size
  })
}
