/**
 * WashQ / KodiQuett — Configuración y Plantillas Predeterminadas
 * Define los planes de licencia, tenants iniciales, catálogo y estructura base de appState.
 */

const WASHQ_APP_VERSION = 'v6.5.0';
const WASHQ_BUILD_DATE = '05-Dic-2026';
const WASHQ_CACHE_ID = 'washq-core-v6.5.0';

const DEFAULT_TENANTS = [
      {
        id: 'cali-express',
        code: 'CALI-01',
        orgId: 'CALI-01',
        name: 'Autolavado Cali Express',
        city: 'Cali',
        address: 'Calle 5 # 38-20, Cali - Valle',
        phone: '317 015 4654',
        ownerPhone: '315 555 1234',
        active: true,
        adminPin: '1234',
        cajeroPin: '0000',
        washType: 'mixto'
      }
    ];

    let tenantsRegistry = [];
    let activeTenant = null;
    let selectedAuthRole = 'admin';

    // ==========================================================================
    // SISTEMA CENTRAL DE LICENCIAS KODIQUETT (BÁSICO / TURBO / FULL)
    // Códigos internos preservados: express -> Básico, pro -> Turbo, elite -> Full
    // ==========================================================================
    const PLAN_TIERS = {
      express: {
        id: 'express',
        name: 'WashQ Básico',
        badge: 'Plan Básico',
        allowMultiSede: false,
        maxTenants: 1,
        maxDevices: 2,
        maxWashers: 3,
        maxServices: 5,
        maxPaymentMethods: 2,
        maxExpenseCategories: 5,
        historyMaxDays: 7,
        allowThermalPrinter: true,
        allowCajero: false,
        allowOverview: false,
        allowBayPerformance: false,
        allowExcelExport: false,
        allowWhatsAppReport: true,
        whatsappReducedMode: true,
        allowCloudSync: false,
        allowCustomerFields: false,
        allowBackup: false,
        allowInactivityLock: false,
        allowBusinessNameEdit: false,
        allowWasherEdit: false,
        description: 'Plan Básico (1 Sede, 2 Equipos, Hasta 3 Operarios y 5 Servicios)'
      },
      pro: {
        id: 'pro',
        name: 'WashQ Turbo',
        badge: 'Plan Turbo',
        allowMultiSede: true,
        maxTenants: 3,
        maxDevices: 3,
        maxWashers: 5,
        maxServices: 10,
        maxPaymentMethods: 5,
        maxExpenseCategories: 10,
        historyMaxDays: 0,
        allowThermalPrinter: true,
        allowCajero: true,
        allowOverview: true,
        allowBayPerformance: false,
        allowExcelExport: true,
        allowWhatsAppReport: true,
        whatsappReducedMode: false,
        allowCloudSync: true,
        allowCustomerFields: true,
        allowBackup: true,
        allowInactivityLock: false,
        allowBusinessNameEdit: true,
        allowWasherEdit: true,
        description: 'Plan Turbo (Hasta 3 Sedes, 3 Equipos, 5 Operarios, Resumen, Excel y Backup)'
      },
      elite: {
        id: 'elite',
        name: 'WashQ Full',
        badge: 'Plan Full (Ilimitado)',
        allowMultiSede: true,
        maxTenants: 999,
        maxDevices: 5,
        maxWashers: 999,
        maxServices: 999,
        maxPaymentMethods: 999,
        maxExpenseCategories: 999,
        historyMaxDays: 0,
        allowThermalPrinter: true,
        allowCajero: true,
        allowOverview: true,
        allowBayPerformance: true,
        allowExcelExport: true,
        allowWhatsAppReport: true,
        whatsappReducedMode: false,
        allowCloudSync: true,
        allowCustomerFields: true,
        allowBackup: true,
        allowInactivityLock: true,
        allowBusinessNameEdit: true,
        allowWasherEdit: true,
        description: 'Plan Full Vitalicio (5 Equipos/Sede, Ilimitado, Rendimiento y Bloqueo)'
      }
    };



    const DEFAULT_CONFIG = {
      businessName: 'WASHQ • AUTOLAVADO EXPRESS',
      address: 'Calle 5 # 38-20, Cali - Valle',
      phone: '317 015 4654',
      ownerPhone: '315 555 1234',
      footerText: '¡Gracias por su visita! Cuidamos su vehículo.',
      lockTimeoutMinutes: 5,
      washType: 'mixto',
      printerWidth: '58',
      allowCajeroOrderEdit: true
    };

    const DEFAULT_SERVICES = [
      { id: 's_m1', type: 'moto', name: 'Lavado Sencillo Moto', price: 12000, duration: 20, commType: 'porcentaje', commVal: 40 },
      { id: 's_c1', type: 'carro', name: 'Lavado Sencillo (Solo Por Fuera)', price: 18000, duration: 25, commType: 'porcentaje', commVal: 40 },
      { id: 's_c2', type: 'carro', name: 'Lavado General (Interior + Exterior)', price: 26000, duration: 40, commType: 'porcentaje', commVal: 40 },
      { id: 's_suv1', type: 'suv', name: 'Lavado General SUV / Camioneta', price: 35000, duration: 50, commType: 'porcentaje', commVal: 40 },
      { id: 's_t1', type: 'taxi', name: 'Lavado Exprés Taxi', price: 16000, duration: 20, commType: 'porcentaje', commVal: 40 },
      { id: 's_m2', type: 'moto', name: 'Lavado Especial + Silicona', price: 18000, duration: 30, commType: 'porcentaje', commVal: 40 },
      { id: 's_m3', type: 'moto', name: 'Desengrase Motor + Detailing', price: 32000, duration: 45, commType: 'porcentaje', commVal: 40 },
      { id: 's_c3', type: 'carro', name: 'Lavado Full + Motor + Chasis', price: 45000, duration: 60, commType: 'porcentaje', commVal: 40 },
      { id: 's_suv2', type: 'suv', name: 'Lavado Full + Motor SUV', price: 60000, duration: 75, commType: 'porcentaje', commVal: 40 }
    ];

    const DEFAULT_WASHERS = [
      { id: 'w_1', name: 'Carlos Murillo', phone: '312 456 7890', pin: '1111', active: true },
      { id: 'w_2', name: 'Andrés Valencia', phone: '318 654 3210', pin: '2222', active: true },
      { id: 'w_3', name: 'Jhon Alexander Gómez', phone: '310 987 6543', pin: '3333', active: true }
    ];

    const DEFAULT_PAYMENT_METHODS = [
      { id: 'pm_efectivo', name: 'Efectivo', icon: 'efectivo' },
      { id: 'pm_nequi', name: 'Nequi', icon: 'nequi' },
      { id: 'pm_daviplata', name: 'Daviplata', icon: 'daviplata' },
      { id: 'pm_transf', name: 'Bancolombia Transferencia', icon: 'bancolombia' }
    ];

    const DEFAULT_EXPENSE_CATEGORIES = [
      'Insumos de Lavado',
      'Alimentación & Refrigerios',
      'Mantenimiento de Máquinas',
      'Servicios Públicos',
      'Arriendo del Local / Lote',
      'Nómina Fija',
      'Publicidad & Redes',
      'Varios / Imprevistos'
    ];

    const DEFAULT_ROLES = [
      { id: 'admin', name: 'Administrador', icon: 'admin', pin: '1234' },
      { id: 'cajero', name: 'Cajero', icon: 'cajero', pin: '0000' },
      { id: 'operario', name: 'Operario', icon: 'operario', pin: '' }
    ];

    // Estado Global
    let appState = {
      config: { ...DEFAULT_CONFIG },
      services: [...DEFAULT_SERVICES],
      washers: [...DEFAULT_WASHERS],
      paymentMethods: [...DEFAULT_PAYMENT_METHODS],
      expenseCategories: [...DEFAULT_EXPENSE_CATEGORIES],
      roles: [...DEFAULT_ROLES],
      currentRole: 'admin',
      pendingRoleSwitch: null,
      orders: [],
      expenses: [],
      selectedVehicleType: 'carro',
      selectedServiceId: null
    };
