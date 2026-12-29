# Operaciones Guaracarumbo

Aplicación web para recepción, despacho, inventario, trazabilidad y conteo físico.

## Requisitos

- Windows 10/11
- Python 3.10 o superior
- MySQL 8.0 o superior
- MySQL Workbench (para revisar/importar el modelo)

Instale las dependencias:

```bat
py -3 -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
```

## Importar el esquema

El archivo `guaracarumbo_Db.mwb` existe, pero fue creado como modelo vacío sin tablas. El archivo importable exportado es `schema_almacen.sql`.

Puede importar el SQL desde MySQL Workbench:

1. Abra MySQL Workbench y conéctese como administrador.
2. Seleccione **Server > Data Import** o abra una nueva consulta.
3. Abra `schema_almacen.sql` y ejecute todo el archivo.
4. Confirme que existe la base `guaracarumbo_Db` y sus tablas.

También puede importar desde la consola:

```bat
mysql.exe -u root -p < "C:\Users\luisa\OneDrive\Documents\Proyectos\guaracarumbo\schema_almacen.sql"
```

El script crea el esquema con `utf8mb4_unicode_ci`, InnoDB, índices, claves foráneas, restricciones `UNIQUE` y reglas `CHECK`.

## Crear el usuario de aplicación

Ejecute como administrador de MySQL y cambie la contraseña de ejemplo:

```sql
CREATE USER IF NOT EXISTS 'guaracarumbo_app'@'localhost'
IDENTIFIED BY 'CAMBIE_ESTA_CONTRASEÑA';

GRANT SELECT, INSERT, UPDATE, DELETE
ON guaracarumbo_Db.* TO 'guaracarumbo_app'@'localhost';

FLUSH PRIVILEGES;
```

Si el servidor de Python se ejecuta en otra máquina, cree el usuario con la IP o `%` correspondiente y limite el acceso en el firewall.

## Configuración de Windows

Puede usar `start_server.bat`:

```bat
cd /d C:\Users\luisa\OneDrive\Documents\Proyectos\guaracarumbo
start_server.bat
```

El archivo solicita el usuario y contraseña de MySQL si no están definidos como variables de entorno. Variables admitidas:

- `MYSQL_HOST`
- `MYSQL_PORT`
- `MYSQL_USER`
- `MYSQL_PASSWORD`
- `MYSQL_DATABASE`
- `PORT` (8000 por defecto)

Ejemplo manual:

```bat
set "MYSQL_HOST=localhost"
set "MYSQL_PORT=3306"
set "MYSQL_USER=guaracarumbo_app"
set "MYSQL_PASSWORD=CAMBIE_ESTA_CONTRASEÑA"
set "MYSQL_DATABASE=guaracarumbo_Db"
set "PORT=8000"
.venv\Scripts\python.exe server.py
```

## Copia de seguridad y migración

Antes de actualizar o migrar datos, cree siempre una copia de seguridad manual:

```bat
for /f "tokens=1-3 delims=/ " %a in ('date /t') do set "D=%a-%b-%c"
copy /y data_store.json "backups\data_store.%D%.backup.json"
```

La migración valida el JSON, crea otra copia automática con fecha/hora, valida IDs duplicados y relaciones entre productos, proveedores y documentos, y ejecuta todo dentro de una transacción.

```bat
.venv\Scripts\python.exe server.py --validate-json
.venv\Scripts\python.exe server.py --migrate-json
```

La migración puede ejecutarse varias veces sin duplicar registros de movimientos ni catálogos. La copia automática queda en `backups\`.

Si el JSON contiene referencias a IDs inexistentes, la migración se detiene y hace rollback sin modificar el estado MySQL.

## Verificar conexión y backend

Prueba técnica:

```bat
curl.exe http://localhost:8000/api/health
```

El resultado esperado cuando MySQL está activo es:

```json
{"backend":"mysql","status":"ok"}
```

Si MySQL está configurado y falla, `/api/health` devuelve `503` y `backend=mysql`; el servidor no cambia silenciosamente al JSON.

Sin variables MySQL, el sistema puede conservar temporalmente `data_store.json` solo como modo de compatibilidad. Para producción, configure las cinco variables y use migración.

## Respaldar la base MySQL

```bat
mysqldump.exe -u guaracarumbo_app -p --routines --triggers guaracarumbo_Db > guaracarumbo_Db.backup.sql
```

## Operación

- Inicio normal: `start_server.bat`
- Migración: `start_server.bat --migrate`
- Validación JSON: `start_server.bat --validate`
- Interfaz: `http://localhost:8000/`
