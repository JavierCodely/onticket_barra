// Modo Caja online del login (CLAUDE.md, reglas 48 a 56): email y
// contrasena de Supabase Auth, en #/caja-online. Con sesion abre la caja,
// nunca el panel.
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { Session, SupabaseClient } from "@supabase/supabase-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import App from "@/App"
import { LoginForm, modoDeRuta } from "@/features/auth/LoginForm"
import { almacenEnMemoria } from "@/features/barra/almacen"
import { crearClienteFalso, SESION_DE_PRUEBA } from "@/test/supabaseFalso"
import { SesionVencida, type ApiCajaOnline } from "./api"
import type { ApiPedidos } from "@/features/pedidos/api"

function cliente(sesion: Session | null = null) {
  const signInWithPassword = vi.fn().mockResolvedValue({ error: null })
  const client = {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: sesion } }),
      onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
      signInWithPassword,
      signOut: vi.fn().mockResolvedValue({}),
    },
  } as unknown as SupabaseClient
  return { client, signInWithPassword }
}

const apiFalsa = (): ApiCajaOnline => ({
  mesas: vi.fn().mockResolvedValue([]),
  reservar: vi.fn().mockResolvedValue([]),
  cancelarReserva: vi.fn().mockResolvedValue([]),
  contexto: vi.fn().mockResolvedValue({
    persona: "Olga",
    club: "Club A",
    caja: "Caja 1",
    barra: "Barra A",
    noche_abierta: true,
    mercadopago: { conectado: true, caja_configurada: true, prueba: false },
    productos: [],
    categorias: [],
    pendiente: null,
  }),
  cotizar: vi.fn(),
  cobrar: vi.fn(),
  estado: vi.fn(),
  cancelar: vi.fn(),
  cobros: vi.fn().mockResolvedValue([]),
})

afterEach(() => {
  window.location.hash = ""
})

