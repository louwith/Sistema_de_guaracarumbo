import json
import os
import threading
import hashlib
import shutil
import sys
from datetime import datetime
from pathlib import Path
from copy import deepcopy
from flask import Flask, jsonify, request, send_from_directory
from flask_cors import CORS

try:
    import pymysql
except Exception:  # pragma: no cover - optional dependency
    pymysql = None

DATA_FILE = 'data_store.json'
LOCK = threading.Lock()


def _load_local_env():
    env_path = Path(__file__).resolve().parent / ".env"
    if not env_path.exists():
        return
    for line in env_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip("\"").strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


_load_local_env()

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
MYSQL_MODE = bool(MYSQL_CONFIG["user"] and MYSQL_CONFIG["password"] and MYSQL_CONFIG["database"])


def _mysql_available():
    if not MYSQL_MODE:
        return False
    if pymysql is None:
        return False
    try:
        conn = _get_connection()
        conn.ping(reconnect=False)
        conn.close()
        return True
    except Exception:
        return False


def _get_connection():
    if pymysql is None:
        raise RuntimeError("PyMySQL no está instalado. Ejecute pip install -r requirements.txt.")
    if not MYSQL_MODE:
        raise RuntimeError("MySQL no está configurado: defina MYSQL_HOST, MYSQL_PORT, MYSQL_USER, MYSQL_PASSWORD y MYSQL_DATABASE.")
    try:
        return pymysql.connect(
            **MYSQL_CONFIG,
            charset="utf8mb4",
            cursorclass=pymysql.cursors.DictCursor,
            autocommit=False,
            connect_timeout=10,
        )
    except Exception as exc:
        raise RuntimeError(
            f"Error de conexión MySQL a {MYSQL_CONFIG['host']}:{MYSQL_CONFIG['port']}/{MYSQL_CONFIG['database']}: {exc}"
        ) from exc


def ensure_data_file():
    if not os.path.exists(DATA_FILE):
        with open(DATA_FILE, "w", encoding="utf-8") as file:
            json.dump(DEFAULT_STATE, file, ensure_ascii=False, indent=2)


def _number(value, default=0):
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _parse_datetime(value):
    if not value:
        return None
    if isinstance(value, datetime):
        return value
    text = str(value).strip()
    if not text:
        return None
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None


def _as_dict(value):
    if isinstance(value, dict):
        return deepcopy(value)
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass
    return {}


def _as_list(value):
    if isinstance(value, list):
        return deepcopy(value)
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
            if isinstance(parsed, list):
                return parsed
        except json.JSONDecodeError:
            pass
    return []


def _as_dict_row(value):
    return deepcopy(value) if isinstance(value, dict) else {}


def _reconcile_component_inventory(state):
    inventory = state.get("inventario")
    products = state.get("productos")
    if not isinstance(inventory, dict) or not isinstance(products, list):
        return state

    component_products = {
        (str(product.get("proveedorId") or ""), str(product.get("tipoComponente") or ""), str(product.get("codigo") or "").strip().upper()):
        product
        for product in products
        if product.get("componenteProveedor") is True
    }
    commercial_products = {
        str(product.get("id")): product
        for product in products
        if product.get("componenteProveedor") is not True
    }

    component_names = {
        str(product.get("nombre") or "").strip().casefold()
        for product in products
        if product.get("componenteProveedor") is True
    }
    for key in list(inventory.keys()):
        if str(key).strip().casefold() in component_names:
            del inventory[key]

    rebuilt = {}
    for item_key, item in inventory.items():
        if not isinstance(item, dict):
            continue

        item_product = commercial_products.get(str(item.get("idProducto") or ""))
        lotes = item.get("lotes") if isinstance(item.get("lotes"), dict) else {}
        if lotes:
            for lot_key, lote in lotes.items():
                if not isinstance(lote, dict):
                    continue
                product = commercial_products.get(str(lote.get("productoId") or item.get("idProducto") or ""))
                if not product:
                    continue
                quantity = max(
                    0.0,
                    _number(lote.get("cantidadPaletas"), _number(lote.get("cantidadUnidades"), _number(lote.get("cantidad"), 0))),
                )
                if quantity <= 0:
                    continue
                supplier_id = str(lote.get("proveedorId") or product.get("proveedorId") or "")
                lote_supplier = str(lote.get("loteProveedor") or "").strip().upper()
                lote_production = str(lote.get("loteProduccion") or "").strip().upper()
                for component_type in ("madera", "marcoMetalico"):
                    config = (product.get("componentes") or {}).get(component_type) or {}
                    component_quantity = max(0, int(_number(config.get("cantidad"), 0)))
                    code = str(config.get("codigo") or "").strip().upper()
                    if component_quantity <= 0 or not code:
                        continue
                    component = component_products.get((supplier_id, component_type, code))
                    if not component:
                        continue
                    amount = quantity * component_quantity
                    rebuilt.setdefault(str(component.get("nombre") or "").strip().casefold(), {
                        "nombre": component["nombre"],
                        "cantidad": 0.0,
                        "idProducto": component["id"],
                        "totalPiezas": 0.0,
                        "lotes": {},
                        "observaciones": f"{component.get('tipoComponente')} conciliado con inventario comercial",
                        "ultimaActualizacion": datetime.now().isoformat(),
                    })
                    component_item = rebuilt[str(component["nombre"]).strip().casefold()]
                    new_lot_key = f"{lote_supplier}|{lote_production}|{supplier_id}"
                    lot = component_item["lotes"].get(new_lot_key, {
                        "loteProveedor": lote_supplier,
                        "loteProduccion": lote_production,
                        "cantidadPaletas": 0.0,
                        "cantidadUnidades": 0.0,
                        "productoId": component["id"],
                        "proveedorId": supplier_id,
                        "totalPiezas": 0.0,
                        "unidad": "pieza",
                    })
                    lot["cantidadPaletas"] += amount
                    lot["cantidadUnidades"] += amount
                    lot["totalPiezas"] += amount
                    component_item["lotes"][new_lot_key] = lot
                    component_item["cantidad"] += amount
                    component_item["totalPiezas"] += amount
        elif item_product:
            quantity = max(0.0, _number(item.get("cantidad"), 0))
            supplier_id = str(item.get("proveedorId") or item_product.get("proveedorId") or "")
            if quantity <= 0:
                continue
            for component_type in ("madera", "marcoMetalico"):
                config = (item_product.get("componentes") or {}).get(component_type) or {}
                component_quantity = max(0, int(_number(config.get("cantidad"), 0)))
                code = str(config.get("codigo") or "").strip().upper()
                if component_quantity <= 0 or not code:
                    continue
                component = component_products.get((supplier_id, component_type, code))
                if not component:
                    continue
                amount = quantity * component_quantity
                key = str(component["nombre"]).strip().casefold()
                rebuilt.setdefault(key, {
                    "nombre": component["nombre"],
                    "cantidad": 0.0,
                    "idProducto": component["id"],
                    "totalPiezas": 0.0,
                    "lotes": {},
                    "observaciones": f"{component.get('tipoComponente')} conciliado con inventario comercial",
                    "ultimaActualizacion": datetime.now().isoformat(),
                })
                rebuilt[key]["cantidad"] += amount
                rebuilt[key]["totalPiezas"] += amount

    inventory.update(rebuilt)
    state["inventario"] = inventory
    return state


