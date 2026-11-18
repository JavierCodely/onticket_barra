// Ayudas para las pruebas de la PWA de barra: tickets firmados y cifrados
// de verdad con las llaves de qr/vectores.json, un repositorio en memoria
// y un motor sin PowerSync.
import textoVectores from "../../../qr/vectores.json?raw"
import {
  firmarYCifrar,
  importarPrivadaBarra,
  importarPrivadaFirma,
  type ContenidoTicket,
  type LlaveQrPublica,
} from "@/lib/qr"
import type { EstadoSync, MotorBarra } from "@/features/barra/motor"
import type {
  Deposito,
  EscaneoNoche,
  FilaRecarga,
  FilaSustitucion,
  ItemVenta,
  PedidoRetiro,
  ProductoLocal,
  RecargaNoche,
  RepositorioBarra,
} from "@/features/barra/repositorio"
import { RechazoBarra, SinConexion } from "@/features/barra/repositorio-online"
import type { SesionBarra } from "@/features/barra/sesion"

type LlaveVector = LlaveQrPublica & { nombre: string; private_key_solo_prueba: string }
const vectores = JSON.parse(textoVectores) as { llaves: LlaveVector[] }
const llave = (nombre: string) => {
  const l = vectores.llaves.find((k) => k.nombre === nombre)
  if (!l) throw new Error(nombre)
  return l
}

export const CLUB_A = "11111111-1111-4111-8111-111111111111"
export const CAJA_A1 = "a1000000-0000-4000-8000-0000000000a1"
export const BARRA_VIP = "b0000000-0000-4000-8000-0000000000b1"
export const BARRA_PISTA = "b0000000-0000-4000-8000-0000000000b2"
export const PEDRO = "30000000-0000-4000-8000-000000000003"
export const CORONA = "40000000-0000-4000-8000-000000000001"
export const FERNET = "40000000-0000-4000-8000-000000000002"
export const AGUA = "40000000-0000-4000-8000-000000000003"
export const COMBO = "40000000-0000-4000-8000-0000000000c1"
export const VENTA = "60000000-0000-4000-8000-000000000001"
export const DEPOSITO = "d0000000-0000-4000-8000-0000000000d1"

export const LLAVES_PUBLICAS_A: LlaveQrPublica[] = vectores.llaves
  .filter((k) => k.club_id === CLUB_A)
  .map(({ nombre: _n, private_key_solo_prueba: _p, ...k }) => k)

// Escalar X25519 de prueba (qr/vectores.json): no es un secreto real.
export const PRIVADA_BARRA_A_PRUEBA = llave("barra_club_a").private_key_solo_prueba
export const LLAVE_BARRA_A = llave("barra_club_a").id

export async function privadasBarraA(): Promise<Map<string, CryptoKey>> {
  const b = llave("barra_club_a")
  return new Map([[b.id, await importarPrivadaBarra(b.private_key_solo_prueba)]])
}

export const SESION: SesionBarra = {
  token: "token-de-prueba",
  expira: "2999-01-01T00:00:00.000Z",
  powersyncUrl: "https://powersync.test",
  persona: { id: PEDRO, nombre: "Pedro" },
  club: { id: CLUB_A, nombre: "Club A", slug: "club-a" },
  usuario: "pedro",
  barraId: BARRA_VIP,
}

export function contenido(cambios: Partial<ContenidoTicket> = {}): ContenidoTicket {
  return {
    signingKeyId: llave("firma_caja_a1").id,
    clubId: CLUB_A,
    saleId: VENTA,
    cashRegisterId: CAJA_A1,
    ticketNumber: "C1-000042",
    totalCentavos: 1850000,
    createdAtMs: Date.parse("2026-11-16T02:30:00.000Z"),
    items: [
      { productId: CORONA, quantity: 2 },
      { productId: FERNET, quantity: 1 },
    ],
    ...cambios,
  }
}

export async function ticket(cambios: Partial<ContenidoTicket> = {}, firma = "firma_caja_a1"): Promise<string> {
  const barra = llave("barra_club_a")
  return firmarYCifrar(contenido(cambios), {
    firmaPrivada: await importarPrivadaFirma(llave(firma).private_key_solo_prueba),
    barraKeyId: barra.id,
    barraPublica: barra.public_key,
  })
}

export const AHORA = new Date("2026-11-16T03:00:00.000Z")

