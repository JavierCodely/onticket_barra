// Mismo login, dos modos (CLAUDE.md, seccion 3 bis): Administracion (email
// + contrasena, Supabase Auth) y Barra (club + usuario + PIN, pos-login).
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { Session, SupabaseClient } from "@supabase/supabase-js"
import { describe, expect, it, vi } from "vitest"
import App from "@/App"
import { LoginForm } from "@/features/auth/LoginForm"
import { motorFalso, privadasBarraA, repoEnMemoria, SESION, LLAVE_BARRA_A, PRIVADA_BARRA_A_PRUEBA } from "@/test/barra"
import { almacenEnMemoria } from "./almacen"
import type { MotorBarra } from "./motor"

function cliente(sesion: Session | null = null) {
  const signInWithPassword = vi.fn()
  const client = {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: sesion } }),
      onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
      signInWithPassword,
      signOut: vi.fn(),
    },
  } as unknown as SupabaseClient
  return { client, signInWithPassword }
}

describe("login con modo Barra", () => {
  it("sin modo Barra el formulario es el de siempre", () => {
    render(<LoginForm client={cliente().client} />)
    expect(screen.queryByRole("group", { name: "Modo de ingreso" })).toBeNull()
    expect(screen.getByLabelText("Email")).toBeInTheDocument()
  })

  it("en modo Barra pide club, usuario y PIN, y nunca llama a Supabase Auth", async () => {
    const { client, signInWithPassword } = cliente()
    const onEntrarBarra = vi.fn(async () => "Club, usuario o PIN incorrectos.")
    render(<LoginForm client={client} onEntrarBarra={onEntrarBarra} />)
    await userEvent.click(screen.getByRole("button", { name: "Barra" }))
    expect(screen.getByRole("button", { name: "Barra" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.queryByLabelText("Email")).toBeNull()
    await userEvent.type(screen.getByLabelText("Club"), "club-a")
    await userEvent.type(screen.getByLabelText("Usuario"), "pedro")
    await userEvent.type(screen.getByLabelText("PIN"), "Ba-rr a7")
    expect(screen.getByLabelText("PIN")).toHaveValue("Barra7")
    expect(screen.getByLabelText("PIN")).toHaveAttribute("type", "password")
    await userEvent.click(screen.getByRole("button", { name: "Entrar a la barra" }))
    expect(onEntrarBarra).toHaveBeenCalledWith({ club: "club-a", usuario: "pedro", pin: "Barra7" })
    expect(await screen.findByRole("alert")).toHaveTextContent("Club, usuario o PIN incorrectos.")
    // El PIN se borra despues de cada intento
    expect(screen.getByLabelText("PIN")).toHaveValue("")
    expect(signInWithPassword).not.toHaveBeenCalled()
  })

  it("valida antes de llamar a pos-login", async () => {
    const onEntrarBarra = vi.fn()
    render(<LoginForm client={cliente().client} onEntrarBarra={onEntrarBarra} modoInicial="barra" />)
    await userEvent.type(screen.getByLabelText("PIN"), "12")
    await userEvent.click(screen.getByRole("button", { name: "Entrar a la barra" }))
    expect(screen.getByText("El PIN tiene entre 6 y 12 letras o números.")).toBeInTheDocument()
    expect(onEntrarBarra).not.toHaveBeenCalled()
  })

  it("App: el aparato con una sesion de barra guardada abre la barra, aunque haya sesion del panel", async () => {
    const almacen = almacenEnMemoria({ sesion: SESION, llaves: await privadasBarraA() })
    const motor = motorFalso(repoEnMemoria())
    render(
      <App
        client={cliente({ user: { id: "u" } } as Session).client}
        almacenBarra={almacen}
        crearMotor={async () => motor as MotorBarra}
      />,
    )
    expect(await screen.findByText(/Onticket · Barra VIP/)).toBeInTheDocument()
    expect(screen.queryByRole("list", { name: "Menú de Plataforma" })).toBeNull()
  })

  it("App: entrar en modo Barra guarda la sesion y abre la barra; Salir vuelve al login", async () => {
    const almacen = almacenEnMemoria()
    const respuesta = {
      token: "jwt",
      expira: "2999-01-01T00:00:00.000Z",
      powersync_url: "https://ps.test",
      persona: { id: SESION.persona.id, full_name: "Pedro", role: "bartender" },
      club: { id: SESION.club.id, name: "Club A" },
      location_id: SESION.barraId,
      llaves_qr: [
        {
          key_id: LLAVE_BARRA_A,
          purpose: "bar_encryption",
          algorithm: "X25519",
          private_key: PRIVADA_BARRA_A_PRUEBA,
          active: true,
        },
      ],
    }
    const f = vi.fn(async () => new Response(JSON.stringify(respuesta), { status: 200 }))
    const motor = motorFalso(repoEnMemoria())
    window.history.replaceState(null, "", "/#/barra")
    render(
      <App
        client={cliente().client}
        almacenBarra={almacen}
        configBarra={{ supabaseUrl: "https://sb.test", publishableKey: "pk", fetch: f as unknown as typeof fetch }}
        crearMotor={async () => motor as MotorBarra}
      />,
    )
    // La app instalada abre en #/barra: el login ya esta en modo Barra
    expect(await screen.findByRole("button", { name: "Barra" })).toHaveAttribute("aria-pressed", "true")
    await userEvent.type(screen.getByLabelText("Club"), "club-a")
    await userEvent.type(screen.getByLabelText("Usuario"), "pedro")
    await userEvent.type(screen.getByLabelText("PIN"), "482913")
    await userEvent.click(screen.getByRole("button", { name: "Entrar a la barra" }))
    expect(await screen.findByText(/Onticket · Barra VIP/)).toBeInTheDocument()
    expect((await almacen.leerSesion())?.token).toBe("jwt")
    expect((await almacen.leerLlaves()).has(LLAVE_BARRA_A)).toBe(true)

    await userEvent.click(screen.getByRole("button", { name: "Salir" }))
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Salir" }))
    await waitFor(() => expect(screen.getByRole("button", { name: "Entrar a la barra" })).toBeInTheDocument())
    expect(await almacen.leerSesion()).toBeNull()
  })
})
