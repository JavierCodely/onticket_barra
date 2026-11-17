// Modo Caja online del login (CLAUDE.md, reglas 48 a 56): email y
// contrasena de Supabase Auth, en #/caja-online. Con sesion abre la caja,
// nunca el panel.
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { Session, SupabaseClient } from "@supabase/supabase-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import App from "@/App"
import { LoginForm, modoDeRuta } from "@/features/auth/LoginForm"
import { almacenEnMemoria } from "@/features/barra/almacen"
import type { ApiCajaOnline } from "./api"

const SESION = { access_token: "tok", user: { id: "auth-olga" } } as unknown as Session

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
    expect(screen.getByText("Caja online (cobro con Mercado Pago)")).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText("Email"), "olga@club.com")
    await userEvent.type(screen.getByLabelText("Contraseña"), "clave-larga-1")
    await userEvent.click(screen.getByRole("button", { name: "Ingresar" }))
    expect(signInWithPassword).toHaveBeenCalledWith({ email: "olga@club.com", password: "clave-larga-1" })
  })

  it("con sesion y #/caja-online abre la Caja online, no el panel; Salir cierra la sesion", async () => {
    window.location.hash = "#/caja-online"
    const { client } = cliente(SESION)
    const api = apiFalsa()
    render(<App client={client} almacenBarra={almacenEnMemoria()} apiCajaOnline={api} />)
    expect(await screen.findByText("Caja 1 · Barra A")).toBeInTheDocument()
    expect(screen.queryByText("Clubs")).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "Salir" }))
    expect(client.auth.signOut).toHaveBeenCalled()
  })
})
