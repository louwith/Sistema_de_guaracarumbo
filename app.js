// Gestión de Almacén - Almacenamiento y lógica

class RemoteSyncService {
    constructor(manager) {
        this.manager = manager;
        this.endpoint = '/api/state';
        this.syncTimer = null;
        this.isPushing = false;
        this.initialized = false;
        this.enabled = window.location.protocol !== 'file:';
    }

    get apiUrl() {
        try {
            const base = window.APP_CONFIG?.API_URL || window.location.origin;
            return `${base.replace(/\/$/, '')}${this.endpoint}`;
        } catch (error) {
            return `${window.location.origin}${this.endpoint}`;
        }
    }

    async initialize() {
        if (!this.enabled) return;
        try {
            const lightUrl = `${this.apiUrl}${this.apiUrl.includes('?') ? '&' : '?'}light=1`;
            const response = await fetch(lightUrl, { cache: 'no-store' });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const state = await response.json();
            this.applyStateToLocalStorage(state);
            this.initialized = true;
        } catch (error) {
            console.warn('No se pudo sincronizar con el servidor remoto. Se usará el almacenamiento local.', error);
        }
    }

    applyStateToLocalStorage(state) {
        if (!state || typeof state !== 'object') return;

        const map = {
            [this.manager.storageKey]: state.inventario ?? {},
            [this.manager.historialKey]: state.historial ?? [],
            [this.manager.productosKey]: state.productos ?? [],
            [this.manager.recepcionesKey]: state.recepciones ?? [],
            [this.manager.despachosKey]: state.despachos ?? [],
            [this.manager.tiposProveedorKey]: state.tiposProveedor ?? ['LTF', 'VLF'],
            [this.manager.choferesKey]: state.choferes ?? [],
            [this.manager.destinosKey]: state.destinos ?? [],
            [this.manager.proveedoresKey]: state.proveedores ?? (state.tiposProveedor ?? ['LTF', 'VLF']).map(abreviacion => ({ id: `legacy-${abreviacion}`, nombre: abreviacion, abreviacion })),
            [this.manager.clientesKey]: state.clientes ?? [],
            [this.manager.mapaAlmacenKey]: state.mapaAlmacen ?? { ubicaciones: [] },
            [this.manager.conteoFisicoKey]: state.conteoFisico ?? null,
        };

        Object.entries(map).forEach(([key, value]) => {
            try {
                localStorage.setItem(key, JSON.stringify(value));
            } catch (error) {
                console.error(`No se pudo escribir la clave ${key} al sincronizar`, error);
            }
        });
        if (Object.prototype.hasOwnProperty.call(state, 'habladores')) {
            try {
                localStorage.setItem(this.manager.habladoresKey, JSON.stringify(state.habladores ?? []));
            } catch (error) {
                console.error('No se pudo escribir la clave habladores al sincronizar', error);
            }
        }
    }

    schedulePush() {
        if (!this.enabled) return;
        if (this.isPushing) return;
        clearTimeout(this.syncTimer);
        this.syncTimer = setTimeout(() => this.pushState(), 800);
    }

    buildPayload() {
        return {
            inventario: this.manager.obtenerInventario(),
            historial: this.manager.obtenerHistorial(),
            productos: this.manager.obtenerProductos(),
            recepciones: this.manager.obtenerRecepciones(),
            despachos: this.manager.obtenerDespachos(),
            tiposProveedor: this.manager.obtenerTiposProveedor(),
            choferes: this.manager.obtenerChoferes(),
            destinos: this.manager.obtenerDestinos(),
            proveedores: this.manager.obtenerProveedores(),
            clientes: this.manager.obtenerClientes(),
            mapaAlmacen: this.manager.obtenerMapaAlmacen(),
            conteoFisico: this.manager.obtenerConteoFisico(),
            habladores: this.manager.obtenerHabladores()
        };
    }

    async pushState() {
        if (!this.enabled) return;
        const payload = this.buildPayload();
        this.isPushing = true;
        try {
            const response = await fetch(this.apiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }
        } catch (error) {
            console.warn('No se pudo guardar el estado en el servidor remoto. Se reintentará con las próximas operaciones.', error);
        } finally {
            this.isPushing = false;
        }
    }
}

class AlmacenManager {
    constructor() {
        this.storageKey = 'almacen_paletas';
        this.historialKey = 'historial_movimientos';
        this.productosKey = 'catalogo_productos';
        this.recepcionesKey = 'recepciones_completas';
        this.despachosKey = 'despachos_completos';
        this.tiposProveedorKey = 'tipos_proveedor';
        this.choferesKey = 'catalogo_choferes';
        this.destinosKey = 'catalogo_destinos';
        this.proveedoresKey = 'catalogo_proveedores';
        this.clientesKey = 'catalogo_clientes';
        this.mapaAlmacenKey = 'mapa_almacen';
        this.conteoFisicoKey = 'conteo_fisico';
        this.habladoresKey = 'habladores_app';
        this.usuarioActualKey = 'usuario_actual';
        this.productoEditando = null;
        this.proveedorEditandoId = null;
        this.historialRecepcionesPagina = 1;
        this.historialDespachosPagina = 1;
        this.registrosPorPagina = 50;
        this.choferEditando = null;
        this.destinoEditando = null;
        this.lotesTemporalRecepcion = []; // Lotes temporales para una recepción en proceso
        this.lotesTemporalDespacho = []; // Lotes temporales para un despacho en proceso
        this.usuarios = [
            { id: 1, nombre: 'Luis Martinez', usuario: 'luis.martinez', password: 'luis123', rol: 'admin' },
            { id: 2, nombre: 'Mariagenl Arevalo', usuario: 'mariangel.arevalo', password: 'mariangel123', rol: 'admin' },
            { id: 3, nombre: 'Encargado 1', usuario: 'encargado1', password: 'encargado123', rol: 'operador' }
        ];
        this.usuarioEditando = null;
        this.alertasActivas = [];
        this.remoteSync = new RemoteSyncService(this);
        this.init();
    }

    async init() {
        await this.remoteSync.initialize();
        this.cargarDatos();
        this.actualizarSelectUsuarios();
        this.setupEventListeners();
        this.verificarSesion();
        
        // Solo inicializar el resto si hay sesión activa
        const usuarioActual = this.obtenerUsuarioActual();
        if (usuarioActual) {
            this.inicializarAplicacion();
        }
    }

    inicializarAplicacion() {
        this.setupNavegacion();
        this.limpiarInventario();
        this.actualizarListaProductos();
        this.actualizarSelectInventario();
        this.actualizarInventario();
        this.actualizarHistorial();
        this.actualizarHistorialRecepciones();
        this.actualizarHistorialDespachos();
        this.actualizarSelectProductos();
        this.actualizarSelectProveedores();
        this.actualizarSelectProveedorProducto();
        this.actualizarListaProveedores();
        this.actualizarListaClientes();
        this.actualizarOpcionesClientes();
        this.actualizarTiposProveedorSelector();
        this.actualizarVistaPrevia();
        this.actualizarTablaChoferes();
        this.actualizarTablaDestinos();
        this.actualizarSelectChoferesDestinos();
        this.actualizarUsuarios();
        this.inicializarMapasYAlertas();
        this.configurarSelectoresVisuales();
        
        // Establecer fecha de factura por defecto
        const fechaFacturaInput = document.getElementById('fechaFactura');
        if (fechaFacturaInput && !fechaFacturaInput.value) {
            const hoy = new Date();
            fechaFacturaInput.value = hoy.toISOString().split('T')[0];
        }
    }

    // Almacenamiento Local
    obtenerInventario() {
        const data = localStorage.getItem(this.storageKey);
        return data ? JSON.parse(data) : {};
    }

    guardarInventario(inventario) {
        localStorage.setItem(this.storageKey, JSON.stringify(inventario));
        this.notificarCambioRemoto();
    }

    obtenerHistorial() {
        const data = localStorage.getItem(this.historialKey);
        return data ? JSON.parse(data) : [];
    }

    guardarHistorial(historial) {
        const historialLimitado = historial.slice(-1000);
        localStorage.setItem(this.historialKey, JSON.stringify(historialLimitado));
        this.notificarCambioRemoto();
    }

    obtenerProductos() {
        const data = localStorage.getItem(this.productosKey);
        return data ? JSON.parse(data) : [];
    }

    esProductoMarco(nombreProducto) {
        if (!nombreProducto) return false;
        const nombre = nombreProducto.toLowerCase();
        return nombre.includes('marco metálico') || nombre.includes('marco de madera');
    }

    guardarProductos(productos) {
        localStorage.setItem(this.productosKey, JSON.stringify(productos));
        this.notificarCambioRemoto();
    }

    obtenerRecepciones() {
        const data = localStorage.getItem(this.recepcionesKey);
        return data ? JSON.parse(data) : [];
    }

    guardarRecepciones(recepciones) {
        localStorage.setItem(this.recepcionesKey, JSON.stringify(recepciones));
        this.notificarCambioRemoto();
    }

    obtenerDespachos() {
        const data = localStorage.getItem(this.despachosKey);
        return data ? JSON.parse(data) : [];
    }

    guardarDespachos(despachos) {
        localStorage.setItem(this.despachosKey, JSON.stringify(despachos));
        this.notificarCambioRemoto();
    }

    obtenerTotalPaletasInventario() {
        const inventario = this.obtenerInventario();
        return Object.values(inventario || {}).reduce((total, item) => {
            if (!item || this.esProductoMarco(item.nombre)) return total;
            const producto = this.obtenerProductoPorNombre(item.nombre);
            if (producto && producto.tienePaleta === false) return total;
            const cantidad = item.cantidad ? item.cantidad : 0;
            return total + cantidad;
        }, 0);
    }

    obtenerTiposProveedor() {
        const data = localStorage.getItem(this.tiposProveedorKey);
        if (data) {
            return JSON.parse(data);
        }

        const tiposDefault = ['LTF', 'VLF'];
        this.guardarTiposProveedor(tiposDefault);
        return tiposDefault;
    }

    guardarTiposProveedor(tipos) {
        localStorage.setItem(this.tiposProveedorKey, JSON.stringify(tipos));
        this.notificarCambioRemoto();
    }

    obtenerChoferes() {
        const data = localStorage.getItem(this.choferesKey);
        return data ? JSON.parse(data) : [];
    }

    guardarChoferes(choferes) {
        localStorage.setItem(this.choferesKey, JSON.stringify(choferes));
        this.notificarCambioRemoto();
    }

    obtenerDestinos() {
        const data = localStorage.getItem(this.destinosKey);
        return data ? JSON.parse(data) : [];
    }

    guardarDestinos(destinos) {
        localStorage.setItem(this.destinosKey, JSON.stringify(destinos));
        this.notificarCambioRemoto();
    }

    obtenerProveedores() {
        const data = localStorage.getItem(this.proveedoresKey);
        if (data) return JSON.parse(data);
        const proveedores = this.obtenerTiposProveedor().map(abreviacion => ({
            id: `legacy-${abreviacion}`,
            nombre: abreviacion,
            abreviacion
        }));
        this.guardarProveedores(proveedores);
        return proveedores;
    }

    guardarProveedores(proveedores) {
        localStorage.setItem(this.proveedoresKey, JSON.stringify(proveedores));
        this.notificarCambioRemoto();
    }

    obtenerClientes() {
        const data = localStorage.getItem(this.clientesKey);
        return data ? JSON.parse(data) : [];
    }

    guardarClientes(clientes) {
        localStorage.setItem(this.clientesKey, JSON.stringify(clientes));
        this.notificarCambioRemoto();
    }

    obtenerProductoPorNombre(nombre, proveedorId = '', productoId = '') {
        const productos = this.obtenerProductos();
        if (productoId || productos.some(producto => String(producto.id) === String(nombre))) {
            return productos.find(producto => String(producto.id) === String(productoId || nombre));
        }
        return productos.find(producto => producto.nombre === nombre &&
            (!proveedorId || String(producto.proveedorId || '') === String(proveedorId)));
    }

    obtenerProductoSeleccionado(selectId) {
        const valor = document.getElementById(selectId)?.value || '';
        const productos = this.obtenerProductos();
        return productos.find(producto => String(producto.id) === String(valor)) ||
            productos.find(producto => producto.nombre === valor) || null;
    }

    obtenerUnidadProducto(producto) {
        if (producto?.unidadInventario) return producto.unidadInventario;
        return producto && producto.tienePaleta === false ? 'caja' : 'paleta';
    }

    obtenerExistenciaActualProducto(producto, productos = this.obtenerProductos()) {
        const clave = String(producto?.nombre || '').toLowerCase().trim();
        const item = this.obtenerInventario()[clave];
        if (!item) return 0;
        const lotes = Object.values(item.lotes || {});
        const productosMismoNombre = productos.filter(p => String(p.nombre || '').toLowerCase().trim() === clave);
        const lotesProducto = lotes.filter(lote => {
            if (lote.productoId != null) return String(lote.productoId) === String(producto.id);
            if (lote.proveedorId) return lote.proveedorId === producto.proveedorId;
            return productosMismoNombre.length === 1;
        });
        const cantidadLotes = lotesProducto.reduce((total, lote) =>
            total + Math.max(0, Number(lote.cantidadUnidades) || Number(lote.cantidadPaletas) || Number(lote.cantidad) || 0), 0
        );
        if (lotes.length) {
            const existenciaDirecta = producto.componenteProveedor ? Math.max(0, Number(item.piezasSinLote || 0)) : 0;
            return cantidadLotes + existenciaDirecta;
        }
        if (item.productoId != null && String(item.productoId) !== String(producto.id)) return 0;
        if (item.proveedorId && item.proveedorId !== producto.proveedorId) return 0;
        if (productosMismoNombre.length > 1 && !item.productoId && !item.proveedorId) return 0;
        return Math.max(0, Number(item.cantidad) || 0);
    }

    lotePerteneceAProducto(lote, item, producto, productos = this.obtenerProductos()) {
        if (!lote || !producto) return false;
        if (lote.productoId != null) return String(lote.productoId) === String(producto.id);
        if (lote.proveedorId) return String(lote.proveedorId) === String(producto.proveedorId || '');
        if (item?.idProducto != null) return String(item.idProducto) === String(producto.id);
        const mismoNombre = productos.filter(candidato =>
            String(candidato.nombre || '').toLowerCase().trim() === String(producto.nombre || '').toLowerCase().trim()
        );
        return mismoNombre.length === 1;
    }

    formatoLoteProducto(formato, fecha, cliente, proveedor) {
        const d = new Date(`${fecha}T00:00:00`);
        const valores = {
            ABR: proveedor?.abreviacion || '',
            DD: String(d.getDate()).padStart(2, '0'),
            MM: String(d.getMonth() + 1).padStart(2, '0'),
            YY: String(d.getFullYear()).slice(-2),
            YYYY: String(d.getFullYear()),
            D: String(this.obtenerDiaDelAnio(d)),
            DDD: String(this.obtenerDiaDelAnio(d)).padStart(3, '0'),
            CLIENTE: (cliente || '').toUpperCase()
        };
        return (formato || '').replace(/\{(ABR|DD|MM|YY|YYYY|D|DDD|CLIENTE)\}/g, (_, token) => valores[token] || '').toUpperCase();
    }

    notificarCambioRemoto() {
        if (this.remoteSync) {
            this.remoteSync.schedulePush();
        }
    }

    obtenerUsuarioActual() {
        const data = localStorage.getItem(this.usuarioActualKey);
        return data ? JSON.parse(data) : null;
    }

    guardarUsuarioActual(usuario) {
        if (usuario) {
            localStorage.setItem(this.usuarioActualKey, JSON.stringify(usuario));
        } else {
            localStorage.removeItem(this.usuarioActualKey);
        }
    }

    verificarSesion() {
        const usuarioActual = this.obtenerUsuarioActual();
        const loginModal = document.getElementById('loginModal');
        const mainContainer = document.getElementById('mainContainer');

        if (usuarioActual) {
            if (loginModal) loginModal.style.display = 'none';
            if (mainContainer) mainContainer.style.display = 'block';
            this.actualizarUsuarioActual();
            this.inicializarAplicacion();
        } else {
            // login
            if (loginModal) loginModal.style.display = 'flex';
            if (mainContainer) mainContainer.style.display = 'none';
        }
    }

    actualizarUsuarioActual() {
        const usuarioActual = this.obtenerUsuarioActual();
        const usuarioActualSpan = document.getElementById('usuarioActual');
        if (usuarioActualSpan && usuarioActual) {
            usuarioActualSpan.textContent = `👤 ${usuarioActual.nombre}`;
        }
    }

    iniciarSesion(usuarioNombre, password) {
        const usuario = this.usuarios.find(u => 
            (u.usuario === usuarioNombre || u.nombre === usuarioNombre) && u.password === password
        );

        if (usuario) {
            this.guardarUsuarioActual(usuario);
            this.verificarSesion();
            this.mostrarAlerta(`Bienvenido, ${usuario.nombre}`, 'success');
            //  aplicación después del login
            setTimeout(() => {
                this.inicializarAplicacion();
            }, 100);
            return true;
        } else {
            this.mostrarAlerta('Usuario o contraseña incorrectos', 'error');
            return false;
        }
    }

    cerrarSesion() {
        if (confirm('¿Desea cerrar sesión?')) {
            this.guardarUsuarioActual(null);
            this.verificarSesion();
            document.getElementById('loginForm').reset();
        }
    }

    actualizarSelectUsuarios() {
        const select = document.getElementById('usuarioLogin');
        if (!select) return;

        select.innerHTML = '<option value="">Seleccione un usuario...</option>';
        this.usuarios.forEach(usuario => {
            const option = document.createElement('option');
            option.value = usuario.usuario;
            option.textContent = usuario.nombre;
            select.appendChild(option);
        });
    }

    // Generar número de recepción: DDMMYY-Secuencia
    generarNumeroRecepcion(fecha) {
        const fechaObj = new Date(fecha);
        const dia = String(fechaObj.getDate()).padStart(2, '0');
        const mes = String(fechaObj.getMonth() + 1).padStart(2, '0');
        const anio = String(fechaObj.getFullYear()).slice(-2);
        const fechaStr = `${dia}${mes}${anio}`;

        // Obtener recepciones del mismo día
        const recepciones = this.obtenerRecepciones();
        const recepcionesDelDia = recepciones.filter(r => {
            const fechaRecepcion = new Date(r.fecha);
            const diaRec = String(fechaRecepcion.getDate()).padStart(2, '0');
            const mesRec = String(fechaRecepcion.getMonth() + 1).padStart(2, '0');
            const anioRec = String(fechaRecepcion.getFullYear()).slice(-2);
            return `${diaRec}${mesRec}${anioRec}` === fechaStr;
        });

        // Obtener el siguiente número de secuencia
        const siguienteSecuencia = recepcionesDelDia.length + 1;
        return `${fechaStr}-${siguienteSecuencia}`;
    }

    // Generar número de despacho: DDMMYY-Secuencia
    generarNumeroDespacho(fecha) {
        const fechaObj = new Date(fecha);
        const dia = String(fechaObj.getDate()).padStart(2, '0');
        const mes = String(fechaObj.getMonth() + 1).padStart(2, '0');
        const anio = String(fechaObj.getFullYear()).slice(-2);
        const fechaStr = `${dia}${mes}${anio}`;

        // Obtener despachos del mismo día
        const despachos = this.obtenerDespachos();
        const despachosDelDia = despachos.filter(d => {
            const fechaDespacho = new Date(d.fecha);
            const diaDesp = String(fechaDespacho.getDate()).padStart(2, '0');
            const mesDesp = String(fechaDespacho.getMonth() + 1).padStart(2, '0');
            const anioDesp = String(fechaDespacho.getFullYear()).slice(-2);
            return `${diaDesp}${mesDesp}${anioDesp}` === fechaStr;
        });

        // Obtener el siguiente número de secuencia
        const siguienteSecuencia = despachosDelDia.length + 1;
        return `DESP-${fechaStr}-${siguienteSecuencia}`;
    }

    obtenerCodigosRetornablesProveedor(proveedor) {
        const materiales = {
            marcoMetalico: String(proveedor?.materialesRetornables?.marcoMetalico || '').trim().toUpperCase(),
            madera: String(proveedor?.materialesRetornables?.madera || '').trim().toUpperCase()
        };
        if (!materiales.marcoMetalico && proveedor?.materialRetornableTipo === 'marcoMetalico') {
            materiales.marcoMetalico = String(proveedor.materialRetornableCodigo || '').trim().toUpperCase();
        }
        if (!materiales.madera && ['paleta', 'madera'].includes(proveedor?.materialRetornableTipo)) {
            materiales.madera = String(proveedor.materialRetornableCodigo || '').trim().toUpperCase();
        }
        return materiales;
    }

    // Gestión de Catálogo de Productos
    agregarProductoCatalogo(codigo, nombre, piezasPorPaleta, descripcion, configuracion = {}) {
        const productos = this.obtenerProductos();
        const productosCatalogo = productos.filter(producto => producto.componenteProveedor !== true);
        const productoLower = String(nombre || '').trim().toLocaleLowerCase();
        const codigoUpper = String(codigo || '').trim().toUpperCase();
        const proveedorId = Object.prototype.hasOwnProperty.call(configuracion, 'proveedorId')
            ? configuracion.proveedorId
            : (this.productoEditando?.proveedorId || '');
        const proveedor = this.obtenerProveedores().find(item => item.id === proveedorId);
        if (!proveedor) {
            this.mostrarAlerta('Seleccione el proveedor propietario del producto', 'error');
            return false;
        }
        const codigosRetornables = this.obtenerCodigosRetornablesProveedor(proveedor);
        const componentesConfigurados = [
            { tipo: 'marcoMetalico', etiqueta: 'marco metálico', seleccionado: configuracion.usaMarcoMetalico === true, codigo: codigosRetornables.marcoMetalico, cantidad: configuracion.cantidadMarcosMetalicosPorUnidad },
            { tipo: 'madera', etiqueta: 'paleta de madera', seleccionado: configuracion.usaPaletaMadera === true, codigo: codigosRetornables.madera, cantidad: configuracion.cantidadMaderasPorUnidad }
        ].filter(componente => componente.seleccionado);
        const retornableSinCodigo = componentesConfigurados.find(componente => !componente.codigo);
        if (retornableSinCodigo) {
            this.mostrarAlerta(`El proveedor no tiene código configurado para ${retornableSinCodigo.etiqueta}`, 'error');
            return false;
        }
        const cantidadRetornableInvalida = componentesConfigurados.find(componente =>
            !Number.isInteger(Number(componente.cantidad)) || Number(componente.cantidad) < 1
        );
        if (cantidadRetornableInvalida) {
            this.mostrarAlerta(`Indique una cantidad válida de ${cantidadRetornableInvalida.etiqueta} por paleta o caja`, 'error');
            return false;
        }
        const codigosComponentes = componentesConfigurados
            .map(componente => ({ tipo: componente.tipo, codigo: componente.codigo }));
        const codigoDuplicadoEnProducto = codigosComponentes.find((componente, indice) => componente.codigo && codigosComponentes.some((otro, otroIndice) => otroIndice !== indice && otro.codigo === componente.codigo));
        if (codigoDuplicadoEnProducto) {
            this.mostrarAlerta(`El código ${codigoDuplicadoEnProducto.codigo} no puede asignarse a más de un tipo de material en el mismo producto`, 'error');
            return false;
        }
        const codigoSoporteEnConflicto = codigosComponentes.find(componente => productos.some(item => {
            if (item.componenteProveedor || String(item.id) === String(this.productoEditando?.id)) return false;
            return Object.entries(item.componentes || {}).some(([tipo, dato]) =>
                Number(dato?.cantidad) > 0 && String(dato?.codigo || '').trim().toUpperCase() === componente.codigo &&
                ((item.proveedorId || '') !== proveedorId || tipo !== componente.tipo)
            );
        }));
        if (codigoSoporteEnConflicto) {
            const asignacion = productos.find(item => !item.componenteProveedor && String(item.id) !== String(this.productoEditando?.id) &&
                Object.entries(item.componentes || {}).some(([tipo, dato]) =>
                    Number(dato?.cantidad) > 0 && String(dato?.codigo || '').trim().toUpperCase() === codigoSoporteEnConflicto.codigo &&
                    ((item.proveedorId || '') !== proveedorId || tipo !== codigoSoporteEnConflicto.tipo)
                ));
            const nombreProveedor = this.obtenerProveedores().find(item => item.id === asignacion?.proveedorId)?.nombre || 'otro proveedor';
            this.mostrarAlerta(`El código ${codigoSoporteEnConflicto.codigo} ya está asignado a otro material o proveedor (${nombreProveedor}). Use un código diferente.`, 'error');
            return false;
        }
        const permiteDespachoPorCaja = configuracion.permiteDespachoPorCaja === true;
        const piezasPorCaja = Number(configuracion.piezasPorCaja) || 0;
        if (permiteDespachoPorCaja && configuracion.tienePaleta === false) {
            this.mostrarAlerta('El despacho parcial por cajas se configura solo para productos recibidos sobre paleta', 'error');
            return false;
        }
        if (permiteDespachoPorCaja && (!Number.isInteger(piezasPorCaja) || piezasPorCaja < 1 || piezasPorCaja > Number(piezasPorPaleta) || Number(piezasPorPaleta) % piezasPorCaja !== 0)) {
            this.mostrarAlerta('Indique piezas por caja válidas; el contenido de la paleta debe dividirse exactamente en cajas enteras', 'error');
            return false;
        }
        
        // Verificar si ya existe por nombre o código
        const esOtroProducto = producto =>
            String(producto.id) !== String(this.productoEditando?.id ?? '') &&
            (producto.proveedorId || '') === proveedorId;
        const existeNombre = productoLower && productosCatalogo.find(producto =>
            String(producto.nombre || '').trim().toLocaleLowerCase() === productoLower && esOtroProducto(producto)
        );
        const existeCodigo = codigoUpper && productosCatalogo.find(producto =>
            String(producto.codigo || '').trim().toUpperCase() === codigoUpper && esOtroProducto(producto)
        );
        
        if (existeNombre || existeCodigo) {
            const existente = existeCodigo || existeNombre;
            const motivo = existeCodigo && existeNombre
                ? 'el código y el nombre'
                : existeCodigo ? 'el código' : 'el nombre';
            this.mostrarAlerta(`Ya existe un producto del mismo proveedor con ${motivo}: ${existente.nombre || existente.codigo}`, 'error');
            return false;
        }

        const producto = {
            id: this.productoEditando ? this.productoEditando.id : Date.now(),
            codigo: codigoUpper,
            nombre: nombre.trim(),
            piezasPorPaleta: parseInt(piezasPorPaleta),
            descripcion: descripcion || '',
            proveedorId,
            tienePaleta: configuracion.tienePaleta !== false,
            apilable: configuracion.apilable !== false,
            permiteDespachoPorCaja,
            piezasPorCaja: permiteDespachoPorCaja ? piezasPorCaja : 0,
            componentes: {
                paleta: {
                    codigo: this.productoEditando?.proveedorId === proveedorId
                        ? (this.productoEditando.componentes?.paleta?.codigo || '')
                        : '',
                    cantidad: this.productoEditando?.proveedorId === proveedorId
                        ? (Number(this.productoEditando.componentes?.paleta?.cantidad) || 0)
                        : 0
                },
                marcoMetalico: {
                    codigo: configuracion.usaMarcoMetalico ? codigosRetornables.marcoMetalico : '',
                    cantidad: configuracion.usaMarcoMetalico ? Number(configuracion.cantidadMarcosMetalicosPorUnidad) : 0
                },
                madera: {
                    codigo: configuracion.usaPaletaMadera ? codigosRetornables.madera : '',
                    cantidad: configuracion.usaPaletaMadera ? Number(configuracion.cantidadMaderasPorUnidad) : 0
                }
            },
            formatoLoteProveedor: configuracion.formatoLoteProveedor || '{ABR}{D}',
            formatoLoteProduccion: configuracion.formatoLoteProduccion || '{YY}{MM}{DD}{CLIENTE}'
        };

        producto.componenteProveedor = false;
        producto.unidadInventario = producto.tienePaleta ? 'paleta' : 'caja';
        producto.componentes.paleta.productoId = this.asegurarProductoComponente(producto, 'paleta', producto.componentes.paleta.codigo);
        producto.componentes.marcoMetalico.productoId = this.asegurarProductoComponente(producto, 'marcoMetalico', producto.componentes.marcoMetalico.codigo);
        producto.componentes.madera.productoId = this.asegurarProductoComponente(producto, 'madera', producto.componentes.madera.codigo);
        productos.splice(0, productos.length, ...this.obtenerProductos());

        if (this.productoEditando) {
            // Actualizar producto existente
            const index = productos.findIndex(p => p.id === this.productoEditando.id);
            if (index !== -1) {
                productos[index] = producto;
                this.mostrarAlerta('Producto actualizado correctamente', 'success');
            }
            this.productoEditando = null;
        } else {
            // Agregar nuevo producto
            productos.push(producto);
            this.mostrarAlerta('Producto agregado al catálogo', 'success');
        }

        this.guardarProductos(productos);
        return true;
    }

    obtenerCatalogoComponente(producto, tipo) {
        const configuracion = producto?.componentes?.[tipo];
        if (!configuracion?.codigo || !producto?.proveedorId) return null;
        const productos = this.obtenerProductos();
        return productos.find(item => item.componenteProveedor && item.proveedorId === producto.proveedorId && item.tipoComponente === tipo && item.codigo === configuracion.codigo) || null;
    }

    movimientosDeComponentes(lote, tipoMovimiento) {
        const producto = this.obtenerProductoPorNombre(lote.producto, lote.proveedorId, lote.productoId);
        if (!producto) return [];
        const cantidadBase = Number(lote.cantidadComponentes ?? lote.cantidadUnidades ?? lote.cantidadPaletas ?? 0);
        const tipos = [
            ['paleta', 'Paleta'],
            ['marcoMetalico', 'Marco metálico'],
            ['madera', 'Madera / marco de madera']
        ];
        const detalle = [];
        tipos.forEach(([tipo, etiqueta]) => {
            if (lote.omitirComponentes?.includes(tipo)) return;
            const configuracion = producto.componentes?.[tipo];
            const cantidad = cantidadBase * Number(configuracion?.cantidad || 0);
            if (cantidad <= 0) return;
            const componente = this.obtenerCatalogoComponente(producto, tipo);
            if (!componente) {
                this.mostrarAlerta(`No se encontró el código de ${etiqueta.toLowerCase()} para ${producto.nombre}`, 'error');
                return;
            }
            const metadata = {
                proveedorId: producto.proveedorId,
                proveedor: lote.proveedor || '',
                abreviacionProveedor: lote.abreviacionProveedor || '',
                productoId: componente.id,
                codigoProducto: componente.codigo,
                productoPrincipal: producto.nombre,
                tipoComponente: tipo,
                unidad: 'pieza'
            };
            const observacion = `${etiqueta} configurada para ${producto.nombre}`;
            const ok = tipoMovimiento === 'recepcion'
                ? this.agregarProducto(componente.nombre, cantidad, observacion, '', '', false, metadata)
                : this.retirarProducto(componente.nombre, cantidad, observacion, '', '',
                    producto.proveedorId, componente.id);
            if (ok) {
                detalle.push({
                    producto: componente.nombre,
                    productoId: componente.id,
                    proveedorId: producto.proveedorId,
                    proveedor: lote.proveedor || '',
                    abreviacionProveedor: lote.abreviacionProveedor || '',
                    codigoProducto: componente.codigo,
                    loteProveedor: '',
                    loteProduccion: '',
                    cantidadPaletas: 0,
                    cantidadUnidades: cantidad,
                    unidad: 'pieza',
                    totalPiezas: cantidad,
                    tipoComponente: tipo,
                    productoPrincipal: producto.nombre,
                    observaciones: observacion
                });
            }
        });
        return detalle;
    }

    validarConfiguracionComponentes(lotes) {
        for (const lote of lotes) {
            const producto = this.obtenerProductoPorNombre(lote.producto, lote.proveedorId, lote.productoId);
            if (!producto) continue;
            for (const [tipo, etiqueta] of [['paleta', 'paleta'], ['marcoMetalico', 'marco metálico'], ['madera', 'madera']]) {
                const cantidad = Number(producto.componentes?.[tipo]?.cantidad || 0);
                if (cantidad > 0 && !this.obtenerCatalogoComponente(producto, tipo)) {
                    this.mostrarAlerta(`Falta el código de ${etiqueta} o su producto de inventario para ${producto.nombre}`, 'error');
                    return false;
                }
            }
        }
        return true;
    }

    validarStockComponentes(lotes) {
        const requeridos = new Map();
        const inventario = this.obtenerInventario();
        for (const lote of lotes) {
            const producto = this.obtenerProductoPorNombre(lote.producto, lote.proveedorId, lote.productoId);
            if (!producto) continue;
            const cantidadBase = Number(lote.cantidadComponentes ?? lote.cantidadUnidades ?? lote.cantidadPaletas ?? 0);
            for (const tipo of ['paleta', 'marcoMetalico', 'madera']) {
                const configuracion = producto.componentes?.[tipo];
                const componente = this.obtenerCatalogoComponente(producto, tipo);
                const cantidad = cantidadBase * Number(configuracion?.cantidad || 0);
                if (!cantidad) continue;
                if (!componente) {
                    this.mostrarAlerta(`Falta el código de componente para ${producto.nombre}`, 'error');
                    return false;
                }
                const loteKey = !lote.loteProveedor && !lote.loteProduccion
                    ? ''
                    : this.obtenerClaveLote(
                        inventario[componente.nombre.toLowerCase().trim()],
                        lote.loteProveedor,
                        lote.loteProduccion,
                        componente.proveedorId
                    );
                const keyRequerimiento = `${componente.id}|${loteKey}`;
                const existente = requeridos.get(keyRequerimiento) || {
                    componente,
                    loteKey,
                    cantidad: 0
                };
                existente.cantidad += cantidad;
                requeridos.set(keyRequerimiento, existente);
            }
        }
        for (const requerido of requeridos.values()) {
            const item = inventario[requerido.componente.nombre.toLowerCase().trim()];
            const lote = item?.lotes?.[requerido.loteKey];
            let disponible = 0;
            if (requerido.loteKey === '') {
                if (requerido.componente.componenteProveedor && item?.lotes && Object.keys(item.lotes).length) {
                    disponible = Object.values(item.lotes).reduce((total, loteExistente) =>
                        total + this.obtenerPiezasDisponiblesLote(loteExistente, requerido.componente), 0
                    ) + Number(item.piezasSinLote || 0);
                } else {
                    disponible = Number(item?.cantidad || 0);
                }
            } else {
                disponible = Math.max(
                    Number(lote?.cantidadUnidades) || 0,
                    Number(lote?.cantidadPaletas) || 0,
                    Number(lote?.cantidad) || 0,
                    Number(lote?.totalPiezas) || 0
                );
            }
            if (disponible < requerido.cantidad) {
                this.mostrarAlerta(`Stock insuficiente de ${requerido.componente.nombre} en el lote vinculado. Necesario: ${requerido.cantidad}; disponible: ${disponible}`, 'error');
                return false;
            }
        }
        return true;
    }

    asegurarProductoComponente(productoBase, tipo, codigo) {
        if (!codigo || !productoBase.proveedorId) return null;
        const proveedor = this.obtenerProveedores().find(item => item.id === productoBase.proveedorId);
        if (!proveedor) return null;
        const productos = this.obtenerProductos();
        let componente = productos.find(item => item.componenteProveedor && item.proveedorId === proveedor.id && item.tipoComponente === tipo && item.codigo === codigo);
        const etiquetas = { paleta: 'Paleta', marcoMetalico: 'Marco metálico', madera: 'Madera' };
        if (!componente) {
            componente = {
                id: `comp-${proveedor.id}-${tipo}-${codigo}`,
                codigo,
                nombre: `${etiquetas[tipo]} ${proveedor.abreviacion} (${codigo})`,
                piezasPorPaleta: 1,
                descripcion: `${etiquetas[tipo]} registrada para ${proveedor.nombre}`,
                proveedorId: proveedor.id,
                componenteProveedor: true,
                tipoComponente: tipo,
                unidadInventario: 'pieza',
                tienePaleta: false,
                componentes: { paleta: { cantidad: 0 }, marcoMetalico: { cantidad: 0 }, madera: { cantidad: 0 } }
            };
            productos.push(componente);
            this.guardarProductos(productos);
        }
        return componente.id;
    }

    eliminarProductoCatalogo(id) {
        const productos = this.obtenerProductos();
        const producto = productos.find(p => String(p.id) === String(id));
        
        if (!producto) return false;

        const existencia = this.obtenerExistenciaActualProducto(producto, productos);
        if (existencia > 0) {
            if (!confirm(`El producto "${producto.nombre}" tiene ${existencia} ${this.obtenerUnidadProducto(producto)}(s) en inventario. ¿Desea eliminarlo de todas formas?`)) {
                return false;
            }
        }

        const productosFiltrados = productos.filter(p => String(p.id) !== String(id));
        this.guardarProductos(productosFiltrados);
        this.actualizarListaProductos();
        this.actualizarSelectProductos();
        this.actualizarSelectInventario();
        this.actualizarVistaPrevia();
        this.mostrarAlerta('Producto eliminado del catálogo', 'success');
        return true;
    }

    agregarChoferCatalogo(cedula, nombre, placa, empresa) {
        const choferes = this.obtenerChoferes();
        const cedulaNorm = (cedula || '').trim();
        const placaNorm = (placa || '').trim().toUpperCase();
        const nombreNorm = (nombre || '').trim();
        const empresaNorm = (empresa || '').trim();

        if (!cedulaNorm || !nombreNorm || !placaNorm || !empresaNorm) {
            this.mostrarAlerta('Todos los campos de chofer son obligatorios', 'error');
            return false;
        }

        const existeCedula = choferes.find(c => c.cedula.toLowerCase() === cedulaNorm.toLowerCase() && (!this.choferEditando || c.id !== this.choferEditando.id));
        if (existeCedula) {
            this.mostrarAlerta('Ya existe un chofer con esa cédula', 'error');
            return false;
        }

        const chofer = {
            id: this.choferEditando ? this.choferEditando.id : Date.now(),
            cedula: cedulaNorm,
            nombre: nombreNorm,
            placa: placaNorm,
            empresa: empresaNorm
        };

        if (this.choferEditando) {
            const idx = choferes.findIndex(c => c.id === this.choferEditando.id);
            if (idx !== -1) choferes[idx] = chofer;
            this.mostrarAlerta('Chofer actualizado correctamente', 'success');
            this.choferEditando = null;
        } else {
            choferes.push(chofer);
            this.mostrarAlerta('Chofer agregado', 'success');
        }

        this.guardarChoferes(choferes);
        this.actualizarTablaChoferes();
        this.actualizarSelectChoferesDestinos();
        this.actualizarInfoChoferSeleccionado();
        return true;
    }

    editarChofer(id) {
        const choferes = this.obtenerChoferes();
        const chofer = choferes.find(c => c.id === id);
        if (!chofer) return;
        this.choferEditando = chofer;
        document.getElementById('choferCedula').value = chofer.cedula;
        document.getElementById('choferNombre').value = chofer.nombre;
        document.getElementById('choferPlaca').value = chofer.placa;
        document.getElementById('choferEmpresa').value = chofer.empresa;
        document.getElementById('choferesModal').classList.add('show');
    }

    eliminarChofer(id) {
        if (!confirm('¿Eliminar este chofer?')) return;
        const choferes = this.obtenerChoferes().filter(c => c.id !== id);
        this.guardarChoferes(choferes);
        this.actualizarTablaChoferes();
        this.actualizarSelectChoferesDestinos();
        this.actualizarInfoChoferSeleccionado();
    }

    agregarDestinoCatalogo(nombre) {
        const destinos = this.obtenerDestinos();
        const nombreNorm = (nombre || '').trim();
        if (!nombreNorm) {
            this.mostrarAlerta('El nombre del destino es obligatorio', 'error');
            return false;
        }
        const existe = destinos.find(d => d.nombre.toLowerCase() === nombreNorm.toLowerCase() && (!this.destinoEditando || d.id !== this.destinoEditando.id));
        if (existe) {
            this.mostrarAlerta('Ese destino ya existe', 'error');
            return false;
        }

        const destino = {
            id: this.destinoEditando ? this.destinoEditando.id : Date.now(),
            nombre: nombreNorm
        };

        if (this.destinoEditando) {
            const idx = destinos.findIndex(d => d.id === this.destinoEditando.id);
            if (idx !== -1) destinos[idx] = destino;
            this.destinoEditando = null;
            this.mostrarAlerta('Destino actualizado', 'success');
        } else {
            destinos.push(destino);
            this.mostrarAlerta('Destino agregado', 'success');
        }

        this.guardarDestinos(destinos);
        this.actualizarTablaDestinos();
        this.actualizarSelectChoferesDestinos();
        return true;
    }

    editarDestino(id) {
        const destinos = this.obtenerDestinos();
        const destino = destinos.find(d => d.id === id);
        if (!destino) return;
        this.destinoEditando = destino;
        document.getElementById('destinoNombre').value = destino.nombre;
        document.getElementById('destinosModal').classList.add('show');
    }

    eliminarDestino(id) {
        if (!confirm('¿Eliminar este destino?')) return;
        const destinos = this.obtenerDestinos().filter(d => d.id !== id);
        this.guardarDestinos(destinos);
        this.actualizarTablaDestinos();
        this.actualizarSelectChoferesDestinos();
    }

    actualizarListaProductos() {
        const productos = this.obtenerProductos().filter(producto => !producto.componenteProveedor);
        const tbody = document.getElementById('productosBody');
        const sinProductos = document.getElementById('sinProductos');
        
        tbody.innerHTML = '';

        if (productos.length === 0) {
            sinProductos.classList.add('show');
            return;
        }

        sinProductos.classList.remove('show');

        productos
            .sort((a, b) => a.nombre.localeCompare(b.nombre))
            .forEach(producto => {
                const tr = document.createElement('tr');
                const componentes = producto.componentes || {};
                const resumenCodigos = [
                    componentes.paleta?.codigo && `Paleta: ${componentes.paleta.codigo} × ${componentes.paleta.cantidad || 0}`,
                    componentes.marcoMetalico?.codigo && `Metal: ${componentes.marcoMetalico.codigo} × ${componentes.marcoMetalico.cantidad || 0}`,
                    componentes.madera?.codigo && `Paleta de madera: ${componentes.madera.codigo} × ${componentes.madera.cantidad || 0}`
                ].filter(Boolean).join('<br>') || (producto.componenteProveedor ? producto.codigo : 'Sin códigos de soporte');
                tr.innerHTML = `
                    <td><strong>${producto.codigo || '-'}</strong></td>
                    <td><strong>${producto.nombre}</strong></td>
                    <td>${this.obtenerProveedores().find(p => p.id === producto.proveedorId)?.nombre || 'Compartido'}</td>
                    <td>${producto.piezasPorPaleta.toLocaleString()} piezas/${this.obtenerUnidadProducto(producto)}${producto.permiteDespachoPorCaja ? `<br><small>Despacho parcial: ${Number(producto.piezasPorCaja).toLocaleString()} piezas/caja (${producto.piezasPorPaleta / producto.piezasPorCaja} cajas/paleta)</small>` : ''}</td>
                    <td>${resumenCodigos}</td>
                    <td>${producto.descripcion || '-'}</td>
                    <td>
                        <button class="btn-action btn-action-edit" onclick="almacen.editarProductoCatalogo(${producto.id})">Editar</button>
                        <button class="btn-action btn-action-delete" onclick="almacen.eliminarProductoCatalogo(${producto.id})">Eliminar</button>
                    </td>
                `;
                tbody.appendChild(tr);
            });
    }

    editarProductoCatalogo(id) {
        const productos = this.obtenerProductos();
        const producto = productos.find(p => p.id === id);
        
        if (!producto) return;

        this.productoEditando = producto;
        document.getElementById('productoCodigo').value = producto.codigo || '';
        document.getElementById('productoNombre').value = producto.nombre;
        document.getElementById('productoPiezas').value = producto.piezasPorPaleta;
        document.getElementById('productoDescripcion').value = producto.descripcion || '';
        document.getElementById('productoProveedor').value = producto.proveedorId || '';
        document.getElementById('productoTienePaleta').checked = producto.tienePaleta !== false;
        document.getElementById('productoApilable').checked = producto.apilable !== false;
        document.getElementById('productoPermiteDespachoPorCaja').checked = producto.permiteDespachoPorCaja === true;
        document.getElementById('productoPiezasPorCaja').disabled = producto.permiteDespachoPorCaja !== true;
        document.getElementById('productoPiezasPorCaja').value = producto.piezasPorCaja || '';
        document.getElementById('productoUsaMarcoMetalico').checked = Number(producto.componentes?.marcoMetalico?.cantidad) > 0;
        document.getElementById('productoCantidadMarcosMetalicos').value = producto.componentes?.marcoMetalico?.cantidad || 1;
        document.getElementById('productoUsaPaletaMadera').checked = Number(producto.componentes?.madera?.cantidad) > 0;
        document.getElementById('productoCantidadMaderas').value = producto.componentes?.madera?.cantidad || 1;
        this.actualizarMaterialesRetornablesProducto();
        document.getElementById('productoFormatoLoteProveedor').value = producto.formatoLoteProveedor || '{ABR}{D}';
        document.getElementById('productoFormatoLoteProduccion').value = producto.formatoLoteProduccion || '{YY}{MM}{DD}{CLIENTE}';
        document.getElementById('modalProductoTitulo').textContent = 'Editar Producto';
        document.getElementById('productoModal').classList.add('show');
    }

    agregarProveedor(nombre, abreviacion, codigosRetornables, proveedorIdEditar = '') {
        const proveedores = this.obtenerProveedores();
        const nombreNormalizado = (nombre || '').trim();
        const abreviacionNormalizada = (abreviacion || '').trim().toUpperCase();
        const materialesNormalizados = {
            marcoMetalico: String(codigosRetornables?.marcoMetalico || '').trim().toUpperCase(),
            madera: String(codigosRetornables?.madera || '').trim().toUpperCase()
        };
        if (!nombreNormalizado || !abreviacionNormalizada || (!materialesNormalizados.marcoMetalico && !materialesNormalizados.madera)) {
            this.mostrarAlerta('Indique nombre, abreviación y al menos un código de material retornable', 'error');
            return false;
        }
        if (materialesNormalizados.marcoMetalico && materialesNormalizados.marcoMetalico === materialesNormalizados.madera) {
            this.mostrarAlerta('El marco metálico y la paleta de madera deben tener códigos diferentes', 'error');
            return false;
        }
        if (proveedores.some(p => p.id !== proveedorIdEditar && p.abreviacion.toUpperCase() === abreviacionNormalizada)) {
            this.mostrarAlerta('Ya existe un proveedor con esa abreviación', 'error');
            return false;
        }
        const proveedor = {
            id: proveedorIdEditar || `prov-${Date.now()}`,
            nombre: nombreNormalizado,
            abreviacion: abreviacionNormalizada,
            materialesRetornables: materialesNormalizados
        };
        if (proveedorIdEditar) {
            const indice = proveedores.findIndex(item => item.id === proveedorIdEditar);
            if (indice < 0) {
                this.mostrarAlerta('No se encontró el proveedor que desea actualizar', 'error');
                return false;
            }
            proveedores[indice] = proveedor;
        } else proveedores.push(proveedor);
        this.guardarProveedores(proveedores);
        this.actualizarSelectProveedores();
        this.actualizarSelectProveedorProducto();
        this.actualizarListaProveedores();
        this.mostrarAlerta(proveedorIdEditar ? 'Proveedor actualizado correctamente' : 'Proveedor creado correctamente', 'success');
        return true;
    }

    editarProveedor(id) {
        const proveedor = this.obtenerProveedores().find(item => item.id === id);
        if (!proveedor) {
            this.mostrarAlerta('No se encontró el proveedor seleccionado', 'error');
            return false;
        }
        this.proveedorEditandoId = proveedor.id;
        document.getElementById('nuevoProveedorNombre').value = proveedor.nombre || '';
        document.getElementById('nuevoProveedorAbreviacion').value = proveedor.abreviacion || '';
        const codigosRetornables = this.obtenerCodigosRetornablesProveedor(proveedor);
        document.getElementById('nuevoProveedorCodigoMarcoMetalico').value = codigosRetornables.marcoMetalico;
        document.getElementById('nuevoProveedorCodigoPaletaMadera').value = codigosRetornables.madera;
        document.querySelector('#proveedorForm button[type="submit"]').textContent = 'Actualizar proveedor';
        document.getElementById('proveedoresModal').classList.add('show');
        return true;
    }

    eliminarProveedor(id) {
        const proveedores = this.obtenerProveedores();
        const proveedorExiste = proveedores.some(proveedor => String(proveedor.id) === String(id));
        if (!proveedorExiste) {
            this.mostrarAlerta('No se encontró el proveedor que desea eliminar', 'error');
            return false;
        }
        const productos = this.obtenerProductos();
        const productosProveedor = productos.filter(producto =>
            String(producto.proveedorId) === String(id) && producto.componenteProveedor !== true
        );
        if (productosProveedor.length) {
            this.mostrarAlerta(`No se puede eliminar: el proveedor tiene ${productosProveedor.length} producto(s) asociado(s)`, 'error');
            return false;
        }
        const componentesProveedor = productos.filter(producto =>
            String(producto.proveedorId) === String(id) && producto.componenteProveedor === true
        );
        const componentesConExistencia = componentesProveedor.filter(componente =>
            this.obtenerExistenciaActualProducto(componente, productos) > 0
        );
        if (componentesConExistencia.length) {
            this.mostrarAlerta('No se puede eliminar: el proveedor todavía tiene existencias de materiales retornables', 'error');
            return false;
        }
        const idsComponentesSinExistencia = new Set(componentesProveedor.map(componente => String(componente.id)));
        const productosFiltrados = productos.filter(producto =>
            !idsComponentesSinExistencia.has(String(producto.id))
        );
        if (productosFiltrados.length !== productos.length) this.guardarProductos(productosFiltrados);
        this.guardarProveedores(proveedores.filter(proveedor => String(proveedor.id) !== String(id)));
        this.actualizarSelectProveedores();
        this.actualizarSelectProveedorProducto();
        this.actualizarListaProveedores();
        this.mostrarAlerta('Proveedor eliminado correctamente', 'success');
        return true;
    }

    actualizarSelectProveedores() {
        const select = document.getElementById('proveedorRecepcion');
        if (!select) return;
        const anterior = select.value;
        select.innerHTML = '<option value="">Seleccione un proveedor...</option>';
        this.obtenerProveedores().sort((a, b) => a.nombre.localeCompare(b.nombre)).forEach(proveedor => {
            const option = document.createElement('option');
            option.value = proveedor.id;
            option.textContent = `${proveedor.nombre} (${proveedor.abreviacion})`;
            select.appendChild(option);
        });
        if (this.obtenerProveedores().some(p => p.id === anterior)) select.value = anterior;
        this.actualizarEtiquetaSelectorVisual('proveedorRecepcion');
        this.actualizarSelectProductos();
    }

    actualizarSelectProveedorProducto() {
        const select = document.getElementById('productoProveedor');
        if (!select) return;
        select.innerHTML = '<option value="">Seleccione un proveedor...</option>';
        this.obtenerProveedores().sort((a, b) => a.nombre.localeCompare(b.nombre)).forEach(proveedor => {
            const option = document.createElement('option');
            option.value = proveedor.id;
            option.textContent = `${proveedor.nombre} (${proveedor.abreviacion})`;
            select.appendChild(option);
        });
    }

    actualizarMaterialesRetornablesProducto() {
        const proveedorSelect = document.getElementById('productoProveedor');
        const proveedor = this.obtenerProveedores().find(item => item.id === proveedorSelect?.value);
        const codigos = this.obtenerCodigosRetornablesProveedor(proveedor);
        const materiales = [
            { tipo: 'marcoMetalico', codigo: codigos.marcoMetalico, checkId: 'productoUsaMarcoMetalico', cantidadId: 'productoCantidadMarcosMetalicos', codigoId: 'productoCodigoMarcoMetalicoProveedor' },
            { tipo: 'madera', codigo: codigos.madera, checkId: 'productoUsaPaletaMadera', cantidadId: 'productoCantidadMaderas', codigoId: 'productoCodigoMaderaProveedor' }
        ];
        materiales.forEach(material => {
            const checkbox = document.getElementById(material.checkId);
            const cantidad = document.getElementById(material.cantidadId);
            const codigo = document.getElementById(material.codigoId);
            if (!checkbox || !cantidad || !codigo) return;
            codigo.textContent = material.codigo || 'No configurado';
            checkbox.disabled = !material.codigo;
            if (!material.codigo) checkbox.checked = false;
            cantidad.disabled = !checkbox.checked;
            if (checkbox.checked && !Number(cantidad.value)) cantidad.value = '1';
        });
    }

    reiniciarMaterialesRetornablesProducto() {
        [
            'productoUsaMarcoMetalico',
            'productoUsaPaletaMadera'
        ].forEach(id => {
            const checkbox = document.getElementById(id);
            if (checkbox) checkbox.checked = false;
        });
        [
            'productoCantidadMarcosMetalicos',
            'productoCantidadMaderas'
        ].forEach(id => {
            const cantidad = document.getElementById(id);
            if (cantidad) {
                cantidad.value = '1';
                cantidad.disabled = true;
            }
        });
        this.actualizarMaterialesRetornablesProducto();
    }

    actualizarListaProveedores() {
        const tbody = document.getElementById('proveedoresBody');
        if (!tbody) return;
        tbody.innerHTML = '';
        this.obtenerProveedores().forEach(proveedor => {
            const productosProveedor = this.obtenerProductos().filter(p => p.proveedorId === proveedor.id && !p.componenteProveedor);
            const productos = productosProveedor.length;
            const codigos = this.obtenerCodigosRetornablesProveedor(proveedor);
            const tr = document.createElement('tr');
            tr.innerHTML = `<td>${proveedor.nombre}</td><td>${proveedor.abreviacion}</td><td>${codigos.marcoMetalico || '-'}</td><td>${codigos.madera || '-'}</td><td>${productos}</td><td><button type="button" class="btn-action btn-action-edit" onclick="almacen.editarProveedor('${proveedor.id}')">Editar</button><button type="button" class="btn-action btn-action-delete" onclick="almacen.eliminarProveedor('${proveedor.id}')">Eliminar</button></td>`;
            tbody.appendChild(tr);
        });
    }

    agregarCliente(nombre, abreviacion) {
        const clientes = this.obtenerClientes();
        const nombreNormalizado = (nombre || '').trim();
        const abreviacionNormalizada = (abreviacion || '').trim().toUpperCase();
        if (!nombreNormalizado || !abreviacionNormalizada) {
            this.mostrarAlerta('Indique nombre y abreviación del cliente', 'error');
            return false;
        }
        if (clientes.some(c => c.abreviacion.toUpperCase() === abreviacionNormalizada)) {
            this.mostrarAlerta('Ya existe un cliente con esa abreviación', 'error');
            return false;
        }
        clientes.push({ id: `cli-${Date.now()}`, nombre: nombreNormalizado, abreviacion: abreviacionNormalizada });
        this.guardarClientes(clientes);
        this.actualizarListaClientes();
        this.actualizarOpcionesClientes();
        const selectorCliente = document.getElementById('clienteAbreviacion');
        if (selectorCliente) {
            selectorCliente.value = abreviacionNormalizada;
            selectorCliente.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return true;
    }

    eliminarCliente(id) {
        this.guardarClientes(this.obtenerClientes().filter(cliente => cliente.id !== id));
        this.actualizarListaClientes();
        this.actualizarOpcionesClientes();
    }

    actualizarListaClientes() {
        const tbody = document.getElementById('clientesBody');
        if (!tbody) return;
        tbody.innerHTML = '';
        this.obtenerClientes().forEach(cliente => {
            const tr = document.createElement('tr');
            tr.innerHTML = `<td>${cliente.nombre}</td><td>${cliente.abreviacion}</td><td><button type="button" class="btn-action btn-action-delete" onclick="almacen.eliminarCliente('${cliente.id}')">Eliminar</button></td>`;
            tbody.appendChild(tr);
        });
    }

    actualizarOpcionesClientes() {
        const selector = document.getElementById('clienteAbreviacion');
        if (!selector) return;
        const valorAnterior = selector.value;
        selector.replaceChildren(new Option('Seleccione un cliente...', ''));
        this.obtenerClientes()
            .sort((a, b) => a.nombre.localeCompare(b.nombre))
            .forEach(cliente => {
                const opcion = new Option(`${cliente.nombre} (${cliente.abreviacion})`, cliente.abreviacion);
                selector.add(opcion);
            });
        if (this.obtenerClientes().some(cliente => cliente.abreviacion === valorAnterior)) {
            selector.value = valorAnterior;
        } else {
            selector.value = '';
            if (valorAnterior) selector.dispatchEvent(new Event('change', { bubbles: true }));
        }
    }

    // Gestión de Tipos de Proveedor
    agregarTipoProveedor(codigo) {
        const tipos = this.obtenerTiposProveedor();
        const codigoUpper = codigo.trim().toUpperCase();
        
        if (!codigoUpper) {
            this.mostrarAlerta('El código no puede estar vacío', 'error');
            return false;
        }

        if (tipos.includes(codigoUpper)) {
            this.mostrarAlerta('Este tipo de proveedor ya existe', 'error');
            return false;
        }

        tipos.push(codigoUpper);
        tipos.sort(); // Ordenar alfabéticamente
        this.guardarTiposProveedor(tipos);
        this.actualizarTiposProveedorSelector();
        this.actualizarListaTiposProveedor();
        this.mostrarAlerta(`Tipo de proveedor "${codigoUpper}" agregado correctamente`, 'success');
        return true;
    }

    eliminarTipoProveedor(codigo) {
        const tipos = this.obtenerTiposProveedor();
        const codigoUpper = codigo.trim().toUpperCase();
        
        // Verificar si está en uso (búsqueda en recepciones)
        const recepciones = this.obtenerRecepciones();
        const enUso = recepciones.some(r => 
            r.lotes.some(l => l.loteProveedor && l.loteProveedor.startsWith(codigoUpper))
        );

        if (enUso) {
            this.mostrarAlerta(`No se puede eliminar "${codigoUpper}" porque está en uso en recepciones registradas`, 'error');
            return false;
        }

        const index = tipos.indexOf(codigoUpper);
        if (index === -1) {
            this.mostrarAlerta('Tipo de proveedor no encontrado', 'error');
            return false;
        }

        if (tipos.length <= 1) {
            this.mostrarAlerta('Debe haber al menos un tipo de proveedor', 'error');
            return false;
        }

        tipos.splice(index, 1);
        this.guardarTiposProveedor(tipos);
        this.actualizarTiposProveedorSelector();
        this.actualizarListaTiposProveedor();
        this.mostrarAlerta(`Tipo de proveedor "${codigoUpper}" eliminado correctamente`, 'success');
        return true;
    }

    actualizarTiposProveedorSelector() {
        const select = document.getElementById('tipoProveedorRecepcion');
        if (!select) return;

        const tipos = this.obtenerTiposProveedor();
        const valorActual = select.value;

        select.innerHTML = '<option value="">Seleccione un tipo...</option>';
        
        tipos.forEach(tipo => {
            const option = document.createElement('option');
            option.value = tipo;
            option.textContent = tipo;
            select.appendChild(option);
        });

        // Restaurar valor anterior si existe
        if (valorActual && tipos.includes(valorActual)) {
            select.value = valorActual;
        }
    }

    actualizarListaTiposProveedor() {
        const tbody = document.getElementById('tiposProveedorBody');
        const sinTipos = document.getElementById('sinTiposProveedor');
        
        if (!tbody) return;

        tbody.innerHTML = '';
        const tipos = this.obtenerTiposProveedor();

        if (tipos.length === 0) {
            if (sinTipos) sinTipos.classList.add('show');
            return;
        }

        if (sinTipos) sinTipos.classList.remove('show');

        tipos.forEach(tipo => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td><strong>${tipo}</strong></td>
                <td>
                    <button class="btn-action btn-action-delete" onclick="almacen.eliminarTipoProveedor('${tipo}')">Eliminar</button>
                </td>
            `;
            tbody.appendChild(tr);
        });
    }

    // Gestión de Recepciones con múltiples lotes
    agregarLoteTemporalRecepcion() {
        const productoId = document.getElementById('productoRecepcion').value;
        const proveedorId = document.getElementById('proveedorRecepcion')?.value || '';
        const fechaValor = document.getElementById('fechaProduccion')?.value;
        const cliente = document.getElementById('clienteAbreviacion')?.value;
        const loteProveedor = document.getElementById('loteProveedor').value;
        const loteProduccion = document.getElementById('loteProduccion').value;
        const cantidadUnidades = Number.parseInt(document.getElementById('cantidadRecepcion').value, 10);
        const observacion = document.getElementById('observacionRecepcion').value;

        if (!productoId || !proveedorId || !fechaValor || !loteProveedor || !loteProduccion || !cantidadUnidades || cantidadUnidades < 1) {
            this.mostrarAlerta('Por favor complete todos los campos requeridos', 'error');
            return false;
        }

        const productos = this.obtenerProductos();
        const productoCatalogo = productos.find(p => String(p.id) === String(productoId));
        
        if (!productoCatalogo) {
            this.mostrarAlerta('Producto no encontrado', 'error');
            return false;
        }

        if (productoCatalogo.proveedorId && String(productoCatalogo.proveedorId) !== String(proveedorId)) {
            this.mostrarAlerta('El producto no pertenece al proveedor seleccionado', 'error');
            return false;
        }
        const proveedor = this.obtenerProveedores().find(p => p.id === proveedorId);
        const modoRecepcion = document.getElementById('modoRecepcion')?.value || this.obtenerUnidadProducto(productoCatalogo);
        const recibeCajas = productoCatalogo.tienePaleta === false || productoCatalogo.permiteDespachoPorCaja === true;
        if (modoRecepcion === 'caja' && !recibeCajas) {
            this.mostrarAlerta('Configure las piezas por caja en el catálogo para recibir este producto en cajas', 'error');
            return false;
        }
        const parcial = document.getElementById('recepcionParcial')?.checked === true;
        const piezasPorUnidadRecepcion = modoRecepcion === 'caja' && productoCatalogo.tienePaleta !== false
            ? Number(productoCatalogo.piezasPorCaja)
            : Number(productoCatalogo.piezasPorPaleta);
        const capacidadPiezas = cantidadUnidades * piezasPorUnidadRecepcion;
        const piezasIngresadas = Number.parseInt(document.getElementById('piezasRecepcion')?.value, 10);
        const totalPiezas = parcial ? piezasIngresadas : capacidadPiezas;
        if (!Number.isInteger(totalPiezas) || totalPiezas < 1 || totalPiezas > capacidadPiezas ||
            (parcial && Math.ceil(totalPiezas / piezasPorUnidadRecepcion) !== cantidadUnidades)) {
            this.mostrarAlerta(`Las piezas recibidas deben ser positivas y corresponder a ${cantidadUnidades} ${modoRecepcion}(s), dejando solo la última unidad parcial`, 'error');
            return false;
        }
        const unidadBase = this.obtenerUnidadProducto(productoCatalogo);

        // Agregar lote a la lista temporal
        const lote = {
            id: Date.now() + Math.random(),
            producto: productoCatalogo.nombre,
            productoId: productoCatalogo.id,
            codigoProducto: productoCatalogo.codigo,
            proveedorId,
            proveedor: proveedor?.nombre || '',
            abreviacionProveedor: proveedor?.abreviacion || '',
            fechaProduccion: fechaValor,
            cliente: cliente || 'AMR',
            loteProveedor: loteProveedor.toUpperCase(),
            loteProduccion: loteProduccion.toUpperCase(),
            cantidadPaletas: unidadBase === 'paleta' ? Math.ceil(totalPiezas / Number(productoCatalogo.piezasPorPaleta)) : 0,
            cantidadUnidades,
            unidad: modoRecepcion,
            piezasPorUnidadRecepcion,
            recepcionParcial: parcial,
            piezasPorPaleta: productoCatalogo.piezasPorPaleta,
            totalPiezas,
            tienePaleta: unidadBase === 'paleta',
            componentes: productoCatalogo.componentes || {},
            observaciones: observacion || ''
        };

        this.lotesTemporalRecepcion.push(lote);
        this.actualizarTablaLotesTemporal();

        // Limpiar formulario de lote
        document.getElementById('productoRecepcion').value = '';
        document.getElementById('fechaProduccion').value = '';
        document.getElementById('loteProveedor').value = '';
        document.getElementById('loteProduccion').value = '';
        document.getElementById('cantidadRecepcion').value = '';
        document.getElementById('observacionRecepcion').value = '';
        document.getElementById('recepcionParcial').checked = false;
        this.actualizarInfoPiezasRecepcion();

        this.mostrarAlerta(`Lote agregado: ${cantidadUnidades} ${modoRecepcion}${cantidadUnidades === 1 ? '' : 's'} de ${productoCatalogo.nombre} (${totalPiezas.toLocaleString()} piezas)`, 'success');
        return true;
    }

    eliminarLoteTemporalRecepcion(idLote) {
        this.lotesTemporalRecepcion = this.lotesTemporalRecepcion.filter(l => l.id !== idLote);
        this.actualizarTablaLotesTemporal();
    }

    actualizarTablaLotesTemporal() {
        const tbody = document.getElementById('lotesRecepcionBody');
        const cardLotes = document.getElementById('cardLotesAgregados');
        
        if (!tbody) return;

        tbody.innerHTML = '';

        if (this.lotesTemporalRecepcion.length === 0) {
            if (cardLotes) cardLotes.style.display = 'none';
            return;
        }

        if (cardLotes) cardLotes.style.display = 'block';

        this.lotesTemporalRecepcion.forEach(lote => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td><strong>${lote.producto}</strong></td>
                <td>${lote.proveedor || lote.abreviacionProveedor || '-'}</td>
                <td>${lote.cliente || '-'}</td>
                <td>${lote.loteProveedor}</td>
                <td>${lote.loteProduccion}</td>
                <td>${lote.cantidadUnidades} ${lote.unidad}${lote.cantidadUnidades === 1 ? '' : 's'}</td>
                <td>${lote.totalPiezas.toLocaleString()}</td>
                <td>${lote.observaciones || '-'}</td>
                <td>
                    <button class="btn-action btn-action-delete" onclick="almacen.eliminarLoteTemporalRecepcion(${lote.id})">Eliminar</button>
                </td>
            `;
            tbody.appendChild(tr);
        });
    }

    registrarRecepcionCompleta() {
        const numeroFactura = document.getElementById('numeroFactura').value;
        const numeroSAP = document.getElementById('numeroSAP').value;
        const numeroEmbarque = document.getElementById('numeroEmbarque').value;
        const fechaFactura = document.getElementById('fechaFactura').value;

        if (!numeroFactura || !numeroSAP || !numeroEmbarque || !fechaFactura) {
            this.mostrarAlerta('Por favor complete la información de factura y embarque', 'error');
            return false;
        }

        if (this.lotesTemporalRecepcion.length === 0) {
            this.mostrarAlerta('Debe agregar al menos un lote a la recepción', 'error');
            return false;
        }
        if (!this.validarConfiguracionComponentes(this.lotesTemporalRecepcion)) return false;

        // Generar número de recepción
        const fechaRecepcion = new Date().toISOString();
        const numeroRecepcion = this.generarNumeroRecepcion(fechaRecepcion);

        // Calcular totales
        let totalPaletas = 0;
        let totalUnidades = 0;
        let totalPiezas = 0;
        const lotesConMarcos = [];

        // Registrar cada lote en el inventario y en el historial
        this.lotesTemporalRecepcion.forEach(lote => {
            const inventarioAntes = this.obtenerInventario();
            const productoKey = lote.producto.toLowerCase().trim();
            const itemAntes = inventarioAntes[productoKey];
            const claveLote = this.obtenerClaveLote(itemAntes, lote.loteProveedor, lote.loteProduccion, lote.proveedorId);
            const registroAntes = itemAntes?.lotes?.[claveLote];
            const piezasAntes = this.obtenerPiezasDisponiblesLote(registroAntes, this.obtenerProductoPorNombre(lote.producto, lote.proveedorId, lote.productoId));
            const piezasPorUnidadBase = Number(lote.piezasPorPaleta || 1);
            const unidadesBaseAntes = Math.ceil(piezasAntes / piezasPorUnidadBase);
            const unidadesBaseDespues = Math.ceil((piezasAntes + lote.totalPiezas) / piezasPorUnidadBase);
            lote.cantidadPaletas = lote.tienePaleta ? unidadesBaseDespues - unidadesBaseAntes : 0;
            lote.cantidadComponentes = lote.tienePaleta ? unidadesBaseDespues - unidadesBaseAntes : lote.cantidadUnidades;
            totalPaletas += lote.cantidadPaletas;
            totalUnidades += lote.cantidadUnidades || lote.cantidadPaletas || 0;
            totalPiezas += lote.totalPiezas;
            
            // Agregar al inventario
            this.agregarProducto(
                lote.producto,
                lote.cantidadPaletas || lote.cantidadUnidades,
                lote.observaciones,
                lote.loteProveedor,
                lote.loteProduccion,
                false,
                {
                    proveedorId: lote.proveedorId,
                    proveedor: lote.proveedor,
                    abreviacionProveedor: lote.abreviacionProveedor,
                    productoId: lote.productoId,
                    codigoProducto: lote.codigoProducto,
                    unidad: lote.unidad,
                    piezasRecibidas: lote.totalPiezas,
                    unidadesRecibidas: lote.cantidadUnidades,
                    piezasPorUnidadRecepcion: lote.piezasPorUnidadRecepcion,
                    calcularUnidadesBaseDesdePiezas: true,
                    tienePaleta: lote.tienePaleta,
                    tieneMarcoMetalico: lote.tieneMarcoMetalico
                }
            );
            lotesConMarcos.push({
                producto: lote.producto,
                proveedorId: lote.proveedorId,
                proveedor: lote.proveedor,
                abreviacionProveedor: lote.abreviacionProveedor,
                codigoProducto: lote.codigoProducto,
                cliente: lote.cliente,
                loteProveedor: lote.loteProveedor,
                loteProduccion: lote.loteProduccion,
                cantidadPaletas: lote.cantidadPaletas,
                cantidadUnidades: lote.cantidadUnidades,
                unidad: lote.unidad,
                totalPiezas: lote.totalPiezas,
                observaciones: lote.observaciones
            });
            lotesConMarcos.push(...this.movimientosDeComponentes(lote, 'recepcion'));
        });

        // Crear registro de recepción completa
        const recepcionCompleta = {
            id: Date.now(),
            numeroRecepcion: numeroRecepcion,
            fecha: fechaRecepcion,
            numeroFactura: numeroFactura,
            numeroSAP: numeroSAP,
            numeroEmbarque: numeroEmbarque,
            fechaFactura: fechaFactura,
            lotes: lotesConMarcos,
            totalPaletas: totalPaletas,
            totalUnidades,
            totalPiezas: totalPiezas
        };

        // Guardar recepción completa
        const recepciones = this.obtenerRecepciones();
        recepciones.push(recepcionCompleta);
        this.guardarRecepciones(recepciones);
        this.historialRecepcionesPagina = 1;

        // Limpiar formulario
        this.lotesTemporalRecepcion = [];
        this.actualizarTablaLotesTemporal();
        document.getElementById('numeroFactura').value = '';
        document.getElementById('numeroSAP').value = '';
        document.getElementById('numeroEmbarque').value = '';
        document.getElementById('fechaFactura').value = '';
        document.getElementById('recepcionForm').reset();

        this.mostrarAlerta(`Recepción ${numeroRecepcion} registrada: ${totalUnidades} unidades (${totalPiezas.toLocaleString()} piezas)`, 'success');
        
        // Actualizar vistas
        this.actualizarHistorialRecepciones();
        this.actualizarInventario();
        this.actualizarSelectInventario();
        this.actualizarSelectProductos();
        this.actualizarVistaPrevia();

        return true;
    }

    cancelarRecepcionTemporal() {
        if (confirm('¿Está seguro de que desea cancelar esta recepción? Se perderán todos los lotes agregados.')) {
            this.lotesTemporalRecepcion = [];
            this.actualizarTablaLotesTemporal();
            document.getElementById('numeroFactura').value = '';
            document.getElementById('numeroSAP').value = '';
            document.getElementById('fechaFactura').value = '';
            document.getElementById('recepcionForm').reset();
        }
    }

    // Gestión de Despachos con múltiples lotes
    agregarLoteTemporalDespacho() {
        const productoSeleccionado = this.obtenerProductoSeleccionado('productoDespacho');
        const productoNombre = productoSeleccionado?.nombre || '';
        const loteVal = document.getElementById('loteDespacho').value;
        const cantidadUnidades = Number(document.getElementById('cantidadDespacho').value);
        const observacion = document.getElementById('observacionDespacho').value;

        if (!productoNombre || !loteVal || !Number.isInteger(cantidadUnidades) || cantidadUnidades < 1) {
            this.mostrarAlerta('Por favor complete todos los campos requeridos', 'error');
            return false;
        }

        // Verificar stock disponible
        const inventario = this.obtenerInventario();
        const productoLower = productoNombre.toLowerCase().trim();
        const item = inventario[productoLower];
        
        if (!item || !item.lotes) {
            this.mostrarAlerta('El producto no existe en el inventario', 'error');
            return false;
        }

        const claveLote = loteVal;
        const registroLote = item.lotes[claveLote] || (claveLote === '|' && Number(item.cantidad) > 0
            ? { cantidadPaletas: item.cantidad, totalPiezas: item.totalPiezas }
            : null);

        if (!registroLote) {
            this.mostrarAlerta('El lote seleccionado no existe para este producto', 'error');
            return false;
        }

        const loteProveedor = registroLote.loteProveedor || '';
        const loteProduccion = registroLote.loteProduccion || '';
        const productoCatalogo = this.obtenerProductoPorNombre(
            productoNombre,
            registroLote.proveedorId || '',
            registroLote.productoId || productoSeleccionado?.id || ''
        );
        if (!productoCatalogo) {
            this.mostrarAlerta('Producto no encontrado en el catálogo', 'error');
            return false;
        }
        const unidadBase = this.obtenerUnidadProducto(productoCatalogo);
        const despachoParcial = productoCatalogo.permiteDespachoPorCaja === true && productoCatalogo.tienePaleta !== false &&
            document.getElementById('modoDespachoCaja')?.value === 'caja';
        const unidadDespacho = despachoParcial ? 'caja' : unidadBase;
        const piezasPorUnidadDespacho = despachoParcial ? Number(productoCatalogo.piezasPorCaja) : Number(productoCatalogo.piezasPorPaleta);
        const piezasDisponibles = this.obtenerPiezasDisponiblesLote(registroLote, productoCatalogo);

        // Descontar también lo reservado en el despacho temporal, usando piezas reales.
        const lotesMismoLote = this.lotesTemporalDespacho.filter(l =>
            l.producto === productoNombre && l.loteClaveInventario === claveLote
        );
        const piezasYaAgregadas = lotesMismoLote.reduce((sum, l) => sum + Number(l.totalPiezas || 0), 0);
        const piezasRestantes = piezasDisponibles - piezasYaAgregadas;
        const piezasADespachar = cantidadUnidades * piezasPorUnidadDespacho;
        const maximoUnidades = Math.floor(piezasRestantes / piezasPorUnidadDespacho);
        if (cantidadUnidades > maximoUnidades) {
            const unidadTexto = despachoParcial ? 'cajas' : unidadBase === 'paleta' ? 'paletas completas' : 'cajas';
            this.mostrarAlerta(`Stock insuficiente en el lote. Disponible: ${maximoUnidades} ${unidadTexto} (${piezasRestantes.toLocaleString()} piezas)`, 'error');
            return false;
        }

        const proveedorDelLote = this.obtenerProveedores().find(proveedor => proveedor.id === (registroLote.proveedorId || productoCatalogo.proveedorId));

        // Agregar lote a la lista temporal
        const lote = {
            id: Date.now() + Math.random(),
            producto: productoNombre,
            productoId: productoCatalogo.id,
            loteClaveInventario: claveLote,
            proveedorId: registroLote.proveedorId || productoCatalogo.proveedorId || '',
            proveedor: registroLote.proveedor || proveedorDelLote?.nombre || '',
            abreviacionProveedor: registroLote.abreviacionProveedor || proveedorDelLote?.abreviacion || '',
            codigoProducto: registroLote.codigoProducto || productoCatalogo.codigo,
            loteProveedor: loteProveedor.toUpperCase(),
            loteProduccion: loteProduccion.toUpperCase(),
            cantidadPaletas: !despachoParcial && unidadBase === 'paleta' ? cantidadUnidades : 0,
            cantidadUnidades,
            unidad: unidadDespacho,
            unidadDespacho,
            piezasPorUnidadDespacho,
            despachoParcial,
            tienePaleta: unidadBase === 'paleta',
            tieneMarcoMetalico: productoCatalogo.tieneMarcoMetalico !== false,
            piezasPorPaleta: productoCatalogo.piezasPorPaleta,
            totalPiezas: piezasADespachar,
            observaciones: observacion || ''
        };

        this.lotesTemporalDespacho.push(lote);
        this.actualizarTablaLotesTemporalDespacho();

        // Limpiar formulario de lote
        document.getElementById('productoDespacho').value = '';
        document.getElementById('loteDespacho').innerHTML = '<option value="">Seleccione un lote...</option>';
        document.getElementById('cantidadDespacho').value = '';
        document.getElementById('observacionDespacho').value = '';
        document.getElementById('detalleLoteDespacho').textContent = '';
        document.getElementById('infoPiezasDespacho').textContent = '';
        document.getElementById('stockDisponible').textContent = '';

        this.mostrarAlerta(`Lote agregado: ${cantidadUnidades} ${unidadDespacho}${cantidadUnidades === 1 ? '' : 's'} de ${productoNombre} (${piezasADespachar.toLocaleString()} piezas)`, 'success');
        return true;
    }

    eliminarLoteTemporalDespacho(idLote) {
        this.lotesTemporalDespacho = this.lotesTemporalDespacho.filter(l => l.id !== idLote);
        this.actualizarTablaLotesTemporalDespacho();
    }

    actualizarTablaLotesTemporalDespacho() {
        const tbody = document.getElementById('lotesDespachoBody');
        const cardLotes = document.getElementById('cardLotesAgregadosDespacho');
        
        if (!tbody) return;

        tbody.innerHTML = '';

        if (this.lotesTemporalDespacho.length === 0) {
            if (cardLotes) cardLotes.style.display = 'none';
            return;
        }

        if (cardLotes) cardLotes.style.display = 'block';

        this.lotesTemporalDespacho.forEach(lote => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td><strong>${lote.producto}</strong></td>
                <td>${lote.loteProveedor}</td>
                <td>${lote.loteProduccion}</td>
                <td>${lote.cantidadUnidades || lote.cantidadPaletas} ${lote.unidad || 'paleta'}${(lote.cantidadUnidades || lote.cantidadPaletas) === 1 ? '' : 's'}</td>
                <td>${lote.totalPiezas.toLocaleString()}</td>
                <td>${lote.observaciones || '-'}</td>
                <td>
                    <button class="btn-action btn-action-delete" onclick="almacen.eliminarLoteTemporalDespacho(${lote.id})">Eliminar</button>
                </td>
            `;
            tbody.appendChild(tr);
        });
    }

    registrarDespachoCompleto() {
        const numeroPedido = document.getElementById('numeroPedido').value;
        const numeroEntrega = document.getElementById('numeroEntrega').value;
        const choferId = document.getElementById('choferDespacho').value;
        const destinoId = document.getElementById('destinoDespacho').value;
        const precintosTexto = (document.getElementById('precintosDespacho').value || '').trim();
        const precintos = precintosTexto
            ? precintosTexto.split('\n').map(p => p.trim()).filter(Boolean)
            : [];
        const choferes = this.obtenerChoferes();
        const destinos = this.obtenerDestinos();
        const choferSeleccionado = choferes.find(c => String(c.id) === String(choferId));
        const destinoSeleccionado = destinos.find(d => String(d.id) === String(destinoId));

        if (!numeroPedido || !numeroEntrega || !choferSeleccionado || !destinoSeleccionado) {
            this.mostrarAlerta('Complete pedido, entrega, chofer y destino', 'error');
            return false;
        }

        if (this.lotesTemporalDespacho.length === 0) {
            this.mostrarAlerta('Debe agregar al menos un lote al despacho', 'error');
            return false;
        }
        const saldosTemporales = new Map();
        const inventarioActual = this.obtenerInventario();
        for (const lote of this.lotesTemporalDespacho) {
            const producto = this.obtenerProductoPorNombre(lote.producto, lote.proveedorId, lote.productoId);
            const item = inventarioActual[lote.producto.toLowerCase().trim()];
            const clave = `${lote.producto.toLowerCase().trim()}|${lote.proveedorId}|${lote.loteClaveInventario || `${lote.loteProveedor}|${lote.loteProduccion}`}`;
            const registro = item?.lotes?.[lote.loteClaveInventario] ||
                this.obtenerRegistroLote(item, lote.loteProveedor, lote.loteProduccion, lote.proveedorId) ||
                (!lote.loteProveedor && !lote.loteProduccion && item?.cantidad > 0
                    ? { cantidadPaletas: item.cantidad, totalPiezas: item.totalPiezas }
                    : null);
            const piezasPrevias = saldosTemporales.has(clave)
                ? saldosTemporales.get(clave)
                : this.obtenerPiezasDisponiblesLote(registro, producto);
            const unidadesPrevias = producto?.piezasPorPaleta
                ? Math.ceil(piezasPrevias / Number(producto.piezasPorPaleta))
                : 0;
            const piezasPosteriores = Math.max(0, piezasPrevias - Number(lote.totalPiezas || 0));
            const unidadesPosteriores = producto?.piezasPorPaleta && piezasPosteriores > 0
                ? Math.ceil(piezasPosteriores / Number(producto.piezasPorPaleta))
                : 0;
            lote.cantidadComponentes = producto?.tienePaleta !== false
                ? Math.max(0, unidadesPrevias - unidadesPosteriores)
                : Number(lote.cantidadUnidades || 0);
            saldosTemporales.set(clave, piezasPosteriores);
        }
        if (!this.validarConfiguracionComponentes(this.lotesTemporalDespacho)) return false;
        if (!this.validarStockComponentes(this.lotesTemporalDespacho)) return false;

        // Generar número de despacho
        const fechaDespacho = new Date().toISOString();
        const numeroDespacho = this.generarNumeroDespacho(fechaDespacho);

        // Calcular totales
        let totalPaletas = 0;
        let totalUnidades = 0;
        let totalPiezas = 0;
        const lotesConMarcos = [];

        // Registrar cada lote en el inventario y en el historial
        this.lotesTemporalDespacho.forEach(lote => {
            totalPaletas += lote.cantidadPaletas || 0;
            totalUnidades += lote.cantidadUnidades || lote.cantidadPaletas || 0;
            totalPiezas += lote.totalPiezas;
            
            // Retirar del inventario
            if (lote.despachoParcial) {
                this.retirarPiezasProducto(lote.producto, lote.loteProveedor, lote.loteProduccion,
                    lote.totalPiezas, lote.cantidadUnidades, lote.observaciones, lote.proveedorId, lote.productoId);
            } else {
                this.retirarProducto(
                    lote.producto,
                    lote.cantidadUnidades || lote.cantidadPaletas,
                    lote.observaciones,
                    lote.loteProveedor,
                    lote.loteProduccion,
                    lote.proveedorId,
                    lote.productoId
                );
            }
            lotesConMarcos.push({
                producto: lote.producto,
                productoId: lote.productoId,
                proveedorId: lote.proveedorId,
                proveedor: lote.proveedor,
                abreviacionProveedor: lote.abreviacionProveedor,
                codigoProducto: lote.codigoProducto,
                loteProveedor: lote.loteProveedor,
                loteProduccion: lote.loteProduccion,
                cantidadPaletas: lote.cantidadPaletas,
                cantidadUnidades: lote.cantidadUnidades,
                unidad: lote.unidad,
                totalPiezas: lote.totalPiezas,
                observaciones: lote.observaciones
            });
            lotesConMarcos.push(...this.movimientosDeComponentes(lote, 'despacho'));
        });

        // Crear registro de despacho completo
        const despachoCompleto = {
            id: Date.now(),
            numeroDespacho: numeroDespacho,
            fecha: fechaDespacho,
            numeroPedido: numeroPedido,
            numeroEntrega: numeroEntrega,
            choferId: choferSeleccionado.id,
            choferNombre: choferSeleccionado.nombre,
            choferCedula: choferSeleccionado.cedula,
            choferPlaca: choferSeleccionado.placa,
            empresaTransportista: choferSeleccionado.empresa,
            destinoId: destinoSeleccionado.id,
            destinoNombre: destinoSeleccionado.nombre,
            precintos: precintos,
            lotes: lotesConMarcos,
            totalPaletas: totalPaletas,
            totalUnidades,
            totalPiezas: totalPiezas
        };

        // Guardar despacho completo
        const despachos = this.obtenerDespachos();
        despachos.push(despachoCompleto);
        this.guardarDespachos(despachos);
        this.historialDespachosPagina = 1;

        // Limpiar formulario
        this.lotesTemporalDespacho = [];
        this.actualizarTablaLotesTemporalDespacho();
        document.getElementById('numeroPedido').value = '';
        document.getElementById('numeroEntrega').value = '';
        document.getElementById('choferDespacho').value = '';
        document.getElementById('destinoDespacho').value = '';
        document.getElementById('precintosDespacho').value = '';
        this.actualizarInfoChoferSeleccionado();
        document.getElementById('despachoForm').reset();

        this.mostrarAlerta(`Despacho ${numeroDespacho} registrado: ${totalUnidades} unidades (${totalPiezas.toLocaleString()} piezas)`, 'success');
        
        // Limpiar inventario (eliminar lotes y productos con cantidad 0)
        this.limpiarInventario();

        // Actualizar vistas
        this.actualizarHistorialDespachos();
        this.actualizarInventario();
        this.actualizarSelectInventario();
        this.actualizarSelectProductos();
        this.actualizarVistaPrevia();

        return true;
    }

    cancelarDespachoTemporal() {
        if (confirm('¿Está seguro de que desea cancelar este despacho? Se perderán todos los lotes agregados.')) {
            this.lotesTemporalDespacho = [];
            this.actualizarTablaLotesTemporalDespacho();
            document.getElementById('numeroPedido').value = '';
            document.getElementById('numeroEntrega').value = '';
            document.getElementById('despachoForm').reset();
        }
    }

    generarDocumentoRecepcion(recepcionId) {
        const recepciones = this.obtenerRecepciones();
        const recepcion = recepciones.find(r => r.id === recepcionId);
        
        if (!recepcion) {
            this.mostrarAlerta('Recepción no encontrada', 'error');
            return;
        }

        // Crear ventana para imprimir
        const ventana = window.open('', '_blank');
        
        const fechaRecepcion = new Date(recepcion.fecha);
        const fechaFactura = new Date(recepcion.fechaFactura);
        const productosCatalogo = this.obtenerProductos();
        const marcosMetalicosRecibidos = recepcion.lotes.filter(l => l.tipoComponente === 'marcoMetalico').reduce((total, lote) => total + (lote.cantidadUnidades ?? lote.cantidadPaletas ?? 0), 0);
        const marcosMaderaRecibidos = recepcion.lotes.filter(l => l.tipoComponente === 'madera').reduce((total, lote) => total + (lote.cantidadUnidades ?? lote.cantidadPaletas ?? 0), 0);
        
        ventana.document.write(`
<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Documento de Recepción ${recepcion.numeroRecepcion}</title>
    <style>
        * {
            margin: 0;
            padding: 0;
            box-sizing: border-box;
        }
        body {
            font-family: 'Arial', sans-serif;
            background: white;
            color: #1a1a1a;
            padding: 0;
        }
        .header-container {
            background: linear-gradient(135deg, #2c2c2c 0%, #1a1a1a 100%);
            padding: 40px;
            position: relative;
            overflow: hidden;
        }
        .header-shapes {
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            bottom: 0;
            opacity: 0.1;
        }
        .shape {
            position: absolute;
            background: #000;
        }
        .shape-1 {
            width: 200px;
            height: 200px;
            border-radius: 50%;
            top: -50px;
            right: 100px;
            transform: rotate(45deg);
        }
        .shape-2 {
            width: 150px;
            height: 300px;
            top: 50px;
            right: 200px;
            transform: skewY(-20deg);
        }
        .header-content {
            position: relative;
            z-index: 1;
            display: flex;
            justify-content: space-between;
            align-items: center;
            flex-wrap: wrap;
            gap: 20px;
        }
        .logo-container {
            display: flex;
            align-items: center;
            gap: 30px;
        }
        .logo-almacen {
            max-height: 80px;
            max-width: 200px;
            object-fit: contain;
        }
        .logo-producto {
            max-height: 80px;
            max-width: 150px;
            object-fit: contain;
        }
        .logo-cliente {
            max-height: 60px;
            max-width: 120px;
            object-fit: contain;
        }
        .logo-box {
            background: #1a1a1a;
            padding: 20px 40px;
            color: white;
            font-weight: bold;
            font-size: 18px;
            letter-spacing: 2px;
        }
        .invoice-title {
            color: white;
            font-size: 48px;
            font-weight: bold;
            letter-spacing: 4px;
            text-transform: uppercase;
            flex: 1;
            text-align: center;
        }
        .logo-section {
            display: flex;
            align-items: center;
            gap: 15px;
            margin-bottom: 10px;
        }
        .logo-section img {
            vertical-align: middle;
        }
        .header-bottom {
            background: #2c2c2c;
            height: 60px;
            position: relative;
            margin-top: -30px;
            border-radius: 30px 30px 0 0;
        }
        .content-wrapper {
            padding: 40px;
        }
        .info-grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 30px;
            margin-bottom: 40px;
        }
        .info-left h3 {
            font-weight: bold;
            margin-bottom: 15px;
            font-size: 14px;
            text-transform: uppercase;
            letter-spacing: 1px;
        }
        .info-left p {
            margin: 5px 0;
            color: #4a4a4a;
        }
        .info-right {
            text-align: right;
        }
        .total-due-box {
            background: #2c2c2c;
            color: white;
            padding: 20px 30px;
            border-radius: 8px;
            margin-bottom: 20px;
            display: inline-block;
        }
        .total-due-box h4 {
            font-size: 12px;
            text-transform: uppercase;
            letter-spacing: 1px;
            margin-bottom: 10px;
            opacity: 0.9;
        }
        .total-due-box .amount {
            font-size: 32px;
            font-weight: bold;
        }
        .info-right p {
            margin: 8px 0;
            color: #4a4a4a;
        }
        .info-right strong {
            color: #1a1a1a;
        }
        table {
            width: 100%;
            border-collapse: collapse;
            margin: 30px 0;
        }
        thead {
            background: #e8e8e8;
        }
        th {
            padding: 15px;
            text-align: left;
            font-weight: bold;
            font-size: 12px;
            text-transform: uppercase;
            letter-spacing: 1px;
            color: #1a1a1a;
            border-bottom: 2px solid #2c2c2c;
        }
        td {
            padding: 15px;
            border-bottom: 1px solid #e8e8e8;
            color: #4a4a4a;
        }
        tbody tr:hover {
            background: #f5f5f5;
        }
        .totals-section {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 30px;
            margin-top: 40px;
        }
        .payment-info {
            background: #f8f8f8;
            padding: 20px;
            border-radius: 8px;
        }
        .payment-info h4 {
            font-weight: bold;
            margin-bottom: 15px;
            font-size: 14px;
            text-transform: uppercase;
            letter-spacing: 1px;
        }
        .payment-info p {
            margin: 5px 0;
            color: #4a4a4a;
            font-size: 13px;
        }
        .totals-right {
            text-align: right;
        }
        .total-row {
            padding: 12px 0;
            border-bottom: 1px solid #e8e8e8;
            color: #4a4a4a;
        }
        .total-row:last-child {
            border-bottom: none;
        }
        .total-row.final {
            background: #2c2c2c;
            color: white;
            padding: 20px;
            border-radius: 8px;
            margin-top: 10px;
            font-size: 24px;
            font-weight: bold;
            position: relative;
            overflow: hidden;
        }
        .total-row.final::before {
            content: '';
            position: absolute;
            top: -50%;
            right: -20%;
            width: 200%;
            height: 200%;
            background: repeating-linear-gradient(
                45deg,
                transparent,
                transparent 10px,
                rgba(0,0,0,0.1) 10px,
                rgba(0,0,0,0.1) 20px
            );
        }
        .total-row.final span {
            position: relative;
            z-index: 1;
        }
        .signature-area {
            margin-top: 40px;
            padding-top: 20px;
            border-top: 2px solid #e8e8e8;
            text-align: center;
        }
        .signature-line {
            border-top: 1px solid #1a1a1a;
            width: 200px;
            margin: 40px auto 10px;
        }
        .footer {
            background: #2c2c2c;
            color: white;
            padding: 30px;
            text-align: center;
            margin-top: 50px;
            position: relative;
            border-radius: 30px 30px 0 0;
        }
        .footer::before {
            content: '';
            position: absolute;
            top: -20px;
            left: 0;
            right: 0;
            height: 40px;
            background: #2c2c2c;
            border-radius: 20px 20px 0 0;
        }
        .footer p {
            margin: 5px 0;
            font-size: 13px;
            opacity: 0.9;
        }
        .info-left .logo-section {
            margin-bottom: 15px;
        }
        .info-left .logo-section div {
            flex: 1;
        }
        @media print {
            body {
                padding: 0;
            }
            .header-bottom {
                margin-top: -20px;
            }
            .logo-almacen, .logo-producto, .logo-cliente {
                max-height: 60px;
            }
        }
    </style>
</head>
<body>
    <div class="header-container">
        <div class="header-shapes">
            <div class="shape shape-1"></div>
            <div class="shape shape-2"></div>
        </div>
        <div class="header-content">
            <div class="logo-container">
                <img src="logos/logo_almacen.png" alt="Logo Almacén" class="logo-almacen" onerror="this.style.display='none'">
                <img src="logos/logo_producto.png" alt="Logo Producto" class="logo-producto" onerror="this.style.display='none'">
            </div>
            <div class="invoice-title">RECEPCIÓN</div>
        </div>
    </div>
    <div class="header-bottom"></div>
    
    <div class="content-wrapper">
        <div class="info-grid">
            <div class="info-left">
                <h3>Recepción Para:</h3>
                <div class="logo-section">
                    <img src="logos/logo_cliente.png" alt="Logo Cliente" class="logo-cliente" onerror="this.style.display='none'">
                    <div>
                        <p><strong>Almacén Principal</strong></p>
                        <p>Operaciones Guaracarumbo Corporación Alianza</p>
                    </div>
                </div>
                <p>N° Recepción: <strong>${recepcion.numeroRecepcion}</strong></p>
                <p><strong>N° Embarque:</strong> ${recepcion.numeroEmbarque || 'N/D'}</p>
            </div>
            <div class="info-right">
                <div class="total-due-box">
                    <h4>Total Unidades</h4>
                    <div class="amount">${recepcion.totalUnidades ?? recepcion.totalPaletas}</div>
                </div>
                <p><strong>Fecha:</strong> ${fechaRecepcion.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' })}</p>
                <p><strong>Hora:</strong> ${fechaRecepcion.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}</p>
                <p><strong>Factura:</strong> ${recepcion.numeroFactura}</p>
                <p><strong>SAP:</strong> ${recepcion.numeroSAP}</p>
                <p><strong>Marcos recibidos:</strong> ${marcosMaderaRecibidos} madera / ${marcosMetalicosRecibidos} metálicos</p>
            </div>
        </div>

        <table>
            <thead>
                <tr>
                    <th>Producto</th>
                    <th>Proveedor</th>
                    <th>Cliente</th>
                    <th>Código</th>
                    <th>Presentación</th>
                    <th>Unidades recibidas</th>
                    <th>Piezas</th>
                    <th>Lote</th>
                </tr>
            </thead>
            <tbody>
                ${recepcion.lotes.map(lote => {
                    const productoCatalogo = productosCatalogo.find(p => p.nombre === lote.producto);
                    const codigo = lote.codigoProducto || (productoCatalogo && productoCatalogo.codigo ? productoCatalogo.codigo : '-');
                    const loteLabel = `${lote.loteProveedor || ''} ${lote.loteProduccion || ''}`.trim();
                    // Determinar si es un marco (no tiene lote)
                    const esMarco = !lote.loteProveedor && !lote.loteProduccion;
                    const presentacion = esMarco ? 'pieza' : (lote.unidad || (lote.tienePaleta === false ? 'caja' : 'paleta'));
                    const cantidadMostrar = lote.cantidadUnidades ?? lote.cantidadPaletas ?? 0;
                    const proveedorNombre = lote.proveedor || lote.abreviacionProveedor || '-';
                    return `
                    <tr>
                        <td><strong>${lote.producto}</strong></td>
                        <td>${proveedorNombre}</td>
                        <td>${lote.cliente || '-'}</td>
                        <td>${codigo}</td>
                        <td>${presentacion}</td>
                        <td>${cantidadMostrar.toLocaleString()}</td>
                        <td>${(lote.totalPiezas || 0).toLocaleString()}</td>
                        <td>${loteLabel || '-'}</td>
                    </tr>
                `;
                }).join('')}
            </tbody>
        </table>

        <div class="totals-section">
            <div class="payment-info">
                <h4>Información Adicional</h4>
                <p><strong>Fecha Factura:</strong> ${fechaFactura.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' })}</p>
                <p><strong>N° Factura:</strong> ${recepcion.numeroFactura}</p>
                <p><strong>N° SAP:</strong> ${recepcion.numeroSAP}</p>
                <p><strong>N° Embarque:</strong> ${recepcion.numeroEmbarque || 'N/D'}</p>
            </div>
            <div class="totals-right">
                <div class="total-row">
                    <strong>Subtotal unidades:</strong> ${recepcion.totalUnidades ?? recepcion.totalPaletas}
                </div>
                <div class="total-row">
                    <strong>Marcos madera:</strong> ${marcosMaderaRecibidos}
                </div>
                <div class="total-row">
                    <strong>Marcos metálicos:</strong> ${marcosMetalicosRecibidos}
                </div>
                <div class="total-row">
                    <strong>Total Piezas:</strong> ${recepcion.totalPiezas.toLocaleString()}
                </div>
                <div class="total-row final">
                    <span>TOTAL: ${recepcion.totalPiezas.toLocaleString()} piezas</span>
                </div>
            </div>
        </div>

        <div class="signature-area">
            <div class="signature-line"></div>
            <p>Autorizado</p>
        </div>
    </div>

    <div class="footer">
        <p>¡Gracias por su gestión!</p>
        <p>Documento generado el ${new Date().toLocaleDateString('es-ES')} a las ${new Date().toLocaleTimeString('es-ES')}</p>
    </div>

    <script>
        window.onload = function() {
            window.print();
        };
    </script>
</body>
</html>
        `);
        ventana.document.close();
    }

    abrirGuiaDespacho(despachoId) {
        const despacho = this.obtenerDespachos().find(d => String(d.id) === String(despachoId));
        if (!despacho) {
            this.mostrarAlerta('Despacho no encontrado', 'error');
            return;
        }

        const guia = despacho.guia || {};
        const valores = {
            notaSalida: guia.notaSalida || '',
            pedidoTraslado: guia.pedidoTraslado || despacho.numeroPedido || '',
            nombreComercial: guia.nombreComercial || despacho.destinoNombre || '',
            localidadOrigen: guia.localidadOrigen || 'ALMACEN EXTERNO CORPORACION ALIANZA',
            direccionOrigen: guia.direccionOrigen || 'CARRETERA PANAMERICANA PARCELA G GALPON B SECTOR GUARACARUMBO KM 37 MUNICIPIO GUAICAIPURO, ESTADO MIRANDA',
            transportista: guia.transportista || despacho.empresaTransportista || '',
            placaVehiculo: guia.placaVehiculo || despacho.choferPlaca || '',
            cedulaChofer: guia.cedulaChofer || despacho.choferCedula || '',
            placaRemolque: guia.placaRemolque || '',
            precintos: guia.precintos || (Array.isArray(despacho.precintos) ? despacho.precintos.join(', ') : despacho.precintos || '')
        };
        const modal = document.getElementById('guiaDespachoModal');
        if (!modal) {
            this.mostrarAlerta('No se encontró el formulario de la guía de despacho', 'error');
            return;
        }
        modal.dataset.despachoId = String(despacho.id);
        Object.entries(valores).forEach(([campo, valor]) => {
            const input = document.getElementById(`guia${campo.charAt(0).toUpperCase()}${campo.slice(1)}`);
            if (input) input.value = valor;
        });
        modal.classList.add('show');
    }

    guardarDatosGuiaDespacho() {
        const modal = document.getElementById('guiaDespachoModal');
        const despachoId = modal && modal.dataset.despachoId;
        const despachos = this.obtenerDespachos();
        const despacho = despachos.find(d => String(d.id) === String(despachoId));
        if (!despacho) {
            this.mostrarAlerta('No se encontró el despacho seleccionado para guardar la guía', 'error');
            return false;
        }

        const campos = ['notaSalida', 'pedidoTraslado', 'nombreComercial', 'localidadOrigen', 'direccionOrigen', 'transportista', 'placaVehiculo', 'cedulaChofer', 'placaRemolque', 'precintos'];
        despacho.guia = despacho.guia || {};
        campos.forEach(campo => {
            const id = `guia${campo.charAt(0).toUpperCase()}${campo.slice(1)}`;
            const input = document.getElementById(id);
            despacho.guia[campo] = input ? input.value.trim() : '';
        });
        this.guardarDespachos(despachos);
        this.mostrarAlerta('Datos de la guía guardados en el despacho seleccionado', 'success');
        return true;
    }

    imprimirGuiaDespacho() {
        if (!this.guardarDatosGuiaDespacho()) return;
        const modal = document.getElementById('guiaDespachoModal');
        const despacho = this.obtenerDespachos().find(d => String(d.id) === String(modal.dataset.despachoId));
        if (!despacho) {
            this.mostrarAlerta('No se encontró el despacho seleccionado para imprimir', 'error');
            return;
        }
        this.cerrarGuiaDespacho();
        this.renderOrdenTraslado(despacho);
    }

    cerrarGuiaDespacho() {
        const modal = document.getElementById('guiaDespachoModal');
        if (!modal) return;
        modal.classList.remove('show');
        delete modal.dataset.despachoId;
    }

    renderOrdenTraslado(despacho) {
        const productosCatalogo = this.obtenerProductos();
        const proveedores = this.obtenerProveedores();
        const guia = despacho.guia || {};
        const escapar = valor => String(valor ?? '').replace(/[&<>"']/g, caracter => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        })[caracter]);
        const fechaDespacho = new Date(despacho.fecha);
        const formatearHora = (date) => date.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
        const formatearFecha = (date) => date.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
        const precintos = guia.precintos || (Array.isArray(despacho.precintos)
            ? despacho.precintos.join(', ') || 'N/D'
            : despacho.precintos || 'N/D');
        const datosGuia = [
            ['Nota de salida', guia.notaSalida],
            ['Pedido de traslado', guia.pedidoTraslado || despacho.numeroPedido],
            ['Nombre comercial del destinatario', guia.nombreComercial || despacho.destinoNombre],
            ['Localidad de origen', guia.localidadOrigen],
            ['Dirección de origen', guia.direccionOrigen],
            ['Transportista / razón social', guia.transportista || despacho.empresaTransportista],
            ['Placa del vehículo', guia.placaVehiculo || despacho.choferPlaca],
            ['Cédula del chofer', guia.cedulaChofer || despacho.choferCedula],
            ['Placa del remolque', guia.placaRemolque],
            ['Precintos', precintos]
        ];
        const lotesBase = despacho.lotes || [];
        const lotesEnDocumento = lotesBase;
        const esMarcoMetal = lote => lote.tipoComponente === 'marcoMetalico';
        const esMarcoMadera = lote => lote.tipoComponente === 'madera';
        const unidadesLote = lote => lote.cantidadUnidades ?? lote.cantidadPaletas ?? 0;
        const totalMarcosMetalicos = lotesBase.filter(esMarcoMetal).reduce((sum, lote) => sum + unidadesLote(lote), 0);
        const totalMarcosMadera = lotesBase.filter(esMarcoMadera).reduce((sum, lote) => sum + unidadesLote(lote), 0);
        const totalPaletasComponente = lotesBase.filter(lote => lote.tipoComponente === 'paleta').reduce((sum, lote) => sum + unidadesLote(lote), 0);
        const marcosLinea = `${totalMarcosMadera} madera / ${totalMarcosMetalicos} metálicos; paletas: ${totalPaletasComponente}`;

        const html = `
<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Orden de Traslado ${despacho.numeroDespacho}</title>
  <style>
    @page { size: letter portrait; margin: .35in; }
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: 'Arial', sans-serif; color: #111; background: #fff; padding: 8px; }
    h1 { text-align: center; letter-spacing: 1px; font-size: 30px; margin-bottom: 20px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 18px; font-size: 13px; margin-bottom: 18px; }
    .guide-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px 18px; font-size: 12px; margin: 0 0 18px; padding: 10px; border: 1px solid #999; }
    .guide-grid .wide { grid-column: 1 / -1; }
    .label { font-weight: bold; text-transform: uppercase; letter-spacing: 0.5px; }
    .section-title { margin: 18px 0 8px 0; font-weight: bold; font-size: 14px; text-transform: uppercase; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 13px; }
    thead { background: #f2f2f2; }
    th, td { padding: 9px 7px; border-bottom: 1px solid #dcdcdc; text-align: left; }
    th { font-weight: bold; text-transform: uppercase; font-size: 12px; }
    .totals { margin-top: 10px; font-size: 13px; }
    .totals .row { display: flex; justify-content: space-between; padding: 3px 0; }
    .footer-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px 26px; margin-top: 26px; font-size: 13px; }
    .sign { display: grid; grid-template-columns: repeat(3, 1fr); gap: 26px; margin-top: 34px; align-items: end; font-size: 12px; }
    .line { border-top: 1px solid #111; height: 38px; }
    .small { font-size: 12px; text-align: center; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <h1>ORDEN DE TRASLADO</h1>

  <div class="grid">
    <div><span class="label">Despacho para:</span> Cliente PepsiCo</div>
    <div><span class="label">N° Orden:</span> ${despacho.numeroDespacho}</div>
    <div><span class="label">Punto de carga:</span> Operaciones Guaracarumbo Corporación Alianza</div>
    <div><span class="label">Fecha:</span> ${formatearFecha(fechaDespacho)}</div>
    <div><span class="label">Pedido:</span> ${despacho.numeroPedido}</div>
    <div><span class="label">Hora:</span> ${formatearHora(fechaDespacho)}</div>
    <div><span class="label">Entrega:</span> ${despacho.numeroEntrega}</div>
    <div><span class="label">Precintos:</span> ${precintos}</div>
    <div><span class="label">Chofer:</span> ${despacho.choferNombre || 'N/D'} ${despacho.choferCedula ? '(' + despacho.choferCedula + ')' : ''}</div>
    <div><span class="label">Placa / Empresa:</span> ${despacho.choferPlaca || 'N/D'} • ${despacho.empresaTransportista || ''}</div>
    <div><span class="label">Destino:</span> ${despacho.destinoNombre || 'N/D'}</div>
    <div><span class="label">Marcos:</span> ${marcosLinea}</div>
  </div>

  <div class="guide-grid">
    ${datosGuia.map(([label, valor], index) => `<div${index === 4 ? ' class="wide"' : ''}><span class="label">${escapar(label)}:</span> ${escapar(valor || 'N/D')}</div>`).join('')}
  </div>

  <div class="section-title">Detalle de Productos</div>
  <table>
    <thead>
      <tr>
        <th>Producto</th>
                <th>Proveedor</th>
        <th>Código</th>
                <th>Presentación</th>
                <th>Unidades</th>
                <th>Piezas</th>
        <th>Lote</th>
      </tr>
    </thead>
    <tbody>
      ${lotesEnDocumento.map(lote => {
        const productoCatalogo = productosCatalogo.find(p => p.nombre === lote.producto);
                const codigo = lote.codigoProducto || (productoCatalogo && productoCatalogo.codigo ? productoCatalogo.codigo : '-');
        const loteLabel = `${lote.loteProveedor || ''} ${lote.loteProduccion || ''}`.trim();
        const esMarco = !lote.loteProveedor && !lote.loteProduccion && (lote.producto || '').toLowerCase().includes('marco');
                const presentacion = esMarco ? 'pieza' : (lote.unidad || (productoCatalogo?.tienePaleta === false ? 'caja' : 'paleta'));
                const cantidadMostrar = unidadesLote(lote);
                const proveedorNombre = lote.proveedor || proveedores.find(proveedor => proveedor.id === lote.proveedorId)?.nombre || '-';
        return `
          <tr>
            <td>${lote.producto}</td>
                        <td>${proveedorNombre}</td>
            <td>${codigo}</td>
                        <td>${presentacion}</td>
            <td>${cantidadMostrar.toLocaleString()}</td>
                        <td>${(lote.totalPiezas || 0).toLocaleString()}</td>
            <td>${loteLabel || '-'}</td>
          </tr>
        `;
      }).join('')}
    </tbody>
  </table>

  <div class="totals">
    <div class="row"><span class="label">Total unidades:</span><span><strong>${despacho.totalUnidades ?? despacho.totalPaletas}</strong></span></div>
    <div class="row"><span class="label">Total paletas:</span><span>${despacho.totalPaletas}</span></div>
    <div class="row"><span class="label">Paletas:</span><span>${totalPaletasComponente}</span></div>
    <div class="row"><span class="label">Marcos madera:</span><span>${totalMarcosMadera}</span></div>
    <div class="row"><span class="label">Marcos metálicos:</span><span>${totalMarcosMetalicos}</span></div>
    <div class="row"><span class="label">Total piezas:</span><span><strong>${despacho.totalPiezas.toLocaleString()}</strong></span></div>
  </div>

  <div class="section-title">Responsables</div>
  <div class="footer-grid">
    <div><span class="label">Conductor:</span><br>${despacho.choferNombre || 'N/D'}</div>
    <div><span class="label">Recibe conforme:</span><br>&nbsp;</div>
    <div><span class="label">Fecha:</span><br>${formatearFecha(fechaDespacho)}</div>
  </div>

  <div class="sign">
    <div class="text-center">
      <div class="line"></div>
      <div class="small">Conductor</div>
    </div>
    <div class="text-center">
      <div class="line"></div>
      <div class="small">Recibido conforme</div>
      <div style="margin-top: 8px; font-size: 11px;">
        <input type="checkbox" id="confirmacionRecibido" style="margin-right: 5px;">
        <label for="confirmacionRecibido">Confirmo que recibí la mercancía</label>
      </div>
    </div>
    <div class="text-center">
      <div class="line"></div>
      <div class="small">Autoriza</div>
    </div>
  </div>
  <script>window.addEventListener('load', () => setTimeout(() => window.print(), 100));<\/script>
</body>
</html>
        `;

        const ventana = window.open('', `despacho-${String(despacho.id)}-${Date.now()}`);
        if (!ventana) {
            this.mostrarAlerta('Permita ventanas emergentes para imprimir el documento de despacho', 'error');
            return;
        }
        ventana.document.open();
        ventana.document.write(html);
        ventana.document.close();
    }

    generarDocumentoDespacho(despachoId) {
        const despachos = this.obtenerDespachos();
        const despacho = despachos.find(d => String(d.id) === String(despachoId));
        
        if (!despacho) {
            this.mostrarAlerta('Despacho no encontrado', 'error');
            return;
        }
        return this.abrirGuiaDespacho(despacho.id);

        // Crear ventana para imprimir
        const ventana = window.open('', '_blank');
        
        const fechaDespacho = new Date(despacho.fecha);
        
        ventana.document.write(`
<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Documento de Despacho ${despacho.numeroDespacho}</title>
    <style>
        * {
            margin: 0;
            padding: 0;
            box-sizing: border-box;
        }
        body {
            font-family: 'Arial', sans-serif;
            background: white;
            color: #1a1a1a;
            padding: 0;
        }
        .header-container {
            background: linear-gradient(135deg, #2c2c2c 0%, #1a1a1a 100%);
            padding: 40px;
            position: relative;
            overflow: hidden;
        }
        .header-shapes {
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            bottom: 0;
            opacity: 0.1;
        }
        .shape {
            position: absolute;
            background: #000;
        }
        .shape-1 {
            width: 200px;
            height: 200px;
            border-radius: 50%;
            top: -50px;
            right: 100px;
            transform: rotate(45deg);
        }
        .shape-2 {
            width: 150px;
            height: 300px;
            top: 50px;
            right: 200px;
            transform: skewY(-20deg);
        }
        .header-content {
            position: relative;
            z-index: 1;
            display: flex;
            justify-content: space-between;
            align-items: center;
            flex-wrap: wrap;
            gap: 20px;
        }
        .logo-container {
            display: flex;
            align-items: center;
            gap: 30px;
        }
        .logo-almacen {
            max-height: 80px;
            max-width: 200px;
            object-fit: contain;
        }
        .logo-producto {
            max-height: 80px;
            max-width: 150px;
            object-fit: contain;
        }
        .logo-cliente {
            max-height: 60px;
            max-width: 120px;
            object-fit: contain;
        }
        .logo-box {
            background: #1a1a1a;
            padding: 20px 40px;
            color: white;
            font-weight: bold;
            font-size: 18px;
            letter-spacing: 2px;
        }
        .invoice-title {
            color: white;
            font-size: 48px;
            font-weight: bold;
            letter-spacing: 4px;
            text-transform: uppercase;
            flex: 1;
            text-align: center;
        }
        .logo-section {
            display: flex;
            align-items: center;
            gap: 15px;
            margin-bottom: 10px;
        }
        .logo-section img {
            vertical-align: middle;
        }
        .header-bottom {
            background: #2c2c2c;
            height: 60px;
            position: relative;
            margin-top: -30px;
            border-radius: 30px 30px 0 0;
        }
        .content-wrapper {
            padding: 40px;
        }
        .info-grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 30px;
            margin-bottom: 40px;
        }
        .info-left h3 {
            font-weight: bold;
            margin-bottom: 15px;
            font-size: 14px;
            text-transform: uppercase;
            letter-spacing: 1px;
        }
        .info-left p {
            margin: 5px 0;
            color: #4a4a4a;
        }
        .info-left .logo-section {
            margin-bottom: 15px;
        }
        .info-left .logo-section div {
            flex: 1;
        }
        .info-right {
            text-align: right;
        }
        .total-due-box {
            background: #2c2c2c;
            color: white;
            padding: 20px 30px;
            border-radius: 8px;
            margin-bottom: 20px;
            display: inline-block;
        }
        .total-due-box h4 {
            font-size: 12px;
            text-transform: uppercase;
            letter-spacing: 1px;
            margin-bottom: 10px;
            opacity: 0.9;
        }
        .total-due-box .amount {
            font-size: 32px;
            font-weight: bold;
        }
        .info-right p {
            margin: 8px 0;
            color: #4a4a4a;
        }
        .info-right strong {
            color: #1a1a1a;
        }
        table {
            width: 100%;
            border-collapse: collapse;
            margin: 30px 0;
        }
        thead {
            background: #e8e8e8;
        }
        th {
            padding: 15px;
            text-align: left;
            font-weight: bold;
            font-size: 12px;
            text-transform: uppercase;
            letter-spacing: 1px;
            color: #1a1a1a;
            border-bottom: 2px solid #2c2c2c;
        }
        td {
            padding: 15px;
            border-bottom: 1px solid #e8e8e8;
            color: #4a4a4a;
        }
        tbody tr:hover {
            background: #f5f5f5;
        }
        .totals-section {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 30px;
            margin-top: 40px;
        }
        .payment-info {
            background: #f8f8f8;
            padding: 20px;
            border-radius: 8px;
        }
        .payment-info h4 {
            font-weight: bold;
            margin-bottom: 15px;
            font-size: 14px;
            text-transform: uppercase;
            letter-spacing: 1px;
        }
        .payment-info p {
            margin: 5px 0;
            color: #4a4a4a;
            font-size: 13px;
        }
        .totals-right {
            text-align: right;
        }
        .total-row {
            padding: 12px 0;
            border-bottom: 1px solid #e8e8e8;
            color: #4a4a4a;
        }
        .total-row:last-child {
            border-bottom: none;
        }
        .total-row.final {
            background: #2c2c2c;
            color: white;
            padding: 20px;
            border-radius: 8px;
            margin-top: 10px;
            font-size: 24px;
            font-weight: bold;
            position: relative;
            overflow: hidden;
        }
        .total-row.final::before {
            content: '';
            position: absolute;
            top: -50%;
            right: -20%;
            width: 200%;
            height: 200%;
            background: repeating-linear-gradient(
                45deg,
                transparent,
                transparent 10px,
                rgba(0,0,0,0.1) 10px,
                rgba(0,0,0,0.1) 20px
            );
        }
        .total-row.final span {
            position: relative;
            z-index: 1;
        }
        .signature-area {
            margin-top: 40px;
            padding-top: 20px;
            border-top: 2px solid #e8e8e8;
            text-align: center;
        }
        .signature-line {
            border-top: 1px solid #1a1a1a;
            width: 200px;
            margin: 40px auto 10px;
        }
        .footer {
            background: #2c2c2c;
            color: white;
            padding: 30px;
            text-align: center;
            margin-top: 50px;
            position: relative;
            border-radius: 30px 30px 0 0;
        }
        .footer::before {
            content: '';
            position: absolute;
            top: -20px;
            left: 0;
            right: 0;
            height: 40px;
            background: #2c2c2c;
            border-radius: 20px 20px 0 0;
        }
        .footer p {
            margin: 5px 0;
            font-size: 13px;
            opacity: 0.9;
        }
        @media print {
            body {
                padding: 0;
            }
            .header-bottom {
                margin-top: -20px;
            }
            .logo-almacen, .logo-producto, .logo-cliente {
                max-height: 60px;
            }
        }
    </style>
</head>
<body>
    <div class="header-container">
        <div class="header-shapes">
            <div class="shape shape-1"></div>
            <div class="shape shape-2"></div>
        </div>
        <div class="header-content">
            <div class="logo-container">
                <img src="logos/logo_almacen.png" alt="Logo Almacén" class="logo-almacen" onerror="this.style.display='none'">
                <img src="logos/logo_producto.png" alt="Logo Producto" class="logo-producto" onerror="this.style.display='none'">
            </div>
            <div class="invoice-title">DESPACHO</div>
        </div>
    </div>
    <div class="header-bottom"></div>
    
    <div class="content-wrapper">
        <div class="info-grid">
            <div class="info-left">
                <h3>Despacho Para:</h3>
                <div class="logo-section">
                    <img src="logos/logo_cliente.png" alt="Logo Cliente" class="logo-cliente" onerror="this.style.display='none'">
                    <div>
                        <p><strong>Cliente PepsiCo</strong></p>
                        <p><strong>Operaciones Guaracarumbo Corporación Alianza</strong></p>
                    </div>
                </div>
                <p>N° Despacho: <strong>${despacho.numeroDespacho}</strong></p>
                <p><strong>Chofer:</strong> ${despacho.choferNombre || 'N/D'} ${despacho.choferCedula ? '(' + despacho.choferCedula + ')' : ''}</p>
                <p><strong>Placa:</strong> ${despacho.choferPlaca || 'N/D'} • ${despacho.empresaTransportista || ''}</p>
                <p><strong>Destino:</strong> ${despacho.destinoNombre || 'N/D'}</p>
                ${despacho.precintos && despacho.precintos.length ? `<p><strong>Precintos:</strong> ${despacho.precintos.join(', ')}</p>` : ''}
            </div>
            <div class="info-right">
                <div class="total-due-box">
                    <h4>Total Paletas</h4>
                    <div class="amount">${despacho.totalPaletas}</div>
                </div>
                <p><strong>Fecha:</strong> ${fechaDespacho.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' })}</p>
                <p><strong>Hora:</strong> ${fechaDespacho.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}</p>
                <p><strong>Pedido:</strong> ${despacho.numeroPedido}</p>
                <p><strong>Entrega:</strong> ${despacho.numeroEntrega}</p>
                <p><strong>Marcos:</strong> ${despacho.totalPaletas} madera / ${despacho.totalPaletas} metálicos</p>
            </div>
        </div>

        <table>
            <thead>
                <tr>
                    <th>Producto</th>
                    <th>Lote Proveedor</th>
                    <th>Lote Producción</th>
                    <th>Paletas</th>
                    <th>Piezas/Paleta</th>
                    <th>Total Piezas</th>
                </tr>
            </thead>
            <tbody>
                ${despacho.lotes.map(lote => `
                    <tr>
                        <td><strong>${lote.producto}</strong></td>
                        <td>${lote.loteProveedor}</td>
                        <td>${lote.loteProduccion}</td>
                        <td>${lote.cantidadPaletas}</td>
                        <td>${(lote.totalPiezas / lote.cantidadPaletas).toLocaleString()}</td>
                        <td>${lote.totalPiezas.toLocaleString()}</td>
                    </tr>
                `).join('')}
            </tbody>
        </table>

        <div class="totals-section">
            <div class="payment-info">
                <h4>Información Adicional</h4>
                <p><strong>N° Pedido:</strong> ${despacho.numeroPedido}</p>
                <p><strong>N° Entrega:</strong> ${despacho.numeroEntrega}</p>
                <p><strong>Fecha Despacho:</strong> ${fechaDespacho.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' })}</p>
                <p><strong>Chofer:</strong> ${despacho.choferNombre || 'N/D'} ${despacho.choferCedula ? '(' + despacho.choferCedula + ')' : ''}</p>
                <p><strong>Placa:</strong> ${despacho.choferPlaca || 'N/D'} • ${despacho.empresaTransportista || ''}</p>
                <p><strong>Destino:</strong> ${despacho.destinoNombre || 'N/D'}</p>
                ${despacho.precintos && despacho.precintos.length ? `<p><strong>Precintos:</strong> ${despacho.precintos.join(', ')}</p>` : ''}
                <p><strong>Marcos:</strong> ${despacho.totalPaletas} madera / ${despacho.totalPaletas} metálicos</p>
            </div>
            <div class="totals-right">
                <div class="total-row">
                    <strong>Subtotal Paletas:</strong> ${despacho.totalPaletas}
                </div>
                <div class="total-row">
                    <strong>Marcos madera:</strong> ${despacho.totalPaletas}
                </div>
                <div class="total-row">
                    <strong>Marcos metálicos:</strong> ${despacho.totalPaletas}
                </div>
                <div class="total-row">
                    <strong>Total Piezas:</strong> ${despacho.totalPiezas.toLocaleString()}
                </div>
                <div class="total-row final">
                    <span>TOTAL: ${despacho.totalPiezas.toLocaleString()} piezas</span>
                </div>
            </div>
        </div>

        <div class="signature-area">
            <div class="signature-line"></div>
            <p>Autorizado</p>
        </div>
    </div>

    <div class="footer">
        <p>¡Gracias por su gestión!</p>
        <p>Documento generado el ${new Date().toLocaleDateString('es-ES')} a las ${new Date().toLocaleTimeString('es-ES')}</p>
    </div>

    <script>
        window.onload = function() {
            window.print();
        };
    </script>
</body>
</html>
        `);
        ventana.document.close();
    }

    // Operaciones de Inventario
    agregarProducto(productoNombre, cantidadPaletas, observacion, loteProveedor, loteProduccion, mostrarMensaje = true, metadata = {}) {
        const productos = this.obtenerProductos();
        const productoCatalogo = this.obtenerProductoPorNombre(productoNombre, metadata.proveedorId || '', metadata.productoId || '');
        
        if (!productoCatalogo) {
            if (mostrarMensaje) {
                this.mostrarAlerta('Debe seleccionar un producto del catálogo', 'error');
            }
            return false;
        }

        const metadataInventario = { ...metadata };
        const piezasRecibidas = Number.isFinite(Number(metadataInventario.piezasRecibidas))
            ? Number(metadataInventario.piezasRecibidas)
            : Number(cantidadPaletas) * Number(productoCatalogo.piezasPorPaleta || 0);
        const calcularUnidadesBaseDesdePiezas = metadataInventario.calcularUnidadesBaseDesdePiezas === true;
        const unidadesRecibidas = Number(metadataInventario.unidadesRecibidas ?? cantidadPaletas);
        const unidadMovimiento = metadataInventario.unidad || this.obtenerUnidadProducto(productoCatalogo);
        const piezasPorUnidadMovimiento = Number(metadataInventario.piezasPorUnidadRecepcion || productoCatalogo.piezasPorPaleta || 0);
        delete metadataInventario.piezasRecibidas;
        delete metadataInventario.calcularUnidadesBaseDesdePiezas;
        delete metadataInventario.unidadesRecibidas;
        delete metadataInventario.piezasPorUnidadRecepcion;

        const inventario = this.obtenerInventario();
        const productoLower = productoNombre.toLowerCase().trim();
        
        if (!inventario[productoLower]) {
            inventario[productoLower] = {
                nombre: productoNombre.trim(),
                cantidad: 0,
                ultimaActualizacion: new Date().toISOString(),
                observaciones: observacion || '',
                idProducto: productoCatalogo.id,
                lotes: {}
            };
        }
        const item = inventario[productoLower];
        
        // Si no hay lote (productos como marcos), trabajar directamente con el total
        if (!loteProveedor && !loteProduccion) {
            let piezasPrevias = Number.isFinite(Number(item.totalPiezas))
                ? Number(item.totalPiezas)
                : Number(item.cantidad || 0) * Number(productoCatalogo.piezasPorPaleta || 0);
            if (productoCatalogo.componenteProveedor && item.lotes && Object.keys(item.lotes).length) {
                piezasPrevias = Object.values(item.lotes).reduce((total, loteExistente) =>
                    total + this.obtenerPiezasDisponiblesLote(loteExistente, productoCatalogo), 0
                ) + Number(item.piezasSinLote || 0);
            }
            item.totalPiezas = piezasPrevias + piezasRecibidas;
            if (productoCatalogo.componenteProveedor) {
                item.piezasSinLote = Number(item.piezasSinLote || 0) + piezasRecibidas;
            }
            item.cantidad = Math.ceil(item.totalPiezas / Number(productoCatalogo.piezasPorPaleta || 1));
            item.ultimaActualizacion = new Date().toISOString();
            if (observacion) item.observaciones = observacion;
            
            const totalPiezas = piezasRecibidas;
            this.guardarInventario(inventario);
            this.registrarMovimiento('recepcion', productoNombre.trim(), unidadesRecibidas, piezasPorUnidadMovimiento, totalPiezas, observacion, '', '', { numeroPedido: '', numeroFactura: '', productoId: productoCatalogo.id, proveedorId: metadataInventario.proveedorId || '', cantidadUnidades: unidadesRecibidas, unidad: unidadMovimiento });
            
            if (mostrarMensaje) {
                this.mostrarAlerta(`Recepción registrada: ${cantidadPaletas} paletas (${totalPiezas.toLocaleString()} piezas)`, 'success');
            }
            return true;
        }
        
        // Manejo normal con lotes
        const claveLote = this.obtenerClaveLote(item, loteProveedor, loteProduccion, metadataInventario.proveedorId || '');
        if (!item.lotes[claveLote]) {
            item.lotes[claveLote] = {
                loteProveedor: (loteProveedor || '').toUpperCase(),
                loteProduccion: (loteProduccion || '').toUpperCase(),
                cantidadPaletas: 0,
                productoId: productoCatalogo.id,
                ...metadataInventario
            };
        }
        const piezasExistentesLote = Number.isFinite(Number(item.lotes[claveLote].totalPiezas))
            ? Number(item.lotes[claveLote].totalPiezas)
            : Number(item.lotes[claveLote].cantidadPaletas || 0) * Number(productoCatalogo.piezasPorPaleta || 0);
        if (calcularUnidadesBaseDesdePiezas) {
            item.lotes[claveLote].cantidadPaletas = Math.ceil((piezasExistentesLote + piezasRecibidas) / Number(productoCatalogo.piezasPorPaleta || 1));
        } else {
            item.lotes[claveLote].cantidadPaletas += cantidadPaletas;
        }
        item.lotes[claveLote].totalPiezas = piezasExistentesLote + piezasRecibidas;
        Object.assign(item.lotes[claveLote], metadataInventario);
        item.cantidad = calcularUnidadesBaseDesdePiezas
            ? Object.values(item.lotes).reduce((total, lote) => total + Number(lote.cantidadPaletas || 0), 0)
            : item.cantidad + cantidadPaletas;
        item.ultimaActualizacion = new Date().toISOString();
        if (observacion) item.observaciones = observacion;

        const totalPiezas = piezasRecibidas;

        this.guardarInventario(inventario);
        this.registrarMovimiento('recepcion', productoNombre.trim(), unidadesRecibidas, piezasPorUnidadMovimiento, totalPiezas, observacion, (loteProveedor || '').toUpperCase(), (loteProduccion || '').toUpperCase(), { numeroPedido: '', numeroFactura: '', productoId: productoCatalogo.id, proveedorId: metadataInventario.proveedorId || '', cantidadUnidades: unidadesRecibidas, unidad: unidadMovimiento });
        
        if (mostrarMensaje) {
            this.mostrarAlerta(`Recepción registrada: ${cantidadPaletas} paletas (${totalPiezas.toLocaleString()} piezas)`, 'success');
        }
        return true;
    }

    retirarProducto(productoNombre, cantidadPaletas, observacion, loteProveedor, loteProduccion, proveedorId = '', productoId = '') {
        const productos = this.obtenerProductos();
        const productoCatalogo = this.obtenerProductoPorNombre(productoNombre, proveedorId, productoId);
        
        if (!productoCatalogo) {
            this.mostrarAlerta('Producto no encontrado en el catálogo', 'error');
            return false;
        }

        const inventario = this.obtenerInventario();
        const productoLower = productoNombre.toLowerCase().trim();
        
        if (!inventario[productoLower]) {
            this.mostrarAlerta('El producto no existe en el inventario', 'error');
            return false;
        }

        const item = inventario[productoLower];
        
        // Si no hay lote (productos como marcos), trabajar directamente con el total
        if (!loteProveedor && !loteProduccion) {
            let piezasDisponibles = Number(item.totalPiezas ?? (item.cantidad * Number(productoCatalogo.piezasPorPaleta || 0)));
            if (productoCatalogo.componenteProveedor && item.lotes && Object.keys(item.lotes).length) {
                piezasDisponibles = Object.values(item.lotes).reduce((total, loteExistente) =>
                    total + this.obtenerPiezasDisponiblesLote(loteExistente, productoCatalogo), 0
                ) + Number(item.piezasSinLote || 0);
            }
            const piezasPorUnidad = Number(productoCatalogo.piezasPorPaleta || 0);
            const unidadesCompletas = piezasPorUnidad > 0 ? Math.floor(piezasDisponibles / piezasPorUnidad) : 0;
            if (cantidadPaletas > unidadesCompletas) {
                this.mostrarAlerta(`Stock insuficiente. Disponible: ${unidadesCompletas} unidades completas (${piezasDisponibles.toLocaleString()} piezas)`, 'error');
                return false;
            }
            const piezasRetiradas = cantidadPaletas * piezasPorUnidad;
            item.totalPiezas = Math.max(0, piezasDisponibles - piezasRetiradas);
            item.cantidad = Math.ceil(item.totalPiezas / (piezasPorUnidad || 1));
            item.ultimaActualizacion = new Date().toISOString();

            if (productoCatalogo.componenteProveedor) {
                let piezasPorRetirar = piezasRetiradas;
                const piezasSinLote = Number(item.piezasSinLote || 0);
                const piezasSinLoteRetiradas = Math.min(piezasSinLote, piezasPorRetirar);
                item.piezasSinLote = piezasSinLote - piezasSinLoteRetiradas;
                piezasPorRetirar -= piezasSinLoteRetiradas;

                if (piezasPorRetirar > 0 && item.lotes) {
                    Object.keys(item.lotes).forEach(claveLoteExistente => {
                        if (piezasPorRetirar <= 0) return;
                        const loteExistente = item.lotes[claveLoteExistente];
                        const piezasLote = this.obtenerPiezasDisponiblesLote(loteExistente, productoCatalogo);
                        const piezasRetiradasLote = Math.min(piezasLote, piezasPorRetirar);
                        loteExistente.totalPiezas = Math.max(0, piezasLote - piezasRetiradasLote);
                        loteExistente.cantidadPaletas = Math.ceil(loteExistente.totalPiezas / (piezasPorUnidad || 1));
                        if (loteExistente.cantidadPaletas <= 0) delete item.lotes[claveLoteExistente];
                        piezasPorRetirar -= piezasRetiradasLote;
                    });
                }
            }
            
            // Si el producto quedó en 0, eliminarlo del inventario
            if (item.cantidad <= 0) {
                delete inventario[productoLower];
            }
            
            const totalPiezas = piezasRetiradas;
            this.guardarInventario(inventario);
            this.registrarMovimiento('despacho', productoNombre.trim(), cantidadPaletas, productoCatalogo.piezasPorPaleta, totalPiezas, observacion, '', '', { numeroPedido: '', numeroFactura: '', productoId: productoCatalogo.id, proveedorId });
            return true;
        }
        
        // Manejo normal con lotes
        const claveLote = this.obtenerClaveLote(item, loteProveedor, loteProduccion, proveedorId);
        const registroLote = item.lotes && item.lotes[claveLote];

        if (!registroLote) {
            this.mostrarAlerta('El lote seleccionado no existe para este producto', 'error');
            return false;
        }

        const piezasDisponibles = this.obtenerPiezasDisponiblesLote(registroLote, productoCatalogo);
        const piezasPorUnidad = Number(productoCatalogo.piezasPorPaleta || 0);
        const unidadesCompletasDisponibles = piezasPorUnidad > 0 ? Math.floor(piezasDisponibles / piezasPorUnidad) : 0;
        if (cantidadPaletas > unidadesCompletasDisponibles) {
            this.mostrarAlerta(`Stock insuficiente en el lote. Disponible: ${unidadesCompletasDisponibles} unidades completas (${piezasDisponibles.toLocaleString()} piezas)`, 'error');
            return false;
        }

        // Descontar del lote y del total
        const piezasAntes = Number(registroLote.totalPiezas ?? (registroLote.cantidadPaletas * piezasPorUnidad));
        const cantidadAntes = Number(registroLote.cantidadPaletas || 0);
        const piezasRetiradas = cantidadPaletas * piezasPorUnidad;
        registroLote.totalPiezas = Math.max(0, piezasAntes - piezasRetiradas);
        registroLote.cantidadPaletas = Math.ceil(registroLote.totalPiezas / piezasPorUnidad);
        item.cantidad = Math.max(0, Number(item.cantidad || 0) - cantidadAntes + registroLote.cantidadPaletas);
        item.ultimaActualizacion = new Date().toISOString();
        
        // Si el lote quedó en 0, eliminarlo
        if (registroLote.cantidadPaletas <= 0) {
            delete item.lotes[claveLote];
        }
        
        // Si el producto quedó en 0 y no tiene lotes, eliminarlo del inventario
        if (item.cantidad <= 0 && (!item.lotes || Object.keys(item.lotes).length === 0)) {
            delete inventario[productoLower];
        }
        
        const totalPiezas = piezasRetiradas;

        this.guardarInventario(inventario);
        this.registrarMovimiento('despacho', productoNombre.trim(), cantidadPaletas, productoCatalogo.piezasPorPaleta, totalPiezas, observacion, (loteProveedor || '').toUpperCase(), (loteProduccion || '').toUpperCase(), { numeroPedido: '', numeroFactura: '', productoId: productoCatalogo.id, proveedorId });
        return true;
    }

    retirarPiezasProducto(productoNombre, loteProveedor, loteProduccion, piezas, cantidadCajas, observacion, proveedorId = '', productoId = '') {
        const producto = this.obtenerProductoPorNombre(productoNombre, proveedorId, productoId);
        if (!producto?.permiteDespachoPorCaja || !Number.isInteger(Number(piezas)) || Number(piezas) <= 0) return false;
        const inventario = this.obtenerInventario();
        const productoLower = productoNombre.toLowerCase().trim();
        const item = inventario[productoLower];
        if (!item) return false;
        const claveLote = this.obtenerClaveLote(item, loteProveedor, loteProduccion, proveedorId);
        const sinLote = !loteProveedor && !loteProduccion;
        const lote = sinLote ? null : item.lotes?.[claveLote];
        if (!sinLote && !lote) return false;
        const piezasPorPaleta = Number(producto.piezasPorPaleta || 0);
        const piezasAntes = sinLote
            ? Number(item.totalPiezas ?? (Number(item.cantidad || 0) * piezasPorPaleta))
            : this.obtenerPiezasDisponiblesLote(lote, producto);
        if (piezas > piezasAntes) {
            this.mostrarAlerta(`Stock insuficiente en piezas. Disponible: ${piezasAntes.toLocaleString()}`, 'error');
            return false;
        }
        if (sinLote) {
            item.totalPiezas = piezasAntes - piezas;
            item.cantidad = item.totalPiezas > 0 ? Math.ceil(item.totalPiezas / (piezasPorPaleta || 1)) : 0;
        } else {
            const unidadesAntes = Number(lote.cantidadPaletas || 0);
            lote.totalPiezas = piezasAntes - piezas;
            lote.cantidadPaletas = lote.totalPiezas > 0 ? Math.ceil(lote.totalPiezas / piezasPorPaleta) : 0;
            item.cantidad = Math.max(0, Number(item.cantidad || 0) - unidadesAntes + lote.cantidadPaletas);
            if (lote.cantidadPaletas <= 0) delete item.lotes[claveLote];
        }
        item.ultimaActualizacion = new Date().toISOString();
        if (item.cantidad <= 0 && (!item.lotes || Object.keys(item.lotes).length === 0)) delete inventario[productoLower];

        this.guardarInventario(inventario);
        this.registrarMovimiento('despacho', productoNombre.trim(), 0, Number(producto.piezasPorCaja), piezas, observacion,
            (loteProveedor || '').toUpperCase(), (loteProduccion || '').toUpperCase(), {
                cantidadUnidades: Number(cantidadCajas),
                cantidad: Number(cantidadCajas),
                unidad: 'caja',
                piezasPorPaleta: Number(producto.piezasPorCaja),
                piezasPorCaja: Number(producto.piezasPorCaja),
                tipoDespacho: 'parcial',
                productoId: producto.id,
                proveedorId
            });
        return true;
    }

    // Función para limpiar inventario: eliminar lotes y productos con cantidad 0
    limpiarInventario() {
        const inventario = this.obtenerInventario();
        let lotesEliminados = 0;
        let productosEliminados = 0;
        
        Object.keys(inventario).forEach(productoKey => {
            const item = inventario[productoKey];
            if (!item) {
                delete inventario[productoKey];
                productosEliminados++;
                return;
            }
            
            // Limpiar lotes con cantidad 0
            if (item.lotes) {
                Object.keys(item.lotes).forEach(claveLote => {
                    const lote = item.lotes[claveLote];
                    if (lote.cantidadPaletas <= 0) {
                        delete item.lotes[claveLote];
                        lotesEliminados++;
                    }
                });
            }
            
            // Si el producto quedó en 0 y no tiene lotes, eliminarlo
            if (Number(item.cantidad || 0) <= 0 && (!item.lotes || Object.keys(item.lotes).length === 0)) {
                delete inventario[productoKey];
                productosEliminados++;
            }
        });
        
        if (lotesEliminados > 0 || productosEliminados > 0) this.guardarInventario(inventario);
        
        if (lotesEliminados > 0 || productosEliminados > 0) {
            console.log(`Limpieza de inventario: ${lotesEliminados} lotes eliminados, ${productosEliminados} productos eliminados`);
        }
        
        return { lotesEliminados, productosEliminados };
    }

    registrarMovimiento(tipo, producto, cantidadPaletas, piezasPorPaleta, totalPiezas, observacion, loteProveedor, loteProduccion, extra = {}) {
        const historial = this.obtenerHistorial();
        const usuarioActual = this.obtenerUsuarioActual();
        const productoCatalogo = this.obtenerProductoPorNombre(producto, extra.proveedorId || '', extra.productoId || '');
        const unidad = this.obtenerUnidadProducto(productoCatalogo);
        historial.push({
            id: Date.now(),
            fecha: new Date().toISOString(),
            tipo: tipo,
            producto: producto,
            cantidadPaletas: cantidadPaletas,
            cantidadUnidades: cantidadPaletas,
            unidad,
            piezasPorPaleta: piezasPorPaleta,
            totalPiezas: totalPiezas,
            observaciones: observacion || '',
            loteProveedor: loteProveedor || '',
            loteProduccion: loteProduccion || '',
            usuario: usuarioActual ? usuarioActual.nombre : 'Sistema',
            numeroPedido: extra.numeroPedido || '',
            numeroFactura: extra.numeroFactura || '',
            ...extra
        });
        this.guardarHistorial(historial);
    }

    actualizarResumenMarcos(totalPaletasCalculado) {
        const inventario = this.obtenerInventario();
        const productos = this.obtenerProductos();
        const totalPaletas = typeof totalPaletasCalculado === 'number'
            ? totalPaletasCalculado
            : this.obtenerTotalPaletasInventario();
        const stockComponente = tipo => Object.values(inventario).reduce((total, item) => {
            if (!item) return total;
            const producto = productos.find(p => p.nombre === item.nombre);
            return producto?.componenteProveedor && producto.tipoComponente === tipo ? total + (Number(item.cantidad) || 0) : total;
        }, 0);
        const totalMaderas = stockComponente('madera');
        const totalMarcosMetalicos = stockComponente('marcoMetalico');

        const maderaTargets = [
            document.getElementById('statTotalMarcosMadera'),
            document.getElementById('totalMarcosMaderaInventario')
        ];
        const metalTargets = [
            document.getElementById('statTotalMarcosMetal'),
            document.getElementById('totalMarcosMetalInventario')
        ];

        maderaTargets.forEach(el => {
            if (el) el.textContent = totalMaderas.toLocaleString();
        });
        metalTargets.forEach(el => {
            if (el) el.textContent = totalMarcosMetalicos.toLocaleString();
        });

        const nota = document.getElementById('marcosNota');
        if (nota) {
            nota.textContent = `${totalPaletas.toLocaleString()} paletas; ${totalMaderas.toLocaleString()} maderas y ${totalMarcosMetalicos.toLocaleString()} marcos metálicos, según códigos de proveedor ingresados.`;
        }
    }

    // Actualización de UI - Inventario por Producto y Lote
    actualizarInventario() {
        const productoSelect = document.getElementById('productoInventario');
        const loteSelect = document.getElementById('loteInventario');
        const proveedorSelect = document.getElementById('filtroProveedorInventario');
        const inventario = this.obtenerInventario();
        const productoSelectTrazabilidad = document.getElementById('selectTrazabilidadProducto');
        const productos = this.obtenerProductos();
        const tbody = document.getElementById('inventarioBody');
        const sinInventario = document.getElementById('sinInventario');
        const proveedorId = proveedorSelect?.value || '';
        const resumenProveedor = document.getElementById('resumenInventarioProveedor');

        this.actualizarResumenInventarioProveedor(proveedorId);

        // Actualizar resumen de marcos siempre con la foto completa del inventario
        this.validarCruceDeLotes();
        this.actualizarResumenMarcos();
        
        tbody.innerHTML = '';
        
        const productoValor = productoSelect ? productoSelect.value : '';
        const productoCatalogoSeleccionado = productos.find(producto => String(producto.id) === String(productoValor)) ||
            productos.find(producto => producto.nombre === productoValor);
        const productoNombre = productoCatalogoSeleccionado?.nombre || productoValor;
        const productoIdSeleccionado = productoCatalogoSeleccionado ? String(productoCatalogoSeleccionado.id) : '';
        const loteValor = loteSelect ? loteSelect.value : '';
        
        // Si no hay producto seleccionado, mostrar mensaje
        if (!productoNombre && proveedorId) {
            const filas = [];
            Object.entries(inventario).forEach(([productoKey, item]) => {
                Object.entries(item.lotes || {}).forEach(([, lote]) => {
                    if (String(lote.proveedorId || '') !== String(proveedorId) || Number(lote.cantidadPaletas) <= 0) return;
                    const producto = productos.find(p => String(p.id) === String(lote.productoId || item.idProducto)) ||
                        productos.find(p => p.nombre.toLowerCase().trim() === productoKey && p.proveedorId === proveedorId);
                    if (!producto) return;
                    const piezas = this.obtenerPiezasDisponiblesLote(lote, producto);
                    const tr = document.createElement('tr');
                    tr.innerHTML = `<td><strong>${producto.nombre}</strong><br><small>${producto.codigo || ''}</small></td>
                        <td>${lote.proveedor || lote.abreviacionProveedor || '-'}</td>
                        <td>${lote.loteProveedor || '-'}</td><td>${lote.loteProduccion || '-'}</td>
                        <td>${Number(lote.cantidadPaletas).toLocaleString()} ${this.obtenerUnidadProducto(producto)}${Number(lote.cantidadPaletas) === 1 ? '' : 's'}</td>
                        <td>${Number(producto.piezasPorPaleta).toLocaleString()} piezas/${this.obtenerUnidadProducto(producto)}</td>
                        <td><strong>${piezas.toLocaleString()}</strong> piezas</td>
                        <td>${item.ultimaActualizacion ? new Date(item.ultimaActualizacion).toLocaleString('es-ES') : '-'}</td>
                        <td><button class="btn-action btn-action-edit" onclick="almacen.verHistorialLote('${producto.nombre}', '${lote.loteProveedor}', '${lote.loteProduccion}')">📋 Ver Historial</button></td>`;
                    filas.push(tr);
                });
            });
            filas.forEach(fila => tbody.appendChild(fila));
            sinInventario.classList.toggle('show', filas.length === 0);
            if (filas.length === 0) sinInventario.textContent = 'Este proveedor no tiene existencias con trazabilidad de lote';
            return;
        }

        if (!productoNombre) {
            sinInventario.classList.add('show');
            return;
        }
        
        const productoLower = productoNombre.toLowerCase().trim();
        const item = inventario[productoLower];
        
        if (!item || !item.lotes) {
            sinInventario.classList.add('show');
            return;
        }
        
        sinInventario.classList.remove('show');
        
        const productoCatalogo = productoCatalogoSeleccionado ||
            productos.find(p => p.nombre === productoNombre && (!proveedorId || p.proveedorId === proveedorId)) ||
            productos.find(p => p.nombre === productoNombre);
        const piezasPorPaleta = productoCatalogo ? productoCatalogo.piezasPorPaleta : 0;
        const unidadInventario = this.obtenerUnidadProducto(productoCatalogo);
        const fecha = new Date(item.ultimaActualizacion).toLocaleString('es-ES');
        if (Object.keys(item.lotes).length === 0) {
            const totalPiezas = this.obtenerPiezasInventario(item, productoCatalogo);
            if (Number(item.cantidad) > 0) {
                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td><strong>${productoNombre}</strong></td>
                    <td>-</td><td>-</td><td>-</td>
                    <td><span class="badge" style="background:#d4edda;color:#155724;">${item.cantidad} ${unidadInventario}${item.cantidad === 1 ? '' : 's'}</span></td>
                    <td>${Number(piezasPorPaleta || 0).toLocaleString()} piezas/${unidadInventario}</td>
                    <td><strong>${totalPiezas.toLocaleString()}</strong> piezas</td>
                    <td>${fecha}</td><td>Sin trazabilidad de lote</td>
                `;
                tbody.appendChild(tr);
                sinInventario.classList.remove('show');
            } else {
                sinInventario.classList.add('show');
                sinInventario.textContent = 'Este producto no tiene stock disponible';
            }
            return;
        }
        
        // Si hay lote seleccionado, mostrar solo ese lote
        if (loteValor) {
            const [loteProv, loteProd] = loteValor.split('|');
            const lote = item.lotes[loteValor] || Object.values(item.lotes).find(registro =>
                String(registro.loteProveedor || '') === loteProv &&
                String(registro.loteProduccion || '') === loteProd &&
                (!productoIdSeleccionado || !registro.productoId || String(registro.productoId) === productoIdSeleccionado) &&
                (!proveedorId || registro.proveedorId === proveedorId)
            );
            const rechazadas = lote && typeof lote.paletasRechazadas === 'number' ? lote.paletasRechazadas : 0;
            
            if (lote && lote.cantidadPaletas > 0) {
                const totalPiezas = this.obtenerPiezasDisponiblesLote(lote, productoCatalogo);
                const esParcialLote = totalPiezas < lote.cantidadPaletas * Number(piezasPorPaleta || 0);
                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td><strong>${productoNombre}</strong></td>
                    <td>${lote.proveedor || lote.abreviacionProveedor || '-'}</td>
                    <td>${lote.loteProveedor || '-'}</td>
                    <td>${lote.loteProduccion || '-'}</td>
                    <td>
                        <span class="badge" style="background: ${lote.cantidadPaletas > 0 ? '#d4edda' : '#fff3cd'}; color: ${lote.cantidadPaletas > 0 ? '#155724' : '#856404'};">
                            ${lote.cantidadPaletas} ${unidadInventario}${lote.cantidadPaletas === 1 ? '' : 's'}${esParcialLote ? ' (parcial)' : ''}${rechazadas > 0 ? ` (rechazadas: ${rechazadas})` : ''}
                        </span>
                    </td>
                    <td>${piezasPorPaleta.toLocaleString()} piezas/${unidadInventario}</td>
                    <td><strong>${totalPiezas.toLocaleString()}</strong> piezas</td>
                    <td>${fecha}</td>
                    <td>
                        <button class="btn-action btn-action-edit" onclick="almacen.verHistorialLote('${productoNombre}', '${lote.loteProveedor}', '${lote.loteProduccion}')" style="margin-right: 5px;">📋 Ver Historial</button>
                        <button class="btn-action btn-action-delete" onclick="almacen.marcarPaletasRechazadas('${productoNombre}', '${lote.loteProveedor}', '${lote.loteProduccion}')">Marcar rechazadas</button>
                    </td>
                `;
                tbody.appendChild(tr);
            } else {
                sinInventario.classList.add('show');
                sinInventario.textContent = 'El lote seleccionado no tiene stock disponible';
            }
        } else {
            // Si no hay lote seleccionado, mostrar todos los lotes del producto
            const lotesConStock = Object.values(item.lotes).filter(l =>
                Number(l.cantidadPaletas) > 0 &&
                (!productoIdSeleccionado || this.lotePerteneceAProducto(l, item, productoCatalogo, productos)) &&
                (!proveedorId || l.proveedorId === proveedorId)
            );
            
            if (lotesConStock.length === 0) {
                sinInventario.classList.add('show');
                sinInventario.textContent = 'Este producto no tiene lotes con stock disponible';
                return;
            }
            
            lotesConStock.forEach(lote => {
                const rechazadas = typeof lote.paletasRechazadas === 'number' ? lote.paletasRechazadas : 0;
                const totalPiezas = this.obtenerPiezasDisponiblesLote(lote, productoCatalogo);
                const esParcialLote = totalPiezas < lote.cantidadPaletas * Number(piezasPorPaleta || 0);
                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td><strong>${productoNombre}</strong></td>
                    <td>${lote.proveedor || lote.abreviacionProveedor || '-'}</td>
                    <td>${lote.loteProveedor || '-'}</td>
                    <td>${lote.loteProduccion || '-'}</td>
                    <td>
                        <span class="badge" style="background: ${lote.cantidadPaletas > 0 ? '#d4edda' : '#fff3cd'}; color: ${lote.cantidadPaletas > 0 ? '#155724' : '#856404'};">
                            ${lote.cantidadPaletas} ${unidadInventario}${lote.cantidadPaletas === 1 ? '' : 's'}${esParcialLote ? ' (parcial)' : ''}${rechazadas > 0 ? ` (rechazadas: ${rechazadas})` : ''}
                        </span>
                    </td>
                    <td>${piezasPorPaleta.toLocaleString()} piezas/${unidadInventario}</td>
                    <td><strong>${totalPiezas.toLocaleString()}</strong> piezas</td>
                    <td>${fecha}</td>
                    <td>
                        <button class="btn-action btn-action-edit" onclick="almacen.verHistorialLote('${productoNombre}', '${lote.loteProveedor}', '${lote.loteProduccion}')" style="margin-right: 5px;">📋 Ver Historial</button>
                        <button class="btn-action btn-action-delete" onclick="almacen.marcarPaletasRechazadas('${productoNombre}', '${lote.loteProveedor}', '${lote.loteProduccion}')">Marcar rechazadas</button>
                    </td>
                `;
                tbody.appendChild(tr);
            });
        }
    }
    
    configurarSelectoresVisuales() {
        let overlay = document.getElementById('visualPickerOverlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'visualPickerOverlay';
            overlay.className = 'visual-picker-overlay';
            overlay.hidden = true;
            overlay.innerHTML = `<section class="visual-picker-dialog" role="dialog" aria-modal="true" aria-labelledby="visualPickerTitle">
                <header class="visual-picker-heading"><h3 id="visualPickerTitle"></h3><button type="button" class="btn btn-secondary" data-picker-close>Cerrar</button></header>
                <div class="visual-picker-tools"><input id="visualPickerSearch" class="search-input" type="search" placeholder="Filtrar por nombre, código, proveedor o lote" aria-label="Filtrar opciones"><label id="visualPickerDateLabel" hidden>Fecha de recepción <input id="visualPickerDate" type="date"></label></div>
                <div id="visualPickerCards" class="visual-picker-grid" role="listbox"></div>
            </section>`;
            document.body.appendChild(overlay);
            overlay.addEventListener('click', event => {
                if (event.target === overlay || event.target.closest('[data-picker-close]')) {
                    this.cerrarSelectorVisual();
                    return;
                }
                const card = event.target.closest('[data-picker-value]');
                if (!card || !this.selectorVisualActivo) return;
                const select = document.getElementById(this.selectorVisualActivo);
                if (!select) return;
                select.value = card.dataset.pickerValue;
                select.dispatchEvent(new Event('change', { bubbles: true }));
                this.actualizarEtiquetaSelectorVisual(select.id);
                this.cerrarSelectorVisual();
            });
            document.getElementById('visualPickerSearch').addEventListener('input', () => this.filtrarSelectorVisual());
            document.getElementById('visualPickerDate').addEventListener('change', () => this.renderizarSelectorVisual());
            document.addEventListener('keydown', event => {
                if (event.key === 'Escape' && !overlay.hidden) this.cerrarSelectorVisual();
            });
        }

        const aplicarSelector = select => {
            if (!select || !select.id || select.dataset.visualPickerReady === 'true') return;
            const etiqueta = select.getAttribute('aria-label') ||
                document.querySelector(`label[for="${select.id}"]`)?.textContent?.replace(':', '').trim() ||
                'Seleccione una opción';
            const boton = document.createElement('button');
            boton.type = 'button';
            boton.className = 'visual-picker-trigger';
            boton.dataset.visualPickerButton = select.id;
            boton.setAttribute('aria-haspopup', 'dialog');
            boton.setAttribute('aria-label', etiqueta);
            boton.textContent = select.options[select.selectedIndex]?.textContent || etiqueta;
            boton.addEventListener('click', () => this.abrirSelectorVisual(select.id, etiqueta));
            const wrapper = document.createElement('div');
            wrapper.className = 'visual-picker-control';
            select.parentNode.insertBefore(wrapper, select);
            wrapper.append(boton, select);
            select.classList.add('visual-picker-source');
            select.removeAttribute('required');
            select.dataset.visualPickerReady = 'true';
            select.addEventListener('change', () => this.actualizarEtiquetaSelectorVisual(select.id));
        };
        document.querySelectorAll('select').forEach(aplicarSelector);
        if (!this.visualPickerObserver) {
            this.visualPickerObserver = new MutationObserver(mutations => {
                let agregados = false;
                mutations.forEach(mutation => {
                    mutation.addedNodes.forEach(node => {
                        if (!(node instanceof HTMLElement)) return;
                        if (node.matches?.('select')) agregados = true;
                        if (node.querySelectorAll) agregados = agregados || node.querySelectorAll('select').length > 0;
                    });
                });
                if (agregados) document.querySelectorAll('select').forEach(aplicarSelector);
            });
            this.visualPickerObserver.observe(document.body, { childList: true, subtree: true });
        }
    }

    actualizarEtiquetaSelectorVisual(selectId) {
        const select = document.getElementById(selectId);
        const boton = document.querySelector(`[data-visual-picker-button="${selectId}"]`);
        if (!select || !boton) return;
        boton.textContent = select.options[select.selectedIndex]?.textContent || 'Seleccione una opción...';
    }

    abrirSelectorVisual(selectId, etiqueta) {
        const select = document.getElementById(selectId);
        const overlay = document.getElementById('visualPickerOverlay');
        if (!select || !overlay) return;
        this.selectorVisualActivo = selectId;
        document.getElementById('visualPickerTitle').textContent = etiqueta;
        document.getElementById('visualPickerSearch').value = '';
        const dateLabel = document.getElementById('visualPickerDateLabel');
        const dateInput = document.getElementById('visualPickerDate');
        const esLote = selectId === 'loteDespacho' || selectId === 'loteInventario' ||
            selectId === 'selectTrazabilidadLote' || selectId === 'loteUbicacion';
        dateLabel.hidden = !esLote;
        dateInput.value = '';
        document.querySelector(`[data-visual-picker-button="${selectId}"]`)?.setAttribute('aria-expanded', 'true');
        overlay.hidden = false;
        this.renderizarSelectorVisual();
        document.getElementById('visualPickerSearch').focus();
    }

    cerrarSelectorVisual() {
        const overlay = document.getElementById('visualPickerOverlay');
        if (overlay) overlay.hidden = true;
        if (this.selectorVisualActivo) {
            document.querySelector(`[data-visual-picker-button="${this.selectorVisualActivo}"]`)?.setAttribute('aria-expanded', 'false');
        }
        this.selectorVisualActivo = '';
    }

    obtenerFechasRecepcionLoteParaSelector(lote, producto) {
        const fechaDirecta = lote?.fechaRecepcion || lote?.fechaIngreso || lote?.fecha;
        if (fechaDirecta) return [String(fechaDirecta).slice(0, 10)];
        const proveedorId = String(lote?.proveedorId || producto?.proveedorId || '');
        return [...new Set(this.obtenerRecepciones().filter(recepcion =>
            (recepcion.lotes || []).some(registro =>
                String(registro.productoId || '') === String(lote?.productoId || producto?.id || '') &&
                String(registro.proveedorId || '') === proveedorId &&
                String(registro.loteProveedor || '').toUpperCase() === String(lote?.loteProveedor || '').toUpperCase() &&
                String(registro.loteProduccion || '').toUpperCase() === String(lote?.loteProduccion || '').toUpperCase()
            )
        ).map(recepcion => String(recepcion.fecha || '').slice(0, 10)).filter(Boolean))];
    }

    obtenerDatosOpcionSelector(select, option) {
        const selectId = select.id;
        const productoPorId = id => this.obtenerProductos().find(producto => String(producto.id) === String(id));
        const productos = this.obtenerProductos();
        const inventario = this.obtenerInventario();
        let producto = null;
        let lote = null;
        let proveedor = null;
        let stock = '';

        if (selectId === 'productoRecepcion' || selectId === 'productoCargaManual' || selectId === 'productoUbicacion') {
            producto = selectId === 'productoUbicacion'
                ? productos.find(item => item.nombre.toLowerCase().trim() === option.value)
                : productoPorId(option.value);
        } else if (selectId === 'selectTrazabilidadProducto') {
            producto = productoPorId(option.value);
        } else if (selectId === 'productoDespacho') {
            producto = productoPorId(option.value) || productos.find(item => item.nombre === option.value);
        } else if (selectId === 'productoInventario') {
            producto = productoPorId(option.value) || productos.find(item => item.nombre === option.value);
        }

        if (producto) {
            proveedor = this.obtenerProveedores().find(item => String(item.id) === String(producto.proveedorId));
            const item = inventario[producto.nombre.toLowerCase().trim()];
            const unidades = this.obtenerExistenciaActualProducto(producto, productos);
            const lotesProducto = Object.values(item?.lotes || {}).filter(lote =>
                this.lotePerteneceAProducto(lote, item, producto, productos)
            );
            const piezas = lotesProducto.length
                ? lotesProducto.reduce((total, lote) => total + this.obtenerPiezasDisponiblesLote(lote, producto), 0)
                : unidades > 0 ? this.obtenerPiezasInventario(item, producto) : 0;
            stock = `${unidades.toLocaleString()} ${this.obtenerUnidadProducto(producto)} · ${piezas.toLocaleString()} piezas`;
        } else if (selectId === 'proveedorRecepcion' || selectId === 'filtroProveedorInventario') {
            proveedor = this.obtenerProveedores().find(item => String(item.id) === String(option.value));
        } else {
            const productoSelectId = selectId === 'loteDespacho' ? 'productoDespacho'
                : selectId === 'loteInventario' ? 'productoInventario'
                    : selectId === 'selectTrazabilidadLote' ? 'selectTrazabilidadProducto'
                        : selectId === 'loteUbicacion' ? 'productoUbicacion' : '';
            const productoSelect = document.getElementById(productoSelectId);
            producto = productoSelectId === 'selectTrazabilidadProducto'
                ? productoPorId(productoSelect?.value)
                : productoSelectId === 'productoUbicacion'
                    ? productos.find(item => item.nombre.toLowerCase().trim() === productoSelect?.value)
                    : productos.find(item => item.nombre === productoSelect?.value);
            const referencia = selectId === 'loteUbicacion' ? option.value.split('::')[1] : option.value;
            const item = selectId === 'loteUbicacion'
                ? inventario[option.value.split('::')[0]]
                : producto ? inventario[producto.nombre.toLowerCase().trim()] : null;
            lote = item?.lotes?.[referencia];
            proveedor = this.obtenerProveedores().find(provider =>
                String(provider.id) === String(lote?.proveedorId || producto?.proveedorId || '')
            );
            if (lote) stock = `${Number(lote.cantidadPaletas || 0).toLocaleString()} ${this.obtenerUnidadProducto(producto)} · ${this.obtenerPiezasDisponiblesLote(lote, producto).toLocaleString()} piezas`;
        }

        return { producto, lote, proveedor, stock };
    }

    renderizarSelectorVisual() {
        const select = document.getElementById(this.selectorVisualActivo);
        const cards = document.getElementById('visualPickerCards');
        if (!select || !cards) return;
        const esLote = select.id === 'loteDespacho' || select.id === 'loteInventario' ||
            select.id === 'selectTrazabilidadLote' || select.id === 'loteUbicacion';
        const fechaSeleccionada = document.getElementById('visualPickerDate').value;
        const opciones = Array.from(select.options).filter(option => {
            if (!option.value) return false;
            if (!esLote || !fechaSeleccionada) return true;
            const { lote, producto } = this.obtenerDatosOpcionSelector(select, option);
            return this.obtenerFechasRecepcionLoteParaSelector(lote, producto).includes(fechaSeleccionada);
        });
        if (!opciones.length) {
            cards.innerHTML = '<div class="visual-picker-empty">No hay opciones disponibles para este filtro.</div>';
            return;
        }
        cards.innerHTML = opciones.map(option => {
            const { producto, lote, proveedor, stock } = this.obtenerDatosOpcionSelector(select, option);
            const etiqueta = option.textContent || '';
            const campos = [
                producto?.codigo ? `Código: ${producto.codigo}` : '',
                proveedor?.nombre ? `Proveedor: ${proveedor.nombre}` : '',
                lote ? `Lote de proveedor: ${lote.loteProveedor || '-'}` : '',
                lote ? `Lote de producción: ${lote.loteProduccion || '-'}` : '',
                stock || ''
            ].filter(Boolean);
            return `<button type="button" role="option" aria-selected="${option.value === select.value}" data-picker-value="${this.escaparHtml(option.value)}" class="visual-picker-card">
                <strong>${this.escaparHtml(etiqueta)}</strong>${campos.map(campo => `<span>${this.escaparHtml(campo)}</span>`).join('')}
            </button>`;
        }).join('');
        this.filtrarSelectorVisual();
    }

    filtrarSelectorVisual() {
        const query = String(document.getElementById('visualPickerSearch')?.value || '')
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
        document.querySelectorAll('#visualPickerCards .visual-picker-card').forEach(card => {
            const contenido = card.textContent.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
            card.hidden = Boolean(query && !contenido.includes(query));
        });
    }

    actualizarSelectInventario() {
        const productoSelect = document.getElementById('productoInventario');
        if (!productoSelect) return;
        
        const inventario = this.obtenerInventario();
        const productos = this.obtenerProductos();
        const proveedorSelect = document.getElementById('filtroProveedorInventario');
        const proveedorAnterior = proveedorSelect?.value || '';
        if (proveedorSelect) {
            proveedorSelect.innerHTML = '<option value="">Todos los proveedores</option>';
            this.obtenerProveedores().sort((a, b) => a.nombre.localeCompare(b.nombre)).forEach(proveedor => {
                proveedorSelect.add(new Option(`${proveedor.nombre} (${proveedor.abreviacion})`, proveedor.id));
            });
            if (this.obtenerProveedores().some(proveedor => proveedor.id === proveedorAnterior)) proveedorSelect.value = proveedorAnterior;
        }
        
        productoSelect.innerHTML = '<option value="">Seleccione un producto para ver su inventario...</option>';
        const proveedorId = proveedorSelect?.value || '';
        productos
            .sort((a, b) => a.nombre.localeCompare(b.nombre))
            .forEach(producto => {
                const productoLower = producto.nombre.toLowerCase().trim();
                const item = inventario[productoLower];
                const lotesProducto = Object.values(item?.lotes || {}).filter(lote =>
                    this.lotePerteneceAProducto(lote, item, producto, productos)
                );
                const tieneStockProveedor = item && (Object.keys(item.lotes || {}).length
                    ? lotesProducto.some(lote =>
                        Number(lote.cantidadPaletas || lote.cantidadUnidades || 0) > 0 &&
                        (!proveedorId || lote.proveedorId === proveedorId)
                    )
                    : this.obtenerExistenciaActualProducto(producto, productos) > 0 &&
                        (!proveedorId || producto.proveedorId === proveedorId));
                if (item && tieneStockProveedor) {
                    const option = document.createElement('option');
                    option.value = String(producto.id);
                    const proveedor = this.obtenerProveedores().find(p => String(p.id) === String(producto.proveedorId));
                    option.textContent = `${producto.codigo || 'Sin código'} · ${producto.nombre}${proveedor ? ` · ${proveedor.nombre}` : ' · Compartido'}`;
                    productoSelect.appendChild(option);
                }
            });
        ['filtroProveedorInventario', 'productoInventario'].forEach(id => this.actualizarEtiquetaSelectorVisual(id));
        this.actualizarEtiquetaSelectorVisual('loteInventario');
    }

    actualizarResumenInventarioProveedor(proveedorId) {
        const resumen = document.getElementById('resumenInventarioProveedor');
        if (!resumen) return;
        const inventario = this.obtenerInventario();
        const productos = this.obtenerProductos();
        const totales = new Map();
        Object.entries(inventario).forEach(([productoKey, item]) => {
            Object.values(item.lotes || {}).forEach(lote => {
                if (!lote.proveedorId || (proveedorId && lote.proveedorId !== proveedorId) || Number(lote.cantidadPaletas) <= 0) return;
                const producto = productos.find(p => String(p.id) === String(lote.productoId || item.idProducto)) ||
                    productos.find(p => p.nombre.toLowerCase().trim() === productoKey && p.proveedorId === lote.proveedorId);
                if (!producto) return;
                const total = totales.get(lote.proveedorId) || { unidades: 0, piezas: 0, productos: new Map() };
                const unidades = Number(lote.cantidadPaletas || 0);
                const piezas = this.obtenerPiezasDisponiblesLote(lote, producto);
                total.unidades += unidades;
                total.piezas += piezas;
                total.productos.set(producto.nombre, (total.productos.get(producto.nombre) || 0) + piezas);
                totales.set(lote.proveedorId, total);
            });
        });
        if (proveedorId) {
            const proveedor = this.obtenerProveedores().find(item => item.id === proveedorId);
            const total = totales.get(proveedorId) || { unidades: 0, piezas: 0, productos: new Map() };
            const detalle = [...total.productos].map(([nombre, piezas]) => `${nombre}: ${piezas.toLocaleString()} piezas`).join(' · ');
            resumen.textContent = `${proveedor?.nombre || 'Proveedor'}: ${total.unidades.toLocaleString()} paletas/cajas · ${total.piezas.toLocaleString()} piezas${detalle ? ` · ${detalle}` : ''}`;
            return;
        }
        resumen.textContent = [...totales].map(([id, total]) => {
            const proveedor = this.obtenerProveedores().find(item => item.id === id);
            return `${proveedor?.nombre || 'Proveedor sin nombre'}: ${total.unidades.toLocaleString()} unidades · ${total.piezas.toLocaleString()} piezas`;
        }).join(' | ') || 'No hay existencias asignadas a proveedores.';
    }
    
    actualizarSelectLotesInventario() {
        const productoSelect = document.getElementById('productoInventario');
        const loteSelect = document.getElementById('loteInventario');
        const proveedorId = document.getElementById('filtroProveedorInventario')?.value || '';
        
        if (!loteSelect || !productoSelect) return;
        
        loteSelect.innerHTML = '<option value="">Todos los lotes del producto</option>';
        
        const productoValor = productoSelect.value;
        const productos = this.obtenerProductos();
        const productoCatalogo = productos.find(producto => String(producto.id) === String(productoValor)) ||
            productos.find(producto => producto.nombre === productoValor);
        const productoNombre = productoCatalogo?.nombre || productoValor;
        this.actualizarEtiquetaSelectorVisual('loteInventario');
        if (!productoNombre) {
            loteSelect.innerHTML = '<option value="">Primero seleccione un producto...</option>';
            return;
        }
        
        const inventario = this.obtenerInventario();
        const productoLower = productoNombre.toLowerCase().trim();
        const item = inventario[productoLower];
        const unidad = this.obtenerUnidadProducto(productoCatalogo);
        
        if (!item || !item.lotes) {
            loteSelect.innerHTML = '<option value="">Este producto no tiene lotes</option>';
            return;
        }
        
        Object.entries(item.lotes)
            .filter(([, l]) => Number(l.cantidadPaletas) > 0 &&
                this.lotePerteneceAProducto(l, item, productoCatalogo) &&
                (!proveedorId || String(l.proveedorId || '') === String(proveedorId)))
            .forEach(([clave, l]) => {
                const option = document.createElement('option');
                option.value = clave;
                const proveedor = this.obtenerProveedores().find(p => p.id === l.proveedorId);
                option.textContent = `${proveedor ? `${proveedor.abreviacion} · ` : ''}${l.loteProveedor} / ${l.loteProduccion} — ${l.cantidadPaletas} ${unidad}${l.cantidadPaletas === 1 ? '' : 's'} (${this.obtenerPiezasDisponiblesLote(l, productoCatalogo).toLocaleString()} piezas)${typeof l.paletasRechazadas === 'number' && l.paletasRechazadas > 0 ? ` (rechazadas: ${l.paletasRechazadas})` : ''}`;
                loteSelect.appendChild(option);
            });
        this.actualizarEtiquetaSelectorVisual('loteInventario');
    }

    marcarPaletasRechazadas(productoNombre, loteProveedor, loteProduccion) {
        const cantidadStr = prompt('Ingrese la cantidad de paletas a marcar como rechazadas:');
        if (cantidadStr === null) return;

        const cantidad = parseInt(cantidadStr, 10);
        if (isNaN(cantidad) || cantidad <= 0) {
            this.mostrarAlerta('Debe ingresar un número válido mayor que 0', 'error');
            return;
        }

        const inventario = this.obtenerInventario();
        const productoLower = (productoNombre || '').toLowerCase().trim();
        const item = inventario[productoLower];
        const productoCatalogo = this.obtenerProductoPorNombre(productoNombre);

        if (!item || !item.lotes) {
            this.mostrarAlerta('No se encontró el producto o el lote en el inventario', 'error');
            return;
        }

        const claveLote = `${(loteProveedor || '').toUpperCase()}|${(loteProduccion || '').toUpperCase()}`;
        const lote = item.lotes[claveLote];

        if (!lote) {
            this.mostrarAlerta('No se encontró el lote especificado', 'error');
            return;
        }

        const piezasPorPaleta = Number(productoCatalogo?.piezasPorPaleta || 1);
        const piezasDisponibles = this.obtenerPiezasDisponiblesLote(lote, productoCatalogo);
        if (cantidad > Math.floor(piezasDisponibles / piezasPorPaleta)) {
            this.mostrarAlerta(`No hay suficientes paletas completas disponibles. Piezas en el lote: ${piezasDisponibles.toLocaleString()}`, 'error');
            return;
        }

        // Retirar del lote original
        const piezasRechazadas = cantidad * piezasPorPaleta;
        lote.totalPiezas = piezasDisponibles - piezasRechazadas;
        lote.cantidadPaletas = lote.totalPiezas > 0 ? Math.ceil(lote.totalPiezas / piezasPorPaleta) : 0;

        // Crear o actualizar lote rechazado con prefijo R-
        const loteProveedorRechazado = loteProveedor ? `R-${loteProveedor.toUpperCase()}` : '';
        const loteProduccionRechazado = loteProduccion ? `R-${loteProduccion.toUpperCase()}` : '';
        const claveLoteRechazado = `${loteProveedorRechazado}|${loteProduccionRechazado}`;

        if (!item.lotes[claveLoteRechazado]) {
            item.lotes[claveLoteRechazado] = {
                loteProveedor: loteProveedorRechazado,
                loteProduccion: loteProduccionRechazado,
                cantidadPaletas: 0,
                totalPiezas: 0
            };
        }

        // Agregar al lote rechazado (se contabiliza en el inventario)
        const loteRechazado = item.lotes[claveLoteRechazado];
        const piezasRechazadasPrevias = this.obtenerPiezasDisponiblesLote(loteRechazado, productoCatalogo);
        loteRechazado.totalPiezas = piezasRechazadasPrevias + piezasRechazadas;
        loteRechazado.cantidadPaletas = Math.ceil(loteRechazado.totalPiezas / piezasPorPaleta);
        item.cantidad = Object.values(item.lotes).reduce((total, registro) => total + Number(registro.cantidadPaletas || 0), 0);
        item.ultimaActualizacion = new Date().toISOString();

        this.guardarInventario(inventario);
        
        // Limpiar inventario después de marcar rechazadas (eliminar lotes vacíos)
        this.limpiarInventario();
        
        this.actualizarInventario();
        this.actualizarSelectInventario();
        this.actualizarVistaPrevia();
        this.mostrarAlerta(`Se marcaron ${cantidad} paletas como rechazadas. Se creó el lote ${loteProveedorRechazado}/${loteProduccionRechazado}`, 'success');
    }

    toggleLotes(productoId) {
        const lotesRow = document.getElementById(`${productoId}-lotes`);
        const productRow = document.querySelector(`tr[data-producto="${productoId}"].product-row`);
        const btn = productRow?.querySelector('.btn-expand');
        
        if (!lotesRow) return;
        
        if (lotesRow.classList.contains('hidden')) {
            lotesRow.classList.remove('hidden');
            if (btn) btn.textContent = '▼';
        } else {
            lotesRow.classList.add('hidden');
            if (btn) btn.textContent = '▶';
        }
    }

    // Gráficas de movimientos semanales
    graficaMovimientosSemanales = null;

    actualizarGraficaMovimientosSemanales() {
        const canvas = document.getElementById('graficaMovimientosSemanales');
        if (!canvas) return;

        const rangoSemanas = parseInt(document.getElementById('rangoSemanasGrafica')?.value || '4', 10);
        const historial = this.obtenerHistorial();

        // Obtener fecha de inicio (hace X semanas)
        const hoy = new Date();
        const fechaInicio = new Date(hoy);
        fechaInicio.setDate(fechaInicio.getDate() - (rangoSemanas * 7));

        // Filtrar movimientos del rango
        const movimientosFiltrados = historial.filter(m => {
            const fechaMov = new Date(m.fecha);
            return fechaMov >= fechaInicio;
        });

        // Agrupar por semana
        const semanas = {};
        
        movimientosFiltrados.forEach(mov => {
            const fecha = new Date(mov.fecha);
            // Obtener el lunes de la semana
            const lunes = new Date(fecha);
            const dia = lunes.getDay();
            const diff = lunes.getDate() - dia + (dia === 0 ? -6 : 1); // Ajustar al lunes
            lunes.setDate(diff);
            lunes.setHours(0, 0, 0, 0);
            
            const claveSemana = lunes.toISOString().split('T')[0];
            
            if (!semanas[claveSemana]) {
                semanas[claveSemana] = {
                    recepciones: 0,
                    despachos: 0,
                    fecha: lunes
                };
            }
            
            if (mov.tipo === 'recepcion') {
                semanas[claveSemana].recepciones += mov.cantidadPaletas || 0;
            } else if (mov.tipo === 'despacho') {
                semanas[claveSemana].despachos += mov.cantidadPaletas || 0;
            }
        });

        // Ordenar semanas por fecha
        const semanasOrdenadas = Object.keys(semanas)
            .sort()
            .map(clave => ({
                fecha: clave,
                label: this.formatearSemana(semanas[clave].fecha),
                recepciones: semanas[clave].recepciones,
                despachos: semanas[clave].despachos
            }));

        // Si no hay datos, mostrar mensaje
        if (semanasOrdenadas.length === 0) {
            if (this.graficaMovimientosSemanales) {
                this.graficaMovimientosSemanales.destroy();
                this.graficaMovimientosSemanales = null;
            }
            const parent = canvas.parentElement;
            let existingMsg = parent.querySelector('.empty-message-grafica');
            if (!existingMsg) {
                existingMsg = document.createElement('p');
                existingMsg.className = 'empty-message empty-message-grafica';
                existingMsg.textContent = 'No hay datos para mostrar en el rango seleccionado';
                existingMsg.style.textAlign = 'center';
                existingMsg.style.padding = '20px';
                parent.insertBefore(existingMsg, canvas);
            }
            canvas.style.display = 'none';
            existingMsg.style.display = 'block';
            return;
        }

        // Remover mensaje de "sin datos" si existe y mostrar canvas
        const parent = canvas.parentElement;
        const existingMsg = parent.querySelector('.empty-message-grafica');
        if (existingMsg) {
            existingMsg.remove();
        }
        canvas.style.display = 'block';

        // Preparar datos para Chart.js
        const labels = semanasOrdenadas.map(s => s.label);
        const datosRecepciones = semanasOrdenadas.map(s => s.recepciones);
        const datosDespachos = semanasOrdenadas.map(s => s.despachos);

        // Destruir gráfica anterior si existe
        if (this.graficaMovimientosSemanales) {
            this.graficaMovimientosSemanales.destroy();
        }

        // Crear nueva gráfica
        const ctx = canvas.getContext('2d');
        this.graficaMovimientosSemanales = new Chart(ctx, {
            type: 'line',
            data: {
                labels: labels,
                datasets: [
                    {
                        label: 'Recepciones',
                        data: datosRecepciones,
                        borderColor: '#28a745',
                        backgroundColor: 'rgba(40, 167, 69, 0.1)',
                        tension: 0.4,
                        fill: true
                    },
                    {
                        label: 'Despachos',
                        data: datosDespachos,
                        borderColor: '#dc3545',
                        backgroundColor: 'rgba(220, 53, 69, 0.1)',
                        tension: 0.4,
                        fill: true
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        display: true,
                        position: 'top'
                    },
                    title: {
                        display: true,
                        text: `Movimientos de las últimas ${rangoSemanas} semanas`
                    }
                },
                scales: {
                    y: {
                        beginAtZero: true,
                        title: {
                            display: true,
                            text: 'Cantidad de Paletas'
                        }
                    },
                    x: {
                        title: {
                            display: true,
                            text: 'Semana'
                        }
                    }
                }
            }
        });
    }

    formatearSemana(fecha) {
        const fechaObj = new Date(fecha);
        const dia = fechaObj.getDate();
        const mes = fechaObj.getMonth() + 1;
        const año = fechaObj.getFullYear();
        return `Sem ${dia}/${mes}/${año}`;
    }

    // Ver historial de un lote específico
    verHistorialLote(productoNombre, loteProveedor, loteProduccion) {
        const historial = this.obtenerHistorial();
        const modal = document.getElementById('historialLoteModal');
        const tbody = document.getElementById('historialLoteBody');
        const sinHistorial = document.getElementById('sinHistorialLote');

        // Filtrar movimientos del lote
        const movimientosLote = historial.filter(mov => {
            const mismoProducto = mov.producto && mov.producto.toLowerCase().trim() === productoNombre.toLowerCase().trim();
            const mismoLoteProv = mov.loteProveedor && mov.loteProveedor.toUpperCase() === loteProveedor.toUpperCase();
            const mismoLoteProd = mov.loteProduccion && mov.loteProduccion.toUpperCase() === loteProduccion.toUpperCase();
            return mismoProducto && mismoLoteProv && mismoLoteProd;
        });

        // Ordenar por fecha (más antiguo primero)
        movimientosLote.sort((a, b) => new Date(a.fecha) - new Date(b.fecha));

        // Actualizar información del modal
        document.getElementById('historialLoteProducto').textContent = productoNombre;
        document.getElementById('historialLoteProveedor').textContent = loteProveedor;
        document.getElementById('historialLoteProduccion').textContent = loteProduccion;

        tbody.innerHTML = '';

        if (movimientosLote.length === 0) {
            if (sinHistorial) sinHistorial.classList.add('show');
            modal.classList.add('show');
            return;
        }

        if (sinHistorial) sinHistorial.classList.remove('show');

        // Calcular totales
        let totalRecepciones = 0;
        let totalDespachos = 0;

        movimientosLote.forEach(mov => {
            const fecha = new Date(mov.fecha).toLocaleString('es-ES');
            const cantidad = mov.cantidadPaletas || 0;
            const totalPiezas = mov.totalPiezas || 0;
            
            let badgeClass = 'badge-despacho';
            let tipoTexto = 'Despacho';
            if (mov.tipo === 'recepcion') {
                badgeClass = 'badge-recepcion';
                tipoTexto = 'Recepción';
                totalRecepciones += cantidad;
            } else if (mov.tipo === 'despacho') {
                totalDespachos += cantidad;
            } else if (mov.tipo === 'transferencia') {
                badgeClass = 'badge-transferencia';
                tipoTexto = 'Transferencia';
            } else if (mov.tipo === 'ajuste') {
                badgeClass = 'badge-transferencia';
                tipoTexto = 'Ajuste físico';
            }

            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${fecha}</td>
                <td><span class="badge ${badgeClass}">${tipoTexto}</span></td>
                <td>${cantidad} paletas</td>
                <td>${totalPiezas.toLocaleString()} piezas</td>
                <td>${mov.observaciones || '-'}</td>
            `;
            tbody.appendChild(tr);
        });

        // Agregar fila de resumen
        const trResumen = document.createElement('tr');
        trResumen.style.backgroundColor = '#f8f9fa';
        trResumen.style.fontWeight = 'bold';
        const saldo = totalRecepciones - totalDespachos;
        trResumen.innerHTML = `
            <td colspan="2"><strong>RESUMEN</strong></td>
            <td><strong>Entradas: ${totalRecepciones} | Salidas: ${totalDespachos} | Saldo: ${saldo}</strong></td>
            <td colspan="2"></td>
        `;
        tbody.appendChild(trResumen);

        modal.classList.add('show');
    }

    // Transferencia de paletas entre lotes (solo administrador)
    actualizarSelectProductosTransferencia() {
        const select = document.getElementById('productoTransferencia');
        if (!select) return;

        const productos = this.obtenerProductos();
        const inventario = this.obtenerInventario();

        select.innerHTML = '<option value="">Seleccione un producto...</option>';

        productos
            .sort((a, b) => a.nombre.localeCompare(b.nombre))
            .forEach(producto => {
                const productoLower = producto.nombre.toLowerCase().trim();
                const item = inventario[productoLower];
                if (item && item.lotes && Object.keys(item.lotes).length > 0) {
                    const option = document.createElement('option');
                    option.value = producto.nombre;
                    option.textContent = producto.nombre;
                    select.appendChild(option);
                }
            });
    }

    actualizarSelectLotesTransferencia(esOrigen = true) {
        const productoSelect = document.getElementById('productoTransferencia');
        const loteOrigenSelect = document.getElementById('loteOrigenTransferencia');
        const loteDestinoSelect = document.getElementById('loteDestinoTransferencia');
        const select = esOrigen ? loteOrigenSelect : loteDestinoSelect;
        const infoStock = document.getElementById('infoStockOrigen');

        if (!select || !productoSelect) return;

        const productoNombre = productoSelect.value;
        if (!productoNombre) {
            if (loteOrigenSelect) loteOrigenSelect.innerHTML = '<option value="">Primero seleccione un producto...</option>';
            if (loteDestinoSelect) loteDestinoSelect.innerHTML = '<option value="">Primero seleccione un producto...</option>';
            return;
        }

        const inventario = this.obtenerInventario();
        const productoLower = productoNombre.toLowerCase().trim();
        const item = inventario[productoLower];

        if (!item || !item.lotes) {
            select.innerHTML = '<option value="">Este producto no tiene lotes</option>';
            return;
        }

        const opciones = Object.values(item.lotes)
            .filter(l => Number(l.cantidadPaletas) > 0)
            .sort((a, b) => (a.loteProduccion || '').localeCompare(b.loteProduccion || ''));

        select.innerHTML = '<option value="">Seleccione un lote...</option>';

        opciones.forEach(l => {
            const option = document.createElement('option');
            option.value = `${l.loteProveedor}|${l.loteProduccion}`;
            const esRechazado = l.loteProveedor?.startsWith('R-') || l.loteProduccion?.startsWith('R-');
            const etiquetaRechazado = esRechazado ? ' [RECHAZADO]' : '';
            option.textContent = `${l.loteProveedor || '-'} / ${l.loteProduccion || '-'} — ${l.cantidadPaletas} paletas${etiquetaRechazado}`;
            select.appendChild(option);
        });

        if (esOrigen && infoStock && select.value) {
            const [lp, lprod] = select.value.split('|');
            const lote = item.lotes[`${lp}|${lprod}`];
            if (lote) {
                infoStock.textContent = `Stock disponible: ${lote.cantidadPaletas} paletas`;
            }
        }
    }

    transferirPaletasEntreLotes() {
        const productoNombre = document.getElementById('productoTransferencia').value;
        const loteOrigenVal = document.getElementById('loteOrigenTransferencia').value;
        const loteDestinoVal = document.getElementById('loteDestinoTransferencia').value;
        const cantidadStr = document.getElementById('cantidadTransferencia').value;
        const observacion = document.getElementById('observacionTransferencia').value;

        if (!productoNombre || !loteOrigenVal || !loteDestinoVal || !cantidadStr) {
            this.mostrarAlerta('Por favor complete todos los campos requeridos', 'error');
            return false;
        }

        if (loteOrigenVal === loteDestinoVal) {
            this.mostrarAlerta('El lote de origen y destino no pueden ser el mismo', 'error');
            return false;
        }

        const cantidad = parseInt(cantidadStr, 10);
        if (isNaN(cantidad) || cantidad <= 0) {
            this.mostrarAlerta('Debe ingresar un número válido mayor que 0', 'error');
            return false;
        }

        const inventario = this.obtenerInventario();
        const productoLower = productoNombre.toLowerCase().trim();
        const item = inventario[productoLower];

        if (!item || !item.lotes) {
            this.mostrarAlerta('El producto no existe en el inventario', 'error');
            return false;
        }

        const [loteProvOrigen, loteProdOrigen] = (loteOrigenVal || '|').split('|');
        const [loteProvDestino, loteProdDestino] = (loteDestinoVal || '|').split('|');

        const claveLoteOrigen = `${(loteProvOrigen || '').toUpperCase()}|${(loteProdOrigen || '').toUpperCase()}`;
        const claveLoteDestino = `${(loteProvDestino || '').toUpperCase()}|${(loteProdDestino || '').toUpperCase()}`;

        const loteOrigen = item.lotes[claveLoteOrigen];
        const loteDestino = item.lotes[claveLoteDestino];
        const productos = this.obtenerProductos();
        const productoCatalogo = productos.find(p => p.nombre === productoNombre);

        if (!loteOrigen) {
            this.mostrarAlerta('El lote de origen no existe', 'error');
            return false;
        }

        const piezasPorPaleta = Number(productoCatalogo?.piezasPorPaleta || 0);
        const piezasOrigen = this.obtenerPiezasDisponiblesLote(loteOrigen, productoCatalogo);
        if (!piezasPorPaleta || cantidad > Math.floor(piezasOrigen / piezasPorPaleta)) {
            this.mostrarAlerta(`Stock insuficiente en el lote de origen. Piezas disponibles: ${piezasOrigen.toLocaleString()}`, 'error');
            return false;
        }

        if (!loteDestino) {
            item.lotes[claveLoteDestino] = {
                loteProveedor: (loteProvDestino || '').toUpperCase(),
                loteProduccion: (loteProdDestino || '').toUpperCase(),
                cantidadPaletas: 0,
                totalPiezas: 0
            };
        }

        const piezasTransferidas = cantidad * piezasPorPaleta;
        const piezasDestino = this.obtenerPiezasDisponiblesLote(item.lotes[claveLoteDestino], productoCatalogo);
        loteOrigen.totalPiezas = piezasOrigen - piezasTransferidas;
        loteOrigen.cantidadPaletas = loteOrigen.totalPiezas > 0 ? Math.ceil(loteOrigen.totalPiezas / piezasPorPaleta) : 0;
        item.lotes[claveLoteDestino].totalPiezas = piezasDestino + piezasTransferidas;
        item.lotes[claveLoteDestino].cantidadPaletas = Math.ceil(item.lotes[claveLoteDestino].totalPiezas / piezasPorPaleta);
        item.cantidad = Object.values(item.lotes).reduce((total, lote) => total + Number(lote.cantidadPaletas || 0), 0);
        item.ultimaActualizacion = new Date().toISOString();

        this.guardarInventario(inventario);

        const totalPiezas = piezasTransferidas;

        this.registrarMovimiento('transferencia', productoNombre.trim(), cantidad, piezasPorPaleta, totalPiezas,
            `Transferencia: ${loteProvOrigen}/${loteProdOrigen} → ${loteProvDestino}/${loteProdDestino}. ${observacion || ''}`,
            (loteProvDestino || '').toUpperCase(), (loteProdDestino || '').toUpperCase(), { numeroPedido: '', numeroFactura: '' });

        this.limpiarInventario();
        this.actualizarInventario();
        this.actualizarSelectInventario();
        this.actualizarSelectProductos();
        this.actualizarVistaPrevia();
        this.actualizarVistaTrazabilidad();

        this.mostrarAlerta(`Se transfirieron ${cantidad} paletas del lote ${loteProvOrigen}/${loteProdOrigen} al lote ${loteProvDestino}/${loteProdDestino}`, 'success');
        return true;
    }

    descargarPlantillaInventario() {
        if (typeof XLSX === 'undefined' || !XLSX.utils) {
            this.mostrarAlerta('La biblioteca de Excel no está disponible. Recargue la página e intente de nuevo.', 'error');
            return;
        }

        const libro = XLSX.utils.book_new();
        const carga = XLSX.utils.aoa_to_sheet([[
            'Código', 'Producto', 'Proveedor', 'Lote Proveedor', 'Lote Producción',
            'Unidades', 'Unidad', 'Piezas por unidad', 'Total Piezas', 'Observaciones'
        ]]);
        carga['!cols'] = [16, 36, 24, 22, 22, 14, 14, 18, 16, 36].map(wch => ({ wch }));
        carga['!autofilter'] = { ref: 'A1:J1' };
        const instrucciones = XLSX.utils.aoa_to_sheet([
            ['FORMATO PARA CARGAR INVENTARIO POR LOTE'],
            ['Complete una fila por producto y lote. Use el código y proveedor que aparecen en el catálogo.'],
            ['Código / Producto', 'Se requiere el código o nombre existente del producto.'],
            ['Proveedor', 'Nombre o abreviación del proveedor propietario del producto.'],
            ['Lote Proveedor / Lote Producción', 'Identificadores del lote; deje en blanco solo cuando el inventario no tenga lote.'],
            ['Unidades', 'Cantidad existente en paletas, cajas u otra unidad del producto.'],
            ['Unidad / Piezas por unidad', 'Campos informativos para identificar la presentación.'],
            ['Total Piezas', 'Cantidad física total de piezas del registro.'],
            ['Observaciones', 'Dato opcional.'],
            ['Comportamiento', 'La importación suma las cantidades al inventario existente; no sustituye ni elimina existencias.'],
            ['Precaución', 'Revise el archivo antes de importarlo. La plantilla no modifica el inventario por sí sola.']
        ]);
        instrucciones['!cols'] = [{ wch: 36 }, { wch: 105 }];
        XLSX.utils.book_append_sheet(libro, carga, 'Carga inventario');
        XLSX.utils.book_append_sheet(libro, instrucciones, 'Instrucciones');
        XLSX.writeFile(libro, `Formato_Carga_Inventario_${new Date().toISOString().slice(0, 10)}.xlsx`);
    }

    importarInventarioDesdeExcel(file) {
        console.log('Iniciando importación de Excel...', file);
        
        if (!file) {
            this.mostrarAlerta('No se proporcionó ningún archivo', 'error');
            return;
        }
        if (!confirm('La importación SUMARÁ las cantidades del archivo al inventario actual; no reemplaza existencias. Para empezar desde cero, limpie el inventario antes. ¿Desea continuar?')) return;

        const esCSV = /\.csv$/i.test(file.name || '');
        // Verificar que XLSX esté disponible para Excel; CSV se procesa sin bibliotecas externas.
        if (!esCSV && typeof XLSX === 'undefined') {
            this.mostrarAlerta('Error: La biblioteca de Excel no está cargada. Por favor, recarga la página.', 'error');
            console.error('XLSX no está definido');
            return;
        }

        // Mostrar mensaje de inicio (se actualizará cuando termine)
        console.log(`Procesando archivo: ${file.name}...`);

        const reader = new FileReader();
        reader.onload = (e) => {
            try {
                console.log('Archivo leído, procesando datos...');
                const data = new Uint8Array(e.target.result);
                let dataRows;
                if (esCSV) {
                    const texto = new TextDecoder('utf-8').decode(data).replace(/^\uFEFF/, '');
                    const primeraLinea = texto.split(/\r?\n/, 1)[0] || '';
                    const delimitador = (primeraLinea.match(/;/g) || []).length > (primeraLinea.match(/,/g) || []).length ? ';' : ',';
                    const matriz = [];
                    let fila = [];
                    let campo = '';
                    let entreComillas = false;
                    for (let i = 0; i < texto.length; i++) {
                        const caracter = texto[i];
                        if (caracter === '"' && entreComillas && texto[i + 1] === '"') { campo += '"'; i++; }
                        else if (caracter === '"') entreComillas = !entreComillas;
                        else if (caracter === delimitador && !entreComillas) { fila.push(campo); campo = ''; }
                        else if ((caracter === '\n' || caracter === '\r') && !entreComillas) {
                            if (caracter === '\r' && texto[i + 1] === '\n') i++;
                            fila.push(campo);
                            if (fila.some(valor => String(valor).trim())) matriz.push(fila);
                            fila = [];
                            campo = '';
                        } else campo += caracter;
                    }
                    fila.push(campo);
                    if (fila.some(valor => String(valor).trim())) matriz.push(fila);
                    const encabezados = (matriz.shift() || []).map(valor => String(valor).trim());
                    dataRows = matriz.map(valores => Object.fromEntries(encabezados.map((encabezado, indice) => [encabezado, valores[indice] ?? ''])));
                } else {
                    const workbook = XLSX.read(data, { type: 'array' });
                    console.log('Hojas encontradas:', workbook.SheetNames);
                    const worksheet = workbook.Sheets[workbook.SheetNames[0]];
                    dataRows = XLSX.utils.sheet_to_json(worksheet, { defval: '' });
                }
                console.log('Filas leídas:', dataRows.length);

                if (!dataRows.length) {
                    this.mostrarAlerta('El archivo de Excel no contiene datos.', 'error');
                    return;
                }

                const columnasEncontradas = dataRows.length > 0 ? Object.keys(dataRows[0]) : [];
                console.log('Columnas encontradas en Excel:', columnasEncontradas);
                console.log('Total de filas:', dataRows.length);
                if (dataRows.length > 0) {
                    console.log('Primera fila de datos:', dataRows[0]);
                }

                const normalizarEncabezado = texto => String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
                const columna = (...alias) => {
                    const normalizados = alias.map(normalizarEncabezado);
                    return columnasEncontradas.find(nombre => normalizados.includes(normalizarEncabezado(nombre)));
                };
                const columnaProducto = columna('producto', 'nombre producto', 'nombre del producto', 'descripcion material', 'descripcion producto', 'descripcion') || 'Producto';
                const columnaCodigo = columna('codigo', 'codigo producto', 'codigo del producto', 'material', 'sku');
                const columnaProveedor = columna('proveedor', 'nombre proveedor', 'abreviacion proveedor', 'proveedor abreviacion');
                const columnaLoteProveedor = columna('lote proveedor', 'loteproveedor', 'lote del proveedor', 'lote pro', 'lotepro');
                const columnaLoteProduccion = columna('lote produccion', 'loteproduccion', 'lote de produccion', 'lote');
                const columnaCantidad = columna('paletas', 'cantidad paletas', 'cajas', 'cantidad cajas', 'unidades', 'unidad inventario', 'cantidad unidades', 'cantidad', 'qty');
                const columnaTotal = columna('total piezas', 'piezas totales', 'total');
                const columnaObservaciones = columna('observaciones', 'notas', 'observacion');

                let registrosCargados = 0;
                let registrosOmitidos = 0;
                let productosNoEncontrados = [];
                let errores = [];

                const productos = this.obtenerProductos();
                const proveedores = this.obtenerProveedores();
                const codigosEnArchivo = new Set(dataRows.map(row => String(columnaCodigo ? row[columnaCodigo] : '').trim().toUpperCase()).filter(Boolean));
                const nombresEnArchivo = new Set(dataRows.map(row => String(row[columnaProducto] || '').trim().toLowerCase()).filter(Boolean));

                dataRows.forEach((row, index) => {
                    const productoNombre = String(row[columnaProducto] || '').trim();
                    const codigo = String(row[columnaCodigo] || '').trim().toUpperCase();
                    const proveedorValor = String(row[columnaProveedor] || '').trim().toLowerCase();
                    const loteProveedor = String(row[columnaLoteProveedor] || '').trim();
                    const loteProduccion = String(row[columnaLoteProduccion] || '').trim();
                    const cantidadRaw = columnaCantidad ? row[columnaCantidad] : '';
                    const totalRaw = columnaTotal ? row[columnaTotal] : '';
                    const observaciones = String(row[columnaObservaciones] || '').trim();
                    const proveedorFila = proveedorValor ? proveedores.find(item => item.nombre.toLowerCase() === proveedorValor || item.abreviacion.toLowerCase() === proveedorValor) : null;

                    if (!productoNombre && !codigo) {
                        registrosOmitidos++;
                        errores.push(`Fila ${index + 2}: Falta el nombre y el código del producto`);
                        return;
                    }

                    if (proveedorValor && !proveedorFila) {
                        registrosOmitidos++;
                        errores.push(`Fila ${index + 2}: Proveedor no encontrado (${proveedorValor})`);
                        return;
                    }
                    const coincideProveedor = producto => !proveedorFila || producto.proveedorId === proveedorFila.id;
                    let candidatos = codigo
                        ? productos.filter(p => String(p.codigo || '').trim().toUpperCase() === codigo && coincideProveedor(p))
                        : [];
                    if (!candidatos.length && productoNombre) {
                        candidatos = productos.filter(p => p.nombre.toLowerCase().trim() === productoNombre.toLowerCase() && coincideProveedor(p));
                    }
                    if (candidatos.length > 1) {
                        registrosOmitidos++;
                        errores.push(`Fila ${index + 2}: Código/nombre ambiguo (${codigo || productoNombre}); indique el proveedor para distinguirlo`);
                        return;
                    }
                    const productoCatalogo = candidatos[0];
                    if (!productoCatalogo) {
                        registrosOmitidos++;
                        productosNoEncontrados.push(codigo || productoNombre);
                        errores.push(`Fila ${index + 2}: Producto no encontrado en catálogo (${codigo || productoNombre})`);
                        return;
                    }

                    const parsearCantidad = valor => {
                        if (typeof valor === 'number') return valor;
                        let texto = String(valor || '').trim().replace(/\s/g, '');
                        if (!texto) return NaN;
                        if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(texto)) texto = texto.replace(/\./g, '').replace(',', '.');
                        else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(texto)) texto = texto.replace(/,/g, '');
                        else texto = texto.replace(',', '.');
                        return Number(texto);
                    };
                    let cantidad = parsearCantidad(cantidadRaw);
                    const piezasImportadas = parsearCantidad(totalRaw);
                    if (!Number.isFinite(cantidad) && Number.isFinite(piezasImportadas) && piezasImportadas > 0) {
                        cantidad = Math.ceil(piezasImportadas / Number(productoCatalogo.piezasPorPaleta));
                    }
                    if (!Number.isInteger(cantidad) || cantidad <= 0) {
                        registrosOmitidos++;
                        errores.push(`Fila ${index + 2}: Cantidad/unidades inválida (${cantidadRaw || totalRaw})`);
                        return;
                    }
                    const piezasPorUnidad = Number(productoCatalogo.piezasPorPaleta);
                    const totalPiezasImportado = Number.isFinite(piezasImportadas) && piezasImportadas > 0
                        ? piezasImportadas
                        : cantidad * piezasPorUnidad;
                    if (totalPiezasImportado > cantidad * piezasPorUnidad ||
                        (totalPiezasImportado !== cantidad * piezasPorUnidad && productoCatalogo.permiteDespachoPorCaja !== true)) {
                        registrosOmitidos++;
                        errores.push(`Fila ${index + 2}: Total de piezas (${totalPiezasImportado}) incompatible con ${cantidad} unidades de ${productoCatalogo.nombre}`);
                        return;
                    }

                    const nombreExacto = productoCatalogo.nombre;
                    if (this.agregarProducto(nombreExacto, cantidad, observaciones, loteProveedor, loteProduccion, false, {
                        proveedorId: productoCatalogo.proveedorId || proveedorFila?.id || '',
                        proveedor: proveedorFila?.nombre || '',
                        abreviacionProveedor: proveedorFila?.abreviacion || '',
                        codigoProducto: productoCatalogo.codigo,
                        unidad: this.obtenerUnidadProducto(productoCatalogo),
                        piezasRecibidas: totalPiezasImportado
                    })) {
                        const omitirComponentes = ['paleta', 'marcoMetalico', 'madera'].filter(tipo => {
                            const componente = this.obtenerCatalogoComponente(productoCatalogo, tipo);
                            return componente && (codigosEnArchivo.has(String(componente.codigo || '').toUpperCase()) ||
                                nombresEnArchivo.has(componente.nombre.toLowerCase()));
                        });
                        this.movimientosDeComponentes({
                            producto: nombreExacto,
                            cantidadUnidades: cantidad,
                            cantidadComponentes: cantidad,
                            loteProveedor,
                            loteProduccion,
                            proveedor: proveedorFila?.nombre || '',
                            abreviacionProveedor: proveedorFila?.abreviacion || '',
                            omitirComponentes
                        }, 'recepcion');
                        registrosCargados += 1;
                    } else {
                        registrosOmitidos++;
                        errores.push(`Fila ${index + 2}: No se pudo agregar el producto "${productoNombre}"`);
                    }
                });

                // Limpiar inventario después de importar
                this.limpiarInventario();

                this.actualizarInventario();
                this.actualizarSelectInventario();
                this.actualizarSelectProductos();
                this.actualizarVistaPrevia();
                this.actualizarVistaTrazabilidad();

                // Mostrar resultado detallado
                let mensaje = '';
                if (registrosCargados > 0) {
                    mensaje = `✅ Inventario importado: ${registrosCargados} registro(s) cargado(s) correctamente.`;
                    if (registrosOmitidos > 0) {
                        mensaje += `\n⚠️ ${registrosOmitidos} registro(s) omitido(s).`;
                    }
                    if (productosNoEncontrados.length > 0) {
                        mensaje += `\n❌ Productos no encontrados en catálogo: ${productosNoEncontrados.slice(0, 5).join(', ')}${productosNoEncontrados.length > 5 ? '...' : ''}`;
                    }
                    this.mostrarAlerta(mensaje, registrosOmitidos > 0 ? 'warning' : 'success');
                } else {
                    mensaje = '❌ No se pudo importar ningún registro.\n\n';
                    mensaje += 'Verifique:\n';
                    mensaje += '1. Use columnas Producto o Código/Material; Proveedor es opcional.\n';
                    mensaje += '2. La cantidad puede llamarse Paletas, Cajas, Unidades o Cantidad.\n';
                    mensaje += '3. Los códigos de producto y proveedor deben existir en sus catálogos.';
                    if (productosNoEncontrados.length > 0) {
                        mensaje += `\n\nProductos no encontrados: ${productosNoEncontrados.slice(0, 10).join(', ')}`;
                    }
                    this.mostrarAlerta(mensaje, 'error');
                }

                // Mostrar errores en consola para debug
                if (errores.length > 0) {
                    console.warn('Errores durante la importación:', errores);
                }
            } catch (error) {
                console.error('Error al importar Excel:', error);
                console.error('Stack trace:', error.stack);
                this.mostrarAlerta(`Ocurrió un error al leer el archivo de Excel: ${error.message}. Revisa la consola para más detalles.`, 'error');
            }
        };

        reader.onerror = (error) => {
            console.error('Error al leer el archivo:', error);
            this.mostrarAlerta('No se pudo leer el archivo de Excel. Verifica que el archivo no esté corrupto.', 'error');
        };

        reader.onloadend = () => {
            console.log('Lectura del archivo completada');
        };

        console.log('Iniciando lectura del archivo como ArrayBuffer...');
        reader.readAsArrayBuffer(file);
    }

    actualizarHistorial(filtroTipo = 'todos', filtroFecha = '', filtroLote = '', filtroPedido = '', filtroFactura = '') {
        const historial = this.obtenerHistorial();
        const tbody = document.getElementById('historialBody');
        const sinHistorial = document.getElementById('sinHistorial');
        
        if (!tbody) return; // Si no existe la tabla, salir
        
        tbody.innerHTML = '';

        let movimientosFiltrados = historial;

        if (filtroTipo !== 'todos') {
            movimientosFiltrados = movimientosFiltrados.filter(m => m.tipo === filtroTipo);
        }

        if (filtroFecha) {
            const fechaFiltro = new Date(filtroFecha);
            movimientosFiltrados = movimientosFiltrados.filter(m => {
                const fechaMovimiento = new Date(m.fecha);
                return fechaMovimiento.toDateString() === fechaFiltro.toDateString();
            });
        }

        const loteBusqueda = (filtroLote || '').toLowerCase();
        const pedidoBusqueda = (filtroPedido || '').toLowerCase();
        const facturaBusqueda = (filtroFactura || '').toLowerCase();
        if (loteBusqueda) {
            movimientosFiltrados = movimientosFiltrados.filter(m => `${m.loteProveedor || ''} ${m.loteProduccion || ''}`.toLowerCase().includes(loteBusqueda));
        }
        if (pedidoBusqueda) {
            movimientosFiltrados = movimientosFiltrados.filter(m => (m.numeroPedido || '').toLowerCase().includes(pedidoBusqueda));
        }
        if (facturaBusqueda) {
            movimientosFiltrados = movimientosFiltrados.filter(m => (m.numeroFactura || '').toLowerCase().includes(facturaBusqueda));
        }

        movimientosFiltrados.sort((a, b) => new Date(b.fecha) - new Date(a.fecha));

        if (movimientosFiltrados.length === 0) {
            if (sinHistorial) sinHistorial.classList.add('show');
            return;
        }

        if (sinHistorial) sinHistorial.classList.remove('show');

        movimientosFiltrados.forEach(movimiento => {
            const tr = document.createElement('tr');
            const fecha = new Date(movimiento.fecha).toLocaleString('es-ES');
            const cantidadMovimiento = movimiento.cantidadUnidades ?? movimiento.cantidadPaletas ?? movimiento.cantidad ?? 0;
            let badgeClass = 'badge-despacho';
            let tipoTexto = 'Despacho';
            if (movimiento.tipo === 'recepcion') {
                badgeClass = 'badge-recepcion';
                tipoTexto = 'Recepción';
            } else if (movimiento.tipo === 'transferencia') {
                badgeClass = 'badge-transferencia';
                tipoTexto = 'Transferencia';
            } else if (movimiento.tipo === 'ajuste') {
                badgeClass = 'badge-transferencia';
                tipoTexto = 'Ajuste físico';
            }
            const totalPiezas = movimiento.totalPiezas || (movimiento.cantidadPaletas * (movimiento.piezasPorPaleta || 0));
            
                tr.innerHTML = `
                <td>${fecha}</td>
                <td><span class="badge ${badgeClass}">${tipoTexto}</span></td>
                <td><strong>${movimiento.producto}</strong></td>
                <td>${movimiento.loteProveedor || '-'}</td>
                <td>${movimiento.loteProduccion || '-'}</td>
                <td>${cantidadMovimiento} ${movimiento.unidad || 'paleta'}${Math.abs(Number(cantidadMovimiento)) === 1 ? '' : 's'}</td>
                <td>${totalPiezas.toLocaleString()} piezas</td>
                <td>${movimiento.observaciones || '-'}</td>
                <td>${movimiento.usuario || 'Sistema'}</td>
            `;
            tbody.appendChild(tr);
        });
    }

    actualizarHistorialRecepciones(filtroFecha = '', filtroBusqueda = '') {
        const recepciones = this.obtenerRecepciones();
        const tbody = document.getElementById('historialRecepcionesBody');
        const sinHistorial = document.getElementById('sinHistorialRecepciones');
        
        if (!tbody) return;
        
        tbody.innerHTML = '';

        let recepcionesFiltradas = [...recepciones];

        if (filtroFecha) {
            const fechaFiltro = new Date(filtroFecha);
            recepcionesFiltradas = recepcionesFiltradas.filter(r => {
                const fechaRecepcion = new Date(r.fecha);
                return fechaRecepcion.toDateString() === fechaFiltro.toDateString();
            });
        }

        const busqueda = (filtroBusqueda || '').trim().toLowerCase();
        if (busqueda) {
            recepcionesFiltradas = recepcionesFiltradas.filter(recepcion => {
                const lotes = (recepcion.lotes || []).map(lote =>
                    `${lote.proveedor || ''} ${lote.abreviacionProveedor || ''} ${lote.loteProveedor || ''} ${lote.loteProduccion || ''}`
                ).join(' ');
                return `${recepcion.numeroRecepcion || ''} ${recepcion.numeroFactura || ''} ${recepcion.numeroSAP || ''} ${recepcion.numeroEmbarque || ''} ${lotes}`.toLowerCase().includes(busqueda);
            });
        }
        recepcionesFiltradas.sort((a, b) => new Date(b.fecha) - new Date(a.fecha));
        const totalFiltrado = recepcionesFiltradas.length;
        const paginas = Math.max(1, Math.ceil(totalFiltrado / this.registrosPorPagina));
        this.historialRecepcionesPagina = Math.min(this.historialRecepcionesPagina, paginas);
        const inicio = (this.historialRecepcionesPagina - 1) * this.registrosPorPagina;
        recepcionesFiltradas = recepcionesFiltradas.slice(inicio, inicio + this.registrosPorPagina);
        this.renderizarPaginacionHistorial('recepciones', document.getElementById('paginacionRecepciones'), paginas, totalFiltrado, inicio);

        if (recepcionesFiltradas.length === 0) {
            if (sinHistorial) sinHistorial.classList.add('show');
            return;
        }

        if (sinHistorial) sinHistorial.classList.remove('show');

        recepcionesFiltradas.forEach(recepcion => {
            const tr = document.createElement('tr');
            const fecha = new Date(recepcion.fecha).toLocaleString('es-ES');
            const fechaFactura = new Date(recepcion.fechaFactura).toLocaleDateString('es-ES');
            const proveedoresTexto = [...new Set(recepcion.lotes.map(l => l.proveedor || l.abreviacionProveedor).filter(Boolean))].join(', ') || '-';
            const clientesTexto = [...new Set(recepcion.lotes.map(l => l.cliente).filter(Boolean))].join(', ') || '-';
            const lotesTexto = recepcion.lotes.filter(l => l.loteProveedor || l.loteProduccion).map(l => `${l.loteProveedor || '-'}/${l.loteProduccion || '-'}`).join(', ');
            
            tr.innerHTML = `
                <td><strong>${recepcion.numeroRecepcion}</strong></td>
                <td>${fecha}</td>
                <td>${recepcion.numeroFactura}</td>
                <td>${recepcion.numeroSAP}</td>
                <td>${recepcion.numeroEmbarque || '-'}</td>
                <td>${fechaFactura}</td>
                <td>${proveedoresTexto}</td>
                <td>${clientesTexto}</td>
                <td>${lotesTexto}</td>
                <td>${recepcion.totalUnidades ?? recepcion.totalPaletas}</td>
                <td>${recepcion.totalPiezas.toLocaleString()}</td>
                <td>
                    <button class="btn-action btn-action-edit" onclick="almacen.generarDocumentoRecepcion(${recepcion.id})" title="Imprimir Documento">🖨️ Imprimir</button>
                </td>
            `;
            tbody.appendChild(tr);
        });
    }

    actualizarHistorialDespachos(filtroFecha = '', filtroBusqueda = '') {
        const despachos = this.obtenerDespachos();
        const tbody = document.getElementById('historialDespachosBody');
        const sinHistorial = document.getElementById('sinHistorialDespachos');
        
        if (!tbody) return;
        
        tbody.innerHTML = '';

        let despachosFiltrados = [...despachos];

        if (filtroFecha) {
            const fechaFiltro = new Date(filtroFecha);
            despachosFiltrados = despachosFiltrados.filter(d => {
                const fechaDespacho = new Date(d.fecha);
                return fechaDespacho.toDateString() === fechaFiltro.toDateString();
            });
        }

        const busqueda = (filtroBusqueda || '').trim().toLowerCase();
        if (busqueda) {
            despachosFiltrados = despachosFiltrados.filter(despacho => {
                const lotes = (despacho.lotes || []).map(lote =>
                    `${lote.proveedor || ''} ${lote.abreviacionProveedor || ''} ${lote.loteProveedor || ''} ${lote.loteProduccion || ''}`
                ).join(' ');
                return `${despacho.numeroDespacho || ''} ${despacho.numeroPedido || ''} ${despacho.numeroEntrega || ''} ${despacho.choferNombre || ''} ${despacho.choferPlaca || ''} ${despacho.destinoNombre || ''} ${lotes}`.toLowerCase().includes(busqueda);
            });
        }
        despachosFiltrados.sort((a, b) => new Date(b.fecha) - new Date(a.fecha));
        const totalFiltrado = despachosFiltrados.length;
        const paginas = Math.max(1, Math.ceil(totalFiltrado / this.registrosPorPagina));
        this.historialDespachosPagina = Math.min(this.historialDespachosPagina, paginas);
        const inicio = (this.historialDespachosPagina - 1) * this.registrosPorPagina;
        despachosFiltrados = despachosFiltrados.slice(inicio, inicio + this.registrosPorPagina);
        this.renderizarPaginacionHistorial('despachos', document.getElementById('paginacionDespachos'), paginas, totalFiltrado, inicio);

        if (despachosFiltrados.length === 0) {
            if (sinHistorial) sinHistorial.classList.add('show');
            return;
        }

        if (sinHistorial) sinHistorial.classList.remove('show');

        despachosFiltrados.forEach(despacho => {
            const tr = document.createElement('tr');
            const fecha = new Date(despacho.fecha).toLocaleString('es-ES');
            const lotesTexto = despacho.lotes.map(l => `${l.loteProveedor}/${l.loteProduccion}`).join(', ');
            
            tr.innerHTML = `
                <td><strong>${despacho.numeroDespacho}</strong></td>
                <td>${fecha}</td>
                <td>${despacho.numeroPedido}</td>
                <td>${despacho.numeroEntrega}</td>
                <td>${despacho.choferNombre || '-'}</td>
                <td>${despacho.choferPlaca || '-'}</td>
                <td>${despacho.empresaTransportista || '-'}</td>
                <td>${despacho.destinoNombre || '-'}</td>
                <td>${lotesTexto}</td>
                <td>${despacho.totalUnidades ?? despacho.totalPaletas}</td>
                <td>${despacho.totalPiezas.toLocaleString()}</td>
                <td>
                    <button class="btn-action btn-action-edit" onclick="almacen.generarDocumentoDespacho(${despacho.id})" title="Imprimir Documento">🖨️ Imprimir</button>
                </td>
            `;
            tbody.appendChild(tr);
        });
    }

    renderizarPaginacionHistorial(tipo, contenedor, paginas, total, inicio) {
        if (!contenedor) return;
        const actual = tipo === 'recepciones' ? this.historialRecepcionesPagina : this.historialDespachosPagina;
        const fin = Math.min(total, inicio + this.registrosPorPagina);
        contenedor.innerHTML = `
            <button type="button" class="btn btn-secondary" data-page-prev ${actual <= 1 ? 'disabled' : ''}>← Anteriores</button>
            <span>Página ${actual} de ${paginas} · ${total ? `${inicio + 1}-${fin} de ${total}` : '0 registros'}</span>
            <button type="button" class="btn btn-secondary" data-page-next ${actual >= paginas ? 'disabled' : ''}>Siguientes →</button>`;
        contenedor.querySelector('[data-page-prev]')?.addEventListener('click', () => {
            if (tipo === 'recepciones') {
                this.historialRecepcionesPagina--;
                this.actualizarHistorialRecepciones(
                    document.getElementById('filtroFechaRecepciones')?.value || '',
                    document.getElementById('buscarRecepciones')?.value || ''
                );
            } else {
                this.historialDespachosPagina--;
                this.actualizarHistorialDespachos(
                    document.getElementById('filtroFechaDespachos')?.value || '',
                    document.getElementById('buscarDespachos')?.value || ''
                );
            }
        });
        contenedor.querySelector('[data-page-next]')?.addEventListener('click', () => {
            if (tipo === 'recepciones') {
                this.historialRecepcionesPagina++;
                this.actualizarHistorialRecepciones(
                    document.getElementById('filtroFechaRecepciones')?.value || '',
                    document.getElementById('buscarRecepciones')?.value || ''
                );
            } else {
                this.historialDespachosPagina++;
                this.actualizarHistorialDespachos(
                    document.getElementById('filtroFechaDespachos')?.value || '',
                    document.getElementById('buscarDespachos')?.value || ''
                );
            }
        });
    }

    actualizarSelectProductos() {
        const selectRecepcion = document.getElementById('productoRecepcion');
        const selectDespacho = document.getElementById('productoDespacho');
        const productos = this.obtenerProductos();
        const proveedorRecepcion = document.getElementById('proveedorRecepcion')?.value || '';
        
        if (selectRecepcion) selectRecepcion.innerHTML = '<option value="">Seleccione un producto...</option>';
        if (selectDespacho) selectDespacho.innerHTML = '<option value="">Seleccione un producto...</option>';
        
        const inventario = this.obtenerInventario();
        
        productos
            .sort((a, b) => a.nombre.localeCompare(b.nombre))
            .forEach(producto => {
                if (!producto.componenteProveedor && selectRecepcion &&
                    (!producto.proveedorId || String(producto.proveedorId) === String(proveedorRecepcion))) {
                    const optionRecepcion = document.createElement('option');
                    optionRecepcion.value = producto.id;
                    const proveedorProducto = this.obtenerProveedores().find(proveedor => String(proveedor.id) === String(producto.proveedorId));
                    optionRecepcion.textContent = `${producto.nombre}${proveedorProducto ? ` · ${proveedorProducto.nombre}` : ' · Compartido'} (${producto.codigo || 'sin código'} · ${producto.piezasPorPaleta.toLocaleString()} piezas/${this.obtenerUnidadProducto(producto)})`;
                    selectRecepcion.appendChild(optionRecepcion);
                }

                // Solo mostrar en despacho si tiene stock
                if (!producto.componenteProveedor && selectDespacho) {
                    const productoLower = producto.nombre.toLowerCase().trim();
                    const itemInventario = inventario[productoLower];
                    if (itemInventario && this.obtenerExistenciaActualProducto(producto, productos) > 0) {
                        const optionDespacho = document.createElement('option');
                        const proveedor = this.obtenerProveedores().find(item => String(item.id) === String(producto.proveedorId));
                        optionDespacho.value = String(producto.id);
                        optionDespacho.textContent = `${producto.codigo || 'Sin código'} · ${producto.nombre}${proveedor ? ` · ${proveedor.nombre}` : ''} (${this.obtenerExistenciaActualProducto(producto, productos)} ${this.obtenerUnidadProducto(producto)}${this.obtenerExistenciaActualProducto(producto, productos) === 1 ? '' : 's'})`;
                        selectDespacho.appendChild(optionDespacho);
                    }
                }
            });

        // Limpiar lotes de despacho e info
        const loteSelect = document.getElementById('loteDespacho');
        if (loteSelect) loteSelect.innerHTML = '<option value="">Seleccione un lote...</option>';
        const detalle = document.getElementById('detalleLoteDespacho');
        if (detalle) detalle.textContent = '';
        this.actualizarModoDespachoCaja();
        this.actualizarEtiquetaSelectorVisual('loteDespacho');
        this.actualizarEtiquetaSelectorVisual('productoRecepcion');
        this.actualizarEtiquetaSelectorVisual('productoDespacho');
        this.actualizarEtiquetaSelectorVisual('loteDespacho');
    }

    actualizarSelectChoferesDestinos() {
        const selectChofer = document.getElementById('choferDespacho');
        const selectDestino = document.getElementById('destinoDespacho');
        const choferes = this.obtenerChoferes();
        const destinos = this.obtenerDestinos();

        if (selectChofer) {
            selectChofer.innerHTML = '<option value="">Seleccione un chofer...</option>';
            choferes
                .sort((a, b) => a.nombre.localeCompare(b.nombre))
                .forEach(chofer => {
                    const option = document.createElement('option');
                    option.value = chofer.id;
                    option.textContent = `${chofer.nombre} - ${chofer.placa} (${chofer.empresa})`;
                    selectChofer.appendChild(option);
                });
        }

        if (selectDestino) {
            selectDestino.innerHTML = '<option value="">Seleccione un destino...</option>';
            destinos
                .sort((a, b) => a.nombre.localeCompare(b.nombre))
                .forEach(destino => {
                    const option = document.createElement('option');
                    option.value = destino.id;
                    option.textContent = destino.nombre;
                    selectDestino.appendChild(option);
                });
        }
    }

    actualizarInfoChoferSeleccionado() {
        const selectChofer = document.getElementById('choferDespacho');
        const info = document.getElementById('infoChoferDespacho');
        const choferes = this.obtenerChoferes();
        if (!selectChofer || !info) return;

        const selectedId = selectChofer.value;
        if (!selectedId) {
            info.textContent = '';
            return;
        }

        const chofer = choferes.find(c => String(c.id) === String(selectedId));
        if (chofer) {
            info.textContent = `Placa: ${chofer.placa} • Empresa: ${chofer.empresa}`;
        } else {
            info.textContent = '';
        }
    }

    actualizarTablaChoferes() {
        const tbody = document.getElementById('choferesBody');
        const sinChoferes = document.getElementById('sinChoferes');
        if (!tbody) return;

        const choferes = this.obtenerChoferes();
        tbody.innerHTML = '';

        if (choferes.length === 0) {
            if (sinChoferes) sinChoferes.classList.add('show');
            return;
        }
        if (sinChoferes) sinChoferes.classList.remove('show');

        choferes
            .sort((a, b) => a.nombre.localeCompare(b.nombre))
            .forEach(chofer => {
                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td>${chofer.cedula}</td>
                    <td>${chofer.nombre}</td>
                    <td>${chofer.placa}</td>
                    <td>${chofer.empresa}</td>
                    <td>
                        <button class="btn-action btn-action-edit" onclick="almacen.editarChofer(${chofer.id})">Editar</button>
                        <button class="btn-action btn-action-delete" onclick="almacen.eliminarChofer(${chofer.id})">Eliminar</button>
                    </td>
                `;
                tbody.appendChild(tr);
            });
    }

    actualizarTablaDestinos() {
        const tbody = document.getElementById('destinosBody');
        const sinDestinos = document.getElementById('sinDestinos');
        if (!tbody) return;

        const destinos = this.obtenerDestinos();
        tbody.innerHTML = '';

        if (destinos.length === 0) {
            if (sinDestinos) sinDestinos.classList.add('show');
            return;
        }
        if (sinDestinos) sinDestinos.classList.remove('show');

        destinos
            .sort((a, b) => a.nombre.localeCompare(b.nombre))
            .forEach(destino => {
                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td>${destino.nombre}</td>
                    <td>
                        <button class="btn-action btn-action-edit" onclick="almacen.editarDestino(${destino.id})">Editar</button>
                        <button class="btn-action btn-action-delete" onclick="almacen.eliminarDestino(${destino.id})">Eliminar</button>
                    </td>
                `;
                tbody.appendChild(tr);
            });
    }

    actualizarSelectProductosCargaManual() {
        const select = document.getElementById('productoCargaManual');
        if (!select) return;

        const productos = this.obtenerProductos();
        select.innerHTML = '<option value="">Seleccione un producto...</option>';
        
        productos
            .sort((a, b) => a.nombre.localeCompare(b.nombre))
            .forEach(producto => {
                const option = document.createElement('option');
                option.value = producto.id;
                const proveedor = this.obtenerProveedores().find(item => item.id === producto.proveedorId);
                option.textContent = `${producto.codigo || '-'} · ${producto.nombre}${proveedor ? ` · ${proveedor.nombre}` : ''} (${producto.piezasPorPaleta.toLocaleString()} piezas/${this.obtenerUnidadProducto(producto)})`;
                select.appendChild(option);
            });
    }

    actualizarInfoPiezasRecepcion() {
        const select = document.getElementById('productoRecepcion');
        const info = document.getElementById('infoPiezasRecepcion');
        const modoSelect = document.getElementById('modoRecepcion');
        const modoGroup = document.getElementById('modoRecepcionGroup');
        const parcialCheckbox = document.getElementById('recepcionParcial');
        const piezasInput = document.getElementById('piezasRecepcion');
        const cantidadInput = document.getElementById('cantidadRecepcion');
        const producto = this.obtenerProductos().find(item => String(item.id) === String(select?.value || ''));
        if (!producto) {
            if (info) info.textContent = '';
            if (modoGroup) modoGroup.style.display = 'none';
            if (modoSelect) modoSelect.value = 'paleta';
            if (piezasInput) { piezasInput.value = ''; piezasInput.disabled = true; }
            const etiquetaCantidad = document.querySelector('label[for="cantidadRecepcion"]');
            if (etiquetaCantidad) etiquetaCantidad.textContent = 'Cantidad de paletas o cajas:';
            return;
        }

        const unidadBase = this.obtenerUnidadProducto(producto);
        const admiteCajas = producto.tienePaleta === false || producto.permiteDespachoPorCaja === true;
        const modoAnterior = modoSelect?.value;
        if (modoGroup) modoGroup.style.display = producto.tienePaleta !== false && admiteCajas ? '' : 'none';
        if (modoSelect) {
            modoSelect.innerHTML = producto.tienePaleta === false
                ? '<option value="caja">Cajas</option>'
                : admiteCajas
                    ? '<option value="paleta">Paletas</option><option value="caja">Cajas</option>'
                    : '<option value="paleta">Paletas</option>';
            modoSelect.value = [...modoSelect.options].some(option => option.value === modoAnterior) ? modoAnterior : unidadBase;
        }
        const unidadRecibida = modoSelect?.value || unidadBase;
        const piezasPorUnidad = unidadRecibida === 'caja' && producto.tienePaleta !== false
            ? Number(producto.piezasPorCaja)
            : Number(producto.piezasPorPaleta);
        const cantidad = Math.max(1, Number.parseInt(cantidadInput?.value || '1', 10));
        const capacidad = cantidad * piezasPorUnidad;
        const esParcial = parcialCheckbox?.checked === true;
        if (piezasInput) {
            piezasInput.max = String(capacidad);
            piezasInput.disabled = !esParcial;
            if (!esParcial || !piezasInput.value || Number(piezasInput.value) > capacidad) piezasInput.value = String(capacidad);
        }
        const componentes = producto.componentes || {};
        const soportes = [
            componentes.paleta?.codigo && `paleta ${componentes.paleta.codigo} × ${componentes.paleta.cantidad || 0}`,
            componentes.marcoMetalico?.codigo && `marco ${componentes.marcoMetalico.codigo} × ${componentes.marcoMetalico.cantidad || 0}`,
            componentes.madera?.codigo && `madera ${componentes.madera.codigo} × ${componentes.madera.cantidad || 0}`
        ].filter(Boolean).join(' · ');
        if (info) {
            info.textContent = `${piezasPorUnidad.toLocaleString()} piezas por ${unidadRecibida} · Máximo para esta recepción: ${capacidad.toLocaleString()} piezas${soportes ? ` · Accesorios por unidad base: ${soportes}` : ' · Sin accesorios configurados'}`;
            info.style.color = '#4a90e2';
        }
        const etiquetaCantidad = document.querySelector('label[for="cantidadRecepcion"]');
        if (etiquetaCantidad) etiquetaCantidad.textContent = `Cantidad de ${unidadRecibida === 'caja' ? 'cajas' : 'paletas'}:`;
    }

    actualizarInfoPiezasDespacho() {
        const select = document.getElementById('productoDespacho');
        const info = document.getElementById('infoPiezasDespacho');
        
        if (select && select.value) {
            const producto = this.obtenerProductoSeleccionado('productoDespacho');
            if (producto && info) {
                const detalleCaja = producto.permiteDespachoPorCaja === true
                    ? ` · ${Number(producto.piezasPorCaja).toLocaleString()} piezas por caja (${Number(producto.piezasPorPaleta) / Number(producto.piezasPorCaja)} cajas/paleta)`
                    : '';
                info.textContent = `${producto.piezasPorPaleta.toLocaleString()} piezas por ${this.obtenerUnidadProducto(producto)}${detalleCaja}`;
                info.style.color = '#4a90e2';
            }
        } else if (info) {
            info.textContent = '';
        }
    }

    obtenerPiezasDisponiblesLote(lote, producto) {
        if (!lote) return 0;
        const piezasRegistradas = Number(lote.totalPiezas);
        if (Number.isFinite(piezasRegistradas)) return Math.max(0, piezasRegistradas);
        return Math.max(0, Number(lote.cantidadPaletas || 0) * Number(producto?.piezasPorPaleta || 0));
    }

    obtenerClaveLote(item, loteProveedor, loteProduccion, proveedorId = '') {
        const proveedorLote = String(loteProveedor || '').toUpperCase();
        const produccionLote = String(loteProduccion || '').toUpperCase();
        const lotes = item?.lotes || {};
        const existente = Object.entries(lotes).find(([, lote]) =>
            String(lote.loteProveedor || '').toUpperCase() === proveedorLote &&
            String(lote.loteProduccion || '').toUpperCase() === produccionLote &&
            (!proveedorId || lote.proveedorId === proveedorId)
        );
        if (existente) return existente[0];
        const base = `${proveedorLote}|${produccionLote}`;
        if (!lotes[base]) return base;
        const sufijo = proveedorId || 'sin-proveedor';
        let clave = `${base}|${sufijo}`;
        let consecutivo = 2;
        while (lotes[clave]) clave = `${base}|${sufijo}-${consecutivo++}`;
        return clave;
    }

    obtenerRegistroLote(item, loteProveedor, loteProduccion, proveedorId = '') {
        const clave = this.obtenerClaveLote(item, loteProveedor, loteProduccion, proveedorId);
        return item?.lotes?.[clave] || null;
    }

    obtenerPiezasInventario(item, producto) {
        if (!item) return 0;
        if (item.lotes && Object.keys(item.lotes).length) {
            const lotesProducto = Object.values(item.lotes).filter(lote =>
                this.lotePerteneceAProducto(lote, item, producto, this.obtenerProductos())
            );
            if (lotesProducto.length) {
                return lotesProducto.reduce((total, lote) =>
                    total + this.obtenerPiezasDisponiblesLote(lote, producto), 0
                );
            }
            if (item.idProducto != null && String(item.idProducto) !== String(producto?.id || '')) return 0;
            if (item.proveedorId && producto?.proveedorId &&
                String(item.proveedorId) !== String(producto.proveedorId)) return 0;
            return 0;
        }
        return Number.isFinite(Number(item.totalPiezas))
            ? Math.max(0, Number(item.totalPiezas))
            : Number(item.cantidad || 0) * Number(producto?.piezasPorPaleta || 0);
    }

    actualizarModoDespachoCaja() {
        const productoSeleccionado = this.obtenerProductoSeleccionado('productoDespacho');
        const nombre = productoSeleccionado?.nombre || '';
        const item = this.obtenerInventario()[nombre.toLowerCase().trim()];
        const loteClave = document.getElementById('loteDespacho')?.value || '';
        const lote = item?.lotes?.[loteClave];
        const producto = this.obtenerProductoPorNombre(nombre, lote?.proveedorId || '', lote?.productoId || productoSeleccionado?.id || '');
        const grupo = document.getElementById('modoDespachoCajaGroup');
        const modo = document.getElementById('modoDespachoCaja');
        const ayuda = document.getElementById('infoModoDespachoCaja');
        if (!grupo || !modo) return;
        const habilitado = producto?.permiteDespachoPorCaja === true && producto.tienePaleta !== false;
        grupo.style.display = habilitado ? '' : 'none';
        if (!habilitado) modo.value = 'paleta';
        if (ayuda) ayuda.textContent = habilitado
                ? `${Number(producto.piezasPorCaja).toLocaleString()} piezas por caja · ${Number(producto.piezasPorPaleta) / Number(producto.piezasPorCaja)} cajas por paleta; se descuenta solo lo despachado.`
            : '';
        const etiqueta = document.querySelector('label[for="cantidadDespacho"]');
        if (etiqueta) etiqueta.textContent = habilitado && modo.value === 'caja' ? 'Cantidad de cajas a despachar:' : 'Cantidad de paletas o cajas:';
        const cantidad = document.getElementById('cantidadDespacho');
        if (cantidad) cantidad.placeholder = habilitado && modo.value === 'caja' ? 'Número de cajas' : 'Número de unidades';
    }

    // Cálculo de lotes para recepción
    autocompletarLotesRecepcion() {
        const productoNombre = document.getElementById('productoRecepcion').value;
        const fechaValor = document.getElementById('fechaProduccion')?.value;
        const proveedorId = document.getElementById('proveedorRecepcion')?.value;
        const proveedor = this.obtenerProveedores().find(p => p.id === proveedorId);
        const producto = this.obtenerProductoPorNombre(productoNombre, proveedorId);
        const cliente = (document.getElementById('clienteAbreviacion')?.value || 'AMR').toUpperCase();

        if (!productoNombre || !fechaValor || !proveedor || !producto) return;
        const loteProveedor = this.formatoLoteProducto(producto.formatoLoteProveedor || '{ABR}{D}', fechaValor, cliente, proveedor);
        const loteProduccion = this.formatoLoteProducto(producto.formatoLoteProduccion || '{YY}{MM}{DD}{CLIENTE}', fechaValor, cliente, proveedor);

        const lp = document.getElementById('loteProveedor');
        const lprod = document.getElementById('loteProduccion');
        if (lp) lp.value = loteProveedor;
        if (lprod) lprod.value = loteProduccion;
    }

    obtenerDiaDelAnio(fecha) {
        // Calcular día juliano (día del año: 1-365/366)
        const inicioAnio = new Date(fecha.getFullYear(), 0, 1);
        const diffTime = fecha - inicioAnio;
        const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
        return diffDays + 1; // Sumar 1 porque el 1 de enero es día 1, no día 0
    }

    actualizarStockInfo() {
        const select = document.getElementById('productoDespacho');
        const stockInfo = document.getElementById('stockDisponible');
        const inventario = this.obtenerInventario();
        
        if (select.value) {
            const productoSeleccionado = this.obtenerProductoSeleccionado('productoDespacho');
            const productoLower = String(productoSeleccionado?.nombre || '').toLowerCase().trim();
            const itemInventario = inventario[productoLower];
            const productoCatalogo = productoSeleccionado;
            
            if (itemInventario && productoCatalogo) {
                const lotesProducto = Object.values(itemInventario.lotes || {}).filter(lote =>
                    this.lotePerteneceAProducto(lote, itemInventario, productoCatalogo)
                );
                const totalPiezas = lotesProducto.length
                    ? lotesProducto.reduce((total, lote) => total + this.obtenerPiezasDisponiblesLote(lote, productoCatalogo), 0)
                    : this.obtenerPiezasInventario(itemInventario, productoCatalogo);
                const unidades = this.obtenerExistenciaActualProducto(productoCatalogo);
                const unidad = this.obtenerUnidadProducto(productoCatalogo);
                stockInfo.textContent = `Stock: ${unidades} ${unidad}${unidades === 1 ? '' : 's'} (${totalPiezas.toLocaleString()} piezas)`;
                stockInfo.style.color = unidades < 10 ? '#e74c3c' : '#27ae60';
            }
        } else {
            stockInfo.textContent = '';
        }
    }

    actualizarLotesDespacho() {
        const productoSeleccionado = this.obtenerProductoSeleccionado('productoDespacho');
        const prodSel = productoSeleccionado?.nombre || '';
        const inventario = this.obtenerInventario();
        const productos = this.obtenerProductos();
        const loteSelect = document.getElementById('loteDespacho');
        const detalle = document.getElementById('detalleLoteDespacho');

        if (!loteSelect) return;
        loteSelect.innerHTML = '<option value="">Seleccione un lote...</option>';
        this.actualizarEtiquetaSelectorVisual('loteDespacho');
        if (detalle) detalle.textContent = '';

        if (!prodSel) return;
        const item = inventario[prodSel.toLowerCase().trim()];
        const prodCat = productoSeleccionado || productos.find(p => p.nombre === prodSel);
        const piezas = prodCat ? prodCat.piezasPorPaleta : 0;
        const unidad = this.obtenerUnidadProducto(prodCat);
        if (!item || !item.lotes) return;
        if (Object.keys(item.lotes).length === 0 && this.obtenerExistenciaActualProducto(prodCat, productos) > 0) {
            const unidadesSinLote = this.obtenerExistenciaActualProducto(prodCat, productos);
            const piezasSinLote = this.obtenerPiezasInventario(item, prodCat);
            const option = document.createElement('option');
            option.value = '|';
            option.textContent = `Existencia sin lote — ${unidadesSinLote} ${unidad} (${piezasSinLote.toLocaleString()} piezas)`;
            loteSelect.appendChild(option);
            loteSelect.onchange = () => {
                if (detalle) detalle.textContent = `Existencia sin lote — ${unidadesSinLote} ${unidad} (${piezasSinLote.toLocaleString()} piezas)`;
            };
            this.actualizarModoDespachoCaja();
            return;
        }

        // Función para extraer fecha del lote de producción (formato YYMMDD)
        const extraerFechaDelLote = (loteProduccion) => {
            if (!loteProduccion || loteProduccion.length < 6) {
                return null;
            }
            try {
                const año = parseInt('20' + loteProduccion.substring(0, 2));
                const mes = parseInt(loteProduccion.substring(2, 4)) - 1; // Mes es 0-indexed
                const dia = parseInt(loteProduccion.substring(4, 6));
                if (año >= 2000 && año <= 2100 && mes >= 0 && mes <= 11 && dia >= 1 && dia <= 31) {
                    return new Date(año, mes, dia);
                }
            } catch (e) {
                // Si no se puede parsear, retornar null
            }
            return null;
        };

        // Obtener todos los lotes con stock (incluyendo rechazados) y ordenarlos por más antiguo al más nuevo
        const lotesConStock = Object.entries(item.lotes)
            .filter(([, l]) => l.cantidadPaletas > 0 && this.lotePerteneceAProducto(l, item, prodCat, productos))
            .map(([clave, l]) => {
                // Para lotes rechazados, extraer la fecha del lote original (sin el prefijo R-)
                const loteProduccionParaFecha = l.loteProduccion?.startsWith('R-') 
                    ? l.loteProduccion.substring(2) 
                    : l.loteProduccion;
                const fechaLote = extraerFechaDelLote(loteProduccionParaFecha);
                const fechaOrden = fechaLote || (item.ultimaActualizacion ? new Date(item.ultimaActualizacion) : new Date(0));
                return { clave, lote: l, fechaOrden: fechaOrden };
            })
            .sort((a, b) => a.fechaOrden - b.fechaOrden); // Ordenar de más antiguo a más nuevo

        lotesConStock.forEach(({ clave, lote: l }) => {
            const opt = document.createElement('option');
            opt.value = clave;
            const esRechazado = l.loteProveedor?.startsWith('R-') || l.loteProduccion?.startsWith('R-');
            const etiquetaRechazado = esRechazado ? ' [RECHAZADO]' : '';
            const productoLote = productos.find(producto => String(producto.id) === String(l.productoId)) || prodCat;
            const piezasLote = this.obtenerPiezasDisponiblesLote(l, productoLote);
            const proveedorLote = this.obtenerProveedores().find(proveedor => proveedor.id === l.proveedorId);
            opt.textContent = `${proveedorLote ? `${proveedorLote.abreviacion} · ` : ''}${l.loteProveedor} / ${l.loteProduccion} — ${l.cantidadPaletas} ${this.obtenerUnidadProducto(productoLote)}${l.cantidadPaletas === 1 ? '' : 's'} (${piezasLote.toLocaleString()} piezas)${etiquetaRechazado}`;
            loteSelect.appendChild(opt);
        });

        loteSelect.onchange = () => {
            const val = loteSelect.value;
            if (!val) { if (detalle) detalle.textContent=''; return; }
            const reg = item.lotes[val];
            if (reg && detalle) {
                const productoLote = productos.find(producto => String(producto.id) === String(reg.productoId)) || prodCat;
                const piezasTot = this.obtenerPiezasDisponiblesLote(reg, productoLote);
                this.actualizarModoDespachoCaja();
                detalle.textContent = `Lote: ${reg.loteProveedor} / ${reg.loteProduccion} · ${reg.proveedor || ''} — Disponibles: ${reg.cantidadPaletas} ${this.obtenerUnidadProducto(productoLote)}${reg.cantidadPaletas === 1 ? '' : 's'} (${piezasTot.toLocaleString()} piezas)`;
            }
        };
        this.actualizarModoDespachoCaja();
    }

    // Navegación
    setupNavegacion() {
        const navBtns = document.querySelectorAll('.nav-btn');
        navBtns.forEach(btn => {
            btn.addEventListener('click', (e) => {
                const section = e.target.getAttribute('data-section');
                this.mostrarSeccion(section);
            });
        });
    }

    mostrarSeccion(nombreSeccion) {
        // Ocultar todas las secciones
        document.querySelectorAll('.section').forEach(sec => {
            sec.classList.remove('active');
        });

        // Remover active de todos los botones
        document.querySelectorAll('.nav-btn').forEach(btn => {
            btn.classList.remove('active');
        });

        // Si se muestra la sección de inventario, actualizar la gráfica
        if (nombreSeccion === 'inventario') {
            setTimeout(() => {
                this.actualizarGraficaMovimientosSemanales();
            }, 100);
        }

        // Mostrar sección seleccionada
        const seccion = document.getElementById(`seccion-${nombreSeccion}`);
        if (seccion) {
            seccion.classList.add('active');
        }

        // Activar botón correspondiente
        const btn = document.querySelector(`[data-section="${nombreSeccion}"]`);
        if (btn) {
            btn.classList.add('active');
        }

        // Actualizar vista previa si estamos en inicio
        if (nombreSeccion === 'inicio') {
            this.actualizarVistaPrevia();
        }

        // Actualizar historiales cuando se muestra la sección correspondiente
        if (nombreSeccion === 'recepciones') {
            this.actualizarHistorialRecepciones();
        }

        if (nombreSeccion === 'despachos') {
            this.actualizarHistorialDespachos();
        }

        if (nombreSeccion === 'inventario') {
            this.actualizarSelectInventario();
            this.actualizarInventario();
            this.actualizarHistorial();
        }
    }

    // Vista Previa del Almacén
    actualizarVistaPrevia() {
        this.actualizarEstadisticas();
        this.actualizarPreviewInventario();
        this.actualizarMovimientosRecientes();
    }

    actualizarEstadisticas() {
        const productos = this.obtenerProductos();
        const inventario = this.obtenerInventario();
        const productosCatalogo = productos.filter(producto => !producto.componenteProveedor).length;
        
        let totalPaletas = 0; // Solo paletas de productos (sin contar marcos)
        let totalPiezas = 0;

        Object.values(inventario).forEach(item => {
            if (!item || this.esProductoMarco(item.nombre)) return;
            const productoCatalogo = productos.find(p => p.nombre === item.nombre);
            if (!productoCatalogo || productoCatalogo.componenteProveedor) return;
            if (productoCatalogo.tienePaleta !== false) totalPaletas += item.cantidad;
            totalPiezas += this.obtenerPiezasInventario(item, productoCatalogo);
        });

        this.actualizarResumenMarcos(totalPaletas);
        document.getElementById('statTotalProductos').textContent = productosCatalogo;
        document.getElementById('statTotalPaletas').textContent = totalPaletas.toLocaleString();
        document.getElementById('statTotalPiezas').textContent = totalPiezas.toLocaleString();
    }

    actualizarPreviewInventario() {
        const inventario = this.obtenerInventario();
        const productos = this.obtenerProductos();
        const tbody = document.getElementById('previewInventarioBody');
        const sinPreview = document.getElementById('sinPreviewInventario');
        
        tbody.innerHTML = '';
        
        const items = Object.values(inventario).filter(item => item.cantidad > 0);
        
        if (items.length === 0) {
            sinPreview.classList.add('show');
            return;
        }

        sinPreview.classList.remove('show');

        items
            .sort((a, b) => b.cantidad - a.cantidad) // Ordenar por cantidad descendente
            .slice(0, 10) // Mostrar solo los primeros 10
            .forEach(item => {
                const tr = document.createElement('tr');
                const productoCatalogo = productos.find(p => p.nombre === item.nombre);
                const piezasPorPaleta = productoCatalogo ? productoCatalogo.piezasPorPaleta : 0;
                const unidad = this.obtenerUnidadProducto(productoCatalogo);
                const totalPiezas = this.obtenerPiezasInventario(item, productoCatalogo);
                
                tr.innerHTML = `
                    <td><strong>${item.nombre}</strong></td>
                    <td>${item.cantidad} ${unidad}${item.cantidad === 1 ? '' : 's'}</td>
                    <td>${totalPiezas.toLocaleString()}</td>
                `;
                tbody.appendChild(tr);
            });
    }

    actualizarMovimientosRecientes() {
        const historial = this.obtenerHistorial();
        const container = document.getElementById('recentMovements');
        const sinMovimientos = document.getElementById('sinMovimientosRecientes');
        
        container.innerHTML = '';

        if (historial.length === 0) {
            sinMovimientos.classList.add('show');
            return;
        }

        sinMovimientos.classList.remove('show');

        // Obtener los últimos 5 movimientos
        const movimientosRecientes = historial
            .sort((a, b) => new Date(b.fecha) - new Date(a.fecha))
            .slice(0, 5);

        movimientosRecientes.forEach(movimiento => {
            const div = document.createElement('div');
            const fecha = new Date(movimiento.fecha).toLocaleString('es-ES', {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit'
            });
            const tipo = movimiento.tipo === 'recepcion' ? 'Recepción' : movimiento.tipo === 'ajuste' ? 'Ajuste físico' : movimiento.tipo === 'transferencia' ? 'Transferencia' : 'Despacho';
            const cantidadMovimiento = movimiento.cantidadUnidades ?? movimiento.cantidadPaletas ?? movimiento.cantidad ?? 0;
            const totalPiezas = movimiento.totalPiezas || (movimiento.cantidadPaletas * (movimiento.piezasPorPaleta || 0));
            
            div.className = `movement-item ${movimiento.tipo}`;
            div.innerHTML = `
                <div class="movement-info">
                    <div class="movement-product">${movimiento.producto}</div>
                    <div class="movement-details">
                        ${cantidadMovimiento} ${movimiento.unidad || 'paleta'}${Math.abs(Number(cantidadMovimiento)) === 1 ? '' : 's'} • ${totalPiezas.toLocaleString()} piezas
                        <br>
                        <small>${fecha}</small>
                    </div>
                </div>
                <span class="movement-badge ${movimiento.tipo}">${tipo}</span>
            `;
            container.appendChild(div);
        });
    }

    // Nuevas funciones de operaciones, trazabilidad y usuarios
    inicializarMapasYAlertas() {
        this.validarCruceDeLotes();
        this.actualizarVistaTrazabilidad();
        this.actualizarMapaAlmacen();
    }

    validarCruceDeLotes() {
        const inventario = this.obtenerInventario();
        const productos = this.obtenerProductos();
        const alertas = [];

        Object.entries(inventario).forEach(([productoKey, item]) => {
            if (!item || !item.lotes) return;
            const lotes = Object.values(item.lotes || {}).filter(l => Number(l.cantidadPaletas) > 0);
            const lotesPorProveedor = {};
            lotes.forEach(lote => {
                const producto = productos.find(p => String(p.id) === String(lote.productoId || item.idProducto)) ||
                    productos.find(p => p.nombre.toLowerCase().trim() === productoKey);
                const clave = `${producto?.id || productoKey}|${lote.proveedorId || ''}|${(lote.loteProveedor || '').toUpperCase()}`;
                if (!lotesPorProveedor[clave]) lotesPorProveedor[clave] = [];
                lotesPorProveedor[clave].push(lote);
            });
            Object.entries(lotesPorProveedor).forEach(([clave, lotesProveedor]) => {
                if (lotesProveedor.length > 1) {
                    const [productoId, , proveedor] = clave.split('|');
                    const producto = productos.find(itemProducto => String(itemProducto.id) === productoId);
                    alertas.push({
                        producto: producto?.nombre || item.nombre,
                        detalle: `Cruce detectado para ${proveedor}: ${lotesProveedor.length} lotes activos`,
                        tipo: 'warning'
                    });
                }
            });
        });

        this.alertasActivas = alertas;
        const mensaje = alertas.length > 0 ? `${alertas.length} alerta(s) de cruce detectada(s)` : '';
        if (mensaje) this.mostrarAlerta(mensaje, 'warning');
    }

    actualizarVistaTrazabilidad() {
        const productoSelect = document.getElementById('selectTrazabilidadProducto');
        const loteSelect = document.getElementById('selectTrazabilidadLote');
        const detalle = document.getElementById('trazabilidadDetalle');

        if (!productoSelect || !loteSelect || !detalle) return;

        const productos = this.obtenerProductos();
        const inventario = this.obtenerInventario();
        const productoAnterior = productoSelect.value;
        productoSelect.innerHTML = '<option value="">Seleccione un producto...</option>';
        productos.filter(producto => !producto.componenteProveedor).forEach(producto => {
            const item = inventario[producto.nombre.toLowerCase().trim()];
            const tieneStock = item && this.obtenerExistenciaActualProducto(producto, productos) > 0;
            if (tieneStock) {
                const option = document.createElement('option');
                option.value = String(producto.id);
                const proveedor = this.obtenerProveedores().find(itemProveedor =>
                    String(itemProveedor.id) === String(producto.proveedorId)
                );
                option.textContent = `${producto.codigo || 'Sin código'} · ${producto.nombre}${proveedor ? ` · ${proveedor.nombre}` : ''}`;
                productoSelect.appendChild(option);
            }
        });

        productoSelect.value = Array.from(productoSelect.options).some(option => option.value === productoAnterior)
            ? productoAnterior
            : productoSelect.options[1]?.value || '';

        const productoId = productoSelect.value;
        const productoSeleccionado = productos.find(producto => String(producto.id) === productoId);
        const productoNombre = productoSeleccionado?.nombre || '';
        const inventarioEntry = productoNombre ? inventario[productoNombre.toLowerCase().trim()] : null;
        const lotes = Object.entries(inventarioEntry?.lotes || {}).filter(([, lote]) =>
            this.lotePerteneceAProducto(lote, inventarioEntry, productoSeleccionado, productos)
        );
        const loteAnterior = loteSelect.value;
        loteSelect.innerHTML = '<option value="">Seleccione un lote...</option>';
        lotes.forEach(([clave, lote]) => {
            const option = document.createElement('option');
            option.value = clave;
            const proveedor = this.obtenerProveedores().find(itemProveedor =>
                String(itemProveedor.id) === String(lote.proveedorId || productoSeleccionado?.proveedorId || '')
            );
            option.textContent = `${proveedor ? `${proveedor.abreviacion} · ` : ''}${lote.loteProveedor || '-'} / ${lote.loteProduccion || '-'} — ${Number(lote.cantidadPaletas || 0).toLocaleString()} ${this.obtenerUnidadProducto(productoSeleccionado)}`;
            loteSelect.appendChild(option);
        });
        loteSelect.value = Array.from(loteSelect.options).some(option => option.value === loteAnterior)
            ? loteAnterior
            : '';
        this.actualizarEtiquetaSelectorVisual('selectTrazabilidadProducto');
        this.actualizarEtiquetaSelectorVisual('selectTrazabilidadLote');

        if (!productoSeleccionado) {
            detalle.innerHTML = '<p class="empty-message show">Seleccione un producto para ver la trazabilidad.</p>';
            return;
        }

        const loteSeleccionado = loteSelect.value;
        const registroLote = lotes.find(([clave]) => clave === loteSeleccionado)?.[1];
        const historial = this.obtenerHistorial();
        const mismoNombre = productos.filter(producto => producto.nombre === productoNombre);
        const movimientos = historial.filter(mov => {
            const coincideProducto = mov.productoId != null
                ? String(mov.productoId) === productoId
                : mov.producto === productoNombre &&
                    (mov.proveedorId
                        ? String(mov.proveedorId) === String(productoSeleccionado.proveedorId || '')
                        : mismoNombre.length === 1);
            const coincideLote = !loteSeleccionado || (
                String(mov.loteProveedor || '').toUpperCase() === String(registroLote?.loteProveedor || '').toUpperCase() &&
                String(mov.loteProduccion || '').toUpperCase() === String(registroLote?.loteProduccion || '').toUpperCase() &&
                (!mov.proveedorId || String(mov.proveedorId) === String(registroLote?.proveedorId || productoSeleccionado.proveedorId || ''))
            );
            return coincideProducto && coincideLote;
        }).sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
        const unidadesSaldo = registroLote
            ? Number(registroLote.cantidadPaletas || 0)
            : lotes.length
                ? lotes.reduce((total, [, lote]) => total + Number(lote.cantidadPaletas || 0), 0)
                : String(inventarioEntry?.idProducto || '') === productoId ? Number(inventarioEntry?.cantidad || 0) : 0;
        const piezasSaldo = registroLote
            ? this.obtenerPiezasDisponiblesLote(registroLote, productoSeleccionado)
            : lotes.length
                ? lotes.reduce((total, [, lote]) => total + this.obtenerPiezasDisponiblesLote(lote, productoSeleccionado), 0)
                : String(inventarioEntry?.idProducto || '') === productoId ? this.obtenerPiezasInventario(inventarioEntry, productoSeleccionado) : 0;
        const loteDocumentoCoincide = (loteDocumento, mov) => {
            const coincideProducto = loteDocumento.productoId != null
                ? String(loteDocumento.productoId) === productoId
                : loteDocumento.producto === productoNombre && mismoNombre.length === 1;
            const loteProveedorMovimiento = mov.loteProveedor || (loteSeleccionado ? registroLote?.loteProveedor : '');
            const loteProduccionMovimiento = mov.loteProduccion || (loteSeleccionado ? registroLote?.loteProduccion : '');
            const coincideLote = (!loteProveedorMovimiento && !loteProduccionMovimiento) ||
                (String(loteDocumento.loteProveedor || '').toUpperCase() === String(loteProveedorMovimiento || '').toUpperCase() &&
                    String(loteDocumento.loteProduccion || '').toUpperCase() === String(loteProduccionMovimiento || '').toUpperCase());
            const proveedorMovimiento = mov.proveedorId || registroLote?.proveedorId || productoSeleccionado.proveedorId || '';
            const coincideProveedor = !proveedorMovimiento || !loteDocumento.proveedorId ||
                String(loteDocumento.proveedorId) === String(proveedorMovimiento);
            return coincideProducto && coincideLote && coincideProveedor;
        };
        const buscarDocumentoMovimiento = mov => {
            const documentos = mov.tipo === 'recepcion' ? this.obtenerRecepciones()
                : mov.tipo === 'despacho' ? this.obtenerDespachos() : [];
            return documentos
                .filter(documento => (documento.lotes || []).some(loteDocumento =>
                    loteDocumentoCoincide(loteDocumento, mov)
                ))
                .sort((a, b) => Math.abs(new Date(a.fecha).getTime() - new Date(mov.fecha).getTime()) -
                    Math.abs(new Date(b.fecha).getTime() - new Date(mov.fecha).getTime()))[0] || null;
        };

        const flujo = movimientos.map(mov => {
            const esEntrada = mov.tipo === 'recepcion';
            const esSalida = mov.tipo === 'despacho';
            const clase = esEntrada ? 'trace-entry' : esSalida ? 'trace-exit' : 'trace-adjustment';
            const etiqueta = esEntrada ? 'Entrada' : esSalida ? 'Salida' : mov.tipo || 'Movimiento';
            const fecha = new Date(mov.fecha);
            const fechaTexto = Number.isNaN(fecha.getTime()) ? '-' : fecha.toLocaleString('es-ES');
            const documento = buscarDocumentoMovimiento(mov);
            const referencia = esEntrada
                ? [documento?.numeroFactura ? `Factura ${documento.numeroFactura}` : '', documento?.numeroSAP ? `SAP ${documento.numeroSAP}` : '', documento?.numeroEmbarque ? `Embarque ${documento.numeroEmbarque}` : '']
                : esSalida
                    ? [documento?.numeroPedido ? `Pedido ${documento.numeroPedido}` : '', documento?.numeroEntrega ? `Entrega ${documento.numeroEntrega}` : '', documento?.numeroDespacho ? `Guía ${documento.numeroDespacho}` : '']
                    : [mov.numeroFactura ? `Factura ${mov.numeroFactura}` : '', mov.numeroPedido ? `Pedido ${mov.numeroPedido}` : '', mov.numeroEntrega ? `Entrega ${mov.numeroEntrega}` : ''];
            return `<article class="trace-flow-item ${clase}">
                <span class="trace-flow-marker" aria-hidden="true"></span>
                <div class="trace-flow-card">
                    <div class="trace-flow-heading"><strong>${this.escaparHtml(etiqueta)}</strong><time>${this.escaparHtml(fechaTexto)}</time></div>
                    <div class="trace-flow-quantity">${Number(mov.cantidadUnidades ?? mov.cantidadPaletas ?? 0).toLocaleString()} ${this.escaparHtml(mov.unidad || this.obtenerUnidadProducto(productoSeleccionado))} · ${Number(mov.totalPiezas || 0).toLocaleString()} piezas</div>
                    <div class="trace-flow-reference">${this.escaparHtml(referencia.filter(Boolean).join(' · ') || 'Sin documento asociado')}</div>
                    ${documento ? `<button type="button" class="btn-action btn-action-edit" data-trace-document="${esEntrada ? 'recepcion' : 'despacho'}" data-document-id="${this.escaparHtml(documento.id)}">Abrir documento</button>` : ''}
                    <div class="trace-flow-meta">${this.escaparHtml(mov.observaciones || 'Sin observaciones')} · ${this.escaparHtml(mov.usuario || 'Sistema')}</div>
                </div>
            </article>`;
        }).join('');
        detalle.innerHTML = `
            <div class="trace-flow-summary">
                <div><span>Producto</span><strong>${this.escaparHtml(productoSeleccionado.codigo || 'Sin código')} · ${this.escaparHtml(productoNombre)}</strong></div>
                <div><span>Proveedor</span><strong>${this.escaparHtml(this.obtenerProveedores().find(itemProveedor => String(itemProveedor.id) === String(registroLote?.proveedorId || productoSeleccionado.proveedorId || ''))?.nombre || 'Sin proveedor')}</strong></div>
                <div><span>Lote seleccionado</span><strong>${this.escaparHtml(registroLote ? `${registroLote.loteProveedor || '-'} / ${registroLote.loteProduccion || '-'}` : 'Todos los lotes')}</strong></div>
                <div><span>Saldo actual</span><strong>${unidadesSaldo.toLocaleString()} ${this.escaparHtml(this.obtenerUnidadProducto(productoSeleccionado))} · ${piezasSaldo.toLocaleString()} piezas</strong></div>
            </div>
            <div class="trace-flow" aria-label="Flujo cronológico de movimientos">
                ${flujo || '<p class="empty-message show">Sin movimientos registrados para este producto y lote.</p>'}
            </div>`;
        detalle.querySelectorAll('[data-trace-document]').forEach(boton => boton.addEventListener('click', () => {
            const documentoId = boton.dataset.documentId;
            if (boton.dataset.traceDocument === 'recepcion') {
                const documento = this.obtenerRecepciones().find(item => String(item.id) === documentoId);
                if (documento) this.generarDocumentoRecepcion(documento.id);
            } else {
                const documento = this.obtenerDespachos().find(item => String(item.id) === documentoId);
                if (documento) this.generarDocumentoDespacho(documento.id);
            }
        }));
    }

    escaparHtml(valor) {
        return String(valor ?? '').replace(/[&<>"']/g, caracter => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[caracter]);
    }

    obtenerMapaAlmacen() {
        try {
            const mapa = JSON.parse(localStorage.getItem(this.mapaAlmacenKey) || '{"ubicaciones":[]}');
            return { ...mapa, ubicaciones: Array.isArray(mapa.ubicaciones) ? mapa.ubicaciones : [] };
        } catch (error) {
            return { ubicaciones: [] };
        }
    }

    guardarMapaAlmacen(mapa) {
        localStorage.setItem(this.mapaAlmacenKey, JSON.stringify(mapa));
        this.notificarCambioRemoto();
    }

    obtenerConteoFisico() {
        try { return JSON.parse(localStorage.getItem(this.conteoFisicoKey) || 'null'); }
        catch (error) { return null; }
    }

    guardarConteoFisico(conteo) {
        localStorage.setItem(this.conteoFisicoKey, JSON.stringify(conteo));
        this.notificarCambioRemoto();
    }

    obtenerHabladores() {
        try { return JSON.parse(localStorage.getItem(this.habladoresKey) || '[]'); }
        catch (error) { return []; }
    }

    guardarHabladores(habladores) {
        localStorage.setItem(this.habladoresKey, JSON.stringify(habladores));
        this.notificarCambioRemoto();
    }

    obtenerLineasInventarioFisico() {
        const inventario = this.obtenerInventario();
        const productos = this.obtenerProductos();
        const ubicaciones = this.obtenerMapaAlmacen().ubicaciones;
        const lineas = [];
        Object.entries(inventario).forEach(([productoKey, item]) => {
            if (!item) return;
            const lotes = Object.entries(item.lotes || {}).filter(([, lote]) => Number(lote.cantidadPaletas) > 0);
            if (lotes.length) {
                lotes.forEach(([loteKey, lote]) => {
                    const producto = productos.find(p => String(p.id) === String(lote.productoId || item.idProducto)) ||
                        productos.find(p => p.nombre.toLowerCase().trim() === productoKey);
                    if (!producto) return;
                    const piezas = this.obtenerPiezasDisponiblesLote(lote, producto);
                    lineas.push({
                        productoKey, productoId: producto.id, proveedorId: lote.proveedorId || producto.proveedorId || '', producto: producto.nombre, codigo: producto.codigo || '', loteKey,
                        loteProveedor: lote.loteProveedor || '', loteProduccion: lote.loteProduccion || '',
                        unidad: this.obtenerUnidadProducto(producto), piezasPorUnidad: Number(producto.piezasPorPaleta || 1),
                        unidadesSistema: Number(lote.cantidadPaletas || 0), piezasSistema: piezas,
                        ubicacionId: lote.ubicacionId || '',
                        ubicacionCodigo: ubicaciones.find(ubicacion => ubicacion.id === lote.ubicacionId)?.codigo || '',
                        permiteParcial: true,
                        apilable: producto.apilable !== false
                    });
                });
            } else if (Number(item.cantidad) > 0) {
                const producto = productos.find(p => String(p.id) === String(item.idProducto)) ||
                    productos.find(p => p.nombre.toLowerCase().trim() === productoKey);
                if (!producto) return;
                const piezas = this.obtenerPiezasInventario(item, producto);
                lineas.push({
                    productoKey, productoId: producto.id, proveedorId: producto.proveedorId || '', producto: producto.nombre, codigo: producto.codigo || '', loteKey: '',
                    loteProveedor: '', loteProduccion: '', unidad: this.obtenerUnidadProducto(producto),
                    piezasPorUnidad: Number(producto.piezasPorPaleta || 1), unidadesSistema: Number(item.cantidad),
                    piezasSistema: piezas, ubicacionId: item.ubicacionId || '',
                    ubicacionCodigo: ubicaciones.find(ubicacion => ubicacion.id === item.ubicacionId)?.codigo || '',
                    permiteParcial: true, apilable: producto.apilable !== false
                });
            }
        });
        return lineas;
    }

    obtenerResumenCapacidadAlmacen(lineas = this.obtenerLineasInventarioFisico()) {
        const ubicaciones = this.obtenerMapaAlmacen().ubicaciones;
        const porUbicacion = new Map();
        lineas.filter(linea => linea.ubicacionId).forEach(linea => {
            if (!porUbicacion.has(linea.ubicacionId)) porUbicacion.set(linea.ubicacionId, []);
            porUbicacion.get(linea.ubicacionId).push(linea);
        });
        const capacidad = ubicaciones.reduce((total, ubicacion) => {
            const canonical = String(ubicacion.codigo || '').match(/^A[1-3]-Z[1-3]-C\d{2}-N([12])$/);
            if (canonical && canonical[1] === '2') return total;
            const permiteApilamiento = ubicacion.permiteApilamiento ?? Number(ubicacion.capacidadApilado || 1) > 1;
            return total + (permiteApilamiento ? 2 : 1);
        }, 0);
        const ocupadas = [...porUbicacion.values()].flat().reduce((total, linea) => {
            const unidades = Number(linea.unidadesContadas ?? linea.unidadesSistema ?? 0);
            return total + (linea.unidad === 'paleta' ? unidades : (unidades > 0 ? 1 : 0));
        }, 0);
        return {
            capacidad,
            ocupadas,
            libres: Math.max(0, capacidad - ocupadas),
            porcentaje: capacidad ? Math.min(100, Math.round(ocupadas / capacidad * 100)) : 0,
            porcentajeLibre: capacidad ? Math.max(0, 100 - Math.min(100, Math.round(ocupadas / capacidad * 100))) : 0
        };
    }

    iniciarConteoFisico() {
        const existente = this.obtenerConteoFisico();
        if (existente?.estado === 'borrador' && !confirm('Ya existe un conteo sin aplicar. ¿Desea descartarlo y comenzar uno nuevo?')) return;
        const lineas = this.obtenerLineasInventarioFisico();
        if (!lineas.length) {
            this.mostrarAlerta('No hay existencias en inventario para contar', 'warning');
            return;
        }
        this.guardarConteoFisico({
            id: `conteo-${Date.now()}`,
            iniciado: new Date().toISOString(),
            usuario: this.obtenerUsuarioActual()?.nombre || 'Sistema',
            estado: 'borrador',
            lineas: lineas.map(linea => ({ ...linea, unidadesContadas: linea.unidadesSistema, piezasContadas: linea.piezasSistema }))
        });
        this.renderizarConteoFisico();
        this.mostrarAlerta(`Conteo iniciado con ${lineas.length} línea(s) de inventario`, 'success');
    }

    renderizarConteoFisico() {
        const contenedor = document.getElementById('contenedorConteoFisico');
        const estado = document.getElementById('estadoConteoFisico');
        const botonGuardar = document.getElementById('btnGuardarConteoFisico');
        const botonAplicar = document.getElementById('btnAplicarConteoFisico');
        if (!contenedor) return;
        const conteo = this.obtenerConteoFisico();
        if (!conteo) {
            contenedor.innerHTML = '<p class="empty-message show">Aún no hay un conteo. Inicie uno para tomar una fotografía del inventario actual.</p>';
            if (estado) estado.textContent = '';
            if (botonGuardar) botonGuardar.disabled = true;
            if (botonAplicar) botonAplicar.disabled = true;
            return;
        }
        if (!Array.isArray(conteo.lineas)) {
            contenedor.innerHTML = '<p class="alert alert-error">Hay un conteo guardado en otro formato. Se conserva sin cambios; no se puede editar ni aplicar desde este módulo.</p>';
            if (estado) estado.textContent = 'Conteo existente en formato incompatible. Para proteger sus datos, no se sobrescribió.';
            if (botonGuardar) botonGuardar.disabled = true;
            if (botonAplicar) botonAplicar.disabled = true;
            return;
        }
        const esBorrador = conteo.estado === 'borrador';
        const ubicaciones = this.obtenerMapaAlmacen().ubicaciones;
        const capacidad = this.obtenerResumenCapacidadAlmacen(conteo.lineas);
        const capacidadTexto = capacidad.capacidad
            ? `Almacén ${capacidad.porcentaje}% lleno y ${capacidad.porcentajeLibre}% libre (${capacidad.ocupadas} ocupadas, ${capacidad.libres} libres de ${capacidad.capacidad})`
            : 'Almacén sin capacidad mapeada';
        if (estado) estado.textContent = `${esBorrador ? 'Borrador' : 'Aplicado'} · Iniciado ${new Date(conteo.iniciado).toLocaleString('es-ES')} · ${conteo.lineas.length} línea(s) · ${capacidadTexto}${conteo.aplicado ? ` · Aplicado ${new Date(conteo.aplicado).toLocaleString('es-ES')}` : ''}`;
        if (botonGuardar) botonGuardar.disabled = !esBorrador;
        if (botonAplicar) botonAplicar.disabled = !esBorrador;
        const fechasRecepcion = new Map();
        this.obtenerRecepciones().forEach(recepcion => {
            const fecha = String(recepcion.fecha || '').slice(0, 10);
            (recepcion.lotes || []).forEach(lote => {
                const clave = [
                    lote.productoId || lote.producto || '',
                    lote.proveedorId || '',
                    String(lote.loteProveedor || '').toUpperCase(),
                    String(lote.loteProduccion || '').toUpperCase()
                ].join('|');
                if (fecha && !fechasRecepcion.has(clave)) fechasRecepcion.set(clave, fecha);
            });
        });
        const filas = conteo.lineas.map((linea, indice) => {
            const diferencia = Number(linea.piezasContadas || 0) - Number(linea.piezasSistema || 0);
            const ubicacionActual = linea.ubicacionCodigo || ubicaciones.find(u => u.id === linea.ubicacionId)?.codigo || '';
            const claveFecha = [
                linea.productoId || linea.producto || '',
                linea.proveedorId || '',
                String(linea.loteProveedor || '').toUpperCase(),
                String(linea.loteProduccion || '').toUpperCase()
            ].join('|');
            const fechaRecepcion = fechasRecepcion.get(claveFecha) || '';
            const datosBusqueda = [linea.codigo, linea.producto, linea.loteProveedor, linea.loteProduccion].filter(Boolean).join(' ');
            return `<tr data-conteo-index="${indice}" data-count-search="${this.escaparHtml(datosBusqueda.toLocaleLowerCase('es'))}" data-count-date="${this.escaparHtml(fechaRecepcion)}">
                <td><strong>${this.escaparHtml(linea.producto)}</strong><br><small>${this.escaparHtml(linea.codigo || '')}</small></td>
                <td>${this.escaparHtml(linea.loteProveedor || '-')}</td>
                <td>${this.escaparHtml(linea.loteProduccion || '-')}</td>
                <td>${Number(linea.unidadesSistema).toLocaleString()} ${this.escaparHtml(linea.unidad)}</td>
                <td>${Number(linea.piezasSistema).toLocaleString()}</td>
                <td><input data-count-units type="number" min="0" step="1" value="${Number(linea.unidadesContadas)}" ${esBorrador ? '' : 'disabled'} aria-label="Unidades contadas de ${this.escaparHtml(linea.producto)}"></td>
                <td><input data-count-pieces type="number" min="0" step="1" value="${Number(linea.piezasContadas)}" ${esBorrador ? '' : 'disabled'} aria-label="Piezas contadas de ${this.escaparHtml(linea.producto)}"></td>
                <td class="${diferencia ? 'count-difference' : ''}">${diferencia > 0 ? '+' : ''}${diferencia.toLocaleString()}</td>
                <td><input data-count-location list="ubicacionesConteo" value="${this.escaparHtml(ubicacionActual)}" placeholder="A1-Z1-C01-N1" ${esBorrador ? '' : 'disabled'} aria-label="Ubicación física de ${this.escaparHtml(linea.producto)}"></td>
            </tr>`;
        }).join('');
        const opcionesUbicacion = ubicaciones.filter(u => u.estado !== 'Inhabilitado')
            .map(u => `<option value="${this.escaparHtml(u.codigo)}"></option>`).join('');
        contenedor.innerHTML = `<datalist id="ubicacionesConteo">${opcionesUbicacion}</datalist><div class="table-container"><table class="physical-count-table"><thead><tr><th>Producto / código</th><th>Lote proveedor</th><th>Lote producción</th><th>Sistema</th><th>Piezas sistema</th><th>Unidades contadas</th><th>Piezas contadas</th><th>Diferencia piezas</th><th>Ubicación física</th></tr></thead><tbody>${filas}</tbody></table></div>`;
        contenedor.querySelectorAll('[data-count-units]').forEach(input => input.addEventListener('change', () => {
            const fila = input.closest('[data-conteo-index]');
            const linea = conteo.lineas[Number(fila.dataset.conteoIndex)];
            const piezasInput = fila.querySelector('[data-count-pieces]');
            const unidades = Number(input.value);
            if (Number.isInteger(unidades) && unidades >= 0 && !linea.permiteParcial) piezasInput.value = String(unidades * linea.piezasPorUnidad);
            this.guardarValoresConteoEnBorrador();
        }));
        contenedor.querySelectorAll('input[data-count-pieces], input[data-count-location]').forEach(input => input.addEventListener('change', () => this.guardarValoresConteoEnBorrador()));
        contenedor.querySelectorAll('input[data-count-pieces]').forEach(input => input.addEventListener('input', () => this.actualizarDiferenciasConteo()));
        this.actualizarDiferenciasConteo();
        this.filtrarLineasConteoFisico();
    }

    filtrarLineasConteoFisico() {
        const texto = String(document.getElementById('filtroConteoFisico')?.value || '')
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
        const fecha = document.getElementById('fechaConteoFisico')?.value || '';
        const filas = document.querySelectorAll('#contenedorConteoFisico [data-conteo-index]');
        let visibles = 0;
        filas.forEach(fila => {
            const busqueda = String(fila.dataset.countSearch || '')
                .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
            const coincideTexto = !texto || busqueda.includes(texto);
            const coincideFecha = !fecha || fila.dataset.countDate === fecha;
            fila.hidden = !(coincideTexto && coincideFecha);
            if (!fila.hidden) visibles++;
        });
        const contenedor = document.getElementById('contenedorConteoFisico');
        let mensaje = document.getElementById('sinResultadosConteo');
        if (contenedor && !mensaje) {
            mensaje = document.createElement('p');
            mensaje.id = 'sinResultadosConteo';
            mensaje.className = 'empty-message';
            mensaje.textContent = 'No hay lotes que coincidan con los filtros.';
            contenedor.appendChild(mensaje);
        }
        if (mensaje) mensaje.classList.toggle('show', filas.length > 0 && visibles === 0);
    }

    capturarValoresConteo() {
        const conteo = this.obtenerConteoFisico();
        const contenedor = document.getElementById('contenedorConteoFisico');
        if (!conteo || !contenedor) return null;
        for (const fila of contenedor.querySelectorAll('[data-conteo-index]')) {
            const indice = Number(fila.dataset.conteoIndex);
            const unidadesTexto = fila.querySelector('[data-count-units]').value.trim();
            const piezasTexto = fila.querySelector('[data-count-pieces]').value.trim();
            const unidades = Number(unidadesTexto);
            const piezas = Number(piezasTexto);
            const linea = conteo.lineas[indice];
            if (!unidadesTexto || !piezasTexto || !Number.isInteger(unidades) || unidades < 0 || !Number.isInteger(piezas) || piezas < 0) {
                this.mostrarAlerta(`Unidades y piezas deben ser enteros iguales o mayores que cero: ${linea.producto}`, 'error');
                return null;
            }
            if (piezas > unidades * linea.piezasPorUnidad || (!linea.permiteParcial && piezas !== unidades * linea.piezasPorUnidad) ||
                (linea.permiteParcial && unidades !== (piezas === 0 ? 0 : Math.ceil(piezas / linea.piezasPorUnidad)))) {
                this.mostrarAlerta(`La cantidad de piezas no coincide con las unidades contadas: ${linea.producto}`, 'error');
                return null;
            }
            const ubicacionCodigo = fila.querySelector('[data-count-location]').value.trim().toUpperCase();
            const ubicaciones = this.obtenerMapaAlmacen().ubicaciones;
            const ubicacion = ubicaciones.find(posicion => posicion.id === ubicacionCodigo || posicion.codigo.toUpperCase() === ubicacionCodigo);
            if (ubicacionCodigo && !ubicacion && !/^A[1-3]-Z[1-3]-C(?:0[1-9]|[1-9][0-9])-N[12]$/.test(ubicacionCodigo)) {
                this.mostrarAlerta(`Use una ubicación válida (A1-Z1-C01-N1) para ${linea.producto}`, 'error');
                return null;
            }
            linea.ubicacionCodigo = ubicacion?.codigo || ubicacionCodigo;
            linea.ubicacionId = ubicacion?.id || '';
            linea.unidadesContadas = unidades;
            linea.piezasContadas = piezas;
        }
        return conteo;
    }

    guardarValoresConteoEnBorrador() {
        const conteo = this.capturarValoresConteo();
        if (!conteo) return false;
        this.guardarConteoFisico(conteo);
        this.actualizarDiferenciasConteo();
        return true;
    }

    actualizarDiferenciasConteo() {
        const contenedor = document.getElementById('contenedorConteoFisico');
        if (!contenedor) return;
        contenedor.querySelectorAll('[data-conteo-index]').forEach(fila => {
            const index = Number(fila.dataset.conteoIndex);
            const conteo = this.obtenerConteoFisico();
            const piezasSistema = Number(conteo?.lineas?.[index]?.piezasSistema || 0);
            const piezas = Number(fila.querySelector('[data-count-pieces]')?.value || 0);
            const diferencia = piezas - piezasSistema;
            const celda = fila.querySelector('.count-difference');
            if (celda) {
                celda.textContent = `${diferencia > 0 ? '+' : ''}${diferencia.toLocaleString()}`;
                celda.classList.toggle('has-difference', diferencia !== 0);
            }
        });
    }

    aplicarConteoFisico() {
        const conteo = this.capturarValoresConteo();
        if (!conteo || conteo.estado !== 'borrador') return false;
        const mapa = this.obtenerMapaAlmacen();
        for (const linea of conteo.lineas) {
            if (Number(linea.piezasContadas) <= 0) {
                linea.ubicacionId = '';
                linea.ubicacionCodigo = '';
                continue;
            }
            const ubicacion = linea.ubicacionId
                ? mapa.ubicaciones.find(item => item.id === linea.ubicacionId)
                : linea.ubicacionCodigo
                    ? this.asegurarUbicacionDesdeConteo(mapa, linea.ubicacionCodigo, linea.apilable)
                    : null;
            if (!linea.ubicacionId && !linea.ubicacionCodigo) continue;
            if (!ubicacion) {
                this.mostrarAlerta(`No se pudo crear la ubicación ${linea.ubicacionCodigo} para ${linea.producto}`, 'error');
                return false;
            }
            linea.ubicacionId = ubicacion.id;
            linea.ubicacionCodigo = ubicacion.codigo;
            if (ubicacion.estado === 'Inhabilitado') {
                this.mostrarAlerta(`La ubicación ${ubicacion.codigo} está inhabilitada para apilar`, 'error');
                return false;
            }
        }
        const lineasUbicadas = conteo.lineas.filter(linea => Number(linea.piezasContadas) > 0 && linea.ubicacionId);
        const lineasPorUbicacion = new Map();
        lineasUbicadas.forEach(linea => {
            if (!lineasPorUbicacion.has(linea.ubicacionId)) lineasPorUbicacion.set(linea.ubicacionId, []);
            lineasPorUbicacion.get(linea.ubicacionId).push(linea);
        });
        if ([...lineasPorUbicacion.values()].some(lineas => lineas.length > 1)) {
            this.mostrarAlerta('Cada nivel admite una sola línea de inventario; elija ubicaciones distintas', 'error');
            return false;
        }
        for (const linea of lineasUbicadas) {
            const ubicacion = mapa.ubicaciones.find(item => item.id === linea.ubicacionId);
            const prefijo = ubicacion.codigo.replace(/-N\d+$/i, '');
            const ocupacionLinea = linea.unidad === 'paleta' ? Number(linea.unidadesContadas) : 1;
            const nivelUno = mapa.ubicaciones.find(item => item.codigo === `${prefijo}-N1`);
            const nivelDos = mapa.ubicaciones.find(item => item.codigo === `${prefijo}-N2`);
            const lineaNivelUno = nivelUno && lineasPorUbicacion.get(nivelUno.id)?.[0];
            const lineaNivelDos = nivelDos && lineasPorUbicacion.get(nivelDos.id)?.[0];
            if (String(ubicacion.nivel) === '2') {
                const ocupacionNivelUno = lineaNivelUno
                    ? (lineaNivelUno.unidad === 'paleta' ? Number(lineaNivelUno.unidadesContadas) : 1)
                    : 0;
                if (!ubicacion.permiteApilamiento || !linea.apilable || ocupacionLinea !== 1 || ocupacionNivelUno !== 1 ||
                    !lineaNivelUno.apilable) {
                    this.mostrarAlerta(`El Nivel 2 de ${prefijo} requiere una sola paleta apilable en Nivel 1`, 'error');
                    return false;
                }
            } else {
                const ocupacionNivelDos = lineaNivelDos
                    ? (lineaNivelDos.unidad === 'paleta' ? Number(lineaNivelDos.unidadesContadas) : 1)
                    : 0;
                const permiteApilamiento = ubicacion.permiteApilamiento ?? Number(ubicacion.capacidadApilado || 1) > 1;
                const capacidad = permiteApilamiento && linea.apilable ? 2 : 1;
                if (ocupacionLinea > capacidad || ocupacionLinea + ocupacionNivelDos > capacidad ||
                    (lineaNivelDos && !lineaNivelDos.apilable)) {
                    this.mostrarAlerta(`El casillero ${prefijo} excede su capacidad de apilamiento`, 'error');
                    return false;
                }
            }
        }
        const diferencias = conteo.lineas.filter(linea => Number(linea.piezasContadas) !== Number(linea.piezasSistema));
        if (!confirm(`Se aplicará el conteo de ${conteo.lineas.length} línea(s) y se registrarán ${diferencias.length} ajuste(s). Esta acción actualiza las existencias. ¿Continuar?`)) return false;

        const inventario = this.obtenerInventario();
        const productos = this.obtenerProductos();
        const ajustes = [];
        for (const linea of conteo.lineas) {
            const item = inventario[linea.productoKey];
            const producto = productos.find(p => String(p.id) === String(linea.productoId)) ||
                productos.find(p => p.nombre.toLowerCase().trim() === linea.productoKey && (!linea.proveedorId || p.proveedorId === linea.proveedorId));
            if (!item || !producto) {
                this.mostrarAlerta(`No se encontró ${linea.producto} al aplicar el conteo. No se aplicaron cambios.`, 'error');
                return false;
            }
            const registro = linea.loteKey ? item.lotes?.[linea.loteKey] : item;
            if (!registro) {
                this.mostrarAlerta(`No se encontró el lote ${linea.loteProveedor}/${linea.loteProduccion} de ${linea.producto}. No se aplicaron cambios.`, 'error');
                return false;
            }
            const piezasAntes = linea.loteKey ? this.obtenerPiezasDisponiblesLote(registro, producto) : this.obtenerPiezasInventario(item, producto);
            const unidadesAntes = Number(linea.loteKey ? registro.cantidadPaletas : item.cantidad || 0);
            registro.totalPiezas = Number(linea.piezasContadas);
            if (linea.loteKey) registro.cantidadPaletas = Number(linea.unidadesContadas);
            else item.cantidad = Number(linea.unidadesContadas);
            if (linea.ubicacionId) registro.ubicacionId = linea.ubicacionId;
            else delete registro.ubicacionId;
            const diferenciaPiezas = Number(linea.piezasContadas) - piezasAntes;
            const diferenciaUnidades = Number(linea.unidadesContadas) - unidadesAntes;
            if (diferenciaPiezas || diferenciaUnidades) ajustes.push({ linea, diferenciaPiezas, diferenciaUnidades, piezasAntes });
            item.ultimaActualizacion = new Date().toISOString();
        }

        Object.values(inventario).forEach(item => {
            if (item.lotes && Object.keys(item.lotes).length) {
                item.cantidad = Object.values(item.lotes).reduce((total, lote) => total + Number(lote.cantidadPaletas || 0), 0);
                item.totalPiezas = Object.values(item.lotes).reduce((total, lote) => total + Number(lote.totalPiezas || 0), 0);
            }
        });
        mapa.ubicaciones.forEach(ubicacion => {
            const contenido = conteo.lineas.filter(linea => linea.ubicacionId === ubicacion.id && Number(linea.piezasContadas) > 0)
                .map(linea => [linea.codigo || '', linea.loteProveedor || '', linea.loteProduccion || '', Number(linea.piezasContadas)])
                .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
            const nuevaFirma = JSON.stringify(contenido);
            const firmaAnterior = ubicacion.etiquetaSnapshot || '[]';
            if (nuevaFirma !== firmaAnterior) ubicacion.requiereReimpresion = true;
            ubicacion.etiquetaSnapshot = nuevaFirma;
            if (ubicacion.estado !== 'Inhabilitado') ubicacion.estado = contenido.length ? 'Ocupado' : 'Disponible';
        });
        mapa.ubicaciones.sort((a, b) => a.codigo.localeCompare(b.codigo, 'es', { numeric: true }));
        this.guardarInventario(inventario);
        this.guardarMapaAlmacen(mapa);
        ajustes.forEach(({ linea, diferenciaPiezas, diferenciaUnidades, piezasAntes }) => {
            const producto = productos.find(p => String(p.id) === String(linea.productoId)) ||
                productos.find(p => p.nombre.toLowerCase().trim() === linea.productoKey && (!linea.proveedorId || p.proveedorId === linea.proveedorId));
            this.registrarMovimiento('ajuste', linea.producto, diferenciaUnidades, Number(producto?.piezasPorPaleta || 0), diferenciaPiezas,
                `Ajuste por conteo físico ${conteo.id}. Sistema: ${piezasAntes}; contado: ${linea.piezasContadas}.`,
                linea.loteProveedor, linea.loteProduccion, {
                    tipoAjuste: 'conteo-fisico',
                    piezasAntes,
                    piezasContadas: Number(linea.piezasContadas),
                    diferenciaPiezas,
                    ubicacionId: linea.ubicacionId || '',
                    proveedorId: linea.proveedorId || '',
                    productoId: linea.productoId
                });
        });
        conteo.estado = 'aplicado';
        conteo.aplicado = new Date().toISOString();
        conteo.ajustes = ajustes.length;
        this.guardarConteoFisico(conteo);
        this.limpiarInventario();
        this.actualizarMapaAlmacen();
        this.actualizarSelectInventario();
        this.actualizarSelectProductos();
        this.actualizarVistaPrevia();
        this.actualizarHistorial();
        this.actualizarVistaTrazabilidad();
        this.mostrarAlerta(`Conteo aplicado: ${ajustes.length} ajuste(s) registrado(s)`, 'success');
        return true;
    }

    asegurarUbicacionDesdeConteo(mapa, codigo, permiteApilamiento) {
        const normalizado = String(codigo || '').trim().toUpperCase();
        const existente = mapa.ubicaciones.find(ubicacion => ubicacion.codigo.toUpperCase() === normalizado);
        if (existente) return existente;
        const coincidencia = normalizado.match(/^A([1-3])-Z([1-3])-(C(?:0[1-9]|[1-9][0-9]))-N([12])$/);
        if (!coincidencia) return null;
        const [, ala, zona, casillero] = coincidencia;
        const prefijo = `A${ala}-Z${zona}-${casillero}`;
        const ubicacionExistente = mapa.ubicaciones.find(ubicacion => ubicacion.codigo.startsWith(`${prefijo}-N`));
        const permiteApilamientoEfectivo = ubicacionExistente
            ? ubicacionExistente.permiteApilamiento !== false
            : permiteApilamiento === true;
        [1, 2].forEach(nivel => {
            const id = `${prefijo}-N${nivel}`;
            if (mapa.ubicaciones.some(ubicacion => ubicacion.id === id || ubicacion.codigo === id)) return;
            mapa.ubicaciones.push({
                id,
                codigo: id,
                ala,
                zona,
                casillero,
                nivel: String(nivel),
                permiteApilamiento: permiteApilamientoEfectivo,
                capacidadApilado: permiteApilamientoEfectivo ? 2 : 1,
                estado: nivel === 2 && !permiteApilamientoEfectivo ? 'Inhabilitado' : 'Disponible',
                requiereReimpresion: false
            });
        });
        return mapa.ubicaciones.find(ubicacion => ubicacion.codigo === normalizado);
    }

    agregarUbicacionFisica(datos) {
        const mapa = this.obtenerMapaAlmacen();
        const ala = Number.parseInt(datos.ala, 10);
        const zona = Number.parseInt(datos.zona, 10);
        const casillero = String(datos.casillero || '').trim().toUpperCase();
        if (![1, 2, 3].includes(ala) || ![1, 2, 3].includes(zona) || !/^C(?:0[1-9]|[1-9][0-9])$/.test(casillero)) {
            this.mostrarAlerta('Use ala y zona de 1 a 3, y un casillero entre C01 y C99', 'error');
            return false;
        }
        const permiteApilamiento = datos.permiteApilamiento === true;
        const prefijo = `A${ala}-Z${zona}-${casillero}`;
        if (mapa.ubicaciones.some(ubicacion => String(ubicacion.codigo || '').startsWith(`${prefijo}-`))) {
            this.mostrarAlerta(`El casillero ${prefijo} ya existe`, 'error');
            return false;
        }
        [1, 2].forEach(nivel => {
            const codigo = `${prefijo}-N${nivel}`;
            mapa.ubicaciones.push({
                id: codigo,
                codigo,
                ala: String(ala),
                zona: String(zona),
                casillero,
                nivel: String(nivel),
                permiteApilamiento,
                capacidadApilado: permiteApilamiento ? 2 : 1,
                estado: nivel === 2 && !permiteApilamiento ? 'Inhabilitado' : 'Disponible',
                requiereReimpresion: false
            });
        });
        mapa.ubicaciones.sort((a, b) => a.codigo.localeCompare(b.codigo, 'es', { numeric: true }));
        this.guardarMapaAlmacen(mapa);
        this.actualizarMapaAlmacen();
        this.mostrarAlerta(`Casillero ${prefijo} agregado con sus niveles`, 'success');
        return true;
    }

    cargarSelectoresUbicacion() {
        const productoSelect = document.getElementById('productoUbicacion');
        const loteSelect = document.getElementById('loteUbicacion');
        const ubicacionSelect = document.getElementById('ubicacionDestino');
        if (!productoSelect || !loteSelect || !ubicacionSelect) return;
        const lineas = this.obtenerLineasInventarioFisico();
        const productoAnterior = productoSelect.value;
        productoSelect.innerHTML = '<option value="">Seleccione producto...</option>';
        [...new Map(lineas.map(linea => [linea.productoKey, linea])).values()].forEach(linea => {
            productoSelect.add(new Option(`${linea.codigo ? `${linea.codigo} · ` : ''}${linea.producto}`, linea.productoKey));
        });
        if (lineas.some(linea => linea.productoKey === productoAnterior)) productoSelect.value = productoAnterior;
        const mapa = this.obtenerMapaAlmacen();
        const ubicacionAnterior = ubicacionSelect.value;
        ubicacionSelect.innerHTML = '<option value="">Seleccione ubicación...</option>';
        mapa.ubicaciones.filter(u => u.estado !== 'Inhabilitado').forEach(u => ubicacionSelect.add(new Option(u.codigo, u.id)));
        if (mapa.ubicaciones.some(u => u.id === ubicacionAnterior)) ubicacionSelect.value = ubicacionAnterior;
        this.cargarLotesSelectUbicacion();
    }

    cargarLotesSelectUbicacion() {
        const productoSelect = document.getElementById('productoUbicacion');
        const loteSelect = document.getElementById('loteUbicacion');
        if (!productoSelect || !loteSelect) return;
        const lineas = this.obtenerLineasInventarioFisico().filter(linea => linea.productoKey === productoSelect.value);
        loteSelect.innerHTML = '<option value="">Seleccione lote/existencia...</option>';
        lineas.forEach(linea => {
            const ref = linea.loteKey || '|';
            const labelLote = linea.loteKey ? `${linea.loteProveedor || '-'} / ${linea.loteProduccion || '-'}` : 'Existencia sin lote';
            loteSelect.add(new Option(`${labelLote} · ${linea.unidadesSistema} ${linea.unidad} · ${linea.piezasSistema.toLocaleString()} piezas`, `${linea.productoKey}::${ref}`));
        });
        this.actualizarEtiquetaSelectorVisual('productoUbicacion');
        this.actualizarEtiquetaSelectorVisual('loteUbicacion');
        document.getElementById('ubicacionDestino').value = '';
        const seleccion = lineas[0];
        if (seleccion) {
            const ubi = seleccion.loteKey
                ? this.obtenerInventario()[seleccion.productoKey]?.lotes?.[seleccion.loteKey]?.ubicacionId
                : this.obtenerInventario()[seleccion.productoKey]?.ubicacionId;
            if (ubi) document.getElementById('ubicacionDestino').value = ubi;
        }
    }

    asignarUbicacionFisica() {
        const referencia = document.getElementById('loteUbicacion')?.value || '';
        const ubicacionId = document.getElementById('ubicacionDestino')?.value || '';
        if (!referencia || !ubicacionId) {
            this.mostrarAlerta('Seleccione producto, lote y ubicación física', 'error');
            return false;
        }
        const [productoKey, loteKey] = referencia.split('::');
        const inventario = this.obtenerInventario();
        const item = inventario[productoKey];
        const registro = loteKey === '|' ? item : item?.lotes?.[loteKey];
        if (!registro) {
            this.mostrarAlerta('El lote ya no existe en el inventario. Actualice la selección.', 'error');
            return false;
        }
        const lineaActual = this.obtenerLineasInventarioFisico().find(linea =>
            linea.productoKey === productoKey && linea.loteKey === (loteKey === '|' ? '' : loteKey)
        );
        const ubicacion = this.obtenerMapaAlmacen().ubicaciones.find(posicion => posicion.id === ubicacionId);
        if (!ubicacion || !lineaActual) {
            this.mostrarAlerta('La ubicación o el lote seleccionado ya no existe. Actualice la selección.', 'error');
            return false;
        }
        const todasLasLineas = this.obtenerLineasInventarioFisico();
        const esMismaLinea = linea => linea.productoKey === productoKey && linea.loteKey === lineaActual.loteKey;
        const ocupacion = (id, excluirActual = true) => todasLasLineas
            .filter(linea => linea.ubicacionId === id && (!excluirActual || !esMismaLinea(linea)))
            .reduce((total, linea) => total + (linea.unidad === 'paleta' ? Number(linea.unidadesSistema) : 1), 0);
        const cantidadAsignada = lineaActual.unidad === 'paleta' ? Number(lineaActual.unidadesSistema) : 1;
        const esNivelDos = String(ubicacion.nivel) === '2';
        const prefijoCasillero = ubicacion.codigo.replace(/-N\d+$/i, '');
        const nivelUno = this.obtenerMapaAlmacen().ubicaciones.find(posicion => posicion.codigo === `${prefijoCasillero}-N1`);
        if (esNivelDos) {
            const ocupacionNivelUno = nivelUno ? ocupacion(nivelUno.id) : 0;
            if (ubicacion.permiteApilamiento === false || !lineaActual.apilable || cantidadAsignada !== 1 ||
                ocupacionNivelUno !== 1 || ocupacion(ubicacionId) > 0) {
                this.mostrarAlerta('El Nivel 2 requiere apilamiento habilitado, Nivel 1 ocupado por una paleta y el producto apilable', 'error');
                return false;
            }
        } else {
            const ocupacionNivelDos = this.obtenerMapaAlmacen().ubicaciones
                .find(posicion => posicion.codigo === `${prefijoCasillero}-N2`);
            const nivelDosOcupado = ocupacionNivelDos ? ocupacion(ocupacionNivelDos.id) : 0;
            const capacidadMaxima = ubicacion.permiteApilamiento !== false && lineaActual.apilable ? 2 : 1;
            if (ocupacion(ubicacionId) + cantidadAsignada + nivelDosOcupado > capacidadMaxima) {
                this.mostrarAlerta(`El casillero ${ubicacion.codigo} no tiene capacidad para ${cantidadAsignada} unidad(es) adicionales`, 'error');
                return false;
            }
        }
        registro.ubicacionId = ubicacionId;
        item.ultimaActualizacion = new Date().toISOString();
        this.guardarInventario(inventario);
        this.actualizarMapaAlmacen();
        this.cargarSelectoresUbicacion();
        this.mostrarAlerta('Ubicación física asignada', 'success');
        return true;
    }

    eliminarUbicacionFisica(id) {
        const inventario = this.obtenerInventario();
        const mapa = this.obtenerMapaAlmacen();
        const objetivo = mapa.ubicaciones.find(ubicacion => ubicacion.id === id);
        const prefijo = objetivo?.codigo?.replace(/-N\d+$/i, '');
        const idsCasillero = mapa.ubicaciones
            .filter(ubicacion => prefijo ? ubicacion.codigo.startsWith(`${prefijo}-N`) : ubicacion.id === id)
            .map(ubicacion => ubicacion.id);
        const enUso = Object.values(inventario).some(item => idsCasillero.includes(item.ubicacionId) || Object.values(item.lotes || {}).some(lote => idsCasillero.includes(lote.ubicacionId)));
        if (enUso) {
            this.mostrarAlerta('No se puede eliminar: el casillero tiene inventario asignado', 'error');
            return false;
        }
        mapa.ubicaciones = mapa.ubicaciones.filter(u => !idsCasillero.includes(u.id));
        this.guardarMapaAlmacen(mapa);
        this.actualizarMapaAlmacen();
        return true;
    }

    actualizarMapaAlmacen() {
        this.renderizarConteoFisico();
        this.cargarSelectoresUbicacion();
        const contenedor = document.getElementById('mapaFisicoAlmacen');
        if (!contenedor) return;
        const mapa = this.obtenerMapaAlmacen();
        const inventario = this.obtenerInventario();
        const productos = this.obtenerProductos();
        const asignaciones = new Map();
        Object.entries(inventario).forEach(([productoKey, item]) => {
            if (!item) return;
            const registros = Object.values(item.lotes || {}).filter(lote => Number(lote.cantidadPaletas) > 0);
            (registros.length ? registros : Number(item.cantidad) > 0 ? [item] : []).forEach(registro => {
                const producto = productos.find(p => String(p.id) === String(registro.productoId || item.idProducto)) ||
                    productos.find(p => p.nombre.toLowerCase().trim() === productoKey);
                if (!producto) return;
                const ubicacionId = registro.ubicacionId || '';
                if (!asignaciones.has(ubicacionId)) asignaciones.set(ubicacionId, []);
                const unidades = Number(registro.cantidadPaletas ?? item.cantidad ?? 0);
                const piezas = Number(registro.totalPiezas ?? unidades * Number(producto.piezasPorPaleta || 0));
                asignaciones.get(ubicacionId).push({
                    producto: producto.nombre,
                    apilable: producto.apilable !== false,
                    unidad: this.obtenerUnidadProducto(producto),
                    unidades,
                    lote: registro.loteProveedor || registro.loteProduccion ? `${registro.loteProveedor || '-'} / ${registro.loteProduccion || '-'}` : 'Sin lote',
                    detalle: `${unidades} ${this.obtenerUnidadProducto(producto)} · ${piezas.toLocaleString()} piezas`
                });
            });
        });
        const datosCapacidad = this.obtenerResumenCapacidadAlmacen();
        const resumenCapacidad = document.getElementById('resumenCapacidadAlmacen');
        if (resumenCapacidad) resumenCapacidad.textContent = datosCapacidad.capacidad
            ? `Capacidad: ${datosCapacidad.ocupadas.toLocaleString()} ocupadas · ${datosCapacidad.libres.toLocaleString()} libres de ${datosCapacidad.capacidad.toLocaleString()} paletas (${datosCapacidad.porcentaje}% lleno · ${datosCapacidad.porcentajeLibre}% libre)`
            : 'Capacidad sin configurar: cree ubicaciones para ver la ocupación y el espacio libre.';
        const grupos = new Map();
        const ubicacionesLegadas = [];
        mapa.ubicaciones.forEach(ubicacion => {
            const coincidencia = String(ubicacion.codigo || '').match(/^A([1-3])-Z([1-3])-(C\d{2})-N([12])$/);
            if (!coincidencia) {
                ubicacionesLegadas.push(ubicacion);
                return;
            }
            const [, ala, zona, casillero, nivel] = coincidencia;
            const claveGrupo = `A${ala}-Z${zona}`;
            if (!grupos.has(claveGrupo)) grupos.set(claveGrupo, new Map());
            const filas = grupos.get(claveGrupo);
            if (!filas.has(casillero)) filas.set(casillero, {});
            filas.get(casillero)[nivel] = ubicacion;
        });
        const contenidoHtml = contenido => contenido.length
            ? contenido.map(linea => `<strong>${this.escaparHtml(linea.producto)}</strong><br><small>${this.escaparHtml(linea.lote)} · ${this.escaparHtml(linea.detalle)}</small>`).join('<hr>')
            : 'Libre';
        const celdaMapa = (ubicacion, contenido, ocupadaNivelUno = false) => {
            const esNivelDos = String(ubicacion.nivel) === '2';
            const permiteApilamiento = ubicacion.permiteApilamiento ?? Number(ubicacion.capacidadApilado || 1) > 1;
            const inhabilitada = ubicacion.estado === 'Inhabilitado' || (esNivelDos && !permiteApilamiento);
            const bloqueada = esNivelDos && !inhabilitada && !ocupadaNivelUno;
            const estado = inhabilitada ? 'disabled' : contenido.length ? 'occupied' : bloqueada ? 'blocked' : 'available';
            const etiqueta = inhabilitada ? 'No apilable' : bloqueada ? 'Requiere Nivel 1' : contenido.length ? 'Ocupado' : 'Disponible';
            return `<td class="warehouse-slot ${estado}"><strong>${this.escaparHtml(ubicacion.codigo)}</strong><span>${etiqueta}</span><div>${contenidoHtml(contenido)}</div></td>`;
        };
        const matrices = [...grupos.entries()].map(([nombreGrupo, filas]) => `<section class="warehouse-matrix-group">
            <h3>${nombreGrupo}</h3>
            <div class="table-container"><table class="warehouse-matrix"><thead><tr><th>Casillero</th><th>Nivel 1</th><th>Nivel 2</th><th></th></tr></thead><tbody>
                ${[...filas.entries()].sort(([a], [b]) => a.localeCompare(b, 'es', { numeric: true })).map(([casillero, niveles]) => {
                    const nivelUno = niveles['1'];
                    const nivelDos = niveles['2'];
                    const contenidoNivelUno = nivelUno ? asignaciones.get(nivelUno.id) || [] : [];
                    const contenidoNivelDos = nivelDos ? asignaciones.get(nivelDos.id) || [] : [];
                    const paletaApilada = contenidoNivelUno.some(linea => linea.unidad === 'paleta' && Number(linea.unidades) > 1);
                    const nivelDosEfectivo = contenidoNivelDos.length ? contenidoNivelDos : paletaApilada ? contenidoNivelUno : [];
                    const ocupadaNivelUno = contenidoNivelUno.length > 0;
                    return `<tr><th>${this.escaparHtml(casillero)}</th>${nivelUno ? celdaMapa(nivelUno, contenidoNivelUno) : '<td class="warehouse-slot disabled">No configurado</td>'}${nivelDos ? celdaMapa(nivelDos, nivelDosEfectivo, ocupadaNivelUno) : '<td class="warehouse-slot disabled">No configurado</td>'}<td>${nivelUno ? `<button type="button" class="btn-action btn-action-delete" data-remove-location="${this.escaparHtml(nivelUno.id)}">Eliminar casillero</button>` : ''}</td></tr>`;
                }).join('')}
            </tbody></table></div>
        </section>`).join('');
        const tarjetasLegadas = ubicacionesLegadas.map(ubicacion => {
            const contenido = asignaciones.get(ubicacion.id) || [];
            return `<article class="physical-location-card ${contenido.length ? 'occupied' : ''}">
                <div class="physical-location-heading"><strong>${this.escaparHtml(ubicacion.codigo)}</strong><span>${contenido.length ? 'Ocupado' : 'Disponible'}</span></div>
                ${contenido.length ? `<ul>${contenido.map(linea => `<li><strong>${this.escaparHtml(linea.producto)}</strong><br><small>${this.escaparHtml(linea.lote)} · ${this.escaparHtml(linea.detalle)}</small></li>`).join('')}</ul>` : '<p>Sin inventario asignado</p>'}
                <button type="button" class="btn-action btn-action-delete" data-remove-location="${this.escaparHtml(ubicacion.id)}">Eliminar ubicación</button>
            </article>`;
        });
        const sinAsignar = asignaciones.get('') || [];
        contenedor.innerHTML = `${matrices}${tarjetasLegadas.join('')}${!matrices && !tarjetasLegadas.length ? '<p class="empty-message show">Cree ubicaciones para construir el mapa físico.</p>' : ''}${sinAsignar.length ? `<article class="physical-location-card unassigned"><div class="physical-location-heading"><strong>Sin ubicación</strong><span>${sinAsignar.length} lote(s)</span></div><ul>${sinAsignar.map(linea => `<li><strong>${this.escaparHtml(linea.producto)}</strong><br><small>${this.escaparHtml(linea.lote)} · ${this.escaparHtml(linea.detalle)}</small></li>`).join('')}</ul></article>` : ''}`;
        contenedor.querySelectorAll('[data-remove-location]').forEach(button => button.addEventListener('click', () => this.eliminarUbicacionFisica(button.dataset.removeLocation)));
    }

    generarHablador(soloCambios = true) {
        const mapa = this.obtenerMapaAlmacen();
        const ubicaciones = mapa.ubicaciones;
        const lineas = this.obtenerLineasInventarioFisico();
        const destinos = soloCambios
            ? ubicaciones.filter(ubicacion => ubicacion.requiereReimpresion === true)
            : ubicaciones.filter(ubicacion => ubicacion.estado !== 'Inhabilitado');
        if (soloCambios && !destinos.length) {
            this.mostrarAlerta('No hay ubicaciones pendientes de reimpresión', 'warning');
            return;
        }
        const habladores = destinos.map(ubicacion => {
            const linea = lineas.find(item => item.ubicacionId === ubicacion.id);
            const proveedor = linea
                ? this.obtenerProveedores().find(item => String(item.id) === String(linea.proveedorId))
                : null;
            return {
                id_ubicacion: ubicacion.id,
                requiere_reimpresion: ubicacion.requiereReimpresion === true,
                codigo: linea?.codigo || '',
                producto: linea?.producto || '',
                proveedor: proveedor?.nombre || '',
                unidades: linea?.unidadesSistema || 0,
                unidad: linea?.unidad || '',
                piezas: linea?.piezasSistema || 0,
                loteProveedor: linea?.loteProveedor || '-',
                loteProduccion: linea?.loteProduccion || '-',
                ubicacion: ubicacion.codigo,
                estado: linea ? 'Ocupado' : 'Disponible'
            };
        });
        if (!soloCambios) {
            lineas.filter(linea => !linea.ubicacionId).forEach(linea => {
                const proveedor = this.obtenerProveedores().find(item => String(item.id) === String(linea.proveedorId));
                habladores.push({
                    id_ubicacion: '', requiere_reimpresion: false, codigo: linea.codigo,
                    producto: linea.producto, proveedor: proveedor?.nombre || '',
                    unidades: linea.unidadesSistema, unidad: linea.unidad,
                    piezas: linea.piezasSistema, loteProveedor: linea.loteProveedor || '-',
                    loteProduccion: linea.loteProduccion || '-', ubicacion: 'Sin ubicación', estado: 'Ocupado'
                });
            });
        }
        this.guardarHabladores(habladores);
        if (!habladores.length) {
            this.mostrarAlerta('No hay ubicaciones para imprimir', 'warning');
            return;
        }
        const ventana = window.open('', '_blank');
        if (!ventana) {
            this.mostrarAlerta('Permita ventanas emergentes para imprimir los habladores', 'error');
            return;
        }
        const idsImpresos = JSON.stringify(habladores.map(hablador => hablador.id_ubicacion).filter(Boolean));
        ventana.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Habladores de almacén</title><style>@page{size:letter landscape;margin:.3in}*{box-sizing:border-box}html,body{margin:0;font-family:Arial,sans-serif;color:#111}.hablador{width:100%;height:7.85in;border:3px solid #111;padding:.3in .4in;display:flex;flex-direction:column;justify-content:space-between;break-after:page;overflow:hidden}.hablador:last-child{break-after:auto}.encabezado{border-bottom:3px solid #111;padding-bottom:.18in}.encabezado p{font-size:15pt;font-weight:700;margin:0 0 .12in}.encabezado h1{font-size:36pt;line-height:1.05;margin:0;overflow-wrap:anywhere}.ubicacion{font-size:50pt;font-weight:800;text-align:center;padding:.12in 0;border-block:3px solid #111}.datos{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.12in .25in}.dato{border-bottom:1px solid #555;padding:.08in 0}.dato strong{display:block;font-size:13pt;text-transform:uppercase}.dato span{display:block;font-size:22pt;overflow-wrap:anywhere}.piezas{font-size:30pt;font-weight:800;text-align:center}.estado{font-size:18pt;font-weight:700;text-align:right}@media screen{body{background:#e4e7eb;padding:18px}.hablador{width:10in;margin:0 auto 18px;background:white;box-shadow:0 3px 16px #0002}}</style></head><body>${habladores.map(h => `<article class="hablador"><header class="encabezado"><p>OPERACIONES GUARACARUMBO · HABLADOR DE ALMACÉN</p><h1>${this.escaparHtml(h.producto || 'UBICACIÓN DISPONIBLE')}</h1></header><div class="ubicacion">${this.escaparHtml(h.ubicacion)}</div><section class="datos"><div class="dato"><strong>Código de producto</strong><span>${this.escaparHtml(h.codigo || '-')}</span></div><div class="dato"><strong>Proveedor</strong><span>${this.escaparHtml(h.proveedor || '-')}</span></div><div class="dato"><strong>Estado</strong><span>${this.escaparHtml(h.estado)}</span></div><div class="dato"><strong>Lote proveedor</strong><span>${this.escaparHtml(h.loteProveedor)}</span></div><div class="dato"><strong>Lote producción</strong><span>${this.escaparHtml(h.loteProduccion)}</span></div><div class="dato"><strong>Existencia</strong><span>${Number(h.unidades).toLocaleString()} ${this.escaparHtml(h.unidad)}</span></div><div class="dato"><strong>Piezas</strong><span>${Number(h.piezas).toLocaleString()}</span></div></section><div class="piezas">${h.estado === 'Ocupado' ? `${Number(h.piezas).toLocaleString()} piezas` : 'LIBRE'}</div></article>`).join('')}<script>window.onload=()=>window.print();window.onafterprint=()=>window.opener?.postMessage({type:'warehouse-labels-printed',ids:${idsImpresos}},window.location.origin)<\/script></body></html>`);
        ventana.document.close();
    }

    actualizarUsuarios() {
        const tbody = document.getElementById('usuariosBody');
        if (!tbody) return;
        this.usuarios = JSON.parse(localStorage.getItem('usuarios_app') || '[]');
        tbody.innerHTML = this.usuarios.map(usuario => `
            <tr>
                <td>${usuario.nombre}</td>
                <td>${usuario.usuario}</td>
                <td>${usuario.rol || 'operador'}</td>
                <td>
                    <button class="btn-action btn-action-edit" onclick="almacen.editarUsuario(${usuario.id})">Editar</button>
                    <button class="btn-action btn-action-delete" onclick="almacen.eliminarUsuario(${usuario.id})">Eliminar</button>
                </td>
            </tr>`).join('');
    }

    guardarUsuarios() {
        localStorage.setItem('usuarios_app', JSON.stringify(this.usuarios));
        this.actualizarUsuarios();
        this.actualizarSelectUsuarios();
    }

    agregarUsuario() {
        const nombre = document.getElementById('usuarioNombreCompleto').value.trim();
        const usuario = document.getElementById('usuarioNombreAcceso').value.trim();
        const password = document.getElementById('usuarioPassword').value;
        const rol = document.getElementById('usuarioRol').value;
        if (!nombre || !usuario || !password) { this.mostrarAlerta('Complete los campos obligatorios', 'error'); return; }
        const existente = this.usuarios.find(u => u.usuario === usuario || u.id === this.usuarioEditando);
        const nuevo = { id: this.usuarioEditando || Date.now(), nombre, usuario, password, rol };
        if (existente && this.usuarioEditando) {
            this.usuarios = this.usuarios.map(u => u.id === this.usuarioEditando ? nuevo : u);
        } else if (!existente) {
            this.usuarios.push(nuevo);
        } else {
            this.mostrarAlerta('Ya existe un usuario con ese nombre de acceso', 'error'); return;
        }
        this.usuarioEditando = null;
        this.guardarUsuarios();
        document.getElementById('usuarioForm').reset();
        this.mostrarAlerta('Usuario guardado correctamente', 'success');
    }

    editarUsuario(id) {
        const usuario = this.usuarios.find(u => u.id === id);
        if (!usuario) return;
        this.usuarioEditando = id;
        document.getElementById('usuarioNombreCompleto').value = usuario.nombre;
        document.getElementById('usuarioNombreAcceso').value = usuario.usuario;
        document.getElementById('usuarioPassword').value = usuario.password;
        document.getElementById('usuarioRol').value = usuario.rol || 'operador';
        document.getElementById('usuariosModal').classList.add('show');
    }

    eliminarUsuario(id) {
        if (!confirm('¿Desea eliminar este usuario?')) return;
        this.usuarios = this.usuarios.filter(u => u.id !== id);
        this.guardarUsuarios();
        this.mostrarAlerta('Usuario eliminado', 'success');
    }

    // Event Listeners
    setupEventListeners() {
        // Modal de Productos
        const productoModal = document.getElementById('productoModal');
        const btnAgregarProducto = document.getElementById('btnAgregarProducto');
        const btnCancelarProducto = document.getElementById('btnCancelarProducto');
        const closeProductoModal = document.getElementById('closeProductoModal');
        const productoForm = document.getElementById('productoForm');

        btnAgregarProducto.addEventListener('click', () => {
            this.productoEditando = null;
            productoForm.reset();
            this.actualizarSelectProveedorProducto();
            this.reiniciarMaterialesRetornablesProducto();
            document.getElementById('productoTienePaleta').checked = true;
            document.getElementById('productoPermiteDespachoPorCaja').checked = false;
            document.getElementById('productoPiezasPorCaja').value = '';
            document.getElementById('productoPiezasPorCaja').disabled = true;
            document.getElementById('productoFormatoLoteProveedor').value = '{ABR}{D}';
            document.getElementById('productoFormatoLoteProduccion').value = '{YY}{MM}{DD}{CLIENTE}';
            document.getElementById('modalProductoTitulo').textContent = 'Agregar Producto';
            productoModal.classList.add('show');
        });

        btnCancelarProducto.addEventListener('click', () => {
            productoModal.classList.remove('show');
            this.productoEditando = null;
            productoForm.reset();
            this.actualizarMaterialesRetornablesProducto();
        });

        closeProductoModal.addEventListener('click', () => {
            productoModal.classList.remove('show');
            this.productoEditando = null;
            productoForm.reset();
            this.actualizarMaterialesRetornablesProducto();
        });

        productoForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const codigo = document.getElementById('productoCodigo').value;
            const nombre = document.getElementById('productoNombre').value;
            const piezas = parseInt(document.getElementById('productoPiezas').value);
            const descripcion = document.getElementById('productoDescripcion').value;
            const configuracion = {
                proveedorId: document.getElementById('productoProveedor').value,
                tienePaleta: document.getElementById('productoTienePaleta').checked,
                apilable: document.getElementById('productoApilable').checked,
                permiteDespachoPorCaja: document.getElementById('productoPermiteDespachoPorCaja').checked,
                piezasPorCaja: document.getElementById('productoPiezasPorCaja').value,
                usaMarcoMetalico: document.getElementById('productoUsaMarcoMetalico').checked,
                cantidadMarcosMetalicosPorUnidad: document.getElementById('productoCantidadMarcosMetalicos').value,
                usaPaletaMadera: document.getElementById('productoUsaPaletaMadera').checked,
                cantidadMaderasPorUnidad: document.getElementById('productoCantidadMaderas').value,
                formatoLoteProveedor: document.getElementById('productoFormatoLoteProveedor').value.trim(),
                formatoLoteProduccion: document.getElementById('productoFormatoLoteProduccion').value.trim()
            };

            if (this.agregarProductoCatalogo(codigo, nombre, piezas, descripcion, configuracion)) {
                productoModal.classList.remove('show');
                productoForm.reset();
                this.productoEditando = null;
                this.actualizarMaterialesRetornablesProducto();
                this.actualizarListaProductos();
                this.actualizarSelectProductos();
                this.actualizarSelectInventario();
                this.actualizarVistaPrevia();
            }
        });

        document.getElementById('productoPermiteDespachoPorCaja').addEventListener('change', event => {
            const piezasPorCaja = document.getElementById('productoPiezasPorCaja');
            piezasPorCaja.disabled = !event.target.checked;
            if (!event.target.checked) piezasPorCaja.value = '';
        });
        document.getElementById('productoProveedor').addEventListener('change', event => {
            this.actualizarMaterialesRetornablesProducto();
        });
        ['productoUsaMarcoMetalico', 'productoUsaPaletaMadera'].forEach(id => {
            document.getElementById(id).addEventListener('change', () => this.actualizarMaterialesRetornablesProducto());
        });

        // Formulario de Recepción - Agregar Lote
        document.getElementById('btnAgregarLote').addEventListener('click', (e) => {
            e.preventDefault();
            this.agregarLoteTemporalRecepcion();
        });

        // Registrar Recepción Completa
        document.getElementById('btnRegistrarRecepcion').addEventListener('click', () => {
            this.registrarRecepcionCompleta();
        });

        // Cancelar Recepción Temporal
        document.getElementById('btnCancelarRecepcion').addEventListener('click', () => {
            this.cancelarRecepcionTemporal();
        });

        // Prevenir envío del formulario al presionar Enter
        document.getElementById('recepcionForm').addEventListener('submit', (e) => {
            e.preventDefault();
        });

        // Select de producto en recepción
        document.getElementById('productoRecepcion').addEventListener('change', () => {
            this.actualizarInfoPiezasRecepcion();
            this.autocompletarLotesRecepcion();
        });
        ['modoRecepcion', 'cantidadRecepcion', 'recepcionParcial'].forEach(id => {
            const campo = document.getElementById(id);
            if (campo) campo.addEventListener('change', () => this.actualizarInfoPiezasRecepcion());
            if (campo && id === 'cantidadRecepcion') campo.addEventListener('input', () => this.actualizarInfoPiezasRecepcion());
        });

        const fechaProdInput = document.getElementById('fechaProduccion');
        const clienteAbbrevInput = document.getElementById('clienteAbreviacion');
        const tipoProveedorInput = document.getElementById('proveedorRecepcion');
        if (fechaProdInput) fechaProdInput.addEventListener('change', () => this.autocompletarLotesRecepcion());
        if (clienteAbbrevInput) clienteAbbrevInput.addEventListener('change', () => this.autocompletarLotesRecepcion());
        if (tipoProveedorInput) tipoProveedorInput.addEventListener('change', () => {
            const producto = document.getElementById('productoRecepcion');
            if (producto) producto.value = '';
            this.actualizarSelectProductos();
            this.actualizarInfoPiezasRecepcion();
            this.autocompletarLotesRecepcion();
        });
        const productoFormatoSelect = document.getElementById('productoRecepcion');
        if (productoFormatoSelect) productoFormatoSelect.addEventListener('change', () => this.autocompletarLotesRecepcion());

        const proveedorModal = document.getElementById('proveedoresModal');
        const botonesAbrirProveedores = [
            document.getElementById('btnGestionarProveedores'),
            document.getElementById('btnGestionarProveedoresProductos')
        ];
        const cerrarProveedores = document.getElementById('btnCerrarProveedores');
        const formularioProveedor = document.getElementById('proveedorForm');
        botonesAbrirProveedores.forEach(boton => {
            if (boton) boton.addEventListener('click', () => {
                this.actualizarListaProveedores();
                proveedorModal.classList.add('show');
            });
        });
        const cerrarModalProveedor = () => {
            proveedorModal.classList.remove('show');
            this.proveedorEditandoId = null;
            formularioProveedor?.reset();
            const guardar = formularioProveedor?.querySelector('button[type="submit"]');
            if (guardar) guardar.textContent = 'Crear proveedor';
        };
        if (cerrarProveedores) cerrarProveedores.addEventListener('click', cerrarModalProveedor);
        document.getElementById('closeProveedoresModal')?.addEventListener('click', cerrarModalProveedor);
        if (formularioProveedor) formularioProveedor.addEventListener('submit', event => {
            event.preventDefault();
            if (this.agregarProveedor(
                document.getElementById('nuevoProveedorNombre').value,
                document.getElementById('nuevoProveedorAbreviacion').value,
                {
                    marcoMetalico: document.getElementById('nuevoProveedorCodigoMarcoMetalico').value,
                    madera: document.getElementById('nuevoProveedorCodigoPaletaMadera').value
                },
                this.proveedorEditandoId || ''
            )) {
                this.proveedorEditandoId = null;
                formularioProveedor.reset();
                formularioProveedor.querySelector('button[type="submit"]').textContent = 'Crear proveedor';
            }
        });

        const clientesModal = document.getElementById('clientesModal');
        const abrirClientes = document.getElementById('btnGestionarClientes');
        const cerrarClientes = document.getElementById('btnCerrarClientes');
        const formularioCliente = document.getElementById('clienteForm');
        if (abrirClientes) abrirClientes.addEventListener('click', () => {
            this.actualizarListaClientes();
            clientesModal.classList.add('show');
        });
        if (cerrarClientes) cerrarClientes.addEventListener('click', () => clientesModal.classList.remove('show'));
        document.getElementById('closeClientesModal')?.addEventListener('click', () => clientesModal.classList.remove('show'));
        if (formularioCliente) formularioCliente.addEventListener('submit', event => {
            event.preventDefault();
            if (this.agregarCliente(document.getElementById('nuevoClienteNombre').value, document.getElementById('nuevoClienteAbreviacion').value)) formularioCliente.reset();
        });

        // Formulario de Despacho - Agregar Lote
        document.getElementById('btnAgregarLoteDespacho').addEventListener('click', (e) => {
            e.preventDefault();
            this.agregarLoteTemporalDespacho();
        });

        // Registrar Despacho Completo
        document.getElementById('btnRegistrarDespacho').addEventListener('click', () => {
            this.registrarDespachoCompleto();
        });

        // Cancelar Despacho Temporal
        document.getElementById('btnCancelarDespacho').addEventListener('click', () => {
            this.cancelarDespachoTemporal();
        });

        // Prevenir envío del formulario al presionar Enter
        document.getElementById('despachoForm').addEventListener('submit', (e) => {
            e.preventDefault();
        });

        // Selector de producto en inventario
        const productoInventario = document.getElementById('productoInventario');
        if (productoInventario) {
            productoInventario.addEventListener('change', () => {
                this.actualizarSelectLotesInventario();
                this.actualizarInventario();
            });
        }

        // Selector de lote en inventario
        const loteInventario = document.getElementById('loteInventario');
        if (loteInventario) {
            loteInventario.addEventListener('change', () => {
                this.actualizarInventario();
            });
        }
        const filtroProveedorInventario = document.getElementById('filtroProveedorInventario');
        if (filtroProveedorInventario) {
            filtroProveedorInventario.addEventListener('change', () => {
                if (productoInventario) productoInventario.value = '';
                if (loteInventario) loteInventario.value = '';
                this.actualizarSelectInventario();
                this.actualizarInventario();
            });
        }

        // Botones de inventario (limpiar búsqueda, importar desde Excel)
        const btnLimpiarInventario = document.getElementById('btnLimpiarInventario');
        const btnImportarInventario = document.getElementById('btnImportarInventario');
        const btnPlantillaInventario = document.getElementById('btnPlantillaInventario');
        const inputImportarInventario = document.getElementById('inputImportarInventario');
        const btnActualizarGrafica = document.getElementById('btnActualizarGrafica');
        const rangoSemanasGrafica = document.getElementById('rangoSemanasGrafica');

        if (btnLimpiarInventario) {
            btnLimpiarInventario.addEventListener('click', () => {
                if (productoInventario) productoInventario.value = '';
                if (loteInventario) loteInventario.value = '';
                if (filtroProveedorInventario) filtroProveedorInventario.value = '';
                this.actualizarSelectInventario();
                this.actualizarInventario();
            });
        }

        if (btnImportarInventario && inputImportarInventario) {
            btnImportarInventario.addEventListener('click', () => {
                console.log('Botón de importar Excel (inventario) clickeado');
                inputImportarInventario.value = '';
                inputImportarInventario.click();
            });

            inputImportarInventario.addEventListener('change', (event) => {
                console.log('Archivo seleccionado (inventario):', event.target.files);
                const file = event.target.files && event.target.files[0];
                if (file) {
                    console.log('Procesando archivo (inventario):', file.name);
                    this.importarInventarioDesdeExcel(file);
                } else {
                    console.warn('No se seleccionó ningún archivo (inventario)');
                }
            });
        } else {
            console.warn('No se encontraron los elementos btnImportarInventario o inputImportarInventario');
        }
        if (btnPlantillaInventario) btnPlantillaInventario.addEventListener('click', () => this.descargarPlantillaInventario());

        // Gráfica de movimientos semanales
        if (btnActualizarGrafica) {
            btnActualizarGrafica.addEventListener('click', () => {
                this.actualizarGraficaMovimientosSemanales();
            });
        }

        if (rangoSemanasGrafica) {
            rangoSemanasGrafica.addEventListener('change', () => {
                this.actualizarGraficaMovimientosSemanales();
            });
        }

        // Modal de Historial de Lote
        const historialLoteModal = document.getElementById('historialLoteModal');
        const btnCerrarHistorialLote = document.getElementById('btnCerrarHistorialLote');
        const closeHistorialLoteModal = document.getElementById('closeHistorialLoteModal');

        if (btnCerrarHistorialLote) {
            btnCerrarHistorialLote.addEventListener('click', () => {
                historialLoteModal.classList.remove('show');
            });
        }

        if (closeHistorialLoteModal) {
            closeHistorialLoteModal.addEventListener('click', () => {
                historialLoteModal.classList.remove('show');
            });
        }

        // Filtros de historial completo
        const filtroTipo = document.getElementById('filtroTipo');
        const filtroFecha = document.getElementById('filtroFecha');
        const filtroLoteHistorial = document.getElementById('filtroLoteHistorial');
        const filtroPedidoHistorial = document.getElementById('filtroPedidoHistorial');
        const filtroFacturaHistorial = document.getElementById('filtroFacturaHistorial');
        const btnLimpiarFiltros = document.getElementById('btnLimpiarFiltros');
        
        if (filtroTipo) {
            filtroTipo.addEventListener('change', (e) => {
                const fecha = filtroFecha ? filtroFecha.value : '';
                this.actualizarHistorial(e.target.value, fecha, filtroLoteHistorial?.value || '', filtroPedidoHistorial?.value || '', filtroFacturaHistorial?.value || '');
            });
        }

        if (filtroFecha) {
            filtroFecha.addEventListener('change', (e) => {
                const tipo = filtroTipo ? filtroTipo.value : 'todos';
                this.actualizarHistorial(tipo, e.target.value, filtroLoteHistorial?.value || '', filtroPedidoHistorial?.value || '', filtroFacturaHistorial?.value || '');
            });
        }

        [filtroLoteHistorial, filtroPedidoHistorial, filtroFacturaHistorial].forEach(input => {
            if (input) {
                input.addEventListener('input', () => {
                    const tipo = filtroTipo ? filtroTipo.value : 'todos';
                    const fecha = filtroFecha ? filtroFecha.value : '';
                    this.actualizarHistorial(tipo, fecha, filtroLoteHistorial?.value || '', filtroPedidoHistorial?.value || '', filtroFacturaHistorial?.value || '');
                });
            }
        });

        if (btnLimpiarFiltros) {
            btnLimpiarFiltros.addEventListener('click', () => {
                if (filtroTipo) filtroTipo.value = 'todos';
                if (filtroFecha) filtroFecha.value = '';
                if (filtroLoteHistorial) filtroLoteHistorial.value = '';
                if (filtroPedidoHistorial) filtroPedidoHistorial.value = '';
                if (filtroFacturaHistorial) filtroFacturaHistorial.value = '';
                this.actualizarHistorial();
            });
        }

        // Filtros de historial de recepciones
        const filtroFechaRecepciones = document.getElementById('filtroFechaRecepciones');
        const buscarRecepciones = document.getElementById('buscarRecepciones');
        const btnLimpiarFiltrosRecepciones = document.getElementById('btnLimpiarFiltrosRecepciones');
        
        if (filtroFechaRecepciones) {
            filtroFechaRecepciones.addEventListener('change', (e) => {
                this.historialRecepcionesPagina = 1;
                this.actualizarHistorialRecepciones(e.target.value, buscarRecepciones?.value || '');
            });
        }
        if (buscarRecepciones) buscarRecepciones.addEventListener('input', () => {
            this.historialRecepcionesPagina = 1;
            this.actualizarHistorialRecepciones(filtroFechaRecepciones?.value || '', buscarRecepciones.value);
        });

        if (btnLimpiarFiltrosRecepciones) {
            btnLimpiarFiltrosRecepciones.addEventListener('click', () => {
                if (filtroFechaRecepciones) filtroFechaRecepciones.value = '';
                if (buscarRecepciones) buscarRecepciones.value = '';
                this.historialRecepcionesPagina = 1;
                this.actualizarHistorialRecepciones();
            });
        }

        // Filtros de historial de despachos
        const filtroFechaDespachos = document.getElementById('filtroFechaDespachos');
        const buscarDespachos = document.getElementById('buscarDespachos');
        const btnLimpiarFiltrosDespachos = document.getElementById('btnLimpiarFiltrosDespachos');
        
        if (filtroFechaDespachos) {
            filtroFechaDespachos.addEventListener('change', (e) => {
                this.historialDespachosPagina = 1;
                this.actualizarHistorialDespachos(e.target.value, buscarDespachos?.value || '');
            });
        }
        if (buscarDespachos) buscarDespachos.addEventListener('input', () => {
            this.historialDespachosPagina = 1;
            this.actualizarHistorialDespachos(filtroFechaDespachos?.value || '', buscarDespachos.value);
        });

        if (btnLimpiarFiltrosDespachos) {
            btnLimpiarFiltrosDespachos.addEventListener('click', () => {
                if (filtroFechaDespachos) filtroFechaDespachos.value = '';
                if (buscarDespachos) buscarDespachos.value = '';
                this.historialDespachosPagina = 1;
                this.actualizarHistorialDespachos();
            });
        }

        // Select de productos en despacho
        document.getElementById('productoDespacho').addEventListener('change', () => {
            this.actualizarInfoPiezasDespacho();
            this.actualizarStockInfo();
            this.actualizarLotesDespacho();
            this.actualizarModoDespachoCaja();
        });
        document.getElementById('modoDespachoCaja')?.addEventListener('change', () => {
            this.actualizarModoDespachoCaja();
            this.actualizarStockInfo();
            this.actualizarLotesDespacho();
        });

        // Modal de Tipos de Proveedor
        const tiposProveedorModal = document.getElementById('tiposProveedorModal');
        const btnGestionarTiposProveedor = document.getElementById('btnGestionarTiposProveedor');
        const btnCerrarTiposProveedor = document.getElementById('btnCerrarTiposProveedor');
        const closeTiposProveedorModal = document.getElementById('closeTiposProveedorModal');
        const tipoProveedorForm = document.getElementById('tipoProveedorForm');

        if (btnGestionarTiposProveedor) {
            btnGestionarTiposProveedor.addEventListener('click', () => {
                this.actualizarListaTiposProveedor();
                tiposProveedorModal.classList.add('show');
            });
        }

        if (btnCerrarTiposProveedor) {
            btnCerrarTiposProveedor.addEventListener('click', () => {
                tiposProveedorModal.classList.remove('show');
                tipoProveedorForm.reset();
            });
        }

        if (closeTiposProveedorModal) {
            closeTiposProveedorModal.addEventListener('click', () => {
                tiposProveedorModal.classList.remove('show');
                tipoProveedorForm.reset();
            });
        }

        if (tipoProveedorForm) {
            // Convertir a mayúsculas mientras se escribe
            const nuevoTipoInput = document.getElementById('nuevoTipoProveedor');
            if (nuevoTipoInput) {
                nuevoTipoInput.addEventListener('input', (e) => {
                    e.target.value = e.target.value.toUpperCase();
                });
            }

            tipoProveedorForm.addEventListener('submit', (e) => {
                e.preventDefault();
                const codigo = document.getElementById('nuevoTipoProveedor').value;
                if (this.agregarTipoProveedor(codigo)) {
                    document.getElementById('nuevoTipoProveedor').value = '';
                }
            });
        }

        // Modal de Administración
        const adminModal = document.getElementById('adminModal');
        const btnAccederAdmin = document.getElementById('btnAccederAdmin');
        const btnCancelarAdmin = document.getElementById('btnCancelarAdmin');
        const btnCerrarAdmin = document.getElementById('btnCerrarAdmin');
        const closeAdminModal = document.getElementById('closeAdminModal');
        const btnLimpiarSistema = document.getElementById('btnLimpiarSistema');
        const btnCargarInventario = document.getElementById('btnCargarInventario');
        const archivoInventario = document.getElementById('archivoInventario');

        if (btnAccederAdmin) {
            btnAccederAdmin.addEventListener('click', () => {
                this.validarAccesoAdmin();
            });
        }

        if (btnCancelarAdmin) {
            btnCancelarAdmin.addEventListener('click', () => {
                adminModal.classList.remove('show');
                document.getElementById('adminPassword').value = '';
            });
        }

        if (btnCerrarAdmin) {
            btnCerrarAdmin.addEventListener('click', () => {
                adminModal.classList.remove('show');
                document.getElementById('adminPassword').value = '';
            });
        }

        if (closeAdminModal) {
            closeAdminModal.addEventListener('click', () => {
                adminModal.classList.remove('show');
                document.getElementById('adminPassword').value = '';
            });
        }

        // Permitir Enter en el campo de contraseña
        const adminPasswordInput = document.getElementById('adminPassword');
        if (adminPasswordInput) {
            adminPasswordInput.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    this.validarAccesoAdmin();
                }
            });
        }

        if (btnLimpiarSistema) {
            btnLimpiarSistema.addEventListener('click', () => {
                this.limpiarSistema();
            });
        }

        // Gestión de Choferes y Destinos
        const btnAbrirChoferes = document.getElementById('btnAbrirChoferes');
        const btnGestionarChoferes = document.getElementById('btnGestionarChoferes');
        const btnAbrirDestinos = document.getElementById('btnAbrirDestinos');
        const btnGestionarDestinos = document.getElementById('btnGestionarDestinos');
        const choferesModal = document.getElementById('choferesModal');
        const destinosModal = document.getElementById('destinosModal');
        const closeChoferesModal = document.getElementById('closeChoferesModal');
        const closeDestinosModal = document.getElementById('closeDestinosModal');
        const btnCancelarChofer = document.getElementById('btnCancelarChofer');
        const btnCancelarDestino = document.getElementById('btnCancelarDestino');
        const choferForm = document.getElementById('choferForm');
        const destinoForm = document.getElementById('destinoForm');
        const selectChoferDespacho = document.getElementById('choferDespacho');

        const abrirChoferes = () => {
            this.actualizarTablaChoferes();
            this.actualizarSelectChoferesDestinos();
            choferForm?.reset();
            this.choferEditando = null;
            choferesModal?.classList.add('show');
        };
        const abrirDestinos = () => {
            this.actualizarTablaDestinos();
            destinoForm?.reset();
            this.destinoEditando = null;
            destinosModal?.classList.add('show');
        };

        if (btnAbrirChoferes) btnAbrirChoferes.addEventListener('click', abrirChoferes);
        if (btnGestionarChoferes) btnGestionarChoferes.addEventListener('click', abrirChoferes);
        if (btnAbrirDestinos) btnAbrirDestinos.addEventListener('click', abrirDestinos);
        if (btnGestionarDestinos) btnGestionarDestinos.addEventListener('click', abrirDestinos);

        if (closeChoferesModal) closeChoferesModal.addEventListener('click', () => choferesModal.classList.remove('show'));
        if (closeDestinosModal) closeDestinosModal.addEventListener('click', () => destinosModal.classList.remove('show'));
        if (btnCancelarChofer) btnCancelarChofer.addEventListener('click', () => {
            choferForm.reset();
            this.choferEditando = null;
            choferesModal.classList.remove('show');
        });
        if (btnCancelarDestino) btnCancelarDestino.addEventListener('click', () => {
            destinoForm.reset();
            this.destinoEditando = null;
            destinosModal.classList.remove('show');
        });

        if (choferForm) {
            choferForm.addEventListener('submit', (e) => {
                e.preventDefault();
                const cedula = document.getElementById('choferCedula').value;
                const nombre = document.getElementById('choferNombre').value;
                const placa = document.getElementById('choferPlaca').value;
                const empresa = document.getElementById('choferEmpresa').value;
                if (this.agregarChoferCatalogo(cedula, nombre, placa, empresa)) {
                    choferForm.reset();
                    this.choferEditando = null;
                    choferesModal.classList.remove('show');
                }
            });
        }

        if (destinoForm) {
            destinoForm.addEventListener('submit', (e) => {
                e.preventDefault();
                const nombre = document.getElementById('destinoNombre').value;
                if (this.agregarDestinoCatalogo(nombre)) {
                    destinoForm.reset();
                    this.destinoEditando = null;
                    destinosModal.classList.remove('show');
                }
            });
        }

        if (selectChoferDespacho) {
            selectChoferDespacho.addEventListener('change', () => this.actualizarInfoChoferSeleccionado());
        }

        // Modal de Login
        const loginForm = document.getElementById('loginForm');
        if (loginForm) {
            loginForm.addEventListener('submit', (e) => {
                e.preventDefault();
                const usuarioNombre = document.getElementById('usuarioLogin').value;
                const password = document.getElementById('passwordLogin').value;
                if (this.iniciarSesion(usuarioNombre, password)) {
                    loginForm.reset();
                }
            });
        }

        // Modal de Carga Manual de Inventario
        const cargaManualModal = document.getElementById('cargaManualModal');
        const btnAbrirCargaManual = document.getElementById('btnAbrirCargaManual');
        const btnAbrirCargaExcel = document.getElementById('btnAbrirCargaExcel');
        const inputImportarInventarioAdmin = document.getElementById('inputImportarInventarioAdmin');
        const btnCancelarCargaManual = document.getElementById('btnCancelarCargaManual');
        const closeCargaManualModal = document.getElementById('closeCargaManualModal');
        const cargaManualForm = document.getElementById('cargaManualForm');

        if (btnAbrirCargaManual) {
            btnAbrirCargaManual.addEventListener('click', () => {
                this.actualizarSelectProductosCargaManual();
                cargaManualModal.classList.add('show');
            });
        }

        const btnIniciarConteoFisico = document.getElementById('btnIniciarConteoFisico');
        const btnGuardarConteoFisico = document.getElementById('btnGuardarConteoFisico');
        const btnAplicarConteoFisico = document.getElementById('btnAplicarConteoFisico');
        const btnGenerarHablador = document.getElementById('btnGenerarHablador');
        const btnGenerarHabladoresTodos = document.getElementById('btnGenerarHabladoresTodos');
        const ubicacionForm = document.getElementById('ubicacionForm');
        const productoUbicacion = document.getElementById('productoUbicacion');
        const btnAsignarUbicacion = document.getElementById('btnAsignarUbicacion');
        const btnAbrirUsuarios = document.getElementById('btnAbrirUsuarios');
        const usuariosModal = document.getElementById('usuariosModal');
        const closeUsuariosModal = document.getElementById('closeUsuariosModal');
        const btnCancelarUsuario = document.getElementById('btnCancelarUsuario');
        const usuarioForm = document.getElementById('usuarioForm');
        const selectTrazabilidadProducto = document.getElementById('selectTrazabilidadProducto');
        const selectTrazabilidadLote = document.getElementById('selectTrazabilidadLote');
        const filtroConteoFisico = document.getElementById('filtroConteoFisico');
        const fechaConteoFisico = document.getElementById('fechaConteoFisico');
        const btnLimpiarFiltroConteo = document.getElementById('btnLimpiarFiltroConteo');

        if (btnIniciarConteoFisico) btnIniciarConteoFisico.addEventListener('click', () => this.iniciarConteoFisico());
        if (filtroConteoFisico) filtroConteoFisico.addEventListener('input', () => this.filtrarLineasConteoFisico());
        if (fechaConteoFisico) fechaConteoFisico.addEventListener('change', () => this.filtrarLineasConteoFisico());
        if (btnLimpiarFiltroConteo) btnLimpiarFiltroConteo.addEventListener('click', () => {
            if (filtroConteoFisico) filtroConteoFisico.value = '';
            if (fechaConteoFisico) fechaConteoFisico.value = '';
            this.filtrarLineasConteoFisico();
        });
        if (btnGuardarConteoFisico) btnGuardarConteoFisico.addEventListener('click', () => {
            if (this.guardarValoresConteoEnBorrador()) this.mostrarAlerta('Borrador de conteo guardado', 'success');
        });
        if (btnAplicarConteoFisico) btnAplicarConteoFisico.addEventListener('click', () => this.aplicarConteoFisico());
        if (btnGenerarHablador) btnGenerarHablador.addEventListener('click', () => this.generarHablador(true));
        if (btnGenerarHabladoresTodos) btnGenerarHabladoresTodos.addEventListener('click', () => this.generarHablador(false));
        window.addEventListener('message', event => {
            if (event.origin !== window.location.origin || event.data?.type !== 'warehouse-labels-printed') return;
            const idsImpresos = new Set(Array.isArray(event.data.ids) ? event.data.ids : []);
            if (!idsImpresos.size) return;
            const mapa = this.obtenerMapaAlmacen();
            mapa.ubicaciones.forEach(ubicacion => {
                if (idsImpresos.has(ubicacion.id)) ubicacion.requiereReimpresion = false;
            });
            this.guardarMapaAlmacen(mapa);
            this.actualizarMapaAlmacen();
        });
        if (ubicacionForm) ubicacionForm.addEventListener('submit', event => {
            event.preventDefault();
            if (this.agregarUbicacionFisica({
                ala: document.getElementById('ubicacionAla').value,
                zona: document.getElementById('ubicacionZona').value,
                casillero: document.getElementById('ubicacionCasillero').value,
                permiteApilamiento: document.getElementById('ubicacionPermiteApilamiento').checked
            })) ubicacionForm.reset();
        });
        if (productoUbicacion) productoUbicacion.addEventListener('change', () => this.cargarLotesSelectUbicacion());
        const loteUbicacion = document.getElementById('loteUbicacion');
        if (loteUbicacion) loteUbicacion.addEventListener('change', () => {
            const [productoKey, loteKey] = (loteUbicacion.value || '::').split('::');
            const item = this.obtenerInventario()[productoKey];
            const registro = loteKey === '|' ? item : item?.lotes?.[loteKey];
            document.getElementById('ubicacionDestino').value = registro?.ubicacionId || '';
        });
        if (btnAsignarUbicacion) btnAsignarUbicacion.addEventListener('click', () => this.asignarUbicacionFisica());
        if (btnAbrirUsuarios) btnAbrirUsuarios.addEventListener('click', () => { this.actualizarUsuarios(); usuariosModal?.classList.add('show'); });
        if (closeUsuariosModal) closeUsuariosModal.addEventListener('click', () => { usuariosModal?.classList.remove('show'); usuarioForm?.reset(); this.usuarioEditando = null; });
        if (btnCancelarUsuario) btnCancelarUsuario.addEventListener('click', () => { usuariosModal?.classList.remove('show'); usuarioForm?.reset(); this.usuarioEditando = null; });
        if (usuarioForm) usuarioForm.addEventListener('submit', (e) => { e.preventDefault(); this.agregarUsuario(); });
        if (selectTrazabilidadProducto) selectTrazabilidadProducto.addEventListener('change', () => this.actualizarVistaTrazabilidad());
        if (selectTrazabilidadLote) selectTrazabilidadLote.addEventListener('change', () => this.actualizarVistaTrazabilidad());

        if (btnAbrirCargaExcel && inputImportarInventarioAdmin) {
            btnAbrirCargaExcel.addEventListener('click', () => {
                console.log('Botón de cargar Excel clickeado');
                inputImportarInventarioAdmin.value = '';
                inputImportarInventarioAdmin.click();
            });

            inputImportarInventarioAdmin.addEventListener('change', (event) => {
                console.log('Archivo seleccionado:', event.target.files);
                const file = event.target.files && event.target.files[0];
                if (file) {
                    console.log('Procesando archivo:', file.name, 'Tipo:', file.type, 'Tamaño:', file.size);
                    this.importarInventarioDesdeExcel(file);
                    // Cerrar modal de administración después de importar
                    adminModal.classList.remove('show');
                } else {
                    console.warn('No se seleccionó ningún archivo');
                    this.mostrarAlerta('No se seleccionó ningún archivo', 'error');
                }
            });
        } else {
            console.warn('No se encontraron los elementos btnAbrirCargaExcel o inputImportarInventarioAdmin');
        }

        if (btnCancelarCargaManual) {
            btnCancelarCargaManual.addEventListener('click', () => {
                cargaManualModal.classList.remove('show');
                cargaManualForm.reset();
            });
        }

        if (closeCargaManualModal) {
            closeCargaManualModal.addEventListener('click', () => {
                cargaManualModal.classList.remove('show');
                cargaManualForm.reset();
            });
        }

        // Modal de Transferencia de Lotes
        const transferenciaLotesModal = document.getElementById('transferenciaLotesModal');
        const btnAbrirTransferenciaLotes = document.getElementById('btnAbrirTransferenciaLotes');
        const btnCancelarTransferencia = document.getElementById('btnCancelarTransferencia');
        const closeTransferenciaLotesModal = document.getElementById('closeTransferenciaLotesModal');
        const transferenciaLotesForm = document.getElementById('transferenciaLotesForm');
        const productoTransferencia = document.getElementById('productoTransferencia');
        const loteOrigenTransferencia = document.getElementById('loteOrigenTransferencia');
        const loteDestinoTransferencia = document.getElementById('loteDestinoTransferencia');

        if (btnAbrirTransferenciaLotes) {
            btnAbrirTransferenciaLotes.addEventListener('click', () => {
                this.actualizarSelectProductosTransferencia();
                transferenciaLotesModal.classList.add('show');
            });
        }

        if (productoTransferencia) {
            productoTransferencia.addEventListener('change', () => {
                this.actualizarSelectLotesTransferencia(true);
                this.actualizarSelectLotesTransferencia(false);
            });
        }

        if (loteOrigenTransferencia) {
            loteOrigenTransferencia.addEventListener('change', () => {
                this.actualizarSelectLotesTransferencia(true);
            });
        }

        if (btnCancelarTransferencia) {
            btnCancelarTransferencia.addEventListener('click', () => {
                transferenciaLotesModal.classList.remove('show');
                if (transferenciaLotesForm) transferenciaLotesForm.reset();
            });
        }

        if (closeTransferenciaLotesModal) {
            closeTransferenciaLotesModal.addEventListener('click', () => {
                transferenciaLotesModal.classList.remove('show');
                if (transferenciaLotesForm) transferenciaLotesForm.reset();
            });
        }

        if (transferenciaLotesForm) {
            transferenciaLotesForm.addEventListener('submit', (e) => {
                e.preventDefault();
                if (this.transferirPaletasEntreLotes()) {
                    transferenciaLotesModal.classList.remove('show');
                    transferenciaLotesForm.reset();
                }
            });
        }

        if (cargaManualForm) {
            cargaManualForm.addEventListener('submit', (e) => {
                e.preventDefault();
                this.agregarInventarioManual();
            });
        }

        // Exportar CSV
        document.getElementById('btnExportar').addEventListener('click', () => {
            this.exportarCSV();
        });
    }

    // Utilidades
    mostrarAlerta(mensaje, tipo) {
        const alertasAnteriores = document.querySelectorAll('.alert');
        alertasAnteriores.forEach(alerta => alerta.remove());

        const alerta = document.createElement('div');
        alerta.className = `alert alert-${tipo}`;
        alerta.textContent = mensaje;
        
        const container = document.querySelector('.container');
        container.insertBefore(alerta, container.firstChild);

        setTimeout(() => {
            alerta.style.opacity = '0';
            alerta.style.transform = 'translateY(-20px)';
            setTimeout(() => alerta.remove(), 300);
        }, 3000);
    }

    editarCantidadInventario(nombreProducto) {
        const inventario = this.obtenerInventario();
        const productoLower = nombreProducto.toLowerCase().trim();
        const item = inventario[productoLower];
        
        if (!item) return;

        const nuevaCantidad = prompt(`Editar cantidad de paletas de "${nombreProducto}"\nCantidad actual: ${item.cantidad}`, item.cantidad);
        
        if (nuevaCantidad !== null && !isNaN(nuevaCantidad)) {
            const cantidad = parseInt(nuevaCantidad);
            if (cantidad >= 0) {
                item.cantidad = cantidad;
                item.ultimaActualizacion = new Date().toISOString();
                this.guardarInventario(inventario);
                this.actualizarInventario();
                this.actualizarSelectInventario();
                this.actualizarSelectProductos();
                this.actualizarVistaPrevia();
                this.mostrarAlerta('Cantidad actualizada correctamente', 'success');
            } else {
                this.mostrarAlerta('La cantidad debe ser mayor o igual a 0', 'error');
            }
        }
    }

    // Administración
    mostrarMenuAdministracion() {
        const adminModal = document.getElementById('adminModal');
        const adminLoginForm = document.getElementById('adminLoginForm');
        const adminMenu = document.getElementById('adminMenu');
        
        adminLoginForm.style.display = 'block';
        adminMenu.style.display = 'none';
        document.getElementById('adminPassword').value = '';
        adminModal.classList.add('show');
    }

    validarAccesoAdmin() {
        const password = document.getElementById('adminPassword').value;
        // Clave por defecto: ADMIN123 (puede cambiarse)
        const claveCorrecta = 'ADMIN123';
        
        if (password === claveCorrecta) {
            const adminLoginForm = document.getElementById('adminLoginForm');
            const adminMenu = document.getElementById('adminMenu');
            adminLoginForm.style.display = 'none';
            adminMenu.style.display = 'block';
            return true;
        } else {
            this.mostrarAlerta('Clave de acceso incorrecta', 'error');
            return false;
        }
    }

    agregarInventarioManual() {
        const productoId = document.getElementById('productoCargaManual').value;
        const loteProveedor = document.getElementById('loteProveedorCargaManual').value.trim().toUpperCase();
        const loteProduccion = document.getElementById('loteProduccionCargaManual').value.trim().toUpperCase();
        const cantidadPaletas = parseInt(document.getElementById('cantidadPaletasCargaManual').value);
        const observacion = document.getElementById('observacionCargaManual').value;

        if (!productoId || !loteProveedor || !loteProduccion || !cantidadPaletas || cantidadPaletas < 1) {
            this.mostrarAlerta('Por favor complete todos los campos requeridos', 'error');
            return false;
        }

        const productos = this.obtenerProductos();
        const productoCatalogo = productos.find(producto => String(producto.id) === String(productoId));
        
        if (!productoCatalogo) {
            this.mostrarAlerta('Producto no encontrado', 'error');
            return false;
        }
        const productoNombre = productoCatalogo.nombre;

        const proveedor = this.obtenerProveedores().find(item => item.id === productoCatalogo.proveedorId);
        const unidad = this.obtenerUnidadProducto(productoCatalogo);
        const registroManual = {
            producto: productoNombre,
            cantidadUnidades: cantidadPaletas,
            cantidadPaletas: unidad === 'paleta' ? cantidadPaletas : 0,
            unidad,
            loteProveedor,
            loteProduccion,
            proveedor: proveedor?.nombre || '',
            abreviacionProveedor: proveedor?.abreviacion || ''
        };
        // Cargar el producto y sus accesorios según la configuración, sin cantidades automáticas fijas.
        if (this.agregarProducto(productoNombre, cantidadPaletas, observacion, loteProveedor, loteProduccion, false, {
            proveedorId: productoCatalogo.proveedorId || '',
            proveedor: proveedor?.nombre || '',
            abreviacionProveedor: proveedor?.abreviacion || '',
            productoId: productoCatalogo.id,
            codigoProducto: productoCatalogo.codigo,
            unidad
        })) {
            this.movimientosDeComponentes(registroManual, 'recepcion');
            // Actualizar vistas
            this.actualizarInventario();
            this.actualizarSelectInventario();
            this.actualizarSelectProductos();
            this.actualizarVistaPrevia();
            this.actualizarVistaTrazabilidad();
            
            // Limpiar formulario
            document.getElementById('productoCargaManual').value = '';
            document.getElementById('loteProveedorCargaManual').value = '';
            document.getElementById('loteProduccionCargaManual').value = '';
            document.getElementById('cantidadPaletasCargaManual').value = '';
            document.getElementById('observacionCargaManual').value = '';
            
            // Cerrar modal
            document.getElementById('cargaManualModal').classList.remove('show');
            
            this.mostrarAlerta(`Producto agregado al inventario: ${cantidadPaletas} ${unidad}${cantidadPaletas === 1 ? '' : 's'} de ${productoNombre}`, 'success');
            return true;
        }

        return false;
    }

    limpiarSistema() {
        // Confirmar antes de limpiar
        const confirmacion = confirm(
            '⚠️ ADVERTENCIA: Esta acción eliminará TODO el inventario y el historial de movimientos.\n\n' +
            'Los productos del catálogo NO se eliminarán, solo se resetearán las cantidades a 0.\n\n' +
            '¿Está seguro de que desea continuar?'
        );

        if (!confirmacion) {
            return;
        }

        // Segunda confirmación para mayor seguridad
        const confirmacion2 = confirm(
            'Esta acción NO se puede deshacer.\n\n' +
            '¿Confirma que desea limpiar el sistema?'
        );

        if (!confirmacion2) {
            return;
        }

        try {
            // Limpiar inventario (dejar vacío)
            this.guardarInventario({});

            // Limpiar historial de movimientos
            this.guardarHistorial([]);

            // Actualizar todas las vistas
            this.actualizarInventario();
            this.actualizarSelectInventario();
            this.actualizarSelectProductos();
            this.actualizarSelectLotesInventario();
            this.actualizarHistorial();
            this.actualizarHistorialRecepciones();
            this.actualizarHistorialDespachos();
            this.actualizarVistaPrevia();

            // Mostrar mensaje de éxito
            this.mostrarAlerta('Sistema limpiado correctamente. Todos los valores han sido reseteados a 0.', 'success');
        } catch (error) {
            console.error('Error al limpiar el sistema:', error);
            this.mostrarAlerta('Error al limpiar el sistema: ' + error.message, 'error');
        }
    }

    exportarCSV() {
        // Verificar si SheetJS está disponible
        if (typeof XLSX === 'undefined' || !XLSX.utils || !XLSX.utils.aoa_to_sheet) {
            this.mostrarAlerta('Error: La biblioteca de Excel no está cargada correctamente. Por favor, recarga la página.', 'error');
            console.error('XLSX no está disponible:', typeof XLSX);
            return;
        }

        const inventario = this.obtenerInventario();
        const productos = this.obtenerProductos();
        const items = Object.values(inventario);
        
        if (items.length === 0) {
            this.mostrarAlerta('No hay datos para exportar', 'error');
            return;
        }

        // Preparar datos para Excel según el formato de la imagen
        const datosExcel = [];
        
        // Encabezados exactos como en la imagen
        datosExcel.push([
            'Centro',
            'Almacen',
            'Material',
            'Descripción Material',
            'U',
            'Lote',
            'Lote Pro',
            'Total',
            'Paletas',
            'TFI',
            'Proveedor',
            'Unidad inventario'
        ]);
        
        // Ordenar items por nombre de producto para agruparlos
        items.sort((a, b) => a.nombre.localeCompare(b.nombre));
        
        items.forEach(item => {
            // Si el producto tiene lotes, exportar cada lote por separado
            if (item.lotes && Object.keys(item.lotes).length > 0) {
                // Ordenar lotes por lote de producción para agruparlos
                const lotesOrdenados = Object.values(item.lotes)
                    .filter(l => l.cantidadPaletas > 0)
                    .sort((a, b) => {
                        // Ordenar primero por lote de producción, luego por lote de proveedor
                        const prodCompare = (a.loteProduccion || '').localeCompare(b.loteProduccion || '');
                        if (prodCompare !== 0) return prodCompare;
                        return (a.loteProveedor || '').localeCompare(b.loteProveedor || '');
                    });
                
                lotesOrdenados.forEach(lote => {
                    if (lote.cantidadPaletas > 0) {
                        const productoCatalogo = productos.find(p =>
                            lote.productoId != null && String(p.id) === String(lote.productoId)
                        ) ||
                            (lote.proveedorId ? this.obtenerProductoPorNombre(item.nombre, lote.proveedorId) : null) ||
                            productos.find(p => item.idProducto != null && String(p.id) === String(item.idProducto)) ||
                            productos.find(p => p.nombre === item.nombre);
                        const proveedor = this.obtenerProveedores().find(itemProveedor =>
                            String(itemProveedor.id) === String(lote.proveedorId || productoCatalogo?.proveedorId || '')
                        );
                        const totalPiezas = this.obtenerPiezasDisponiblesLote(lote, productoCatalogo);
                        const materialId = productoCatalogo ? (productoCatalogo.codigo || String(productoCatalogo.id)) : '';
                        
                        // Asegurar que los valores vacíos sean cadenas vacías, no null/undefined
                        datosExcel.push([
                            'RP06',                                    // Centro
                            '0026',                                    // Almacen
                            materialId || '',                          // Material (ID)
                            item.nombre || '',                         // Descripción Material
                            'MIL',                                     // U (Unidad)
                            lote.loteProduccion || '',                 // Lote (Lote de Producción)
                            lote.loteProveedor || '',                  // Lote Pro (Lote de Proveedor)
                            totalPiezas || 0,                          // Total (piezas, como número)
                            lote.cantidadPaletas || 0,                 // Paletas
                            '',                                        // TFI (vacío)
                            proveedor?.nombre || '',                   // Proveedor
                            this.obtenerUnidadProducto(productoCatalogo) // Unidad registrada
                        ]);
                    }
                });
            } else {
                // Si no hay lotes, exportar el total del producto (comportamiento de respaldo)
                if (item.cantidad > 0) {
                    const productoCatalogo = productos.find(p => String(p.id) === String(item.idProducto)) ||
                        productos.find(p => p.nombre === item.nombre);
                    const piezasPorPaleta = productoCatalogo ? productoCatalogo.piezasPorPaleta : 0;
                    const materialId = productoCatalogo ? (productoCatalogo.codigo || String(productoCatalogo.id)) : '';
                    const proveedor = productoCatalogo ? this.obtenerProveedores().find(itemProveedor =>
                        String(itemProveedor.id) === String(productoCatalogo.proveedorId || '')
                    ) : null;
                    const totalPiezas = this.obtenerPiezasInventario(item, productoCatalogo);
                    
                    datosExcel.push([
                        'RP06',           // Centro
                        '0026',           // Almacen
                        materialId || '', // Material (ID)
                        item.nombre || '', // Descripción Material
                        'MIL',            // U (Unidad)
                        '',               // Lote (vacío si no hay lote)
                        '',               // Lote Pro (vacío si no hay lote)
                        totalPiezas || 0, // Total (piezas, como número)
                        item.cantidad || 0, // Paletas
                        '',               // TFI (vacío)
                        proveedor?.nombre || '',
                        this.obtenerUnidadProducto(productoCatalogo)
                    ]);
                }
            }
        });

        try {
            // Verificar que datosExcel tenga el formato correcto
            if (!datosExcel || datosExcel.length === 0) {
                this.mostrarAlerta('Error: No se pudieron preparar los datos para exportar', 'error');
                return;
            }
            
            // Verificar formato de datos (debug)
            console.log('Datos a exportar:', datosExcel.slice(0, 3)); // Primeras 3 filas para debug
            console.log('Total de filas:', datosExcel.length);
            
            // Crear libro de trabajo Excel
            const wb = XLSX.utils.book_new();
            
            // Crear la hoja usando aoa_to_sheet (Array of Arrays)
            // Esta función debe distribuir cada array interno en columnas separadas
            const ws = XLSX.utils.aoa_to_sheet(datosExcel);
            
            // Verificar que la hoja se creó correctamente
            if (!ws || !ws['!ref']) {
                this.mostrarAlerta('Error: No se pudo crear la hoja de cálculo', 'error');
                console.error('Error creando hoja:', ws);
                return;
            }
            
            console.log('Rango de la hoja:', ws['!ref']);
            console.log('Primera celda A1:', ws['A1']);
            console.log('Primera celda B1:', ws['B1']);
            
            // Establecer ancho de columnas para mejor visualización
            if (!ws['!cols']) {
                ws['!cols'] = [];
            }
            ws['!cols'] = [
                { wch: 8 },   // Centro
                { wch: 8 },   // Almacen
                { wch: 12 },  // Material
                { wch: 40 },  // Descripción Material
                { wch: 5 },   // U
                { wch: 12 },  // Lote
                { wch: 12 },  // Lote Pro
                { wch: 15 },  // Total
                { wch: 10 },  // Paletas
                { wch: 8 },   // TFI
                { wch: 24 },  // Proveedor
                { wch: 18 }   // Unidad inventario
            ];
            
            const totalesPorProducto = new Map();
            const retornablesPorProveedor = new Map();
            const detalleRetornables = [];
            productos.forEach(producto => {
                const item = inventario[String(producto.nombre || '').toLowerCase().trim()];
                if (!item) return;
                const proveedor = this.obtenerProveedores().find(p => String(p.id) === String(producto.proveedorId));
                const unidades = this.obtenerExistenciaActualProducto(producto, productos);
                const lotesProducto = Object.values(item.lotes || {}).filter(lote =>
                    this.lotePerteneceAProducto(lote, item, producto, productos) &&
                    Number(lote.cantidadPaletas || lote.cantidadUnidades || 0) > 0
                );
                const piezas = lotesProducto.length
                    ? lotesProducto.reduce((total, lote) => total + this.obtenerPiezasDisponiblesLote(lote, producto), 0)
                    : this.obtenerExistenciaActualProducto(producto, productos) > 0
                        ? this.obtenerPiezasInventario(item, producto)
                        : 0;
                if (unidades <= 0 && piezas <= 0) return;
                const clave = `${producto.id}|${producto.proveedorId || ''}`;
                const resumen = totalesPorProducto.get(clave) || {
                    codigo: producto.codigo || '',
                    producto: producto.nombre,
                    proveedor: proveedor?.nombre || '',
                    unidad: this.obtenerUnidadProducto(producto),
                    unidades: 0,
                    piezas: 0,
                    lotes: 0
                };
                resumen.unidades += unidades;
                resumen.piezas += piezas;
                resumen.lotes += lotesProducto.length;
                totalesPorProducto.set(clave, resumen);

                if (!producto.componenteProveedor) return;
                const claveRetornable = `${producto.proveedorId || ''}|${producto.tipoComponente || ''}`;
                const totalProveedor = retornablesPorProveedor.get(claveRetornable) || {
                    proveedor: proveedor?.nombre || '',
                    abreviacion: proveedor?.abreviacion || '',
                    tipo: producto.tipoComponente || 'retornable',
                    unidades: 0
                };
                totalProveedor.unidades += unidades;
                retornablesPorProveedor.set(claveRetornable, totalProveedor);
                detalleRetornables.push([
                    proveedor?.nombre || 'Sin proveedor',
                    proveedor?.abreviacion || '',
                    producto.tipoComponente || 'retornable',
                    producto.codigo || '',
                    producto.nombre || '',
                    unidades
                ]);
            });

            const crearHoja = (filas, anchos) => {
                const hoja = XLSX.utils.aoa_to_sheet(filas);
                hoja['!cols'] = anchos.map(wch => ({ wch }));
                return hoja;
            };
            const hojaTotales = crearHoja([
                ['Código', 'Producto', 'Proveedor', 'Unidad', 'Unidades disponibles', 'Total piezas', 'Lotes activos'],
                ...[...totalesPorProducto.values()]
                    .sort((a, b) => a.producto.localeCompare(b.producto, 'es'))
                    .map(fila => [fila.codigo, fila.producto, fila.proveedor, fila.unidad, fila.unidades, fila.piezas, fila.lotes])
            ], [16, 40, 28, 16, 20, 18, 14]);
            const hojaRetornables = crearHoja([
                ['Proveedor', 'Abreviación', 'Tipo de retornable', 'Cantidad'],
                ...[...retornablesPorProveedor.values()]
                    .sort((a, b) => `${a.proveedor}|${a.tipo}`.localeCompare(`${b.proveedor}|${b.tipo}`, 'es'))
                    .map(fila => [fila.proveedor, fila.abreviacion, fila.tipo, fila.unidades])
            ], [32, 18, 24, 16]);
            const hojaDetalleRetornables = crearHoja([
                ['Proveedor', 'Abreviación', 'Tipo', 'Código', 'Retornable', 'Cantidad'],
                ...detalleRetornables.sort((a, b) => `${a[0]}|${a[2]}|${a[4]}`.localeCompare(`${b[0]}|${b[2]}|${b[4]}`, 'es'))
            ], [32, 18, 24, 16, 40, 16]);
            const historial = this.obtenerHistorial();
            const hojaTrazabilidad = crearHoja([
                ['Fecha', 'Tipo', 'Producto', 'Lote Proveedor', 'Lote Producción', 'Unidades', 'Unidad', 'Piezas', 'Factura', 'Pedido', 'Observaciones', 'Usuario'],
                ...historial.map(mov => [
                    mov.fecha || '',
                    mov.tipo || '',
                    mov.producto || '',
                    mov.loteProveedor || '',
                    mov.loteProduccion || '',
                    mov.cantidadUnidades ?? mov.cantidadPaletas ?? 0,
                    mov.unidad || '',
                    mov.totalPiezas || 0,
                    mov.numeroFactura || '',
                    mov.numeroPedido || '',
                    mov.observaciones || '',
                    mov.usuario || ''
                ])
            ], [22, 16, 36, 22, 22, 14, 14, 16, 20, 20, 40, 24]);

            XLSX.utils.book_append_sheet(wb, ws, 'Inventario por lote');
            XLSX.utils.book_append_sheet(wb, hojaTotales, 'Totales por producto');
            XLSX.utils.book_append_sheet(wb, hojaRetornables, 'Retornables por proveedor');
            XLSX.utils.book_append_sheet(wb, hojaDetalleRetornables, 'Detalle retornables');
            XLSX.utils.book_append_sheet(wb, hojaTrazabilidad, 'Trazabilidad');
            
            // Generar archivo y descargar
            const fecha = new Date().toISOString().split('T')[0];
            const nombreArchivo = `inventario_${fecha}.xlsx`;
            
            // Escribir y descargar el archivo
            // XLSX.writeFile genera automáticamente un archivo .xlsx
            XLSX.writeFile(wb, nombreArchivo);
            
            this.mostrarAlerta('Inventario exportado a Excel correctamente', 'success');
        } catch (error) {
            console.error('Error al exportar a Excel:', error);
            console.error('Stack trace:', error.stack);
            this.mostrarAlerta('Error al exportar el archivo: ' + error.message, 'error');
        }
    }

    cargarDatos() {
        if (!localStorage.getItem(this.storageKey)) {
            this.guardarInventario({});
        }
        if (!localStorage.getItem(this.historialKey)) {
            this.guardarHistorial([]);
        }
        if (!localStorage.getItem(this.productosKey)) {
            this.guardarProductos([]);
        }
        if (!localStorage.getItem(this.recepcionesKey)) {
            this.guardarRecepciones([]);
        }
        if (!localStorage.getItem(this.despachosKey)) {
            this.guardarDespachos([]);
        }
        if (!localStorage.getItem(this.tiposProveedorKey)) {
            this.guardarTiposProveedor(['LTF', 'VLF']);
        }
        if (!localStorage.getItem(this.choferesKey)) {
            this.guardarChoferes([]);
        }
        if (!localStorage.getItem(this.destinosKey)) {
            this.guardarDestinos([]);
        }
        if (!localStorage.getItem('usuarios_app')) {
            localStorage.setItem('usuarios_app', JSON.stringify(this.usuarios));
        }
        if (!localStorage.getItem(this.habladoresKey)) {
            localStorage.setItem(this.habladoresKey, JSON.stringify([]));
        }
        if (!localStorage.getItem(this.mapaAlmacenKey)) {
            localStorage.setItem(this.mapaAlmacenKey, JSON.stringify({ ubicaciones: [] }));
        }
        if (!localStorage.getItem(this.conteoFisicoKey)) {
            localStorage.setItem(this.conteoFisicoKey, 'null');
        }
        this.usuarios = JSON.parse(localStorage.getItem('usuarios_app') || '[]');
    }
}

// Inicializar la aplicación
let almacen;
document.addEventListener('DOMContentLoaded', () => {
    almacen = new AlmacenManager();
});
