import './productWorkspace.css'
import { AvailabilityMatrix, Gallery, Preview, VariantFields } from './ProductOptionsFields'
import { desiredVariants, optionsDraft, photosChanged, type OptionsDraft, type Photo } from './productOptions'
import { readOptions, saveOptions, type Uploads } from '../../services/productOptions'
import { RecoveryBoundary } from '../../components/RecoveryBoundary'
import { productBrowserStorage } from '../../services/productBrowserStorage'
import { productAbortController } from '../../services/productCompatibility'
import { imageDiagnostics } from '../../services/imageDiagnostics'
import { Toggle } from '../../components/Toggle'
import { cleanupCatalogImages, reportCatalogCleanup, deleteCatalogEntity } from '../../services/catalogDeletion'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Dispatch, FormEvent, ReactNode, SetStateAction } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Package,
  Pencil,
  ImagePlus,
  Plus,
  RefreshCw,
  Save,
  Star,
  Search,
  SlidersHorizontal,
  Eye,
  Trash2,
  X,
} from 'lucide-react'
import {
  getProductImageUrl,
  productImageCoordinator,
} from '../../services/productImages'
import { prepareProductImage } from '../../services/productImagePreparation'
import type { ProductImageOperation } from '../../services/productImageOperation'
import { listCategories } from '../../services/categories'
import {
  createProduct,
  getProducts,
  setProductAvailability,
  updateProduct,
  type ProductFormInput,
  type CatalogProduct,
} from '../../services/products'
import type { Category, Product, Store } from '../../types/database'
import { createProductCreationCoordinator } from '../../services/productCreation'
import { descriptionLimits, parseProductForm, productFormFromProduct, type ProductFormState as FormState } from './productForm'
import { productDrafts, sameDraftForm, type ProductDraft } from './productDraft'

type Notice = {
  type: 'success' | 'error'
  message: string
}

const emptyForm: FormState = {
  name: '',
  description: '',
  long_description: '',
  price: '',
  discount_active: false,
  discount_price: '',
  visual_rating: '5',
  category_id: '',
  available: true,
}

const currencyFormatter = new Intl.NumberFormat('es-PE', {
  style: 'currency',
  currency: 'PEN',
})
const imagePhaseLabels = {
  prepared: 'Preparada', uploading: 'Subiendo', uploaded: 'Subida confirmada', linking: 'Vinculando',
  linked: 'Vinculada', uncertain: 'Verificacion pendiente', conflict: 'Conflicto',
}

