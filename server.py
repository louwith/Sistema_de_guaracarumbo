import json
import os
import threading
from copy import deepcopy
from flask import Flask, jsonify, request, send_from_directory
from flask_cors import CORS

try:
    import pymysql
except Exception:  # pragma: no cover - optional dependency
    pymysql = None

DATA_FILE = 'data_store.json'
LOCK = threading.Lock()

DEFAULT_STATE = {
    "inventario": {},
    "historial": [],
    "productos": [],
    "recepciones": [],
    "despachos": [],
    "tiposProveedor": ["LTF", "VLF"],
    "choferes": [],
    "destinos": [],
    "proveedores": [],
    "clientes": [],
    "usuarios": [],
    "habladores": [],
    "mapaAlmacen": {"ubicaciones": []},
    "conteoFisico": None,
}

MYSQL_CONFIG = {
    "host": os.environ.get("MYSQL_HOST", "localhost"),
    "port": int(os.environ.get("MYSQL_PORT", "3306")),
    "user": os.environ.get("MYSQL_USER", ""),
    "password": os.environ.get("MYSQL_PASSWORD", ""),
    "database": os.environ.get("MYSQL_DATABASE", ""),
}


def _mysql_available():
    return pymysql is not None and MYSQL_CONFIG["user"] and MYSQL_CONFIG["database"]


def _get_connection():
    if not _mysql_available():
        return None
    return pymysql.connect(**MYSQL_CONFIG)


def ensure_data_file():
    if not os.path.exists(DATA_FILE):
        save_state(DEFAULT_STATE)


def load_state():
    if _mysql_available():
        with LOCK:
            try:
                conn = _get_connection()
                if conn is None:
                    raise RuntimeError("MySQL not configured")
                try:
                    with conn.cursor() as cursor:
                        cursor.execute(
                            "CREATE TABLE IF NOT EXISTS app_state (id INT AUTO_INCREMENT PRIMARY KEY, key_name VARCHAR(50) UNIQUE, value TEXT)"
                        )
                        cursor.execute("SELECT value FROM app_state WHERE key_name = %s", ("system_state",))
                        row = cursor.fetchone()
                        if row:
                            return json.loads(row[0])
                        save_state(DEFAULT_STATE)
                        return DEFAULT_STATE.copy()
                finally:
                    conn.close()
            except Exception as exc:  # pragma: no cover - depends on environment
                print(f"MySQL no disponible, usando archivo JSON: {exc}")
    ensure_data_file()
    with LOCK:
        with open(DATA_FILE, 'r', encoding='utf-8') as file:
            return json.load(file)


def save_state(state):
    if _mysql_available():
        with LOCK:
            try:
                conn = _get_connection()
                if conn is None:
                    raise RuntimeError("MySQL not configured")
                try:
                    with conn.cursor() as cursor:
                        cursor.execute(
                            "CREATE TABLE IF NOT EXISTS app_state (id INT AUTO_INCREMENT PRIMARY KEY, key_name VARCHAR(50) UNIQUE, value TEXT)"
                        )
                        payload = json.dumps(state, ensure_ascii=False, indent=2)
                        cursor.execute(
                            "INSERT INTO app_state (key_name, value) VALUES (%s, %s) ON DUPLICATE KEY UPDATE value = VALUES(value)",
                            ("system_state", payload),
                        )
                        conn.commit()
                finally:
                    conn.close()
                return
            except Exception as exc:  # pragma: no cover - depends on environment
                print(f"No se pudo escribir en MySQL, usando archivo JSON: {exc}")

    with LOCK:
        with open(DATA_FILE, 'w', encoding='utf-8') as file:
            json.dump(state, file, ensure_ascii=False, indent=2)


