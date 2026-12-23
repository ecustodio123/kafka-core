# Galería, tallas y colores en Core Admin

## Revisión local

Desde la raíz del panel, ejecuta `node scripts/preview-product-options.mjs` y abre [la demo](http://127.0.0.1:5198/). El servidor escucha en la interfaz local, omite los archivos de entorno y conserva las escrituras en memoria. Reiniciarlo restaura los ejemplos. Utiliza fotos de prueba.

- En **Moda**, edita *Polo clásico*. Tiene tres fotos, dos colores, tres tallas y una combinación agotada. Cambia la portada, edita un color, guarda y vuelve a abrir.
- En **Catálogo clásico** y **Sin configuración**, el formulario permite fotos y oculta las variantes.
- En [Super Admin](http://127.0.0.1:5198/?super), abre **Módulos** y cambia **Tallas y colores** en Moda. Guarda y vuelve a Admin. Desactivar y reactivar la función conserva las combinaciones. En cambio, desmarcar la casilla dentro de un producto y confirmar su eliminación borra las combinaciones de ese producto.

## Integración antes de publicar

El panel mantiene la creación mediante `create_product_idempotent` y la portada en `products.image_path`. Las fotos adicionales se ordenan por `position` desde cero y después por `id`. Un color nulo indica una foto general. Commerce debe presentar la portada primero y consultar las variantes solo si `store_features.variants_enabled` es verdadero. Los precios y descuentos corresponden al producto.

El archivo [product-options.sql](product-options.sql) está separado de las migraciones automáticas. Requiere las tablas de Commerce ya creadas, las políticas de propietario y la infraestructura existente de `catalog_media`. Revisar y probar en un entorno de integración antes de aplicarlo. El archivo de [pruebas locales](tests/product_options.local.sql) es exclusivo de una base desechable.

1. Verificar que la versión de la vista de Commerce y de la función de limpieza sigan correspondiendo a las revisadas. Si cambia la definición de la vista, la limpieza conserva los archivos por precaución.
2. Integrar el SQL antes de usar el panel nuevo contra Supabase. Agrega la función `save_product_options` con permisos del usuario, protección de referencias y cola de limpieza de fotos adicionales. Actualiza `claim_catalog_image_cleanup` para comprobar la galería antes de retirar un archivo. No cambia roles, políticas ni valores de tiendas.
3. Verificar la función existente `catalog-delete`, su origen permitido y las opciones `CATALOG_DELETE_ENABLED` y `CATALOG_MEDIA_CLEANUP_ENABLED`. La eliminación física depende de ese servicio. La aplicación nunca borra objetos de Storage directamente.
4. Probar primero con una tienda de ensayo. La RPC compara la versión cargada de la galería y las variantes con la actual. Si otra sesión las cambió, recargar antes de guardar. El valor nulo de `p_variants` conserva las variantes y el arreglo vacío indica que se quitaron de forma explícita.

Los datos básicos se confirman antes de subir fotos. Si falla un paso posterior, vuelve a guardar con el formulario abierto para reutilizar el producto y los archivos confirmados. Las fotos nuevas y la configuración pendiente se conservan en memoria durante ese reintento. Si se abandona una subida antes de vincularla, puede quedar un archivo sin referencia. Los archivos que nunca se vincularon no pasan por la cola de retirada de referencias anteriores.
