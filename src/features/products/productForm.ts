import type { Category, Product } from '../../types/database.ts'
import type { ProductCreationInput } from '../../services/productCreation.ts'

export const descriptionLimits = { description: 500, long_description: 10_000 } as const

export type ProductFormState = {
  name: string
  description: string
  long_description: string
  price: string
  discount_active: boolean
  discount_price: string
  visual_rating: string
  category_id: string
  available: boolean
}

export function productFormFromProduct(product: Product): ProductFormState {
  return {
    name: product.name,
    description: product.description ?? '',
    long_description: product.long_description ?? '',
    price: String(product.price),
    discount_active: product.discount_active,
    discount_price: product.discount_price === null ? '' : String(product.discount_price),
    visual_rating: product.visual_rating === null ? '5' : String(product.visual_rating),
    category_id: product.category_id ?? '',
    available: product.available,
  }
}

function fitsDecimalPlaces(value: number, places: number) {
  // Validate the decimal representation JSON sends, not a binary multiplication
  // such as 1.1 * 100, which can incorrectly reject valid decimal amounts.
  const [coefficient, exponent = '0'] = String(value).split('e')
  return (coefficient.split('.')[1]?.length ?? 0) - Number(exponent) <= places
}

export function parseProductForm(
  form: ProductFormState,
  categories: Pick<Category, 'id' | 'store_id'>[],
  storeId: number,
): { value: ProductCreationInput } | { error: string } {
  const name = form.name.trim()
  const description = form.description.trim() || null
  const long_description = form.long_description.trim() || null
  const price = Number(form.price)
  const discountPrice = form.discount_price.trim() ? Number(form.discount_price) : null
  const visualRating = Number(form.visual_rating)

  if (!name || [...name].length > 120) {
    return { error: 'Ingresa un nombre de entre 1 y 120 caracteres.' }
  }
  if ([...form.description].length > descriptionLimits.description) {
    return { error: 'La descripción corta admite hasta 500 caracteres.' }
  }
  if ([...form.long_description].length > descriptionLimits.long_description) {
    return { error: 'La descripción detallada admite hasta 10 000 caracteres.' }
  }
  if (!form.price.trim() || !Number.isFinite(price) || price < 0) {
    return { error: 'Ingresa un precio valido mayor o igual a cero.' }
  }
  if (typeof form.discount_active !== 'boolean' || typeof form.available !== 'boolean') {
    return { error: 'El estado del producto no es valido.' }
  }
  if (form.discount_active && discountPrice === null) {
    return { error: 'Ingresa un precio promocional mayor que cero.' }
  }
  if (discountPrice !== null && (!Number.isFinite(discountPrice)
    || discountPrice <= 0 || discountPrice >= price)) {
    return { error: 'El precio promocional debe ser mayor que cero y menor que el precio original.' }
  }
  if (discountPrice !== null && (discountPrice > 99999999.99 || !fitsDecimalPlaces(discountPrice, 2))) {
    return { error: 'El precio promocional admite hasta 99999999.99 y dos decimales.' }
  }
  if (!Number.isFinite(visualRating) || visualRating < 0 || visualRating > 5) {
    return { error: 'La calificacion visual debe estar entre 0 y 5.' }
  }
  const categoryId = form.category_id.toLowerCase() || null
  if (categoryId !== null && (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(categoryId)
    || !categories.some((category) => category.id.toLowerCase() === categoryId.toLowerCase()
      && category.store_id === storeId))) {
    return { error: 'Selecciona una categoria de esta tienda.' }
  }
  return {
    value: {
      name, description, long_description, price, discount_active: form.discount_active,
      discount_price: discountPrice,
      // Preserve the existing form's one-decimal normalization.
      visual_rating: Math.round(visualRating * 10) / 10,
      category_id: categoryId, available: form.available,
    },
  }
}
