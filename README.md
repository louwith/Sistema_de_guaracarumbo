# Operaciones Guaracarumbo Corporación Alianza

Aplicación web para gestionar las operaciones del almacén: recepción, despacho, inventario y trazabilidad.

## Cómo ejecutar la aplicación

> **Importante:** Ahora la información se guarda en el servidor (`data_store.json`), lo que permite ver los mismos datos desde cualquier dispositivo conectado a la red donde se ejecute la aplicación.

### Paso 1: Instalar dependencias

```bash
pip install -r requirements.txt
```

### Paso 2: Iniciar el servidor (API + frontend)

```bash
python server.py
```

El servidor queda disponible en `http://localhost:8000`.  
Si abres el puerto o compartes la IP local (por ejemplo `http://192.168.0.10:8000`), otros equipos podrán usar el sistema con la misma información.

La dirección principal (`/`) sirve la interfaz WMS de `preview_actualizacion.html` en modo productivo; sus cambios se sincronizan con `data_store.json` (o con MySQL si está configurado). La ruta `/index.html` carga la interfaz alternativa `app.js`; abrirla directamente no la conecta al servidor. No use `/preview_actualizacion.html` como una copia de pruebas: el servidor la sirve en producción cuando se abre la dirección principal.

Las recepciones y despachos de productos generan movimientos vinculados de sus retornables configurados por proveedor y lote. Un despacho se detiene si el lote no tiene existencias suficientes del retornable asociado; primero debe verificarse o registrarse el inventario de ese lote.

### Modo lectura (sin servidor) – no recomendado

Puedes abrir `index.html` directamente, pero los datos vivirán solo en el navegador que lo abra. Para compartir información entre equipos debes usar `server.py`.

## Características

- ✅ Recepción completa o parcial por paleta o caja
- ✅ Despacho de paletas
- ✅ Control de inventario en tiempo real
- ✅ Historial de movimientos
- ✅ Búsqueda y filtros
- ✅ Historial de recepciones y despachos paginado (50 documentos por página)
- ✅ Existencias filtrables y resumidas por proveedor
- ✅ Mapa matricial por ala, zona, casillero y niveles apilables
- ✅ Habladores tamaño carta con reimpresión por cambios
- ✅ Exportación a CSV
- ✅ Almacenamiento centralizado en `data_store.json`

## Carga inicial de inventario

1. Registra primero los proveedores con el código de su marco metálico, su paleta de madera o ambos. Después registra cada producto con su proveedor y marca si utiliza uno o ambos retornables; los códigos se obtienen del proveedor y no se capturan en el producto. El mismo código/nombre de producto puede existir para proveedores distintos.
2. En **Inventario**, descarga la plantilla CSV y completa una fila por producto y lote.
3. Incluye **Código**, **Producto**, **Proveedor**, **Lote Proveedor**, **Lote Producción**, **Unidades** y **Total Piezas**. Código y proveedor permiten identificar la variante correcta; los lotes sirven para despachar con trazabilidad.
4. Revisa el archivo antes de importarlo. La importación agrega las existencias al inventario actual y solicita confirmación; no reemplaza ni limpia lo ya cargado. Para un inventario inicial limpio, usa primero la acción de administración para limpiar el inventario.
5. Si un material de soporte configurado ya está incluido como una fila propia en el archivo, carga su código/nombre para que el sistema no lo duplique. Si se omite, el sistema genera la existencia de paletas y marcos configurados a partir del producto principal.
6. Si un renglón trae menos piezas que la capacidad de sus unidades, se conserva el total exacto y se calcula la cantidad de paletas/cajas ocupadas.

En el catálogo, configura las piezas por paleta o caja y, si corresponde, las piezas por caja para productos paletizados. En **Recepción**, elige paletas o cajas y activa **Recepción parcial** para indicar las piezas reales; se permite que solo la última unidad quede incompleta. El inventario acumula piezas exactas y deriva sus unidades base del saldo total del lote. El despacho parcial por cajas sigue siendo opcional por producto.

## Conteo físico y mapa

- En **Operaciones**, inicie un conteo por producto/lote, ingrese unidades, piezas y ubicación. El sistema acepta piezas parciales hasta la capacidad de la última unidad y conserva el borrador.
- Las ubicaciones nuevas se crean al aplicar el conteo usando `Ala (1-3) > Zona (1-3) > Casillero (C01-C99) > Nivel (1 o 2)`. El Nivel 2 requiere apilamiento habilitado y una unidad apilable ocupando el Nivel 1.
- El mapa presenta cada casillero en una matriz: verde disponible, rojo ocupado y gris no apilable. **Aplicar ajustes** actualiza el stock y guarda la ubicación; revise el borrador antes de confirmar.
- En conteos posteriores, el sistema compara código, lotes y piezas con la última impresión registrada. **Imprimir cambios** emite solo las ubicaciones con diferencias; **Imprimir todos** genera la tirada completa. Cada hablador se imprime grande, uno por página tamaño carta.
- El mapa y el borrador se almacenan localmente y se sincronizan mediante `server.py` para que estén disponibles en otros equipos.
- Recepciones y despachos muestran inicialmente los 50 documentos más recientes; use la paginación para consultar anteriores, o filtre por fecha y busque por los datos del documento/proveedor.

## Depuración de datos

- Al sincronizar el inventario, el sistema elimina los lotes sin unidades ni piezas disponibles y conserva los productos del catálogo y los documentos de recepción/despacho para mantener la trazabilidad. No se borran facturas ni historiales automáticamente: para eliminarlos se requiere una acción administrativa explícita.

## Esquema relacional MySQL

`schema_almacen.sql` crea las tablas `ubicaciones` e `inventario`, incluye restricciones para la nomenclatura y el procedimiento `aplicar_conteo_paleta`. Este procedimiento valida el Nivel 2 y compara código, lotes y piezas antes de activar `requiere_reimpresion`. El sistema actual sigue guardando su estado operativo en JSON/LocalStorage; el esquema relacional queda disponible para despliegues que migren el inventario a MySQL.

## Notas

- Los datos se guardan automáticamente en el navegador (LocalStorage)
- Para limpiar todos los datos, puedes usar la consola del navegador:
  ```javascript
  localStorage.clear();
  ```