describe("login: modo Caja online", () => {
  it("la direccion decide el modo", () => {
    expect(modoDeRuta("#/caja-online")).toBe("caja")
    expect(modoDeRuta("#/barra")).toBe("barra")
    expect(modoDeRuta("#/club/x/ventas")).toBe("admin")
    expect(modoDeRuta("")).toBe("admin")
  })

  it("tres modos; Caja online entra con email y contraseña de Supabase Auth y deja la direccion", async () => {
    const { client, signInWithPassword } = cliente()
    render(<LoginForm client={client} onEntrarBarra={vi.fn()} />)
    const modos = screen.getByRole("group", { name: "Modo de ingreso" })
    expect(modos).toHaveTextContent("Administración")
    expect(modos).toHaveTextContent("Caja online")
    expect(modos).toHaveTextContent("Barra")
    await userEvent.click(screen.getByRole("button", { name: "Caja online" }))
    expect(window.location.hash).toBe("#/caja-online")
    expect(screen.getByText("Caja online, Cajero Móvil o Pedidos")).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText("Email"), "olga@club.com")
    await userEvent.type(screen.getByLabelText("Contraseña"), "clave-larga-1")
    await userEvent.click(screen.getByRole("button", { name: "Ingresar" }))
    expect(signInWithPassword).toHaveBeenCalledWith({ email: "olga@club.com", password: "clave-larga-1" })
  })

  // El rol decide la pantalla, nunca la direccion: administrador y encargado
  // van al panel; cualquier otra sesion de Supabase Auth (Caja online) va a
  // la caja. Sin poder averiguarlo, no se muestra ninguna de las dos.
  const ADMIN = { platform_admins: [{ data: { id: "admin-1" }, error: null }] }
  const ENCARGADO = { users: [{ data: [{ id: "u-enc" }], error: null }] }

  it("una Caja online que entra en modo Administracion va directo a su caja, sin aviso", async () => {
    const { client } = crearClienteFalso(SESION_DE_PRUEBA)
    render(<App client={client} almacenBarra={almacenEnMemoria()} apiCajaOnline={apiFalsa()} />)
    expect(await screen.findByText("Caja 1 · Barra A")).toBeInTheDocument()
    expect(window.location.hash).toBe("#/caja-online")
    expect(screen.queryByText(/Este usuario es de Caja online/)).toBeNull()
    expect(screen.queryByRole("list", { name: "Menú de Plataforma" })).toBeNull()
  })

  it("una Caja online no llega al panel cambiando la direccion (Atras, #/club/...)", async () => {
    window.location.hash = "#/caja-online"
    const { client } = crearClienteFalso(SESION_DE_PRUEBA)
    render(<App client={client} almacenBarra={almacenEnMemoria()} apiCajaOnline={apiFalsa()} />)
    expect(await screen.findByText("Caja 1 · Barra A")).toBeInTheDocument()
    for (const otra of ["", "#/club/c1/ventas", "#/barra"]) {
      act(() => {
        window.location.hash = otra
        window.dispatchEvent(new HashChangeEvent("hashchange"))
      })
      await waitFor(() => expect(window.location.hash).toBe("#/caja-online"))
      expect(screen.getByText("Caja 1 · Barra A")).toBeInTheDocument()
      expect(screen.queryByRole("list", { name: "Menú de Plataforma" })).toBeNull()
    }
  })

  it("el administrador que entra en modo Caja online va al panel", async () => {
    window.location.hash = "#/caja-online"
    const { client } = crearClienteFalso(SESION_DE_PRUEBA, ADMIN)
    const api = apiFalsa()
    render(<App client={client} almacenBarra={almacenEnMemoria()} apiCajaOnline={api} />)
    expect(await screen.findByRole("list", { name: "Menú de Plataforma" })).toBeInTheDocument()
    expect(window.location.hash).not.toBe("#/caja-online")
    expect(api.contexto).not.toHaveBeenCalled()
  })

  it("el encargado va al panel aunque la direccion diga Caja online", async () => {
    window.location.hash = "#/caja-online"
    const { client } = crearClienteFalso(SESION_DE_PRUEBA, ENCARGADO)
    const api = apiFalsa()
    render(<App client={client} almacenBarra={almacenEnMemoria()} apiCajaOnline={api} />)
    expect(await screen.findByRole("list", { name: "Menú de Plataforma" })).toBeInTheDocument()
    expect(window.location.hash).not.toBe("#/caja-online")
    expect(api.contexto).not.toHaveBeenCalled()
  })

  it("si no se puede saber el rol (sin conexion), no muestra ni el panel ni la caja", async () => {
    const { client } = crearClienteFalso(SESION_DE_PRUEBA, {
      platform_admins: [{ data: null, error: { message: "Failed to fetch" } }],
    })
    const api = apiFalsa()
    render(<App client={client} almacenBarra={almacenEnMemoria()} apiCajaOnline={api} />)
    expect(await screen.findByText(/No se pudo verificar tu usuario/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeInTheDocument()
    expect(screen.queryByRole("list", { name: "Menú de Plataforma" })).toBeNull()
    expect(api.contexto).not.toHaveBeenCalled()
  })

  it("una sesion que no es de caja (Pedidos) abre la pantalla de Pedidos, nunca el panel", async () => {
    window.location.hash = "#/caja-online"
    const { client } = crearClienteFalso(SESION_DE_PRUEBA)
    const caja = { ...apiFalsa(), contexto: vi.fn().mockRejectedValue(new SesionVencida()) }
    const pedidos: ApiPedidos = {
      contexto: vi.fn().mockResolvedValue({ persona: "Paula", club: "Club A", barra: "Barra A", noche: "n1" }),
      pedidos: vi.fn().mockResolvedValue([]),
      entregar: vi.fn(),
    }
    render(<App client={client} almacenBarra={almacenEnMemoria()} apiCajaOnline={caja} apiPedidos={pedidos} />)
    expect(await screen.findByText("Pedidos · Barra A")).toBeInTheDocument()
    expect(screen.queryByRole("list", { name: "Menú de Plataforma" })).toBeNull()
    expect(window.location.hash).toBe("#/caja-online")
  })

  it("con sesion de Caja online y #/caja-online abre la caja; Salir cierra la sesion", async () => {
    window.location.hash = "#/caja-online"
    const { client, signOut } = crearClienteFalso(SESION_DE_PRUEBA)
    render(<App client={client} almacenBarra={almacenEnMemoria()} apiCajaOnline={apiFalsa()} />)
    expect(await screen.findByText("Caja 1 · Barra A")).toBeInTheDocument()
    expect(screen.queryByText("Clubs")).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "Salir" }))
    expect(signOut).toHaveBeenCalled()
  })
})