export function ProductsPage(props: { store: Store; userId: string; variantsEnabled?: boolean; onLeave?: () => void }) {
  const diagnostics = useMemo(() => imageDiagnostics(props.userId, props.store.id), [props.userId, props.store.id])
  return <RecoveryBoundary onLeave={props.onLeave} module="products" report={(error, info) => diagnostics.incident(error, info)} key={`${props.userId}.${props.store.id}`}><ProductsEditor {...props} diagnostics={diagnostics} /></RecoveryBoundary>
}
function ProductsEditor({ store, userId, variantsEnabled = false, diagnostics }: { store: Store; userId: string; variantsEnabled?: boolean; diagnostics: ReturnType<typeof imageDiagnostics> }) {
  const [products, setProducts] = useState<CatalogProduct[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [preparingImage, setPreparingImage] = useState(false)
  const [actionProductId, setActionProductId] = useState<Product['id'] | null>(
    null,
  )
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [quick, setQuick] = useState(false)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('Todos')
  const [isFormOpen, setIsFormOpen] = useState(false)
  const [editingProduct, setEditingProduct] = useState<Product | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm)
  function blankOptions() {
    return optionsDraft({ cover: null, images: [], variants: variantsEnabled ? [] : null })
  }
  const [options, setOptions] = useState(blankOptions)
  const uploads = useRef<Uploads>(new Map())
  const selection = options.photos.find(p => p.prepared)
  const preparedImage = selection?.prepared
  const imageFile = selection?.file
  function changeOptions(next: OptionsDraft) {
    setOptions(next)
    if (next.photos !== options.photos && (selection || next.photos.some(p => p.prepared))) {
      persistDraft(formValue.current, next.photos.some(p => !!p.prepared))
      setInvalidImageSelection(false)
    }
  }
  const [invalidImageSelection, setInvalidImageSelection] = useState(false)
  const [imageOperation, setImageOperation] = useState<ProductImageOperation | null>(null)
  const saveInFlight = useRef(false)
  const [browserStorage] = useState(() => productBrowserStorage())
  const [draftWarning, setDraftWarning] = useState<string | null>(null)
  const imagePreparation = useRef<AbortController | null>(null)
  const mounted = useRef(true)
  const diagnostic = useRef<ReturnType<typeof diagnostics.start> | null>(null)
  const drafts = useMemo(() => productDrafts(browserStorage.drafts, userId, store.id), [browserStorage, userId, store.id])
  function warnDraft() {
    if (browserStorage.unavailable()) setDraftWarning('No se puede guardar un borrador recuperable en este navegador. No cierres la pagina. Las operaciones que requieren recuperacion local no se enviaran.')
  }
  useEffect(() => {
    mounted.current = true
    diagnostics.recover()
    return () => { mounted.current = false; imagePreparation.current?.abort(); diagnostic.current?.stage('canceled') }
  }, [diagnostics])
  const activeDraft = useRef<ProductDraft | null>(null)
  const formValue = useRef<FormState>(emptyForm)
  const [recoverableDraft, setRecoverableDraft] = useState<ProductDraft | null>(() => {
    try { return drafts.latest() } catch { return null }
  })
  function persistDraft(nextForm = formValue.current, imagePending = activeDraft.current?.imagePending ?? false) {
    const current = activeDraft.current
    if (!current) return
    try {
      activeDraft.current = drafts.save({ ...current, form: nextForm, imagePending }, current)
      setRecoverableDraft(activeDraft.current)
      warnDraft()
    } catch {
      setDraftWarning('No se pudo guardar el borrador local o existe uno mas reciente. No cierres la pagina; reabre el formulario antes de recuperar otro borrador.')
    }
  }
  const changeForm: Dispatch<SetStateAction<FormState>> = next => {
    const value = typeof next === 'function' ? next(formValue.current) : next
    formValue.current = value
    setForm(value)
    persistDraft(value)
  }
  function clearDraft() {
    if (activeDraft.current) drafts.clear(activeDraft.current)
    activeDraft.current = null
    setRecoverableDraft(drafts.latest())
    warnDraft()
  }
  function openDraft(product: Product | null, initial: FormState) {
    const existing = drafts.load(product?.id ?? null)
    if (existing && product && existing.baseline && !sameDraftForm(existing.baseline, initial)) {
      setRecoverableDraft(existing)
      setNotice({ type: 'error', message: 'El producto cambio desde el borrador. No se reemplazaron los datos actuales. Puedes descartar el borrador recuperable.' })
      return false
    }
    activeDraft.current = existing ?? drafts.save({ productId: product?.id ?? null,
      form: initial, baseline: product ? initial : null, imagePending: false }, null)
    warnDraft()
    formValue.current = { ...activeDraft.current.form }
    setForm(formValue.current)
    setNotice(existing ? { type: 'success', message: existing.imagePending
      ? 'Borrador recuperado. Selecciona nuevamente la imagen pendiente; el archivo no se guarda en el borrador.'
      : 'Borrador recuperado.' } : null)
    return true
  }
  const confirmedSave = useRef<{
    storeId: number; ownerId: Store['owner_user_id']; productId: number; input: ProductFormInput
  } | null>(null)
  const images = useMemo(() => productImageCoordinator(
    store.owner_user_id ?? 'unassigned', store.id, operation => {
      if (mounted.current) setImageOperation(operation)
      const stage = { uploading: 'upload_started', uploaded: 'upload_completed', linked: 'associated', uncertain: 'failed', conflict: 'failed' } as const
      if (operation.phase in stage) diagnostic.current?.stage(stage[operation.phase as keyof typeof stage])
    },
  ), [store.id, store.owner_user_id])
  const creation = useMemo(() => createProductCreationCoordinator(
    store.owner_user_id ?? 'unassigned', store.id,
    browserStorage.durable,
    (operationId, input) => createProduct(store.id, operationId, input),
  ), [store.id, store.owner_user_id, browserStorage])

  const loadProducts = useCallback(async () => {
    try {
      setLoading(true)
      setError(null)
      const [nextProducts, nextCategories] = await Promise.all([
        getProducts(store.id, variantsEnabled),
        listCategories(store.id),
      ])
      if (mounted.current) { setProducts(nextProducts); setCategories(nextCategories) }
    } catch (caughtError) {
      if (mounted.current) setError(getErrorMessage(caughtError))
    } finally {
      if (mounted.current) setLoading(false)
    }
  }, [store.id, variantsEnabled])

  // The product list is synchronized with Supabase whenever the authenticated
  // user's store changes.
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => {
    void loadProducts()
  }, [loadProducts])

  const availableCount = useMemo(
    () => products.filter((product) => product.available).length,
    [products],
  )

  const offerCount = useMemo(
    () => products.filter((product) => hasActiveDiscount(product)).length,
    [products],
  )

  const filtered = products.filter(product =>
    product.name.toLowerCase().includes(search.trim().toLowerCase()) &&
    (filter === 'Todos' || (filter === 'En oferta' ? hasActiveDiscount(product) : product.available === (filter === 'Disponibles'))))

  async function openCreateForm() {
    if (saveInFlight.current) return
    saveInFlight.current = true
    setSaving(true)
    try {
      let recovered: Product | null = null
      try { recovered = await creation.recover() } catch (error) {
        if (!browserStorage.unavailable()) throw error
        warnDraft()
      }
      if (recovered) {
        replaceProduct(recovered)
        await openEditForm(recovered, true)
        return
      }
      if (!openDraft(null, emptyForm)) return
      setQuick(false)
      setEditingProduct(null)
      confirmedSave.current = null
      setOptions(blankOptions())
      uploads.current.clear()
      setInvalidImageSelection(false)
      setImageOperation(null)
      setIsFormOpen(true)
    } catch (caughtError) {
      setNotice({ type: 'error', message: getErrorMessage(caughtError) })
    } finally {
      saveInFlight.current = false
      setSaving(false)
    }
  }

  async function openEditForm(product: Product, recovering = false, quickRequested = false) {
    if (saveInFlight.current && !recovering) return
    try {
      try {
        const pending = images.load(product.id)
        if (pending && pending.phase !== 'linked') quickRequested = false
        setImageOperation(pending)
      } catch (error) {
        // An unavailable receipt store must not crash or prevent editing fields. Writes still fail closed.
        try { browserStorage.durable.getItem('kafka.storage-check') } catch { warnDraft() }
        if (!browserStorage.unavailable()) throw error
        setImageOperation(null)
      }
    } catch (caughtError) {
      setNotice({ type: 'error', message: getErrorMessage(caughtError) })
      return
    }
    if ([product.description, product.long_description].some(value => value !== null && typeof value !== 'string')) {
      setNotice({ type: 'error', message: 'No se cargaron ambas descripciones. Recarga el listado antes de editar el producto.' })
      return
    }
    saveInFlight.current = true
    setSaving(true)
    try {
      const initial = await readOptions(product, variantsEnabled)
      if (!mounted.current) return
      setOptions(optionsDraft(initial))
      uploads.current.clear()
    } catch {
      setNotice({ type: 'error', message: 'No se cargaron los detalles del producto. Vuelve a abrirlo para evitar perder cambios.' })
      return
    } finally {
      setSaving(false)
      saveInFlight.current = false
    }
    const nextForm = productFormFromProduct(product)
    try { if (!openDraft(product, nextForm)) return } catch {
      setNotice({ type: 'error', message: 'No se pudo abrir el borrador local. Revisa el almacenamiento del navegador.' })
      return
    }
    const normalized = parseProductForm(nextForm, categories, store.id)
    // Compare against the form's initial meaning, including display-only defaults.
    confirmedSave.current = 'value' in normalized ? {
      storeId: store.id, ownerId: store.owner_user_id, productId: product.id,
      input: normalized.value,
    } : null
    if (recovering) setNotice({ type: 'success', message: 'Producto recuperado. Puedes continuar editandolo.' })
    // A recovered draft can contain edits that are hidden in the quick panel.
    const canUseDialog = typeof HTMLDialogElement !== 'undefined' && typeof HTMLDialogElement.prototype.showModal === 'function'
    setQuick(quickRequested && canUseDialog && !activeDraft.current?.imagePending && sameDraftForm(formValue.current, nextForm))
    setEditingProduct(product)
    setInvalidImageSelection(false)
    setIsFormOpen(true)
  }

  function closeForm() {
    if (imagePreparation.current) {
      imagePreparation.current.abort(); imagePreparation.current = null
      diagnostic.current?.stage('canceled'); saveInFlight.current = false; setSaving(false); setPreparingImage(false)
    }
    if (saveInFlight.current) {
      return
    }

    try { clearDraft() } catch {
      setNotice({ type: 'error', message: 'No se pudo descartar el borrador local.' })
      return
    }
    setIsFormOpen(false)
    confirmedSave.current = null
    setEditingProduct(null)
    setForm(emptyForm)
    setOptions(blankOptions())
    uploads.current.clear()
    setInvalidImageSelection(false)
    setImageOperation(null)
  }

  async function handleImageChange(files: File[], append = false) {
    if (saveInFlight.current && !imagePreparation.current) return
    if (files.length + (append ? options.photos.length : 0) > 5) {
      setNotice({ type: 'error', message: 'Puedes agregar hasta 5 fotografías en total, incluida la portada.' })
      return
    }
    imagePreparation.current?.abort()
    diagnostic.current?.stage('canceled')
    let controller: AbortController
    try { controller = productAbortController() } catch (error) {
      imagePreparation.current = null; saveInFlight.current = false; setSaving(false); setPreparingImage(false)
      setNotice({ type: 'error', message: getErrorMessage(error) }); return
    }
    imagePreparation.current = controller
    if (!files.length) {
      setOptions({ ...options, photos: selection ? optionsDraft(options.initial).photos : options.photos })
      setInvalidImageSelection(false)
      persistDraft(formValue.current, false)
      imagePreparation.current = null
      saveInFlight.current = false; setSaving(false); setPreparingImage(false)
      return
    }
    persistDraft(formValue.current, true)
    saveInFlight.current = true
    setSaving(true)
    setPreparingImage(true)
    try {
      const batch: Photo[] = []
      for (const file of files) {
        const trace = diagnostics.start()
        diagnostic.current = trace
        const prepared = await prepareProductImage(file, undefined, undefined, { signal: controller.signal, stage: stage => { if (!controller.signal.aborted) trace.stage(stage) } })
        if (controller.signal.aborted || imagePreparation.current !== controller) return
        if (imageOperation && imageOperation.phase !== 'linked') {
          if (files.length !== 1 || prepared.sha256 !== imageOperation.sha256 || prepared.size !== imageOperation.size) {
            throw new Error('Hay otra imagen pendiente. Reintenta o descarta ese cambio antes de seleccionar una distinta.')
          }
          prepared.selectionId = imageOperation.selectionId
        }
        batch.push({ path: '', file, prepared, color: null })
      }
      setOptions(current => ({ ...current, photos: append ? [...current.photos, ...batch] : batch }))
      setInvalidImageSelection(false)
      persistDraft(formValue.current, true)
      setNotice(null)
    } catch (caughtError) {
      if (controller.signal.aborted || imagePreparation.current !== controller) return
      diagnostic.current?.stage('failed')
      setInvalidImageSelection(true)
      setNotice({ type: 'error', message: getErrorMessage(caughtError) })
    } finally {
      if (imagePreparation.current === controller && !controller.signal.aborted) {
        imagePreparation.current = null
        setPreparingImage(false)
        saveInFlight.current = false
        setSaving(false)
      }
    }
  }

  async function retryImage() {
    if (saveInFlight.current || !editingProduct || !imageOperation) return
    saveInFlight.current = true
    setSaving(true)
    try {
      const result = await images.run(editingProduct.id, preparedImage ?? undefined)
      if (result.product) { setEditingProduct(result.product); replaceProduct(result.product) }
      if (result.status === 'linked') {
        persistDraft(formValue.current, false)
        setImageOperation(null)
        const initial = { ...options.initial, cover: result.product?.image_path ?? null }
        setOptions({ ...options, initial, photos: optionsDraft(initial).photos })
        if (imageOperation.expectedPath) {
          try { reportCatalogCleanup(await cleanupCatalogImages(store.id, 'product', String(editingProduct.id))) }
          catch { console.warn('Catalog image cleanup could not be confirmed.') }
        }
      }
      setNotice({ type: result.status === 'linked' ? 'success' : 'error', message: result.message })
    } catch (caughtError) {
      setNotice({ type: 'error', message: getErrorMessage(caughtError) })
    } finally { saveInFlight.current = false; setSaving(false) }
  }

  function discardImage() {
    if (saveInFlight.current || !editingProduct) return
    try {
      images.discard(editingProduct.id)
      persistDraft(formValue.current, false)
      setImageOperation(null)
      setOptions({ ...options, photos: optionsDraft(options.initial).photos })
      setNotice({ type: 'success', message: 'Cambio descartado. Los archivos almacenados se conservaron.' })
    } catch (caughtError) { setNotice({ type: 'error', message: getErrorMessage(caughtError) }) }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saveInFlight.current) return

    const parsedInput = parseProductForm(form, categories, store.id)
    if ('error' in parsedInput) {
      setNotice({ type: 'error', message: parsedInput.error })
      return
    }

    saveInFlight.current = true
    const wasEditing = Boolean(editingProduct)
    let phase: 'validation' | 'product' | 'image' | 'options' = 'validation'
    try {
      setSaving(true)
      setNotice(null)

      if ((imageFile || invalidImageSelection) && !preparedImage) throw new Error('Selecciona una imagen valida o quita la seleccion antes de guardar.')
      if (activeDraft.current?.imagePending && !preparedImage && !imageOperation) {
        throw new Error('Selecciona nuevamente la imagen pendiente o usa Quitar seleccion antes de guardar.')
      }
      if (imageOperation && imageOperation.phase !== 'linked') {
        throw new Error('Hay una imagen pendiente. Usa Reintentar imagen antes de guardar otros cambios.')
      }
      const variants = desiredVariants(options)
      if (options.photos.length > 5) throw new Error('Elige un máximo de 5 fotografías, incluida la portada.')
      if (options.enabled && !options.variants.length) throw new Error('Agrega una talla o un color, o desmarca la opción.')
      if (options.enabled && options.variants.length > 30) throw new Error('El máximo es 30 combinaciones.')
      const removed = variants ? options.initial.variants?.filter(v => !variants.some(row => row.id === v.id)).length : 0
      if (removed && !window.confirm(`Se eliminarán ${removed} combinaciones guardadas y su disponibilidad. ¿Quieres continuar?`)) return
      const confirmed = confirmedSave.current
      const baseline = editingProduct && confirmed
        && confirmed.storeId === store.id && confirmed.ownerId === store.owner_user_id
        && confirmed.productId === editingProduct.id
        ? confirmed.input : null
      const sameConfirmedInput = editingProduct && baseline && (Object.keys(parsedInput.value) as (keyof ProductFormInput)[])
        .every((key) => parsedInput.value[key] === baseline[key])
      phase = 'product'
      let savedProduct = sameConfirmedInput ? editingProduct : editingProduct
        ? await updateProduct(store.id, editingProduct.id, parsedInput.value,
            baseline ?? { available: editingProduct.available })
        : await creation.create(parsedInput.value)
      if (!sameConfirmedInput) {
        confirmedSave.current = {
          storeId: store.id, ownerId: store.owner_user_id, productId: savedProduct.id,
          input: { ...parsedInput.value },
        }
      }
      // Persist the confirmed identity in UI before any later image operation.
      setEditingProduct(savedProduct)
      replaceProduct(savedProduct)
      if (activeDraft.current) {
        const previous = activeDraft.current
        try {
          activeDraft.current = drafts.save({ productId: savedProduct.id, form: formValue.current,
            baseline: productFormFromProduct(savedProduct), imagePending: previous.imagePending },
          previous.productId === savedProduct.id ? previous : null)
          if (previous.productId !== savedProduct.id) drafts.clear(previous)
          setRecoverableDraft(activeDraft.current)
        } catch {
          throw new Error('Producto guardado; no se pudo actualizar su borrador local. Conserva este formulario abierto.')
        }
      }

      const galleryChanged = photosChanged(options)
      const single = options.photos.length === 1 && !options.initial.images.length && preparedImage && imageFile && !variants && !uploads.current.size
      if (single) {
        phase = 'image'
        images.begin(savedProduct, store.slug, preparedImage, editingProduct?.image_path ?? null)
        const result = await images.run(savedProduct.id, preparedImage)
        if (result.product) { setEditingProduct(result.product); replaceProduct(result.product) }
        if (result.status !== 'linked' || !result.product) throw new Error(result.message)
        savedProduct = result.product
        if (editingProduct?.image_path) try {
          const cleanup = await cleanupCatalogImages(store.id, 'product', String(savedProduct.id))
          reportCatalogCleanup(cleanup)
        } catch { console.warn('Catalog image cleanup could not be confirmed.') }
      } else if (galleryChanged || variants) {
        phase = 'options'
        savedProduct = await saveOptions(store, savedProduct, options, uploads.current)
        if (galleryChanged && (options.initial.cover || options.initial.images.length)) {
          try { reportCatalogCleanup(await cleanupCatalogImages(store.id, 'product', String(savedProduct.id))) }
          catch { console.warn('Catalog image cleanup could not be confirmed.') }
        }
      }

      replaceProduct({ ...savedProduct, product_variants: variants ?? options.initial.variants ?? undefined })
      if (!wasEditing) { setFilter('Todos'); setSearch('') }

      setNotice({
        type: 'success',
        message: wasEditing
          ? 'Producto actualizado correctamente.'
          : 'Producto creado correctamente.',
      })
      try { clearDraft() } catch { setNotice({ type: 'success', message: 'Producto guardado. No se pudo limpiar el borrador local; no vuelvas a enviarlo.' }) }
      setIsFormOpen(false)
      confirmedSave.current = null
      setEditingProduct(null)
      setForm(emptyForm)
      setOptions(blankOptions())
      uploads.current.clear()
      setImageOperation(null)
    } catch (caughtError) {
      setNotice({ type: 'error', message: phase === 'options'
        ? `Los datos básicos se guardaron. Falta confirmar los detalles. ${getErrorMessage(caughtError)}`
        : phase === 'image'
        ? `Producto guardado; falta completar la imagen. ${getErrorMessage(caughtError)}`
        : phase === 'product'
          ? `No se pudieron guardar los datos del producto. ${getErrorMessage(caughtError)}`
          : getErrorMessage(caughtError) })
    } finally {
      saveInFlight.current = false
      setSaving(false)
    }
  }

  async function handleAvailabilityChange(product: Product) {
    if (saveInFlight.current) return
    await runProductAction(product.id, async () => {
      const updatedProduct = await setProductAvailability(
        store.id,
        product.id,
        !product.available,
      )
      replaceProduct(updatedProduct)
      setNotice({
        type: 'success',
        message: updatedProduct.available
          ? 'Producto marcado como disponible.'
          : 'Producto marcado como agotado.',
      })
    })
  }

  async function handleDelete(product: Product) {
    if (saveInFlight.current || isFormOpen || actionProductId !== null) return
    if (!window.confirm(`¿Eliminar el producto "${product.name}"? Esta acción no se puede deshacer.`)) return
    saveInFlight.current = true
    setSaving(true)
    setActionProductId(product.id)
    try {
      const pending = images.load(product.id)
      if (pending && pending.phase !== 'linked') throw new Error('Hay una imagen pendiente. Resuelve o descarta ese cambio antes de eliminar.')
      const result = await deleteCatalogEntity(store.id, 'product', String(product.id))
      if (result.deleted !== true) throw new Error('No se pudo confirmar la eliminación. Actualiza la lista antes de volver a intentarlo.')
      setProducts(current => current.filter(row => row.id !== product.id))
      reportCatalogCleanup(result)
      setNotice({ type: 'success', message: 'Producto eliminado correctamente.' })
    } catch (caught) { setNotice({ type: 'error', message: getErrorMessage(caught) }) }
    finally { saveInFlight.current = false; setSaving(false); setActionProductId(null) }
  }

  async function runProductAction(
    productId: Product['id'],
    action: () => Promise<void>,
  ) {
    if (saveInFlight.current) return
    saveInFlight.current = true
    try {
      setActionProductId(productId)
      setNotice(null)
      await action()
    } catch (caughtError) {
      setNotice({ type: 'error', message: getErrorMessage(caughtError) })
    } finally {
      saveInFlight.current = false
      setActionProductId(null)
    }
  }

  function replaceProduct(updatedProduct: CatalogProduct) {
    setProducts((currentProducts) =>
      currentProducts.some((product) => product.id === updatedProduct.id)
        ? currentProducts.map((product) =>
            product.id === updatedProduct.id ? { ...product, ...updatedProduct } : product,
          )
        : [updatedProduct, ...currentProducts],
    )
  }

  return (
    <section id="productos" className="mx-auto max-w-7xl">
      {(!isFormOpen || quick) && <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold">Productos</h2>
          <p className="text-sm text-slate-500">{products.length} productos · {availableCount} disponibles · {offerCount} en oferta</p>
        </div>
        <button className="pw-btn pw-primary max-sm:w-full" disabled={saving || loading || actionProductId !== null}
          onClick={() => void openCreateForm()} type="button"><Plus size={17}/>Nuevo producto</button>
      </div>}

      {preparingImage && <button type="button" className="mb-3 underline" onClick={() => {
        imagePreparation.current?.abort(); imagePreparation.current = null; diagnostic.current?.stage('canceled')
        saveInFlight.current = false; setSaving(false); setPreparingImage(false)
      }}>Cancelar preparacion de imagen</button>}
      {draftWarning && <p role="alert" className="mb-4 rounded border border-amber-400 bg-amber-50 p-3">{draftWarning}</p>}
      {!isFormOpen && notice && <NoticeBanner notice={notice} />}

      {!isFormOpen && recoverableDraft && <div className="mb-4 flex flex-wrap items-center gap-3" role="status">
        <span className="text-sm">Hay un borrador de producto sin guardar.</span>
        <button type="button" className="text-sm underline" disabled={loading || saving} onClick={() => {
          if (recoverableDraft.productId === null) void openCreateForm()
          else {
            const product = products.find(row => row.id === recoverableDraft.productId)
            if (product) openEditForm(product)
            else setNotice({ type: 'error', message: 'El producto del borrador no esta disponible. No se creara otro producto.' })
          }
        }}>Recuperar borrador</button>
        <button type="button" className="text-sm underline" onClick={() => {
          try { drafts.clear(recoverableDraft); setRecoverableDraft(drafts.latest()) }
          catch { setNotice({ type: 'error', message: 'No se pudo descartar el borrador.' }) }
        }}>Descartar borrador</button>
      </div>}

      {isFormOpen ? (
        <ProductForm
          quick={quick}
          expand={() => setQuick(false)}
          notice={notice}
          storeId={store.id}
          form={form}
          preparingImage={preparingImage}
          isEditing={Boolean(editingProduct)}
          saving={saving}
          setForm={changeForm}
          categories={categories}
          editingProduct={editingProduct}
          options={options}
          changeOptions={changeOptions}
          imageFile={imageFile ?? null}
          imageReselectionRequired={activeDraft.current?.imagePending === true}
          imageOperation={imageOperation}
          onImageChange={(files, append) => void handleImageChange(files, append)}
          onRetryImage={() => void retryImage()}
          onDiscardImage={discardImage}
          onCancel={closeForm}
          onSubmit={handleSubmit}
        />
      ) : null}

      {(!isFormOpen || quick) && <div className="pw-catalog">
        <div className="flex flex-wrap items-center gap-3 p-3">
          <label className="flex min-w-0 flex-auto items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
            <Search size={17}/><input type="search" aria-label="Buscar producto" placeholder="Buscar producto" className="min-w-0 grow"
              value={search} onChange={e => setSearch(e.target.value)}/>
          </label>
          <IconButton label="Actualizar" disabled={loading || saving || actionProductId !== null} onClick={() => void loadProducts()}><RefreshCw size={16}/></IconButton>
          <div className="flex max-w-full gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1 text-xs max-sm:w-full">
            {['Todos','Disponibles','Agotados','En oferta'].map(item =>
              <button className="grow rounded-md px-2 py-2 aria-pressed:bg-white aria-pressed:text-indigo-700 aria-pressed:shadow-sm"
                type="button" key={item} aria-pressed={filter===item} onClick={() => setFilter(item)}>{item}</button>)}
          </div>
        </div>
        {loading ? (
          <StatePanel
            icon={<Loader2 className="animate-spin" aria-hidden="true" />}
            title="Cargando productos"
            text="Estamos consultando Supabase."
          />
        ) : error ? (
          <StatePanel
            icon={<AlertCircle aria-hidden="true" />}
            title="No se pudo cargar la lista"
            text={error}
          />
        ) : products.length === 0 ? (
          <StatePanel
            icon={<Package aria-hidden="true" />}
            title="Aun no hay productos"
            text="Crea el primer producto para esta tienda desde el boton Nuevo producto."
          />
        ) : filtered.length === 0 ? (
          <div className="p-6 text-center text-sm">Sin coincidencias. <button type="button" className="underline" onClick={() => { setSearch(''); setFilter('Todos') }}>Mostrar todos</button></div>
        ) : (
          <ProductTable
            actionProductId={actionProductId}
            categories={categories}
            products={filtered}
            variantsEnabled={variantsEnabled}
            onQuick={product => void openEditForm(product, false, true)}
            onAvailabilityChange={handleAvailabilityChange}
            onEdit={(product) => openEditForm(product)}
            onDelete={handleDelete}
            deletionDisabled={saving || isFormOpen || actionProductId !== null}
          />
        )}
      </div>}
    </section>
  )
}