def load_state(include_habladores=True):
    if not MYSQL_MODE:
        raise RuntimeError(
            "MySQL no está configurado. Defina MYSQL_USER, MYSQL_PASSWORD y MYSQL_DATABASE "
            "antes de iniciar el servidor."
        )

    with LOCK:
        conn = _get_connection()
        try:
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM proveedores")
            proveedores = [{
                "id": r["id"], "nombre": r["nombre"], "abreviacion": r["abreviacion"] or "",
                "materialesRetornables": _as_dict(r["materiales_retornables"]),
            } for r in cursor.fetchall()]

            cursor.execute("SELECT * FROM tipos_proveedor")
            tipos = [r["codigo"] for r in cursor.fetchall()]
            if not tipos:
                tipos = deepcopy(DEFAULT_STATE["tiposProveedor"])

            cursor.execute("SELECT * FROM productos")
            productos = []
            for r in cursor.fetchall():
                productos.append({
                    "id": r["id"], "codigo": r["codigo"] or "", "nombre": r["nombre"],
                    "descripcion": r["descripcion"] or "", "proveedorId": r["proveedor_id"],
                    "piezasPorPaleta": _number(r["piezas_por_paleta"], 1),
                    "piezasPorCaja": _number(r["piezas_por_caja"], 0),
                    "permiteDespachoPorCaja": bool(r["permite_despacho_por_caja"]),
                    "tienePaleta": bool(r["tiene_paleta"]), "apilable": bool(r["apilable"]),
                    "componentes": _as_dict(r["componente_json"]),
                    "tipoComponente": r["tipo_componente"] or "",
                    "componenteProveedor": bool(r["componente_proveedor"]),
                    "formatoLoteProveedor": r["formato_lote_proveedor"] or "",
                    "formatoLoteProduccion": r["formato_lote_produccion"] or "",
                    "unidadInventario": r["unidad_inventario"] or "paleta",
                })

            cursor.execute("SELECT * FROM clientes")
            clientes = [{"id": r["id"], "nombre": r["nombre"], "abreviacion": r["abreviacion"] or ""} for r in cursor.fetchall()]
            cursor.execute("SELECT * FROM choferes")
            choferes = [{"id": r["id"], "nombre": r["nombre"], "cedula": r["cedula"] or "",
                         "placa": r["placa"] or "", "empresa": r["empresa"] or ""} for r in cursor.fetchall()]
            cursor.execute("SELECT * FROM destinos")
            destinos = [{"id": r["id"], "nombre": r["nombre"]} for r in cursor.fetchall()]
            cursor.execute("SELECT * FROM usuarios")
            usuarios = [{"id": r["id"], "nombre": r["nombre"], "usuario": r["usuario"] or "",
                         "rol": r["rol"], "activo": bool(r["activo"])} for r in cursor.fetchall()]

            cursor.execute("SELECT * FROM inventario_lotes")
            inventario = {}
            for r in cursor.fetchall():
                key = r["nombre"].casefold()
                if key not in inventario:
                    inventario[key] = {
                        "nombre": r["nombre"], "cantidad": 0, "idProducto": r["producto_id"],
                        "totalPiezas": 0, "lotes": {}, "observaciones": r["observaciones"] or "",
                        "ultimaActualizacion": r["ultima_actualizacion"].isoformat() if r["ultima_actualizacion"] else None,
                    }
                target = inventario[key]
                lot_key = f"{r['lote_proveedor']}|{r['lote_produccion']}|{r['proveedor_id'] or ''}"
                target["lotes"][lot_key] = {
                    "productoId": r["producto_id"], "proveedorId": r["proveedor_id"],
                    "loteProveedor": r["lote_proveedor"], "loteProduccion": r["lote_produccion"],
                    "cantidadPaletas": _number(r["cantidad"]), "cantidadUnidades": _number(r["cantidad_unidades"]),
                    "totalPiezas": _number(r["total_piezas"]), "unidad": r["unidad"],
                }
                target["cantidad"] += _number(r["cantidad_unidades"])
                target["totalPiezas"] += _number(r["total_piezas"])

            cursor.execute("SELECT * FROM recepciones")
            recepciones = []
            for r in cursor.fetchall():
                cursor.execute("SELECT * FROM recepcion_detalles WHERE recepcion_id=%s", (r["id"],))
                lotes = []
                for d in cursor.fetchall():
                    lotes.append({
                        "productoId": d["producto_id"], "proveedorId": d["proveedor_id"],
                        "loteProveedor": d["lote_proveedor"], "loteProduccion": d["lote_produccion"],
                        "cantidadPaletas": _number(d["cantidad_paletas"]),
                        "cantidadUnidades": _number(d["cantidad_unidades"]),
                        "totalPiezas": _number(d["total_piezas"]), "unidad": d["unidad"],
                        "tipoComponente": d["tipo_componente"] or "",
                        "productoPrincipal": d["producto_principal"] or "",
                        "observaciones": d["observaciones"] or "",
                    })
                recepciones.append({
                    "id": r["id"], "numeroRecepcion": r["numero_recepcion"], "fecha": r["fecha"].isoformat() if r["fecha"] else "",
                    "fechaFactura": r["fecha_factura"].isoformat() if r["fecha_factura"] else "",
                    "numeroFactura": r["numero_factura"] or "", "numeroSAP": r["numero_sap"] or "",
                    "numeroEmbarque": r["numero_embarque"] or "", "totalPaletas": _number(r["total_paletas"]),
                    "totalPiezas": _number(r["total_piezas"]), "lotes": lotes,
                    **_as_dict(r["datos_adicionales"]),
                })

            cursor.execute("SELECT * FROM despachos")
            despachos = []
            for r in cursor.fetchall():
                cursor.execute("SELECT * FROM despacho_detalles WHERE despacho_id=%s", (r["id"],))
                lotes = []
                for d in cursor.fetchall():
                    lotes.append({
                        "productoId": d["producto_id"], "proveedorId": d["proveedor_id"],
                        "loteProveedor": d["lote_proveedor"], "loteProduccion": d["lote_produccion"],
                        "cantidadPaletas": _number(d["cantidad_paletas"]),
                        "cantidadUnidades": _number(d["cantidad_unidades"]),
                        "totalPiezas": _number(d["total_piezas"]), "unidad": d["unidad"],
                        "tipoComponente": d["tipo_componente"] or "",
                        "productoPrincipal": d["producto_principal"] or "",
                        "observaciones": d["observaciones"] or "",
                    })
                despachos.append({
                    "id": r["id"], "numeroDespacho": r["numero_despacho"], "fecha": r["fecha"].isoformat() if r["fecha"] else "",
                    "numeroPedido": r["numero_pedido"] or "", "numeroEntrega": r["numero_entrega"] or "",
                    "chofer": r["chofer_nombre"] or "", "choferNombre": r["chofer_nombre"] or "",
                    "choferCedula": r["chofer_cedula"] or "", "choferPlaca": r["placa"] or "",
                    "placaVehiculo": r["placa"] or "", "empresaTransportista": r["empresa_transportista"] or "",
                    "destino": r["destino_nombre"] or "", "destinoNombre": r["destino_nombre"] or "",
                    "guia": _as_dict(r["guia"]), "precintos": _as_list(r["precintos"]),
                    "totalPaletas": _number(r["total_paletas"]), "totalUnidades": _number(r["total_unidades"]),
                    "totalPiezas": _number(r["total_piezas"]), "lotes": lotes,
                })

            cursor.execute("SELECT * FROM movimientos ORDER BY fecha DESC")
            historial = [{
                "fecha": r["fecha"].isoformat() if r["fecha"] else "", "tipo": r["tipo"],
                "producto": "", "productoId": r["producto_id"], "proveedorId": r["proveedor_id"],
                "lote": r["lote"] or "", "unidades": _number(r["unidades"]),
                "piezas": _number(r["piezas"]), "usuario": r["usuario"] or "",
                "observaciones": r["observaciones"] or "", "obs": r["observaciones"] or "",
            } for r in cursor.fetchall()]

            habladores = []
            if include_habladores:
                cursor.execute("SELECT * FROM habladores")
                habladores = [r["datos"] for r in cursor.fetchall()]
            cursor.execute("SELECT * FROM ubicaciones")
            ubicaciones = [{
                "id": r["id"], "ala": r["ala"], "zona": r["zona"], "casillero": r["casillero"],
                "nivel": r["nivel"], "permiteApilamiento": bool(r["permite_apilamiento"]),
                "estado": r["estado"],
            } for r in cursor.fetchall()]
            cursor.execute("SELECT * FROM conteos_fisicos WHERE id='actual'")
            count = cursor.fetchone()
            conteo = _as_dict(DEFAULT_STATE["conteoFisico"])
            if count:
                datos_adicionales = _as_dict(count["datos_adicionales"])
                conteo.update({
                    "encargado": count["encargado"] or "", "fechaInicio": count["fecha_inicio"].isoformat() if count["fecha_inicio"] else None,
                    "fechaActualizacion": count["fecha_actualizacion"].isoformat() if count["fecha_actualizacion"] else None,
                    "fechaFinalizacion": count["fecha_finalizacion"].isoformat() if count["fecha_finalizacion"] else None,
                    "finalizado": bool(count["finalizado"]), "tipo": count["tipo"] or "",
                    "casillerosBase": _as_list(count["casilleros_base"]), **datos_adicionales,
                })
                cursor.execute("SELECT * FROM conteo_registros WHERE conteo_id='actual'")
                conteo["registros"] = [
                    _as_dict(r["datos"]) if not isinstance(r["datos"], dict) else deepcopy(r["datos"])
                    for r in cursor.fetchall()
                ]

            cursor.close()
            state = {
                "inventario": inventario, "historial": historial, "productos": productos,
                "recepciones": recepciones, "despachos": despachos, "tiposProveedor": tipos,
                "choferes": choferes, "destinos": destinos, "proveedores": proveedores,
                "clientes": clientes, "usuarios": usuarios, "habladores": habladores,
                "mapaAlmacen": {"ubicaciones": ubicaciones}, "conteoFisico": conteo,
            }
            return state
        finally:
            conn.close()

