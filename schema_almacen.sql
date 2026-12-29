CREATE TABLE IF NOT EXISTS ubicaciones (
    id_ubicacion VARCHAR(20) NOT NULL,
    ala TINYINT UNSIGNED NOT NULL,
    zona TINYINT UNSIGNED NOT NULL,
    casillero CHAR(3) NOT NULL,
    nivel TINYINT UNSIGNED NOT NULL,
    permite_apilamiento BOOLEAN NOT NULL DEFAULT FALSE,
    estado ENUM('Disponible', 'Ocupado', 'Inhabilitado') NOT NULL DEFAULT 'Disponible',
    PRIMARY KEY (id_ubicacion),
    UNIQUE KEY uq_ubicacion_nivel (ala, zona, casillero, nivel),
    CONSTRAINT chk_ubicacion_ala CHECK (ala BETWEEN 1 AND 3),
    CONSTRAINT chk_ubicacion_zona CHECK (zona BETWEEN 1 AND 3),
    CONSTRAINT chk_ubicacion_casillero CHECK (casillero REGEXP '^C(0[1-9]|[1-9][0-9])$'),
    CONSTRAINT chk_ubicacion_nivel CHECK (nivel IN (1, 2)),
    CONSTRAINT chk_ubicacion_codigo CHECK (
        id_ubicacion = CONCAT('A', ala, '-Z', zona, '-', casillero, '-N', nivel)
    ),
    CONSTRAINT chk_nivel_dos_inhabilitado CHECK (
        nivel = 1 OR permite_apilamiento = TRUE OR estado = 'Inhabilitado'
    )
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS inventario (
    id_paleta VARCHAR(64) NOT NULL,
    id_ubicacion VARCHAR(20) NOT NULL,
    codigo_producto VARCHAR(64) NOT NULL,
    lote_proveedor VARCHAR(100) NOT NULL DEFAULT '',
    lote_produccion VARCHAR(100) NOT NULL DEFAULT '',
    piezas_contadas BIGINT UNSIGNED NOT NULL DEFAULT 0,
    fecha_ingreso DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    requiere_reimpresion BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (id_paleta),
    UNIQUE KEY uq_inventario_ubicacion (id_ubicacion),
    KEY ix_inventario_producto_lotes (codigo_producto, lote_proveedor, lote_produccion),
    CONSTRAINT fk_inventario_ubicacion FOREIGN KEY (id_ubicacion)
        REFERENCES ubicaciones (id_ubicacion)
        ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB;

DELIMITER $$

CREATE PROCEDURE aplicar_conteo_paleta(
    IN p_id_paleta VARCHAR(64),
    IN p_id_ubicacion VARCHAR(20),
    IN p_codigo_producto VARCHAR(64),
    IN p_lote_proveedor VARCHAR(100),
    IN p_lote_produccion VARCHAR(100),
    IN p_piezas_contadas BIGINT UNSIGNED,
    IN p_fecha_ingreso DATETIME
)
BEGIN
    DECLARE v_ala TINYINT UNSIGNED;
    DECLARE v_zona TINYINT UNSIGNED;
    DECLARE v_casillero CHAR(3);
    DECLARE v_nivel TINYINT UNSIGNED;
    DECLARE v_permite_apilamiento BOOLEAN;
    DECLARE v_estado VARCHAR(20);
    DECLARE v_ubicacion_anterior VARCHAR(20);
    DECLARE v_nivel_uno_id VARCHAR(20);
    DECLARE v_nivel_uno_apilable BOOLEAN;
    DECLARE v_nivel_uno_ocupado INT DEFAULT 0;
    DECLARE v_nivel_dos_ocupado INT DEFAULT 0;
    DECLARE v_ubicacion_ocupada INT DEFAULT 0;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    SELECT ala, zona, casillero, nivel, permite_apilamiento, estado
      INTO v_ala, v_zona, v_casillero, v_nivel, v_permite_apilamiento, v_estado
      FROM ubicaciones
     WHERE id_ubicacion = p_id_ubicacion
     FOR UPDATE;

    SELECT MAX(id_ubicacion)
      INTO v_ubicacion_anterior
      FROM inventario
     WHERE id_paleta = p_id_paleta;

    IF v_estado = 'Inhabilitado' THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'La ubicación está inhabilitada';
    END IF;

    SELECT COUNT(*)
      INTO v_ubicacion_ocupada
      FROM inventario
     WHERE id_ubicacion = p_id_ubicacion
       AND id_paleta <> p_id_paleta;

    IF v_ubicacion_ocupada > 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'La ubicación ya está ocupada';
    END IF;

    IF v_nivel = 2 THEN
        IF v_permite_apilamiento = FALSE THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'El casillero no permite apilamiento';
        END IF;

        SELECT id_ubicacion, permite_apilamiento
          INTO v_nivel_uno_id, v_nivel_uno_apilable
          FROM ubicaciones
         WHERE ala = v_ala
           AND zona = v_zona
           AND casillero = v_casillero
           AND nivel = 1
         FOR UPDATE;

        IF v_nivel_uno_apilable = FALSE THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'El Nivel 1 no permite apilamiento';
        END IF;

        SELECT COUNT(*)
          INTO v_nivel_uno_ocupado
          FROM inventario
         WHERE id_ubicacion = v_nivel_uno_id
           AND id_paleta <> p_id_paleta;

        IF v_nivel_uno_ocupado = 0 THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'El Nivel 2 requiere el Nivel 1 ocupado';
        END IF;
    END IF;

    IF v_ubicacion_anterior IS NOT NULL AND v_ubicacion_anterior <> p_id_ubicacion THEN
        SELECT COUNT(*)
          INTO v_nivel_dos_ocupado
          FROM ubicaciones anterior
          JOIN ubicaciones nivel_dos
            ON nivel_dos.ala = anterior.ala
           AND nivel_dos.zona = anterior.zona
           AND nivel_dos.casillero = anterior.casillero
           AND nivel_dos.nivel = 2
          JOIN inventario i2 ON i2.id_ubicacion = nivel_dos.id_ubicacion
         WHERE anterior.id_ubicacion = v_ubicacion_anterior
           AND anterior.nivel = 1
           AND i2.id_paleta <> p_id_paleta;

        IF v_nivel_dos_ocupado > 0 THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'No se puede retirar Nivel 1 mientras Nivel 2 esté ocupado';
        END IF;
    END IF;

    INSERT INTO inventario (
        id_paleta, id_ubicacion, codigo_producto, lote_proveedor,
        lote_produccion, piezas_contadas, fecha_ingreso, requiere_reimpresion
    ) VALUES (
        p_id_paleta, p_id_ubicacion, p_codigo_producto,
        COALESCE(p_lote_proveedor, ''), COALESCE(p_lote_produccion, ''),
        p_piezas_contadas, COALESCE(p_fecha_ingreso, CURRENT_TIMESTAMP), TRUE
    )
    ON DUPLICATE KEY UPDATE
        requiere_reimpresion = requiere_reimpresion OR NOT (
            codigo_producto <=> VALUES(codigo_producto)
            AND lote_proveedor <=> VALUES(lote_proveedor)
            AND lote_produccion <=> VALUES(lote_produccion)
            AND piezas_contadas <=> VALUES(piezas_contadas)
        ),
        id_ubicacion = VALUES(id_ubicacion),
        codigo_producto = VALUES(codigo_producto),
        lote_proveedor = VALUES(lote_proveedor),
        lote_produccion = VALUES(lote_produccion),
        piezas_contadas = VALUES(piezas_contadas);

    IF v_ubicacion_anterior IS NOT NULL AND v_ubicacion_anterior <> p_id_ubicacion THEN
        UPDATE ubicaciones
           SET estado = CASE
               WHEN EXISTS (SELECT 1 FROM inventario WHERE id_ubicacion = v_ubicacion_anterior) THEN 'Ocupado'
               ELSE 'Disponible'
           END
         WHERE id_ubicacion = v_ubicacion_anterior
           AND estado <> 'Inhabilitado';
    END IF;

    UPDATE ubicaciones
       SET estado = 'Ocupado'
     WHERE id_ubicacion = p_id_ubicacion;

    COMMIT;
END$$

DELIMITER ;