function ProductForm({
  quick, expand, notice, storeId,
  form,
  preparingImage,
  isEditing,
  saving,
  setForm,
  categories,
  editingProduct,
  options, changeOptions,
  imageFile,
  imageReselectionRequired,
  imageOperation,
  onRetryImage,
  onDiscardImage,
  onImageChange,
  onCancel,
  onSubmit,
}: {
  quick: boolean
  expand: () => void
  notice: Notice | null
  storeId: number
  form: FormState
  preparingImage: boolean
  isEditing: boolean
  saving: boolean
  setForm: Dispatch<SetStateAction<FormState>>
  categories: Category[]
  editingProduct: Product | null
  options: OptionsDraft
  changeOptions: (next: OptionsDraft) => void
  imageFile: File | null
  imageReselectionRequired: boolean
  imageOperation: ProductImageOperation | null
  onRetryImage: () => void
  onDiscardImage: () => void
  onImageChange: (files: File[], append?: boolean) => void
  onCancel: () => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}) {
  const imageInput = useRef<HTMLInputElement>(null)
  const formElement = useRef<HTMLFormElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [selected, setSelected] = useState(0)
  const [step, setStep] = useState(0)
  const [compact, setCompact] = useState(false)
  const warningRef = useRef<HTMLDivElement>(null)
  const [warning, setWarning] = useState('')
  const variantsEnabled = options.initial.variants !== null
  const steps = variantsEnabled ? ['Datos', 'Opciones', 'Fotos', 'Revisión'] : ['Datos', 'Fotos', 'Revisión']
  const guided = !isEditing && !compact
  const current = steps[step]
  const reviewing = guided && current === 'Revisión'
  const next = guided && !reviewing
  const photo = options.photos[reviewing ? 0 : selected] ?? options.photos[0]

  useEffect(() => {
    if (!quick) return
    const panel = dialog.current!
    const overflow = document.body.style.overflow
    panel.showModal()
    document.body.style.overflow = 'hidden'
    return () => { panel.close(); document.body.style.overflow = overflow }
  }, [quick])

  useEffect(() => {
    if (quick) return
    try { formElement.current?.scrollIntoView?.({ block: 'start' }) } catch { /* Optional on older browsers. */ }
  }, [step, quick, compact, isEditing])

  useEffect(() => {
    if (warning || notice?.type === 'error') {
      try { warningRef.current?.scrollIntoView?.({ block: 'nearest' }) } catch { /* Keep the message visible in the form. */ }
    }
  }, [warning, notice])

  function navigate(target: number) {
    if (saving) return
    if (target > step) {
      const result = parseProductForm(form, categories, storeId)
      if ('error' in result) return setWarning(result.error)
      if (variantsEnabled && target > steps.indexOf('Opciones') && options.enabled && !options.variants.length) {
        return setWarning('Agrega una talla o un color, o desmarca la opción.')
      }
      if (target === steps.length - 1 && imageReselectionRequired && !imageFile) {
        return setWarning('Selecciona nuevamente la imagen pendiente o quita la selección.')
      }
    }
    setWarning('')
    setStep(target)
  }

  const availability = (
    <Toggle
      checked={form.available}
      label={form.available ? 'Disponible' : 'Agotado'}
      onChange={(available) =>
        setForm((current) => ({ ...current, available }))
      }
    />
  )
  const pricing = <div className="pw-pricing">
    <Field label="Precio" htmlFor="product-price">
      <input
        className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm outline-none transition focus:border-slate-900 focus:ring-2 focus:ring-slate-200"
        id="product-price"
        min="0"
        onChange={(event) =>
          setForm((current) => ({ ...current, price: event.target.value }))
        }
        placeholder="120.00"
        step="0.01"
        type="number"
        value={form.price}
      />
    </Field>

    <DiscountFields form={form} setForm={setForm}/>
  </div>
  const basic = <section className="pw-card">
    <div className="pw-bar"><h4>Datos del producto</h4>{availability}</div>
    <Field label="Nombre" htmlFor="product-name">
      <input
        className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm outline-none transition focus:border-slate-900 focus:ring-2 focus:ring-slate-200"
        id="product-name"
        maxLength={120}
        onChange={(event) =>
          setForm((current) => ({ ...current, name: event.target.value }))
        }
        placeholder="Nombre del producto"
        value={form.name}
      />
    </Field>

    <Field label="Categoría" htmlFor="product-category">
      <select
        className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm outline-none transition focus:border-slate-900 focus:ring-2 focus:ring-slate-200"
        id="product-category"
        onChange={(event) =>
          setForm((current) => ({
            ...current,
            category_id: event.target.value,
          }))
        }
        value={form.category_id}
      >
        <option value="">Sin categoría</option>
        {getSelectableCategories(categories, editingProduct).map(
          (category) => (
            <option key={category.id} value={category.id}>
              {category.name}
              {category.active ? '' : ' (inactiva)'}
            </option>
          ),
        )}
      </select>
    </Field>
    {pricing}
  </section>
  const descriptions = <section className="pw-card">
    <DescriptionField field="description" value={form.description} setForm={setForm}/>
    <details>
      <summary className="cursor-pointer text-sm font-semibold">Descripción detallada y calificación</summary>
      <div className="mt-3 grid gap-3">
        <DescriptionField field="long_description" value={form.long_description} setForm={setForm}/>
        <Field label="Calificación visual" htmlFor="product-rating">
          <div className="rounded-md border border-slate-300 px-3 py-2">
            <div className="flex items-center gap-2">
              <Star
                aria-hidden="true"
                className="fill-amber-400 text-amber-400"
                size={17}
              />
              <input
                className="w-full text-sm outline-none"
                id="product-rating"
                max="5"
                min="0"
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    visual_rating: event.target.value,
                  }))
                }
                step="0.1"
                type="number"
                value={form.visual_rating}
              />
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Valor administrado por el negocio, de 0 a 5.
            </p>
          </div>
        </Field>
      </div>
    </details>
  </section>
  const gallery = <section className="pw-card">
    <Gallery selected={selected} select={setSelected} draft={options} change={changeOptions} add={files => onImageChange(files, true)}
      busy={saving || (!!imageOperation && imageOperation.phase !== 'linked')} />
    <div className="mt-2">
      {options.photos.length <= 1 && <>
      <label
        className="inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
        htmlFor="product-image"
      >
        <ImagePlus aria-hidden="true" size={16} />
        {options.photos.length ? 'Reemplazar esta foto' : 'Seleccionar imágenes'}
      </label>
      <input
        accept="image/png,image/jpeg,image/webp"
        aria-label="Imagen de producto"
        className="sr-only"
        id="product-image"
        ref={imageInput}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          if (files.length) onImageChange(files, files.length > 1 && options.photos.length > 0)
        }}
        type="file" multiple
      />
      </>}
      <p className="mt-2 break-all text-xs text-slate-500">
        {imageFile && options.photos.length === 1
          ? imageFile.name
          : 'PNG, JPG o WebP. Máximo 60 MB por foto. Se optimizan automáticamente.'}
      </p>
      {preparingImage && <p role="status" className="mt-2 text-sm text-slate-600">Preparando imagen...</p>}
      {imageFile || imageReselectionRequired ? (
        <button
          className="mt-2 text-xs font-medium text-slate-700 underline"
          onClick={() => {
            if (imageInput.current) imageInput.current.value = ''
            onImageChange([])
          }}
          type="button"
        >
          {imageFile && (options.photos.length > 1 || options.initial.images.length) ? 'Deshacer cambios en las fotos' : 'Quitar seleccion'}
        </button>
      ) : null}
      {imageOperation && imageOperation.phase !== 'linked' ? (
        <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-200 pt-3" role="status">
          <p className="text-sm text-slate-600">Imagen pendiente: {imagePhaseLabels[imageOperation.phase]}</p>
          <div className="flex shrink-0 gap-2">
            <button disabled={saving} aria-label="Reintentar imagen" title="Reintentar imagen" className="rounded-md border border-slate-300 p-2" type="button" onClick={onRetryImage}>
              <RefreshCw aria-hidden="true" size={16} />
            </button>
            <button disabled={saving} aria-label="Descartar cambio de imagen" title="Descartar cambio sin borrar archivos" className="rounded-md border border-slate-300 p-2" type="button" onClick={onDiscardImage}>
              <X aria-hidden="true" size={16} />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  </section>
  const variants = variantsEnabled && <section className="pw-card">
    <VariantFields draft={options} change={changeOptions}/>
  </section>
  const preview = <section className="pw-card pw-preview">
    <div className="pw-bar text-xs font-semibold uppercase tracking-wider text-slate-500">Vista de tienda <Eye size={16}/></div>
    <div className="pw-photo">{photo ? <Preview photo={photo}/> : <ImagePlus size={32}/>}</div>
    <div>
      <small>{categories.find(c => c.id === form.category_id)?.name}</small>
      <h4>{form.name.trim() || 'Tu producto'}</h4>
      <PricePreview form={form}/>
    </div>
    {form.description && <p className="line-clamp-3 text-sm text-slate-600">{form.description}</p>}
    {reviewing && form.long_description && <details className="text-sm">
      <summary className="cursor-pointer font-semibold">Descripción detallada</summary>
      <p className="whitespace-pre-wrap">{form.long_description}</p>
    </details>}
    {options.enabled && <div className="text-sm">
      <p>{options.sizes.join(' · ')}</p>
      <p>{options.colors.map(c => c.name).join(' · ')}</p>
      <p>{options.variants.filter(v => v.available).length} de {options.variants.length} disponibles</p>
    </div>}
    <small>{form.available && (!options.enabled || options.variants.some(v => v.available)) ? 'Disponible' : 'Agotado'} · {options.photos.length} {options.photos.length === 1 ? 'foto' : 'fotos'}</small>
    {reviewing && options.photos.length > 1 && <div className="grid grid-cols-5 gap-2">
      {options.photos.map((item,i) => <div key={i}><Preview photo={item}/><small>{i ? item.color : 'Portada'}</small></div>)}
    </div>}
  </section>
  const actions = <div className="pw-actions">
    {guided && step > 0 ? <button className="pw-btn" type="button" disabled={saving} onClick={() => navigate(step-1)}>Atrás</button>
      : <button className="pw-btn" type="button" onClick={onCancel}>Cancelar</button>}
    <button className="pw-btn pw-primary" disabled={saving} type="submit">
      {saving ? <Loader2 className="animate-spin" size={16}/> : !next && <Save size={16}/>}
      {next ? 'Continuar' : reviewing ? 'Crear producto' : 'Guardar'}
    </button>
  </div>
  const messages = (notice || warning) && <div ref={warningRef} aria-live="polite">
    {notice && <NoticeBanner notice={notice}/>}
    {warning && <p role="alert" className="my-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{warning}</p>}
  </div>
  const close = <IconButton label="Cerrar formulario" onClick={onCancel}><X size={17}/></IconButton>
  if (quick && editingProduct) return (
    <dialog ref={dialog} aria-labelledby="quick-title" className="pw-dialog"
      onCancel={e => { e.preventDefault(); if (!saving) onCancel() }}>
      <form onSubmit={onSubmit}>
        <fieldset disabled={saving}>
          <div className="pw-bar"><h3 id="quick-title">Ajuste rápido</h3>{close}</div>
          {messages}
          <div className="pw-bar">
            <div className="flex min-w-0 items-center gap-2"><ProductImage product={editingProduct}/><strong>{form.name}</strong></div>
            {availability}
          </div>
          {pricing}
          {options.enabled && <section className="min-w-0 rounded-xl bg-slate-50 p-3">
            <h4>Disponibilidad · {options.variants.filter(v => v.available).length}/{options.variants.length}</h4>
            <AvailabilityMatrix draft={options} change={changeOptions}/>
            {!form.available && <small>El producto completo está agotado. Se conservará la disponibilidad de cada combinación.</small>}
          </section>}
          <button type="button" className="text-sm font-medium text-indigo-700" onClick={expand}>Abrir editor completo →</button>
          {actions}
        </fieldset>
      </form>
    </dialog>
  )
  return <form ref={formElement} className={guided ? 'pw-form pw-guided' : 'pw-form'}
    onSubmit={event => {
      if (!next) return onSubmit(event)
      event.preventDefault()
      navigate(step+1)
    }}>
    <fieldset disabled={saving && !preparingImage} onChange={() => setWarning('')}>
      <div className="pw-bar pw-heading">
        <div className="flex items-center gap-3">{close}<h3>{isEditing ? 'Editar producto' : 'Nuevo producto'}</h3></div>
        {guided ? <button type="button" className="pw-btn" onClick={() => { setWarning(''); setCompact(true) }}>Ver todo</button> : actions}
      </div>
      {messages}
      {guided ? <>
        <div className="pw-steps">
          {steps.map((name,i) => <button key={name} type="button" aria-current={step===i?'step':undefined}
            disabled={saving} onClick={() => navigate(i)}>{i+1}. {name}</button>)}
        </div>
        {current==='Datos' && <>{basic}{descriptions}</>}
        {current==='Opciones' && variants}
        {current==='Fotos' && gallery}
        {reviewing && preview}
        {actions}
      </> : <div className="pw-layout" data-variants={variantsEnabled}>
        <div className="pw-stack">{basic}{gallery}{variantsEnabled && descriptions}</div>
        <div className="pw-stack">{preview}{variantsEnabled ? variants : descriptions}</div>
      </div>}
    </fieldset>
  </form>
}

function DescriptionField({ field, value, setForm }: {
  field: keyof typeof descriptionLimits
  value: string
  setForm: Dispatch<SetStateAction<FormState>>
}) {
  const detailed = field === 'long_description'
  const id = detailed ? 'product-long-description' : 'product-description'
  const limit = descriptionLimits[field]
  // Count Unicode code points like PostgreSQL, including emoji as a single character.
  const count = [...value].length
  const exceeded = count > limit
  const maximum = detailed ? '10 000' : '500'

  return (
    <div className="min-w-0">
      <Field label={detailed ? 'Descripción detallada' : 'Descripción corta'} htmlFor={id}>
        <textarea
          id={id}
          className={`block w-full resize-y rounded-md border px-3 py-2 text-sm outline-none transition focus:ring-2 ${detailed ? 'min-h-28 max-h-96 max-sm:h-36' : 'min-h-16 max-h-52'} ${exceeded ? 'border-red-500 focus:ring-red-100' : 'border-slate-300 focus:border-slate-900 focus:ring-slate-200'}`}
          rows={detailed ? 8 : 3}
          aria-invalid={exceeded}
          aria-describedby={`${id}-help ${id}-count${exceeded ? ` ${id}-error` : ''}`}
          placeholder={detailed
            ? 'Describe las características, beneficios, materiales, instrucciones de uso y demás detalles del producto.'
            : 'Resume las características principales de tu producto.'}
          value={value}
          onChange={event => {
            const text = event.target.value
            setForm(current => ({ ...current, [field]: text }))
          }}
        />
      </Field>
      <div className="mt-1.5 flex items-start justify-between gap-3 text-xs text-slate-500">
        <p id={`${id}-help`}>{detailed
          ? 'Se mostrará en la pantalla de detalle del producto, con la opción de Ver más y Ver menos.'
          : 'Se mostrará en las tarjetas del catálogo y en los resultados de búsqueda.'}</p>
        <span id={`${id}-count`} className={`shrink-0 tabular-nums ${exceeded ? 'text-red-700' : ''}`}>{count} / {maximum}</span>
      </div>
      {exceeded && <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-red-700">
        Reduce el texto a un máximo de {maximum} caracteres.
      </p>}
    </div>
  )
}

function DiscountFields({
  form,
  setForm,
}: {
  form: FormState
  setForm: Dispatch<SetStateAction<FormState>>
}) {
  return <>
    <Field label="Precio promocional" htmlFor="product-discount-price">
      <input id="product-discount-price" placeholder="Sin oferta" className="w-full rounded-md border border-slate-300 px-3 py-2"
        type="number" min="0" step="0.01" value={form.discount_price}
        onChange={event => {
          const value = event.target.value
          setForm(current => ({ ...current, discount_price: value, discount_active: !!value }))
        }}/>
    </Field>
    <div className="pw-bar col-span-full rounded-lg bg-slate-50 p-2">
      <Toggle label={form.discount_active ? 'Oferta activa' : 'Sin oferta'} checked={form.discount_active}
        onChange={discount_active => setForm(current => ({ ...current, discount_active }))}/>
      <PricePreview form={form}/>
    </div>
  </>
}

function PricePreview({ form }: { form: FormState }) {
  const price = Number(form.price)
  const promo = Number(form.discount_price)
  if (!form.price || !Number.isFinite(price) || price < 0) return <small>Ingresa el precio</small>
  if (form.discount_active && !(promo > 0 && promo < price)) return <small>Revisa el precio promocional</small>
  return <div className="flex flex-wrap items-center gap-2">
    {form.discount_active && <s className="text-xs text-slate-500">{currencyFormatter.format(price)}</s>}
    <strong>{currencyFormatter.format(form.discount_active ? promo : price)}</strong>
    {form.discount_active && <StatusPill tone="rose" text={`-${getDiscountPercent(price,promo)}%`}/>}
  </div>
}

function ProductTable({
  variantsEnabled, onQuick,
  actionProductId,
  categories,
  products,
  onAvailabilityChange,
  onEdit,
  onDelete,
  deletionDisabled,
}: {
  actionProductId: Product['id'] | null
  categories: Category[]
  products: CatalogProduct[]
  variantsEnabled: boolean
  onQuick: (product: Product) => void
  onAvailabilityChange: (product: Product) => void
  onEdit: (product: Product) => void
  onDelete: (product: Product) => void
  deletionDisabled: boolean
}) {
  const categoryById = new Map(
    categories.map((category) => [category.id, category]),
  )

  return (
    <div>
      <div className="pw-row pw-columns">
        <span>Producto</span><span>Precio</span><span>{variantsEnabled ? 'Variantes' : 'Calificación'}</span>
        <span>Estado</span><span className="text-right">Acciones</span>
      </div>
      {products.map(product => {
        const rows = Array.isArray(product.product_variants) ? product.product_variants : undefined
        return <article className="pw-row" key={product.id}>
          <div className="flex min-w-0 items-center gap-3">
            <ProductImage product={product}/>
            <div className="min-w-0">
              <h4 className="font-semibold [overflow-wrap:anywhere]">{product.name}</h4>
              <CategoryLabel category={categoryById.get(product.category_id ?? '')}/>
            </div>
          </div>
          <div><ProductPrice product={product}/></div>
          <div className="flex flex-wrap items-center gap-1 text-xs text-slate-600">
            {variantsEnabled && rows ? rows.length ? <>
              {[...new Set(rows.map(row => row.color_hex))].filter(hex => hex && /^#[0-9a-f]{6}$/i.test(hex)).slice(0,4)
                .map(hex => <span key={hex} className="size-3.5 rounded-full border border-slate-200" style={{ backgroundColor: hex ?? undefined }}/>)}
              {rows.filter(row => row.available).length}/{rows.length} disp.
            </> : 'Sin variantes' : <RatingStars value={product.visual_rating}/>}
          </div>
          <div className="flex flex-col items-start gap-1">
            <StatusPill tone={product.available ? 'green' : 'amber'} text={product.available ? 'Disponible' : 'Agotado'}/>
            {product.active === false && <span className="text-xs text-slate-600">Sin publicar</span>}
          </div>
          <div className="pw-tools">
            <button type="button" className="pw-btn" disabled={deletionDisabled} onClick={() => onQuick(product)}>
              <SlidersHorizontal size={15}/>Ajuste rápido
            </button>
            <button type="button" aria-label="Editar producto" className="pw-btn" disabled={deletionDisabled} onClick={() => onEdit(product)}>
              <Pencil size={15}/>Editar
            </button>
            <IconButton label={product.available ? 'Marcar como agotado' : 'Marcar como disponible'}
              disabled={deletionDisabled} loading={actionProductId === product.id} onClick={() => onAvailabilityChange(product)}>
              <CheckCircle2 size={16}/>
            </IconButton>
            <IconButton label="Eliminar producto" disabled={deletionDisabled} onClick={() => onDelete(product)}><Trash2 size={16}/></IconButton>
          </div>
        </article>
      })}
    </div>
  )
}

function ProductPrice({ product }: { product: Product }) {
  if (!hasActiveDiscount(product)) {
    return (
      <span className="font-medium text-slate-800">
        {currencyFormatter.format(product.price)}
      </span>
    )
  }

  return (
    <div>
      <div className="flex items-center gap-2">
        <span className="font-semibold text-slate-950">
          {currencyFormatter.format(product.discount_price ?? product.price)}
        </span>
        <StatusPill
          tone="rose"
          text={`-${getDiscountPercent(product.price, product.discount_price ?? product.price)}%`}
        />
      </div>
      <p className="mt-1 text-xs text-slate-400 line-through">
        {currencyFormatter.format(product.price)}
      </p>
    </div>
  )
}

function RatingStars({ value }: { value: Product['visual_rating'] }) {
  const rating = clampRating(value ?? 0)

  return (
    <div className="flex items-center gap-1" aria-label={`${rating} de 5`}>
      {Array.from({ length: 5 }, (_, index) => {
        const filled = rating >= index + 0.5
        return (
          <Star
            aria-hidden="true"
            className={filled ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}
            key={index}
            size={15}
          />
        )
      })}
      <span className="ml-1 text-xs font-medium text-slate-500">
        {rating.toFixed(1)}
      </span>
    </div>
  )
}

function CategoryLabel({ category }: { category: Category | undefined }) {
  if (!category) {
    return <span className="text-sm text-slate-500">Sin categoría</span>
  }

  return (
    <span className="inline-flex min-h-7 items-center rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 ring-1 ring-slate-200">
      {category.name}
      {category.active ? '' : ' (inactiva)'}
    </span>
  )
}

function ProductImage({ product }: { product: Product }) {
  if (!product.image_path) {
    return (
      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-400">
        <Package aria-hidden="true" size={18} />
      </div>
    )
  }

  return (
    <img
      alt=""
      className="h-12 w-12 shrink-0 rounded-md object-cover"
      src={getProductImageUrl(product.image_path)}
    />
  )
}

function Field({
  children,
  htmlFor,
  label,
}: {
  children: ReactNode
  htmlFor: string
  label: string
}) {
  return (
    <label className="block" htmlFor={htmlFor}>
      <span className="mb-1.5 block text-sm font-medium text-slate-700">
        {label}
      </span>
      {children}
    </label>
  )
}

function NoticeBanner({ notice }: { notice: Notice }) {
  const isSuccess = notice.type === 'success'

  return (
    <div
      className={`mb-5 flex items-start gap-3 rounded-md border px-4 py-3 text-sm ${
        isSuccess
          ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
          : 'border-red-200 bg-red-50 text-red-900'
      }`}
    >
      {isSuccess ? (
        <CheckCircle2 aria-hidden="true" size={18} />
      ) : (
        <AlertCircle aria-hidden="true" size={18} />
      )}
      <p role={isSuccess ? 'status' : 'alert'}>{notice.message}</p>
    </div>
  )
}

function StatePanel({
  icon,
  text,
  title,
}: {
  icon: ReactNode
  text: string
  title: string
}) {
  return (
    <div className="flex min-h-64 flex-col items-center justify-center px-4 py-12 text-center">
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-md bg-slate-100 text-slate-500">
        {icon}
      </div>
      <h3 className="text-base font-semibold text-slate-950">{title}</h3>
      <p className="mt-1 max-w-lg text-sm text-slate-500">{text}</p>
    </div>
  )
}

function StatusPill({
  text,
  tone,
}: {
  text: string
  tone: 'amber' | 'blue' | 'green' | 'rose' | 'slate'
}) {
  const toneClass = {
    amber: 'bg-amber-50 text-amber-800 ring-amber-200',
    blue: 'bg-blue-50 text-blue-800 ring-blue-200',
    green: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
    rose: 'bg-rose-50 text-rose-700 ring-rose-200',
    slate: 'bg-slate-100 text-slate-700 ring-slate-200',
  }[tone]

  return (
    <span
      className={`inline-flex min-h-7 items-center rounded-md px-2.5 py-1 text-xs font-semibold ring-1 ${toneClass}`}
    >
      {text}
    </span>
  )
}

function IconButton({
  children,
  label,
  loading = false,
  disabled = false,
  onClick,
}: {
  children: ReactNode
  label: string
  loading?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      aria-label={label}
      className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-slate-300 text-slate-700 transition hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60"
      disabled={loading || disabled}
      onClick={onClick}
      title={label}
      type="button"
    >
      {loading ? (
        <Loader2 className="animate-spin" aria-hidden="true" size={16} />
      ) : (
        children
      )}
    </button>
  )
}

function hasActiveDiscount(product: Product) {
  return Boolean(
    product.discount_active &&
      product.discount_price !== null &&
      product.discount_price > 0 &&
      product.discount_price < product.price,
  )
}

function getDiscountPercent(originalPrice: number, discountPrice: number) {
  if (originalPrice <= 0 || discountPrice >= originalPrice) {
    return 0
  }

  return Math.round(((originalPrice - discountPrice) / originalPrice) * 100)
}

function clampRating(value: number) {
  return Math.min(5, Math.max(0, value))
}

function getSelectableCategories(
  categories: Category[],
  editingProduct: Product | null,
) {
  const inactiveSelectedCategory = categories.find(
    (category) => category.id === editingProduct?.category_id,
  )

  const activeCategories = categories.filter((category) => category.active)

  if (inactiveSelectedCategory && !inactiveSelectedCategory.active) {
    return [...activeCategories, inactiveSelectedCategory]
  }

  return activeCategories
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error) {
    return error.message
  }

  return 'Ocurrio un error inesperado.'
}