def _merge_wms_state(production, wms):
    if not isinstance(wms.get("inventario"), list) or not isinstance(wms.get("productos"), list):
        raise ValueError("El estado WMS debe incluir listas de inventario y productos.")

    merged = deepcopy(production)
    proveedores = wms.get("proveedores")
    clientes = wms.get("clientes")
    choferes = wms.get("choferes")
    destinos = wms.get("destinos")
    recepciones = wms.get("recepciones")
    despachos = wms.get("despachos")
    historial = wms.get("historial")
    if not all(isinstance(value, list) for value in (proveedores, clientes, choferes, destinos, recepciones, despachos, historial)):
        raise ValueError("El estado WMS contiene catálogos o documentos con formato inválido.")

    merged["proveedores"] = [
        {
            **deepcopy(next((item for item in production.get("proveedores", []) if str(item.get("id")) == str(provider.get("id"))), {})),
            "id": provider.get("id"),
            "nombre": provider.get("nombre", ""),
            "abreviacion": provider.get("abrev", ""),
            "materialesRetornables": deepcopy(provider.get("materialesRetornables") or {}),
        }
        for provider in proveedores
    ]
    merged["clientes"] = []
    for client in clientes:
        existing = next((
            item for item in production.get("clientes", [])
            if (client.get("id") is not None and str(item.get("id")) == str(client.get("id")))
            or str(item.get("abreviacion") or item.get("abrev") or "").casefold() == str(client.get("abrev") or "").casefold()
        ), {})
        merged["clientes"].append({
            **deepcopy(existing),
            "id": client.get("id", existing.get("id") or f"cli-wms-{len(merged['clientes']) + 1}"),
            "nombre": client.get("nombre", ""),
            "abreviacion": client.get("abrev", ""),
        })
    merged["choferes"] = []
    for driver in choferes:
        existing = next((
            item for item in production.get("choferes", [])
            if (driver.get("id") is not None and str(item.get("id")) == str(driver.get("id")))
            or (driver.get("cedula") and str(item.get("cedula") or "").casefold() == str(driver.get("cedula")).casefold())
        ), {})
        merged["choferes"].append({**deepcopy(existing), **deepcopy(driver), "id": driver.get("id", existing.get("id") or f"chofer-wms-{len(merged['choferes']) + 1}")})
    merged["destinos"] = []
    for destination in destinos:
        destination_name = destination.get("nombre", "") if isinstance(destination, dict) else str(destination)
        destination_id = destination.get("id") if isinstance(destination, dict) else None
        existing = next((
            item for item in production.get("destinos", [])
            if isinstance(item, dict) and (
                (destination_id is not None and str(item.get("id")) == str(destination_id))
                or str(item.get("nombre") or "").casefold() == destination_name.casefold()
            )
        ), None)
        if existing or isinstance(destination, dict):
            merged["destinos"].append({
                **deepcopy(existing or {}),
                "id": destination_id or (existing or {}).get("id") or f"dest-wms-{len(merged['destinos']) + 1}",
                "nombre": destination_name,
            })
        else:
            merged["destinos"].append(destination_name)

    supplier_by_id = {str(item.get("id")): item for item in proveedores}
    components_by_supplier = {}
    for product in wms["productos"]:
        if product.get("componenteProveedor"):
            components_by_supplier.setdefault(str(product.get("proveedorId") or ""), {})[product.get("tipoComponente")] = product
    old_products = {str(item.get("id")): item for item in production.get("productos", [])}
    converted_products = []
    for product in wms["productos"]:
        if product.get("inventarioLegacy"):
            continue
        existing = deepcopy(old_products.get(str(product.get("id")), {}))
        supplier = supplier_by_id.get(str(product.get("proveedorId") or ""), {})
        original_components = existing.get("componentes") or product.get("componentes") or {}
        if product.get("componenteProveedor"):
            componentes = original_components
        else:
            metal = components_by_supplier.get(str(product.get("proveedorId") or ""), {}).get("marcoMetalico")
            wood = components_by_supplier.get(str(product.get("proveedorId") or ""), {}).get("madera")
            materials = supplier.get("materialesRetornables") or {}
            componentes = {
                "marcoMetalico": {
                    "cantidad": int(product.get("cantidadMarcosMetalicos") or 0) if product.get("usaMarcoMetalico") else 0,
                    "codigo": materials.get("marcoMetalico", ""),
                    "productoId": metal.get("id") if metal else None,
                },
                "madera": {
                    "cantidad": int(product.get("cantidadMaderas") or 0) if product.get("usaPaletaMadera") else 0,
                    "codigo": materials.get("madera", ""),
                    "productoId": wood.get("id") if wood else None,
                },
                "paleta": deepcopy(original_components.get("paleta") or {"cantidad": 0, "codigo": "", "productoId": None}),
            }
        converted_products.append({
            **existing,
            "id": product.get("id"),
            "codigo": product.get("codigo", ""),
            "nombre": product.get("nombre", ""),
            "proveedorId": product.get("proveedorId"),
            "piezasPorPaleta": int(product.get("piezasPorPaleta") or 1),
            "piezasPorCaja": int(product.get("piezasPorCaja") or 0),
            "permiteDespachoPorCaja": product.get("permiteDespachoPorCaja") is True,
            "tienePaleta": product.get("tienePaleta") is not False,
            "apilable": product.get("apilable") is not False,
            "componentes": deepcopy(componentes),
            "tipoComponente": product.get("tipoComponente", ""),
            "componenteProveedor": product.get("componenteProveedor") is True,
            "formatoLoteProveedor": product.get("formatoLoteProveedor", existing.get("formatoLoteProveedor", "{ABR}{D}")),
            "formatoLoteProduccion": product.get("formatoLoteProduccion", existing.get("formatoLoteProduccion", "{YY}{MM}{DD}{CLIENTE}")),
            "descripcion": product.get("descripcion", ""),
            "unidadInventario": product.get("unidadInventario", "paleta"),
        })
    merged["productos"] = converted_products

    old_inventory = production.get("inventario") or {}
    old_names = {str(item.get("nombre") or key).strip().casefold(): (key, item) for key, item in old_inventory.items()}
    products_by_id = {str(item.get("id")): item for item in converted_products}
    inventory = {}
    for item in wms["inventario"]:
        quantity = max(0, float(item.get("cantidad") or 0))
        pieces = max(0, float(item.get("piezas") or 0))
        if quantity <= 0 and pieces <= 0:
            continue
        product = products_by_id.get(str(item.get("productoId") or ""))
        name = str(item.get("inventarioNombre") or (product or {}).get("nombre") or "").strip()
        if not name:
            continue
        normalized_name = name.casefold()
        if normalized_name not in inventory:
            old_key, old_item = old_names.get(normalized_name, (normalized_name, {}))
            inventory[normalized_name] = (
                old_key,
                {**deepcopy(old_item), "nombre": name, "cantidad": 0, "totalPiezas": 0, "lotes": {}},
            )
        _, target = inventory[normalized_name]
        target["nombre"] = name
        target["idProducto"] = (product or {}).get("id", target.get("idProducto"))
        provider_id = item.get("proveedorId") or (product or {}).get("proveedorId") or ""
        provider_lot = str(item.get("loteProveedor") or "").upper()
        production_lot = str(item.get("loteProduccion") or "").upper()
        lot_match = next((
            (key, lot) for key, lot in target["lotes"].items()
            if str(lot.get("loteProveedor") or "").upper() == provider_lot
            and str(lot.get("loteProduccion") or "").upper() == production_lot
            and (not provider_id or str(lot.get("proveedorId") or "") == str(provider_id))
        ), None)
        old_item = old_names.get(normalized_name, ("", {}))[1]
        old_lots = old_item.get("lotes") or {}
        old_match = lot_match or next((
            (key, lot) for key, lot in old_lots.items()
            if str(lot.get("loteProveedor") or "").upper() == provider_lot
            and str(lot.get("loteProduccion") or "").upper() == production_lot
            and (not provider_id or str(lot.get("proveedorId") or "") == str(provider_id))
        ), None)
        lot_key = old_match[0] if old_match else f"{provider_lot}|{production_lot}" + (f"|{provider_id}" if provider_id else "")
        lot_base = deepcopy(old_match[1]) if old_match else {}
        target["lotes"][lot_key] = {
            **lot_base,
            "productoId": (product or {}).get("id", lot_base.get("productoId")),
            "proveedorId": provider_id,
            "loteProveedor": provider_lot,
            "loteProduccion": production_lot,
            "cantidadPaletas": quantity,
            "cantidadUnidades": quantity,
            "totalPiezas": pieces,
            "unidad": item.get("unidad") or (product or {}).get("unidadInventario", "paleta"),
        }
        target["cantidad"] = sum(float(lot.get("cantidadUnidades", lot.get("cantidadPaletas", 0)) or 0) for lot in target["lotes"].values())
        target["totalPiezas"] = sum(float(lot.get("totalPiezas", 0) or 0) for lot in target["lotes"].values())
        if item.get("ultimaActualizacion"):
            target["ultimaActualizacion"] = item["ultimaActualizacion"]
    merged["inventario"] = {key: value for key, value in inventory.values()}

    def convert_lot(lot):
        return {
            **deepcopy(lot),
            "productoId": lot.get("productoId"),
            "producto": lot.get("producto") or "",
            "proveedorId": lot.get("proveedorId"),
            "proveedor": lot.get("proveedor", ""),
            "loteProveedor": lot.get("loteProveedor", ""),
            "loteProduccion": lot.get("loteProduccion", ""),
            "cantidadPaletas": lot.get("cantidadPaletas", lot.get("cantidadUnidades", lot.get("cantidad", 0))),
            "cantidadUnidades": lot.get("cantidadUnidades", lot.get("cantidadPaletas", lot.get("cantidad", 0))),
            "totalPiezas": lot.get("totalPiezas", lot.get("piezas", 0)),
            "unidad": lot.get("unidad", "paleta"),
        }

    old_receipts = {str(item.get("id")): item for item in production.get("recepciones", [])}
    merged["recepciones"] = []
    for receipt in recepciones:
        existing = deepcopy(old_receipts.get(str(receipt.get("id")), {}))
        merged["recepciones"].append({
            **existing,
            "id": receipt.get("id"),
            "numeroRecepcion": receipt.get("numero", ""),
            "fecha": existing.get("fecha") or receipt.get("fecha", ""),
            "fechaFactura": receipt.get("fecha", ""),
            "numeroFactura": receipt.get("factura", ""),
            "numeroSAP": receipt.get("sap", ""),
            "numeroEmbarque": receipt.get("embarque", ""),
            "totalPaletas": receipt.get("unidades", 0),
            "totalPiezas": receipt.get("piezas", 0),
            "lotes": [convert_lot(lot) for lot in receipt.get("lotes", [])],
        })

    old_dispatches = {str(item.get("id")): item for item in production.get("despachos", [])}
    merged["despachos"] = []
    for dispatch in despachos:
        existing = deepcopy(old_dispatches.get(str(dispatch.get("id")), {}))
        merged["despachos"].append({
            **existing,
            "id": dispatch.get("id"),
            "numeroDespacho": dispatch.get("numero", ""),
            "fecha": existing.get("fecha") or dispatch.get("fecha", ""),
            "numeroPedido": dispatch.get("pedido", ""),
            "numeroEntrega": dispatch.get("entrega", ""),
            "chofer": dispatch.get("chofer", ""),
            "choferNombre": dispatch.get("chofer", ""),
            "destino": dispatch.get("destino", ""),
            "destinoNombre": dispatch.get("destino", ""),
            "choferCedula": dispatch.get("choferCedula", ""),
            "choferPlaca": dispatch.get("placa", ""),
            "placaVehiculo": dispatch.get("placa", ""),
            "empresaTransportista": dispatch.get("empresa", ""),
            "precintos": deepcopy(dispatch.get("precintos") or []),
            "guia": deepcopy(dispatch.get("guia") or existing.get("guia") or {}),
            "totalPaletas": dispatch.get("unidades", 0),
            "totalUnidades": dispatch.get("unidades", 0),
            "totalPiezas": dispatch.get("piezas", 0),
            "lotes": [convert_lot(lot) for lot in dispatch.get("lotes", [])],
        })

    merged["historial"] = [
        {
            **deepcopy(record),
            "fecha": record.get("fecha", ""),
            "tipo": record.get("tipo", ""),
            "producto": record.get("producto", ""),
            "productoId": record.get("productoId"),
            "proveedorId": record.get("proveedorId"),
            "lote": record.get("lote", ""),
            "unidades": record.get("unidades", 0),
            "piezas": record.get("piezas", 0),
            "usuario": record.get("usuario", ""),
            "observaciones": record.get("obs", record.get("observaciones", "")),
        }
        for record in historial
    ]

    count = wms.get("conteo") or {}
    if isinstance(count, dict):
        previous_count = deepcopy(production.get("conteoFisico") or {})
        previous_entries = {str(item.get("id")): item for item in previous_count.get("registros", [])}
        previous_count.update({
            "finalizado": bool(count.get("finalizado")),
            "fechaFinalizacion": count.get("fechaFinalizacion"),
            "casillerosBase": deepcopy(count.get("casillerosBase") or []),
            "registros": [
                {
                    **deepcopy(previous_entries.get(str(record.get("id")), {})),
                    **deepcopy(record),
                }
                for record in count.get("registros", [])
            ],
        })
        merged["conteoFisico"] = previous_count
    return merged