// Una venta que ya llego al servidor.
export type VentaServidor = {
  id: string
  cash_register_id: string
  ticket_number: string
  total: string
  status: string
  delivered_at: string | null
  delivered_by_user_id: string | null
}

export type DatosRepo = {
  ventas?: VentaServidor[]
  // Retiros que ya estaban en el servidor (de esta u otra barra).
  retiros?: { sale_id: string; occurred_at: string; barra: string | null; persona: string | null }[]
  items?: Record<string, ItemVenta[]>
  productos?: ProductoLocal[]
  noche?: boolean
  depositos?: Deposito[]
  // Productos del stock: nombre, unidades por caja, categoria y foto.
  catalogo?: {
    id: string
    name: string
    units_per_box: number | null
    category_id?: string | null
    image_url?: string | null
  }[]
  categorias?: { id: string; name: string }[]
  // Saldos del servidor, por "ubicacion:producto".
  saldos?: Record<string, number>
  recargas?: RecargaNoche[]
  escaneosNoche?: EscaneoNoche[]
  // Simula la barra sin internet: toda llamada al servidor falla.
  sinConexion?: boolean
  // Simula que el servidor no acepta la firma del ticket (422 ticket_invalido).
  servidorRechazaTicket?: boolean
}

export type RetiroGuardado = PedidoRetiro & { location_id: string; venta_conocida: boolean }

export type RepoEnMemoria = RepositorioBarra & {
  retirosGuardados: RetiroGuardado[]
  sustitucionesGuardadas: FilaSustitucion[]
  recargasGuardadas: FilaRecarga[]
  refrescos: number
}