def _external_id(value, prefix):
    if value is None or str(value).strip() == "":
        return f"{prefix}-{hashlib.sha256(os.urandom(16)).hexdigest()[:12]}"
    return str(value).strip()


def _validate_duplicate_ids(state):
    for key in ("proveedores", "productos", "clientes", "choferes", "destinos", "usuarios",
                "recepciones", "despachos"):
        items = state.get(key, [])
        if not isinstance(items, list):
            raise ValueError(f"'{key}' debe ser una lista.")
        seen = set()
        for item in items:
            if not isinstance(item, dict) or item.get("id") in (None, ""):
                raise ValueError(f"Un registro de '{key}' no tiene id válido.")
            item_id = str(item["id"])
            if item_id in seen:
                raise ValueError(f"ID duplicado en '{key}': {item_id}")
            seen.add(item_id)


def _validate_json_state(state):
    if not isinstance(state, dict):
        raise ValueError("El archivo JSON debe contener un objeto.")
    required = ("inventario", "productos", "proveedores", "clientes", "choferes",
                "destinos", "usuarios", "recepciones", "despachos", "historial")
    missing = [key for key in required if key not in state]
    if missing:
        raise ValueError("Faltan claves obligatorias en el JSON: " + ", ".join(missing))
    for key in required:
        value = state[key]
        if key == "inventario" and not isinstance(value, dict):
            raise ValueError("'inventario' debe ser un objeto.")
        if key != "inventario" and not isinstance(value, list):
            raise ValueError(f"'{key}' debe ser una lista.")
    _validate_duplicate_ids(state)

    suppliers = {str(r["id"]) for r in state["proveedores"]}
    products = {str(r["id"]) for r in state["productos"]}
    for product in state["productos"]:
        provider_id = product.get("proveedorId")
        if provider_id is not None and str(provider_id) not in suppliers:
            raise ValueError(f"Producto {product.get('id')} tiene proveedor inexistente: {provider_id}")
    for section in ("recepciones", "despachos"):
        for document in state[section]:
            for lot in document.get("lotes", []):
                if not isinstance(lot, dict):
                    raise ValueError(f"Detalle inválido en {section} {document.get('id')}.")
                product_id = lot.get("productoId")
                provider_id = lot.get("proveedorId")
                if product_id in ("", None):
                    product_id = None
                if provider_id in ("", None):
                    provider_id = None
                if product_id is not None and str(product_id) not in products:
                    raise ValueError(f"Detalle de {section} {document.get('id')} referencia producto inexistente: {product_id}")
                if provider_id is not None and str(provider_id) not in suppliers:
                    raise ValueError(f"Detalle de {section} {document.get('id')} referencia proveedor inexistente: {provider_id}")
    for name, inventory in state["inventario"].items():
        if not isinstance(inventory, dict):
            raise ValueError(f"Inventario inválido para '{name}'.")
        for lot in inventory.get("lotes", {}).values():
            product_id = lot.get("productoId")
            provider_id = lot.get("proveedorId")
            if product_id in ("", None):
                product_id = None
            if provider_id in ("", None):
                provider_id = None
            if product_id is not None and str(product_id) not in products:
                raise ValueError(f"Lote de inventario '{name}' referencia producto inexistente: {product_id}")
            if provider_id is not None and str(provider_id) not in suppliers:
                raise ValueError(f"Lote de inventario '{name}' referencia proveedor inexistente: {provider_id}")