app = Flask(__name__, static_folder='.', static_url_path='')
CORS(app, resources={r"/api/*": {"origins": "*"}})


@app.route('/')
def index():
    response = send_from_directory('.', 'preview_actualizacion.html')
    response.headers["Cache-Control"] = "no-store"
    return response


@app.route('/<path:path>')
def static_proxy(path):
    if os.path.isfile(path):
        return send_from_directory('.', path)
    return send_from_directory('.', 'index.html')


@app.route('/api/health', methods=['GET'])
def health():
    return jsonify({"status": "ok", "backend": "mysql" if _mysql_available() else "json"})


@app.route('/api/state', methods=['GET'])
def get_state():
    return jsonify(load_state())


@app.route('/api/state', methods=['POST'])
def save_state_endpoint():
    payload = request.get_json(force=True, silent=True) or {}

    state = {
        "inventario": payload.get("inventario", DEFAULT_STATE["inventario"]),
        "historial": payload.get("historial", DEFAULT_STATE["historial"]),
        "productos": payload.get("productos", DEFAULT_STATE["productos"]),
        "recepciones": payload.get("recepciones", DEFAULT_STATE["recepciones"]),
        "despachos": payload.get("despachos", DEFAULT_STATE["despachos"]),
        "tiposProveedor": payload.get("tiposProveedor", DEFAULT_STATE["tiposProveedor"]),
        "choferes": payload.get("choferes", DEFAULT_STATE["choferes"]),
        "destinos": payload.get("destinos", DEFAULT_STATE["destinos"]),
        "proveedores": payload.get("proveedores", DEFAULT_STATE["proveedores"]),
        "clientes": payload.get("clientes", DEFAULT_STATE["clientes"]),
        "usuarios": payload.get("usuarios", DEFAULT_STATE["usuarios"]),
        "habladores": payload.get("habladores", DEFAULT_STATE["habladores"]),
        "mapaAlmacen": payload.get("mapaAlmacen", DEFAULT_STATE["mapaAlmacen"]),
        "conteoFisico": payload.get("conteoFisico", DEFAULT_STATE["conteoFisico"]),
    }

    save_state(state)
    return jsonify({"status": "ok"})


@app.route('/api/wms-state', methods=['POST'])
def save_wms_state_endpoint():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict) or not isinstance(payload.get("wms"), dict):
        return jsonify({"status": "error", "message": "El estado WMS enviado no es válido."}), 400
    try:
        state = _merge_wms_state(load_state(), payload["wms"])
    except (TypeError, ValueError, KeyError) as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400
    save_state(state)
    return jsonify({"status": "ok"})


if __name__ == '__main__':
    port = int(os.environ.get('PORT', 8000))
    app.run(host='0.0.0.0', port=port)