// Repositorio en memoria que hace lo mismo que la Edge Function barra.
export function repoEnMemoria(d: DatosRepo = {}): RepoEnMemoria {
  const retirosGuardados: RetiroGuardado[] = []
  const sustitucionesGuardadas: FilaSustitucion[] = []
  const recargasGuardadas: FilaRecarga[] = []
  const saldos: Record<string, number> = { ...(d.saldos ?? {}) }
  const nombres = new Map([
    [CORONA, "Corona"],
    [FERNET, "Fernet con coca"],
    [AGUA, "Agua"],
    [COMBO, "Combo previa"],
  ])
  const barras = new Map([
    [BARRA_VIP, "Barra VIP"],
    [BARRA_PISTA, "Barra Pista"],
  ])
  const online = async () => {
    if (d.sinConexion) throw new SinConexion()
  }
  const repo: RepoEnMemoria = {
    retirosGuardados,
    sustitucionesGuardadas,
    recargasGuardadas,
    refrescos: 0,
    refrescar: async () => {
      await online()
      repo.refrescos++
    },
    llavesPublicas: async (clubId) => LLAVES_PUBLICAS_A.filter((k) => k.club_id === clubId),
    nombreCaja: async (id) => (id === CAJA_A1 ? "Caja 1" : null),
    nombreBarra: async (id) => barras.get(id) ?? null,
    nombresProductos: async (ids) =>
      new Map(ids.filter((i) => nombres.has(i)).map((i) => [i, nombres.get(i) as string])),
    hayNocheAbierta: async () => d.noche ?? true,
    retirar: async (p) => {
      await online()
      if (d.servidorRechazaTicket) throw new RechazoBarra("Ticket inválido: firma_invalida.", "ticket_invalido")
      const venta = d.ventas?.find((v) => v.id === p.sale_id) ?? null
      const conocida = venta !== null
      const mismo = retirosGuardados.find((r) => r.id === p.id)
      if (mismo) return { resultado: mismo.venta_conocida ? "retirado" : "sin_conexion", venta_conocida: conocida }
      const previos = [
        ...(d.retiros ?? []).filter((r) => r.sale_id === p.sale_id),
        ...retirosGuardados
          .filter((r) => r.sale_id === p.sale_id)
          .map((r) => ({ occurred_at: r.occurred_at, barra: barras.get(r.location_id) ?? null, persona: "Pedro" })),
      ]
      if (previos.length > 0) {
        const { occurred_at, barra, persona } = previos[0]
        return { resultado: "ya_retirado", previo: { occurred_at, barra, persona }, venta_conocida: conocida }
      }
      if (venta && venta.status === "delivered") {
        return {
          resultado: "ya_retirado",
          previo: { occurred_at: venta.delivered_at ?? p.occurred_at, barra: null, persona: null },
          venta_conocida: true,
        }
      }
      retirosGuardados.push({ ...p, location_id: BARRA_VIP, venta_conocida: conocida })
      return { resultado: conocida ? "retirado" : "sin_conexion", venta_conocida: conocida }
    },
    itemsDeVenta: async (id) => {
      await online()
      return d.items?.[id] ?? []
    },
    productosParaEntregar: async () => d.productos ?? [],
    registrarSustitucion: async (s) => {
      await online()
      sustitucionesGuardadas.push(s)
    },
    depositos: async () => d.depositos ?? [],
    categorias: async () => d.categorias ?? [],
    stockBarra: async (barraId, depositoId) => {
      await online()
      return (d.catalogo ?? []).map((p) => ({
        product_id: p.id,
        name: p.name,
        category_id: p.category_id ?? null,
        image_url: p.image_url ?? null,
        units_per_box: p.units_per_box,
        en_barra: saldos[`${barraId}:${p.id}`] ?? 0,
        en_deposito: depositoId ? (saldos[`${depositoId}:${p.id}`] ?? 0) : null,
        pendiente: 0,
      }))
    },
    // Como la base: mueve el stock al instante.
    registrarRecarga: async (r) => {
      await online()
      recargasGuardadas.push(r)
      const q = r.direction === "to_bar" ? r.quantity : -r.quantity
      saldos[`${r.location_id}:${r.product_id}`] = (saldos[`${r.location_id}:${r.product_id}`] ?? 0) + q
      saldos[`${r.storage_location_id}:${r.product_id}`] = (saldos[`${r.storage_location_id}:${r.product_id}`] ?? 0) - q
    },
    recargasDeLaNoche: async (barraId, n) => {
      await online()
      return [
        ...[...recargasGuardadas]
          .reverse()
          .filter((r) => r.location_id === barraId)
          .map((r) => ({
            id: r.id,
            product_name: nombres.get(r.product_id) ?? "Producto",
            direction: r.direction,
            quantity: r.quantity,
            persona: "Pedro",
            occurred_at: r.occurred_at,
            por_subir: false,
          })),
        ...(d.recargas ?? []),
      ].slice(0, n)
    },
    escaneosDeLaNoche: async (n) => {
      await online()
      return [
        ...[...retirosGuardados].reverse().map((r): EscaneoNoche => ({
          id: r.id,
          ticket_number: r.qr_ticket_number,
          location_id: r.location_id,
          barra: barras.get(r.location_id) ?? null,
          persona: "Pedro",
          occurred_at: r.occurred_at,
          estado: r.venta_conocida ? "retirado" : "esperando_venta",
        })),
        ...(d.escaneosNoche ?? []),
      ].slice(0, n)
    },
  }
  return repo
}

export function ventaConocida(cambios: Partial<VentaServidor> = {}): VentaServidor {
  return {
    id: VENTA,
    cash_register_id: CAJA_A1,
    ticket_number: "C1-000042",
    total: "18500.00",
    status: "pending",
    delivered_at: null,
    delivered_by_user_id: null,
    ...cambios,
  }
}

export type MotorFalso = MotorBarra & { cambiarEstado(e: Partial<EstadoSync>): void; cerrado: boolean; subidas: number }

export function motorFalso(repo: RepositorioBarra, estado: Partial<EstadoSync> = {}, subeTodo = true): MotorFalso {
  let actual: EstadoSync = {
    conectado: true,
    conectando: false,
    sincronizado: true,
    ultimaSync: AHORA.toISOString(),
    pendientes: 0,
    errorSubida: null,
    ...estado,
  }
  const oyentes = new Set<() => void>()
  const m: MotorFalso = {
    repo,
    cerrado: false,
    subidas: 0,
    estado: () => actual,
    suscribir(f) {
      oyentes.add(f)
      return () => oyentes.delete(f)
    },
    conectar: async () => {},
    subirAhora: async () => {
      m.subidas++
      if (subeTodo) m.cambiarEstado({ pendientes: 0 })
      return actual.pendientes === 0
    },
    cerrar: async () => {
      m.cerrado = true
    },
    soltar: async () => {},
    cambiarEstado(e) {
      actual = { ...actual, ...e }
      for (const f of oyentes) f()
    },
  }
  return m
}