def _save_mysql_state(state, conn=None, commit=True):
    if not MYSQL_MODE:
        raise RuntimeError(
            "MySQL no está configurado. El sistema no guarda datos en data_store.json."
        )

    own_connection = conn is None
    conn = conn or _get_connection()
    cursor = conn.cursor()
    stage = "inicio"
    try:
        stage = "catálogos"
        cursor.execute("SELECT COUNT(*) AS c FROM proveedores")
        stage = "proveedores"
        for row in state.get("proveedores", []):
            if not isinstance(row, dict):
                continue
            real_id = str(row["id"])
            supplier_name = row.get("nombre", "")
            cursor.execute(
                "SELECT id FROM proveedores WHERE nombre=%s AND id<>%s",
                (supplier_name, real_id),
            )
            for duplicate in cursor.fetchall():
                duplicate_id = str(duplicate["id"])
                for table in (
                    "productos",
                    "inventario_lotes",
                    "recepcion_detalles",
                    "despacho_detalles",
                    "movimientos",
                ):
                    cursor.execute(
                        f"UPDATE {table} SET proveedor_id=%s WHERE proveedor_id=%s",
                        (real_id, duplicate_id),
                    )
                cursor.execute("DELETE FROM proveedores WHERE id=%s", (duplicate_id,))
            cursor.execute(
                """INSERT INTO proveedores(id,nombre,abreviacion,materiales_retornables)
                   VALUES (%s,%s,%s,%s)
                   ON DUPLICATE KEY UPDATE nombre=VALUES(nombre),abreviacion=VALUES(abreviacion),
                   materiales_retornables=VALUES(materiales_retornables),activo=TRUE""",
                (str(row["id"]), row.get("nombre", ""), row.get("abreviacion") or row.get("abrev") or None,
                 json.dumps(row.get("materialesRetornables") or {}, ensure_ascii=False)),
            )
        for codigo in state.get("tiposProveedor", DEFAULT_STATE["tiposProveedor"]):
            cursor.execute("INSERT IGNORE INTO tipos_proveedor(codigo) VALUES (%s)", (str(codigo),))

        for row in state.get("clientes", []):
            if not isinstance(row, dict):
                continue
            cursor.execute(
                """INSERT INTO clientes(id,nombre,abreviacion) VALUES (%s,%s,%s)
                   ON DUPLICATE KEY UPDATE nombre=VALUES(nombre),abreviacion=VALUES(abreviacion),activo=TRUE""",
                (str(row["id"]), row.get("nombre", ""), row.get("abreviacion") or row.get("abrev") or None),
            )
        for row in state.get("choferes", []):
            if not isinstance(row, dict):
                continue
            cursor.execute(
                """INSERT INTO choferes(id,nombre,cedula,placa,empresa) VALUES (%s,%s,%s,%s,%s)
                   ON DUPLICATE KEY UPDATE nombre=VALUES(nombre),cedula=VALUES(cedula),placa=VALUES(placa),
                   empresa=VALUES(empresa),activo=TRUE""",
                (str(row["id"]), row.get("nombre", ""), row.get("cedula") or None,
                 row.get("placa") or row.get("placaVehiculo") or None, row.get("empresa") or None),
            )
        for row in state.get("destinos", []):
            if isinstance(row, dict):
                dest_id = str(row.get("id") or hashlib.sha256(str(row).encode()).hexdigest()[:20])
                dest_name = str(row.get("nombre") or "")
            else:
                dest_name = str(row).strip()
                dest_id = f"dest-{hashlib.sha256(dest_name.encode('utf-8')).hexdigest()[:20]}"
            cursor.execute(
                """INSERT INTO destinos(id,nombre) VALUES (%s,%s)
                   ON DUPLICATE KEY UPDATE nombre=VALUES(nombre),activo=TRUE""",
                (dest_id, dest_name),
            )
        for row in state.get("usuarios", []):
            if not isinstance(row, dict):
                continue
            cursor.execute(
                """INSERT INTO usuarios(id,nombre,usuario,rol,activo) VALUES (%s,%s,%s,%s,%s)
                   ON DUPLICATE KEY UPDATE nombre=VALUES(nombre),usuario=VALUES(usuario),rol=VALUES(rol),
                   activo=VALUES(activo)""",
                (str(row["id"]), row.get("nombre", ""), row.get("usuario") or None,
                 row.get("rol", "operador"), bool(row.get("activo", True))),
            )

        stage = "productos"
        for row in state.get("productos", []):
            if not isinstance(row, dict):
                continue
            provider_id = str(row["proveedorId"]) if row.get("proveedorId") not in (None, "") else None
            cursor.execute(
                """INSERT INTO productos(id,codigo,nombre,descripcion,proveedor_id,piezas_por_paleta,
                   piezas_por_caja,permite_despacho_por_caja,tiene_paleta,apilable,componente_json,
                   tipo_componente,componente_proveedor,formato_lote_proveedor,formato_lote_produccion,
                   unidad_inventario)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                   ON DUPLICATE KEY UPDATE codigo=VALUES(codigo),nombre=VALUES(nombre),
                   descripcion=VALUES(descripcion),proveedor_id=VALUES(proveedor_id),
                   piezas_por_paleta=VALUES(piezas_por_paleta),piezas_por_caja=VALUES(piezas_por_caja),
                   permite_despacho_por_caja=VALUES(permite_despacho_por_caja),
                   tiene_paleta=VALUES(tiene_paleta),apilable=VALUES(apilable),
                   componente_json=VALUES(componente_json),tipo_componente=VALUES(tipo_componente),
                   componente_proveedor=VALUES(componente_proveedor),
                   formato_lote_proveedor=VALUES(formato_lote_proveedor),
                   formato_lote_produccion=VALUES(formato_lote_produccion),
                   unidad_inventario=VALUES(unidad_inventario),activo=TRUE""",
                (str(row["id"]), row.get("codigo") or None, row.get("nombre", ""),
                 row.get("descripcion") or None, provider_id, _number(row.get("piezasPorPaleta"), 1),
                 _number(row.get("piezasPorCaja"), 0), bool(row.get("permiteDespachoPorCaja")),
                 bool(row.get("tienePaleta", True)), bool(row.get("apilable", True)),
                 json.dumps(row.get("componentes") or {}, ensure_ascii=False),
                 row.get("tipoComponente") or None, bool(row.get("componenteProveedor")),
                 row.get("formatoLoteProveedor") or None, row.get("formatoLoteProduccion") or None,
                 row.get("unidadInventario", "paleta")),
            )

        stage = "inventario"
        cursor.execute("DELETE FROM inventario_lotes")
        for name, inventory in state.get("inventario", {}).items():
            if not isinstance(inventory, dict):
                continue
            for lot in (inventory.get("lotes") or {}).values():
                product_id = str(lot["productoId"]) if lot.get("productoId") not in (None, "") else None
                provider_id = str(lot["proveedorId"]) if lot.get("proveedorId") not in (None, "") else None
                cursor.execute(
                    """INSERT INTO inventario_lotes(nombre,producto_id,proveedor_id,lote_proveedor,lote_produccion,
                       cantidad,cantidad_unidades,total_piezas,unidad,observaciones,ultima_actualizacion)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                    (inventory.get("nombre", name), product_id, provider_id,
                     lot.get("loteProveedor", ""), lot.get("loteProduccion", ""),
                     _number(lot.get("cantidadPaletas", lot.get("cantidadUnidades", 0))),
                     _number(lot.get("cantidadUnidades", lot.get("cantidadPaletas", 0))),
                     _number(lot.get("totalPiezas", lot.get("piezas", 0))),
                     lot.get("unidad", "paleta"), inventory.get("observaciones"),
                     _parse_datetime(inventory.get("ultimaActualizacion"))),
                )

        stage = "recepciones"
        for document in state.get("recepciones", []):
            if not isinstance(document, dict):
                continue
            doc_id = str(document["id"])
            cursor.execute(
                """INSERT INTO recepciones(id,numero_recepcion,fecha,fecha_factura,numero_factura,numero_sap,
                   numero_embarque,total_paletas,total_piezas,datos_adicionales)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                   ON DUPLICATE KEY UPDATE numero_recepcion=VALUES(numero_recepcion),fecha=VALUES(fecha),
                   fecha_factura=VALUES(fecha_factura),numero_factura=VALUES(numero_factura),
                   numero_sap=VALUES(numero_sap),numero_embarque=VALUES(numero_embarque),
                   total_paletas=VALUES(total_paletas),total_piezas=VALUES(total_piezas),
                   datos_adicionales=VALUES(datos_adicionales)""",
                (doc_id, document.get("numeroRecepcion", ""), _parse_datetime(document.get("fecha")),
                 _parse_datetime(document.get("fechaFactura")), document.get("numeroFactura") or None,
                 document.get("numeroSAP") or None, document.get("numeroEmbarque") or None,
                 _number(document.get("totalPaletas")), _number(document.get("totalPiezas")),
                 json.dumps({k: v for k, v in document.items() if k not in (
                     "id","numeroRecepcion","fecha","fechaFactura","numeroFactura","numeroSAP",
                     "numeroEmbarque","totalPaletas","totalPiezas","lotes")}, ensure_ascii=False)),
            )
            cursor.execute("DELETE FROM recepcion_detalles WHERE recepcion_id=%s", (doc_id,))
            for lot in document.get("lotes", []):
                if not isinstance(lot, dict):
                    continue
                cursor.execute(
                    """INSERT INTO recepcion_detalles(recepcion_id,producto_id,proveedor_id,lote_proveedor,
                       lote_produccion,cantidad_unidades,cantidad_paletas,total_piezas,unidad,tipo_componente,
                       producto_principal,observaciones)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                    (doc_id, str(lot["productoId"]) if lot.get("productoId") not in (None, "") else None,
                     str(lot["proveedorId"]) if lot.get("proveedorId") not in (None, "") else None,
                     lot.get("loteProveedor", ""), lot.get("loteProduccion", ""),
                     _number(lot.get("cantidadUnidades")), _number(lot.get("cantidadPaletas")),
                     _number(lot.get("totalPiezas")), lot.get("unidad", "paleta"),
                     lot.get("tipoComponente") or None, lot.get("productoPrincipal") or None,
                     lot.get("observaciones") or None),
                )

        stage = "despachos"
        for document in state.get("despachos", []):
            if not isinstance(document, dict):
                continue
            doc_id = str(document["id"])
            chofer_id = None
            cedula = document.get("choferCedula")
            if cedula:
                cursor.execute("SELECT id FROM choferes WHERE cedula=%s LIMIT 1", (cedula,))
                row = cursor.fetchone()
                chofer_id = row["id"] if row else None
            destino_id = None
            destino_nombre = document.get("destinoNombre") or document.get("destino")
            if destino_nombre:
                cursor.execute("SELECT id FROM destinos WHERE nombre=%s LIMIT 1", (destino_nombre,))
                row = cursor.fetchone()
                destino_id = row["id"] if row else None
            cursor.execute(
                """INSERT INTO despachos(id,numero_despacho,fecha,numero_pedido,numero_entrega,
                   chofer_id,chofer_nombre,chofer_cedula,placa,empresa_transportista,destino_id,destino_nombre,
                   guia,precintos,total_paletas,total_unidades,total_piezas)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                   ON DUPLICATE KEY UPDATE numero_despacho=VALUES(numero_despacho),fecha=VALUES(fecha),
                   numero_pedido=VALUES(numero_pedido),numero_entrega=VALUES(numero_entrega),
                   chofer_id=VALUES(chofer_id),chofer_nombre=VALUES(chofer_nombre),
                   chofer_cedula=VALUES(chofer_cedula),placa=VALUES(placa),
                   empresa_transportista=VALUES(empresa_transportista),destino_id=VALUES(destino_id),
                   destino_nombre=VALUES(destino_nombre),guia=VALUES(guia),precintos=VALUES(precintos),
                   total_paletas=VALUES(total_paletas),total_unidades=VALUES(total_unidades),
                   total_piezas=VALUES(total_piezas)""",
                (doc_id, document.get("numeroDespacho", ""), _parse_datetime(document.get("fecha")),
                 document.get("numeroPedido") or None, document.get("numeroEntrega") or None,
                 chofer_id, document.get("choferNombre") or document.get("chofer") or None,
                 cedula or None, document.get("placaVehiculo") or document.get("choferPlaca") or None,
                 document.get("empresaTransportista") or None, destino_id, destino_nombre,
                 json.dumps(document.get("guia") or {}, ensure_ascii=False),
                 json.dumps(document.get("precintos") or [], ensure_ascii=False),
                 _number(document.get("totalPaletas")), _number(document.get("totalUnidades")),
                 _number(document.get("totalPiezas"))),
            )
            cursor.execute("DELETE FROM despacho_detalles WHERE despacho_id=%s", (doc_id,))
            for lot in document.get("lotes", []):
                if not isinstance(lot, dict):
                    continue
                cursor.execute(
                    """INSERT INTO despacho_detalles(despacho_id,producto_id,proveedor_id,lote_proveedor,
                       lote_produccion,cantidad_unidades,cantidad_paletas,total_piezas,unidad,tipo_componente,
                       producto_principal,observaciones)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                    (doc_id, str(lot["productoId"]) if lot.get("productoId") not in (None, "") else None,
                     str(lot["proveedorId"]) if lot.get("proveedorId") not in (None, "") else None,
                     lot.get("loteProveedor", ""), lot.get("loteProduccion", ""),
                     _number(lot.get("cantidadUnidades")), _number(lot.get("cantidadPaletas")),
                     _number(lot.get("totalPiezas")), lot.get("unidad", "paleta"),
                     lot.get("tipoComponente") or None, lot.get("productoPrincipal") or None,
                     lot.get("observaciones") or None),
                )

        stage = "historial"
        for index, movement in enumerate(state.get("historial", [])):
            if not isinstance(movement, dict):
                continue
            payload = json.dumps(movement, ensure_ascii=False, sort_keys=True)
            source_key = hashlib.sha256(payload.encode("utf-8")).hexdigest()
            movement_id = f"mov-{source_key[:20]}-{index}"
            tipo = movement.get("tipo", "otro")
            if tipo not in ("recepcion", "despacho", "ajuste", "conteo"):
                tipo = "otro"
            cursor.execute(
                """INSERT INTO movimientos(id,tipo,fecha,producto_id,proveedor_id,lote,unidades,piezas,
                   usuario,observaciones,source_key)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                   ON DUPLICATE KEY UPDATE tipo=VALUES(tipo),fecha=VALUES(fecha),
                   producto_id=VALUES(producto_id),proveedor_id=VALUES(proveedor_id),
                   lote=VALUES(lote),unidades=VALUES(unidades),piezas=VALUES(piezas),
                   usuario=VALUES(usuario),observaciones=VALUES(observaciones)""",
                (movement_id, tipo, _parse_datetime(movement.get("fecha")),
                 str(movement["productoId"]) if movement.get("productoId") not in (None, "") else None,
                 str(movement["proveedorId"]) if movement.get("proveedorId") not in (None, "") else None,
                 movement.get("lote") or None, _number(movement.get("unidades")),
                 _number(movement.get("piezas")), movement.get("usuario") or None,
                 movement.get("observaciones") or movement.get("obs") or None, source_key),
            )

        stage = "habladores"
        cursor.execute("DELETE FROM habladores")
        for index, item in enumerate(state.get("habladores", [])):
            item_id = str(item.get("id")) if isinstance(item, dict) and item.get("id") else f"hab-{index}"
            cursor.execute("INSERT INTO habladores(id,datos) VALUES (%s,%s)",
                           (item_id, json.dumps(item, ensure_ascii=False)))

        stage = "conteo físico"
        count = _as_dict(state.get("conteoFisico"))
        cursor.execute(
            """INSERT INTO conteos_fisicos(id,encargado,fecha_inicio,fecha_actualizacion,fecha_finalizacion,
               finalizado,tipo,casilleros_base,datos_adicionales)
               VALUES ('actual',%s,%s,%s,%s,%s,%s,%s,%s)
               ON DUPLICATE KEY UPDATE encargado=VALUES(encargado),fecha_inicio=VALUES(fecha_inicio),
               fecha_actualizacion=VALUES(fecha_actualizacion),fecha_finalizacion=VALUES(fecha_finalizacion),
               finalizado=VALUES(finalizado),tipo=VALUES(tipo),casilleros_base=VALUES(casilleros_base),
               datos_adicionales=VALUES(datos_adicionales)""",
            (count.get("encargado") or None, _parse_datetime(count.get("fechaInicio")),
             _parse_datetime(count.get("fechaActualizacion")), _parse_datetime(count.get("fechaFinalizacion")),
             bool(count.get("finalizado")), count.get("tipo") or None,
             json.dumps(count.get("casillerosBase") or [], ensure_ascii=False),
             json.dumps({k: v for k, v in count.items() if k not in (
                 "encargado","fechaInicio","fechaActualizacion","fechaFinalizacion","finalizado","tipo",
                 "casillerosBase","registros")}, ensure_ascii=False)),
        )
        cursor.execute("DELETE FROM conteo_registros WHERE conteo_id='actual'")
        for index, record in enumerate(count.get("registros", [])):
            record_id = str(record.get("id")) if isinstance(record, dict) and record.get("id") else f"con-{index}"
            cursor.execute("INSERT INTO conteo_registros(id,conteo_id,datos) VALUES (%s,'actual',%s)",
                           (record_id, json.dumps(record, ensure_ascii=False)))

        if commit:
            conn.commit()
    except Exception as exc:
        conn.rollback()
        raise RuntimeError(f"Error al migrar {stage}: {exc}") from exc
    finally:
        cursor.close()
        if own_connection:
            conn.close()


def save_state(state):
    if MYSQL_MODE:
        _save_mysql_state(state)
    else:
        raise RuntimeError(
            "MySQL no está configurado. El sistema no guarda datos en data_store.json."
        )


def migrate_json_file(json_path=DATA_FILE):
    path = Path(json_path).resolve()
    if not path.is_file():
        raise RuntimeError(f"No existe el archivo JSON: {path}")
    raw = path.read_bytes()
    sha256 = hashlib.sha256(raw).hexdigest()
    with path.open("r", encoding="utf-8") as file:
        state = json.load(file)
    _validate_json_state(state)

    backup_dir = path.parent / "backups"
    backup_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    backup_path = backup_dir / f"{path.stem}.{stamp}.backup.json"
    shutil.copy2(path, backup_path)
    print(f"Copia de seguridad creada: {backup_path}")

    conn = _get_connection()
    cursor = conn.cursor()
    try:
        _save_mysql_state(state, conn=conn, commit=False)
        cursor.execute(
            """INSERT INTO migracion_archivos(archivo,respaldo,hash_sha256,inserted_rows,updated_rows,completed_at)
               VALUES (%s,%s,%s,%s,%s,%s)
               ON DUPLICATE KEY UPDATE respaldo=VALUES(respaldo),completed_at=VALUES(completed_at)""",
            (str(path), str(backup_path), sha256,
             len(state.get("productos", [])) + len(state.get("recepciones", [])),
             len(state.get("despachos", [])) + len(state.get("historial", [])),
             datetime.now()),
        )
        conn.commit()
        print("Migración completada en una sola transacción.")
        return {"backup": str(backup_path), "sha256": sha256}
    except Exception:
        conn.rollback()
        raise
    finally:
        cursor.close()
        conn.close()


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

    proveedores = [item for item in proveedores if isinstance(item, dict)]
    clientes = [item for item in clientes if isinstance(item, dict)]
    choferes = [item for item in choferes if isinstance(item, dict)]
    recepciones = [item for item in recepciones if isinstance(item, dict)]
    despachos = [item for item in despachos if isinstance(item, dict)]
    historial = [item for item in historial if isinstance(item, dict)]
    wms["productos"] = [item for item in wms["productos"] if isinstance(item, dict)]
    wms["inventario"] = [item for item in wms["inventario"] if isinstance(item, dict)]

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
    for product in list(wms["productos"]):
        if product.get("componenteProveedor") or product.get("inventarioLegacy"):
            continue
        supplier_id = str(product.get("proveedorId") or "")
        supplier = supplier_by_id.get(supplier_id, {})
        materials = supplier.get("materialesRetornables") or {}
        component_specs = (
            ("marcoMetalico", "Marco metálico", "cantidadMarcosMetalicos", product.get("usaMarcoMetalico") is True),
            ("madera", "Madera", "cantidadMaderas", product.get("usaPaletaMadera") is True),
        )
        for tipo, etiqueta, cantidad_campo, seleccionado in component_specs:
            cantidad_por_unidad = int(product.get(cantidad_campo) or 0)
            if not seleccionado and cantidad_por_unidad <= 0:
                continue
            code = str(materials.get(tipo) or "").strip().upper()
            if not code:
                continue
            existing_component = components_by_supplier.get(supplier_id, {}).get(tipo)
            if existing_component:
                continue
            component_id = f"comp-{supplier_id}-{tipo}-{code}"
            component = {
                "id": component_id,
                "codigo": code,
                "nombre": f"{etiqueta} {supplier.get('abrev', '')} ({code})".strip(),
                "proveedorId": supplier_id,
                "componenteProveedor": True,
                "tipoComponente": tipo,
                "piezasPorPaleta": 1,
                "unidadInventario": "pieza",
                "componentes": {},
                "tienePaleta": False,
                "apilable": False,
            }
            wms["productos"].append(component)
            components_by_supplier.setdefault(supplier_id, {})[tipo] = component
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

    # Rebuild missing returnable component balances from reception/dispatch documents.
    # This keeps the previous flow intact even if an older client payload omitted
    # component inventory entries, but never adds a second balance for a component
    # that was already loaded by the WMS inventory.
    component_ids_in_inventory = set()
    for item in inventory.values():
        if not isinstance(item, dict):
            continue
        if item.get("idProducto") is not None:
            component_ids_in_inventory.add(str(item.get("idProducto")))
        for lot in (item.get("lotes") or {}).values():
            if isinstance(lot, dict) and lot.get("productoId") is not None:
                component_ids_in_inventory.add(str(lot.get("productoId")))

    component_by_id = {
        str(product.get("id")): product
        for product in converted_products
        if product.get("componenteProveedor") is True
    }
    component_balances = {}
    for receipt in recepciones:
        for lot in receipt.get("lotes", []):
            if not isinstance(lot, dict) or not lot.get("tipoComponente"):
                continue
            component_id = str(lot.get("productoId") or "")
            component = component_by_id.get(component_id)
            if not component:
                component = components_by_supplier.get(
                    str(lot.get("proveedorId") or ""),
                    {},
                ).get(lot.get("tipoComponente"))
                if component:
                    component_id = str(component.get("id") or "")
                    component = next(
                        (item for item in converted_products if str(item.get("id")) == component_id),
                        component,
                    )
            if not component:
                continue
            key = (
                str(lot.get("proveedorId") or component.get("proveedorId") or ""),
                str(lot.get("loteProveedor") or "").upper(),
                str(lot.get("loteProduccion") or "").upper(),
                component_id,
            )
            component_balances[key] = component_balances.get(key, 0) + max(
                0, float(lot.get("cantidadUnidades") or lot.get("totalPiezas") or 0)
            )
    for dispatch in despachos:
        for lot in dispatch.get("lotes", []):
            if not isinstance(lot, dict) or not lot.get("tipoComponente"):
                continue
            component_id = str(lot.get("productoId") or "")
            component = component_by_id.get(component_id)
            if not component:
                component = components_by_supplier.get(
                    str(lot.get("proveedorId") or ""),
                    {},
                ).get(lot.get("tipoComponente"))
                if component:
                    component_id = str(component.get("id") or "")
                    component = next(
                        (item for item in converted_products if str(item.get("id")) == component_id),
                        component,
                    )
            if not component:
                continue
            key = (
                str(lot.get("proveedorId") or component.get("proveedorId") or ""),
                str(lot.get("loteProveedor") or "").upper(),
                str(lot.get("loteProduccion") or "").upper(),
                component_id,
            )
            component_balances[key] = component_balances.get(key, 0) - max(
                0, float(lot.get("cantidadUnidades") or lot.get("totalPiezas") or 0)
            )

    for (provider_id, provider_lot, production_lot, component_id), balance in component_balances.items():
        if component_id in component_ids_in_inventory:
            continue
        balance = max(0, balance)
        if balance <= 0:
            continue
        component = component_by_id[component_id]
        name = str(component.get("nombre") or "").strip()
        normalized_name = name.casefold()
        if not normalized_name:
            continue
        if normalized_name not in inventory:
            inventory[normalized_name] = (
                normalized_name,
                {"nombre": name, "cantidad": 0, "totalPiezas": 0, "lotes": {}, "idProducto": component_id},
            )
        _, target = inventory[normalized_name]
        lot_key = f"{provider_lot}|{production_lot}" + (f"|{provider_id}" if provider_id else "")
        existing_lot = target["lotes"].get(lot_key)
        if existing_lot:
            existing_lot["cantidadPaletas"] = max(
                float(existing_lot.get("cantidadPaletas") or 0),
                balance,
            )
            existing_lot["cantidadUnidades"] = existing_lot["cantidadPaletas"]
            existing_lot["totalPiezas"] = max(
                float(existing_lot.get("totalPiezas") or 0),
                balance,
            )
        else:
            target["lotes"][lot_key] = {
                "productoId": component_id,
                "proveedorId": provider_id,
                "loteProveedor": provider_lot,
                "loteProduccion": production_lot,
                "cantidadPaletas": balance,
                "cantidadUnidades": balance,
                "totalPiezas": balance,
                "unidad": "pieza",
            }
        target["cantidad"] = sum(float(lot.get("cantidadUnidades", lot.get("cantidadPaletas", 0)) or 0) for lot in target["lotes"].values())
        target["totalPiezas"] = sum(float(lot.get("totalPiezas", 0) or 0) for lot in target["lotes"].values())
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
        previous_count = _as_dict(production.get("conteoFisico"))
        previous_entries = {
            str(item.get("id")): item
            for item in previous_count.get("registros", [])
            if isinstance(item, dict)
        }
        count_records = count.get("registros", [])
        if not isinstance(count_records, list):
            count_records = []
        previous_count.update({
            "finalizado": bool(count.get("finalizado")),
            "fechaFinalizacion": count.get("fechaFinalizacion"),
            "casillerosBase": deepcopy(count.get("casillerosBase") or []),
            "registros": [
                {
                    **deepcopy(previous_entries.get(str(record.get("id")), {})),
                    **deepcopy(record),
                }
                for record in count_records
                if isinstance(record, dict)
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


@app.route('/favicon.ico')
def favicon():
    return ('', 204)


@app.route('/<path:path>')
def static_proxy(path):
    if os.path.isfile(path):
        response = send_from_directory('.', path)
        if str(path).lower().endswith(('.html', '.js', '.css')):
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        return response
    return send_from_directory('.', 'index.html')


@app.route('/api/health', methods=['GET'])
def health():
    if MYSQL_MODE:
        try:
            conn = _get_connection()
            with conn.cursor() as cursor:
                cursor.execute("SELECT 1")
                cursor.fetchone()
            conn.close()
            return jsonify({"status": "ok", "backend": "mysql"})
        except Exception as exc:
            return jsonify({"status": "error", "backend": "mysql", "message": str(exc)}), 503
    return jsonify({"status": "ok", "backend": "json", "warning": "MySQL no está configurado"})


@app.route('/api/state', methods=['GET'])
def get_state():
    try:
        light = str(request.args.get("light", "")).strip().lower() in ("1", "true", "yes")
        state = load_state(include_habladores=not light)
        if light:
            state.pop("habladores", None)
        response = jsonify(state)
        response.headers["X-State-Light"] = "1" if light else "0"
        return response
    except Exception as exc:
        app.logger.exception("Error al leer el estado")
        return jsonify({"status": "error", "message": str(exc)}), 500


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
        "conteoFisico": _as_dict(payload.get("conteoFisico", DEFAULT_STATE["conteoFisico"])),
    }

    try:
        save_state(state)
        return jsonify({"status": "ok", "backend": "mysql" if MYSQL_MODE else "json"})
    except Exception as exc:
        app.logger.exception("Error al guardar el estado")
        return jsonify({"status": "error", "message": str(exc)}), 500


@app.route('/api/wms-state', methods=['POST'])
def save_wms_state_endpoint():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict) or not isinstance(payload.get("wms"), dict):
        return jsonify({"status": "error", "message": "El estado WMS enviado no es válido."}), 400
    try:
        state = _merge_wms_state(load_state(include_habladores=False), payload["wms"])
    except (TypeError, ValueError, KeyError, RuntimeError) as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400
    try:
        save_state(state)
        return jsonify({"status": "ok", "backend": "mysql" if MYSQL_MODE else "json"})
    except Exception as exc:
        app.logger.exception("Error al guardar el estado WMS")
        return jsonify({"status": "error", "message": str(exc)}), 500


@app.route('/api/admin/cleanup', methods=['POST'])
def admin_cleanup_endpoint():
    payload = request.get_json(silent=True) or {}
    username = str(payload.get("username") or "").strip()
    password = str(payload.get("password") or "").strip()
    conn = None

    if not username or not password:
        return jsonify({"status": "error", "message": "Usuario y contraseña son obligatorios."}), 401

    admin_password = str(os.environ.get("ADMIN_PASSWORD", "ADMIN123")).strip()
    fallback_admins = {
        "Luis Martinez": "luis123",
        "Mariangel Arevalo": "mariangel123",
    }

    try:
        conn = _get_connection()
        with conn.cursor() as cursor:
            cursor.execute(
                "SELECT nombre, usuario, rol FROM usuarios WHERE activo=TRUE "
                "AND (nombre=%s OR usuario=%s)",
                (username, username),
            )
            user = cursor.fetchone()

        authorized = (
            password == admin_password
            and (
                username in fallback_admins
                or (
                    user is not None
                    and str(user.get("rol") or "").casefold() == "admin"
                )
            )
        )
        if not authorized:
            authorized = fallback_admins.get(username) == password
        if not authorized:
            conn.close()
            return jsonify({"status": "error", "message": "Solo un administrador autorizado puede depurar el sistema."}), 403

        with conn.cursor() as cursor:
            cursor.execute("SET FOREIGN_KEY_CHECKS=0")
            cursor.execute("DELETE FROM productos WHERE componente_proveedor=TRUE AND id LIKE 'comp-prov-prov-%'")
            tables = (
                "despacho_detalles",
                "recepcion_detalles",
                "conteo_registros",
                "movimientos",
                "inventario_paletas",
                "inventario_lotes",
                "despachos",
                "recepciones",
                "conteos_fisicos",
                "habladores",
                "choferes",
                "destinos",
            )
            for table in tables:
                cursor.execute(f"DELETE FROM {table}")
            cursor.execute("SET FOREIGN_KEY_CHECKS=1")
        conn.commit()
        conn.close()
        return jsonify({"status": "ok", "message": "Sistema depurado correctamente."})
    except Exception as exc:
        try:
            conn.rollback()
            conn.close()
        except Exception:
            pass
        app.logger.exception("Error al depurar el sistema")
        return jsonify({"status": "error", "message": str(exc)}), 500


if __name__ == '__main__':
    if "--migrate-json" in sys.argv:
        try:
            migrate_json_file(DATA_FILE)
        except Exception as exc:
            print(f"ERROR DE MIGRACIÓN: {exc}", file=sys.stderr)
            sys.exit(1)
        sys.exit(0)
    if "--validate-json" in sys.argv:
        try:
            with open(DATA_FILE, "r", encoding="utf-8") as file:
                state = json.load(file)
            _validate_json_state(state)
            print("Validación JSON exitosa; no se modificaron datos.")
        except Exception as exc:
            print(f"ERROR DE VALIDACIÓN: {exc}", file=sys.stderr)
            sys.exit(1)
        sys.exit(0)
    if not MYSQL_MODE:
        print(
            "ERROR: MySQL no está configurado. Defina MYSQL_USER, MYSQL_PASSWORD "
            "y MYSQL_DATABASE antes de iniciar el servidor.",
            file=sys.stderr,
        )
        sys.exit(1)
    port = int(os.environ.get('PORT', 8000))
    app.run(host='0.0.0.0', port=port)
