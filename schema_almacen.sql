CREATE DATABASE IF NOT EXISTS guaracarumbo_Db
    CHARACTER SET utf8mb4
    COLLATE utf8mb4_unicode_ci;

USE guaracarumbo_Db;

CREATE TABLE IF NOT EXISTS proveedores (
    id VARCHAR(64) NOT NULL,
    nombre VARCHAR(255) NOT NULL,
    abreviacion VARCHAR(30) NULL,
    materiales_retornables JSON NULL,
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_proveedores_abreviacion (abreviacion),
    KEY ix_proveedores_nombre (nombre)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tipos_proveedor (
    codigo VARCHAR(30) NOT NULL,
    PRIMARY KEY (codigo)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS clientes (
    id VARCHAR(64) NOT NULL,
    nombre VARCHAR(255) NOT NULL,
    abreviacion VARCHAR(30) NULL,
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_clientes_abreviacion (abreviacion),
    KEY ix_clientes_nombre (nombre)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS choferes (
    id VARCHAR(64) NOT NULL,
    nombre VARCHAR(255) NOT NULL,
    cedula VARCHAR(50) NULL,
    placa VARCHAR(30) NULL,
    empresa VARCHAR(255) NULL,
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_choferes_cedula (cedula),
    KEY ix_choferes_nombre (nombre)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS destinos (
    id VARCHAR(64) NOT NULL,
    nombre VARCHAR(255) NOT NULL,
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_destinos_nombre (nombre)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS usuarios (
    id VARCHAR(64) NOT NULL,
    nombre VARCHAR(255) NOT NULL,
    usuario VARCHAR(100) NULL,
    rol VARCHAR(50) NOT NULL DEFAULT 'operador',
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_usuarios_usuario (usuario)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS productos (
    id VARCHAR(64) NOT NULL,
    codigo VARCHAR(100) NULL,
    nombre VARCHAR(255) NOT NULL,
    descripcion VARCHAR(1000) NULL,
    proveedor_id VARCHAR(64) NULL,
    piezas_por_paleta DECIMAL(12,3) NOT NULL DEFAULT 1,
    piezas_por_caja DECIMAL(12,3) NOT NULL DEFAULT 0,
    permite_despacho_por_caja BOOLEAN NOT NULL DEFAULT FALSE,
    tiene_paleta BOOLEAN NOT NULL DEFAULT TRUE,
    apilable BOOLEAN NOT NULL DEFAULT TRUE,
    componente_json JSON NULL,
    tipo_componente VARCHAR(50) NULL,
    componente_proveedor BOOLEAN NOT NULL DEFAULT FALSE,
    formato_lote_proveedor VARCHAR(100) NULL,
    formato_lote_produccion VARCHAR(100) NULL,
    unidad_inventario VARCHAR(30) NOT NULL DEFAULT 'paleta',
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY ix_productos_nombre (nombre),
    KEY ix_productos_codigo (codigo),
    KEY ix_productos_proveedor (proveedor_id),
    CONSTRAINT fk_productos_proveedor FOREIGN KEY (proveedor_id)
        REFERENCES proveedores(id) ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT chk_productos_piezas_paleta CHECK (piezas_por_paleta >= 0),
    CONSTRAINT chk_productos_piezas_caja CHECK (piezas_por_caja >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ubicaciones (
    id VARCHAR(20) NOT NULL,
    ala TINYINT UNSIGNED NOT NULL,
    zona TINYINT UNSIGNED NOT NULL,
    casillero CHAR(3) NOT NULL,
    nivel TINYINT UNSIGNED NOT NULL,
    permite_apilamiento BOOLEAN NOT NULL DEFAULT FALSE,
    estado ENUM('Disponible','Ocupado','Inhabilitado') NOT NULL DEFAULT 'Disponible',
    PRIMARY KEY (id),
    UNIQUE KEY uq_ubicacion_nivel (ala,zona,casillero,nivel),
    CONSTRAINT chk_ubicacion_ala CHECK (ala BETWEEN 1 AND 3),
    CONSTRAINT chk_ubicacion_zona CHECK (zona BETWEEN 1 AND 3),
    CONSTRAINT chk_ubicacion_nivel CHECK (nivel IN (1,2))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS inventario_lotes (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    nombre VARCHAR(255) NOT NULL,
    producto_id VARCHAR(64) NULL,
    proveedor_id VARCHAR(64) NULL,
    lote_proveedor VARCHAR(100) NOT NULL DEFAULT '',
    lote_produccion VARCHAR(100) NOT NULL DEFAULT '',
    cantidad DECIMAL(18,3) NOT NULL DEFAULT 0,
    cantidad_unidades DECIMAL(18,3) NOT NULL DEFAULT 0,
    total_piezas DECIMAL(18,3) NOT NULL DEFAULT 0,
    unidad VARCHAR(30) NOT NULL DEFAULT 'paleta',
    observaciones VARCHAR(1000) NULL,
    ultima_actualizacion DATETIME NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_inventario_lote (producto_id,proveedor_id,lote_proveedor,lote_produccion),
    KEY ix_inventario_nombre (nombre),
    KEY ix_inventario_lotes (lote_proveedor,lote_produccion),
    CONSTRAINT fk_inventario_producto FOREIGN KEY (producto_id)
        REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_inventario_proveedor FOREIGN KEY (proveedor_id)
        REFERENCES proveedores(id) ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT chk_inventario_cantidad CHECK (cantidad >= 0),
    CONSTRAINT chk_inventario_unidades CHECK (cantidad_unidades >= 0),
    CONSTRAINT chk_inventario_piezas CHECK (total_piezas >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS inventario_paletas (
    id_paleta VARCHAR(64) NOT NULL,
    ubicacion_id VARCHAR(20) NULL,
    producto_id VARCHAR(64) NULL,
    lote_proveedor VARCHAR(100) NOT NULL DEFAULT '',
    lote_produccion VARCHAR(100) NOT NULL DEFAULT '',
    piezas_contadas BIGINT UNSIGNED NOT NULL DEFAULT 0,
    fecha_ingreso DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    requiere_reimpresion BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (id_paleta),
    UNIQUE KEY uq_inventario_ubicacion (ubicacion_id),
    KEY ix_inventario_paleta_producto (producto_id,lote_proveedor,lote_produccion),
    CONSTRAINT fk_inventario_paleta_ubicacion FOREIGN KEY (ubicacion_id)
        REFERENCES ubicaciones(id) ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_inventario_paleta_producto FOREIGN KEY (producto_id)
        REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS recepciones (
    id VARCHAR(64) NOT NULL,
    numero_recepcion VARCHAR(100) NOT NULL,
    fecha DATETIME NULL,
    fecha_factura DATETIME NULL,
    numero_factura VARCHAR(100) NULL,
    numero_sap VARCHAR(100) NULL,
    numero_embarque VARCHAR(100) NULL,
    total_paletas DECIMAL(18,3) NOT NULL DEFAULT 0,
    total_piezas DECIMAL(18,3) NOT NULL DEFAULT 0,
    datos_adicionales JSON NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_recepcion_numero (numero_recepcion),
    KEY ix_recepcion_fecha (fecha),
    KEY ix_recepcion_factura (numero_factura)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS recepcion_detalles (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    recepcion_id VARCHAR(64) NOT NULL,
    producto_id VARCHAR(64) NULL,
    proveedor_id VARCHAR(64) NULL,
    lote_proveedor VARCHAR(100) NOT NULL DEFAULT '',
    lote_produccion VARCHAR(100) NOT NULL DEFAULT '',
    cantidad_unidades DECIMAL(18,3) NOT NULL DEFAULT 0,
    cantidad_paletas DECIMAL(18,3) NOT NULL DEFAULT 0,
    total_piezas DECIMAL(18,3) NOT NULL DEFAULT 0,
    unidad VARCHAR(30) NOT NULL DEFAULT 'paleta',
    tipo_componente VARCHAR(50) NULL,
    producto_principal VARCHAR(255) NULL,
    observaciones VARCHAR(1000) NULL,
    PRIMARY KEY (id),
    KEY ix_recepcion_detalle_lotes (lote_proveedor,lote_produccion),
    CONSTRAINT fk_recepcion_detalle_recepcion FOREIGN KEY (recepcion_id)
        REFERENCES recepciones(id) ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_recepcion_detalle_producto FOREIGN KEY (producto_id)
        REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_recepcion_detalle_proveedor FOREIGN KEY (proveedor_id)
        REFERENCES proveedores(id) ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT chk_recepcion_unidades CHECK (cantidad_unidades >= 0),
    CONSTRAINT chk_recepcion_paletas CHECK (cantidad_paletas >= 0),
    CONSTRAINT chk_recepcion_piezas CHECK (total_piezas >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS despachos (
    id VARCHAR(64) NOT NULL,
    numero_despacho VARCHAR(100) NOT NULL,
    fecha DATETIME NULL,
    numero_pedido VARCHAR(100) NULL,
    numero_entrega VARCHAR(100) NULL,
    chofer_id VARCHAR(64) NULL,
    chofer_nombre VARCHAR(255) NULL,
    chofer_cedula VARCHAR(50) NULL,
    placa VARCHAR(30) NULL,
    empresa_transportista VARCHAR(255) NULL,
    destino_id VARCHAR(64) NULL,
    destino_nombre VARCHAR(255) NULL,
    guia JSON NULL,
    precintos JSON NULL,
    total_paletas DECIMAL(18,3) NOT NULL DEFAULT 0,
    total_unidades DECIMAL(18,3) NOT NULL DEFAULT 0,
    total_piezas DECIMAL(18,3) NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_despacho_numero (numero_despacho),
    KEY ix_despacho_fecha (fecha),
    KEY ix_despacho_destino (destino_id),
    CONSTRAINT fk_despachos_chofer FOREIGN KEY (chofer_id)
        REFERENCES choferes(id) ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_despachos_destino FOREIGN KEY (destino_id)
        REFERENCES destinos(id) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS despacho_detalles (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    despacho_id VARCHAR(64) NOT NULL,
    producto_id VARCHAR(64) NULL,
    proveedor_id VARCHAR(64) NULL,
    lote_proveedor VARCHAR(100) NOT NULL DEFAULT '',
    lote_produccion VARCHAR(100) NOT NULL DEFAULT '',
    cantidad_unidades DECIMAL(18,3) NOT NULL DEFAULT 0,
    cantidad_paletas DECIMAL(18,3) NOT NULL DEFAULT 0,
    total_piezas DECIMAL(18,3) NOT NULL DEFAULT 0,
    unidad VARCHAR(30) NOT NULL DEFAULT 'paleta',
    tipo_componente VARCHAR(50) NULL,
    producto_principal VARCHAR(255) NULL,
    observaciones VARCHAR(1000) NULL,
    PRIMARY KEY (id),
    KEY ix_despacho_detalle_lotes (lote_proveedor,lote_produccion),
    CONSTRAINT fk_despacho_detalle_despacho FOREIGN KEY (despacho_id)
        REFERENCES despachos(id) ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_despacho_detalle_producto FOREIGN KEY (producto_id)
        REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_despacho_detalle_proveedor FOREIGN KEY (proveedor_id)
        REFERENCES proveedores(id) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS movimientos (
    id VARCHAR(64) NOT NULL,
    tipo VARCHAR(30) NOT NULL,
    fecha DATETIME NULL,
    producto_id VARCHAR(64) NULL,
    proveedor_id VARCHAR(64) NULL,
    lote VARCHAR(200) NULL,
    unidades DECIMAL(18,3) NOT NULL DEFAULT 0,
    piezas DECIMAL(18,3) NOT NULL DEFAULT 0,
    usuario VARCHAR(255) NULL,
    observaciones VARCHAR(1000) NULL,
    source_key VARCHAR(64) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_movimiento_source (source_key),
    KEY ix_movimientos_tipo_fecha (tipo,fecha),
    KEY ix_movimientos_producto (producto_id),
    CONSTRAINT fk_movimientos_producto FOREIGN KEY (producto_id)
        REFERENCES productos(id) ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_movimientos_proveedor FOREIGN KEY (proveedor_id)
        REFERENCES proveedores(id) ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT chk_movimientos_tipo CHECK (tipo IN ('recepcion','despacho','ajuste','conteo','otro')),
    CONSTRAINT chk_movimientos_unidades CHECK (unidades >= 0),
    CONSTRAINT chk_movimientos_piezas CHECK (piezas >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS habladores (
    id VARCHAR(64) NOT NULL,
    datos JSON NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS conteos_fisicos (
    id VARCHAR(64) NOT NULL DEFAULT 'actual',
    encargado VARCHAR(255) NULL,
    fecha_inicio DATETIME NULL,
    fecha_actualizacion DATETIME NULL,
    fecha_finalizacion DATETIME NULL,
    finalizado BOOLEAN NOT NULL DEFAULT FALSE,
    tipo VARCHAR(50) NULL,
    casilleros_base JSON NULL,
    datos_adicionales JSON NULL,
    PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS conteo_registros (
    id VARCHAR(64) NOT NULL,
    conteo_id VARCHAR(64) NOT NULL DEFAULT 'actual',
    datos JSON NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT fk_conteo_registro_conteo FOREIGN KEY (conteo_id)
        REFERENCES conteos_fisicos(id) ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS migracion_archivos (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    archivo VARCHAR(255) NOT NULL,
    respaldo VARCHAR(255) NOT NULL,
    hash_sha256 CHAR(64) NOT NULL,
    inserted_rows INT UNSIGNED NOT NULL DEFAULT 0,
    updated_rows INT UNSIGNED NOT NULL DEFAULT 0,
    started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at DATETIME NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_migracion_hash (hash_sha256)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
