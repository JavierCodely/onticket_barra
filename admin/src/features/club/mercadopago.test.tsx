// Configuracion > Mercado Pago (archivo 29): el Access Token y la clave del
// webhook van SOLO a la Edge Function mp-cuenta (a Vault) y no se vuelven a
// mostrar. Cajas: el codigo de la caja de Mercado Pago.
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import { crearClienteFalso, SESION_DE_PRUEBA } from "@/test/supabaseFalso"
import { CajasBarrasPage } from "./CajasBarrasPage"
import { MercadoPagoConfig } from "./MercadoPagoConfig"

const CLUB = "club-1"
const TOKEN = "APP_USR-1111111111111111-111111-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-123"
const SECRETO = "secretowebhook1234567890"
const ok = (data: unknown) => ({ data, error: null })

describe("Configuración: Mercado Pago", () => {
  it("conecta por mp-cuenta, vacía los campos y muestra la cuenta (nunca el token)", async () => {
    const falso = crearClienteFalso(SESION_DE_PRUEBA, {
      mp_accounts: [
        ok(null),
        ok({ nickname: "CLUBA", collector_id: "123456", live_mode: false, connected_at: "2026-11-17T03:00:00Z" }),
      ],
      "fn:mp-cuenta": [ok({ ok: true, webhook_url: "x" })],
    })
    render(
      <MercadoPagoConfig client={falso.client} clubId={CLUB} supabaseUrl="https://abc.supabase.co" puedeConectar />,
    )
    expect(await screen.findByText("Sin conectar")).toBeInTheDocument()
    expect(screen.getByText(`https://abc.supabase.co/functions/v1/mp-webhook?club=${CLUB}`)).toBeInTheDocument()

    expect(screen.getByLabelText(/Access Token/)).toHaveAttribute("type", "password")
    expect(screen.getByLabelText("Clave secreta del webhook")).toHaveAttribute("type", "password")
    await userEvent.type(screen.getByLabelText(/Access Token/), TOKEN)
    await userEvent.type(screen.getByLabelText("Clave secreta del webhook"), SECRETO)
    await userEvent.click(screen.getByLabelText(/credenciales de prueba/))
    await userEvent.click(screen.getByRole("button", { name: "Conectar cuenta" }))

    expect(await screen.findByTestId("cuenta-mp")).toHaveTextContent("CLUBA")
    expect(screen.getByTestId("cuenta-mp")).toHaveTextContent("Prueba")
    expect(falso.invocaciones).toEqual([
      {
        nombre: "mp-cuenta",
        body: { club_id: CLUB, accion: "conectar", access_token: TOKEN, webhook_secret: SECRETO, prueba: true },
      },
    ])
    expect(screen.getByLabelText(/Access Token/)).toHaveValue("")
    expect(screen.getByLabelText("Clave secreta del webhook")).toHaveValue("")
    expect(document.body.textContent).not.toContain(TOKEN)
    // El panel nunca escribe la cuenta directo en la base
    expect(falso.escrituras).toEqual([])
  })

  it("muestra el error de mp-cuenta (token rechazado)", async () => {
    const falso = crearClienteFalso(SESION_DE_PRUEBA, {
      mp_accounts: [ok(null)],
      "fn:mp-cuenta": [
        {
          data: null,
          error: {
            name: "FunctionsHttpError",
            context: new Response(JSON.stringify({ error: "Mercado Pago no aceptó el Access Token." }), {
              status: 400,
            }),
          },
        },
      ],
    })
    render(
      <MercadoPagoConfig client={falso.client} clubId={CLUB} supabaseUrl="https://abc.supabase.co" puedeConectar />,
    )
    await screen.findByText("Sin conectar")
    await userEvent.type(screen.getByLabelText(/Access Token/), TOKEN)
    await userEvent.type(screen.getByLabelText("Clave secreta del webhook"), SECRETO)
    await userEvent.click(screen.getByRole("button", { name: "Conectar cuenta" }))
    expect(await screen.findByText("Mercado Pago no aceptó el Access Token.")).toBeInTheDocument()
  })
})

describe("Configuración: Mercado Pago para el encargado", () => {
  it("ve la cuenta y la URL del webhook, pero no puede conectar, reemplazar ni desconectar", async () => {
    const falso = crearClienteFalso(SESION_DE_PRUEBA, {
      mp_accounts: [
        ok({ nickname: "CLUBA", collector_id: "123456", live_mode: true, connected_at: "2026-11-17T03:00:00Z" }),
      ],
    })
    render(<MercadoPagoConfig client={falso.client} clubId={CLUB} supabaseUrl="https://abc.supabase.co" />)
    expect(await screen.findByTestId("cuenta-mp")).toHaveTextContent("CLUBA")
    expect(screen.getByText(`https://abc.supabase.co/functions/v1/mp-webhook?club=${CLUB}`)).toBeInTheDocument()
    expect(screen.getByTestId("mp-solo-admin")).toHaveTextContent("Solo el administrador")
    expect(screen.queryByLabelText(/Access Token/)).toBeNull()
    expect(screen.queryByRole("button", { name: /Reemplazar|Conectar|Desconectar/ })).toBeNull()
    expect(falso.invocaciones).toEqual([])
  })
})

describe("Cajas: caja de Mercado Pago", () => {
  it("guarda el código y no acepta espacios", async () => {
    const CAJA = { id: "k1", name: "Caja 1", inventory_location_id: "l1", active: true, mp_external_pos_id: null }
    const falso = crearClienteFalso(SESION_DE_PRUEBA, {
      inventory_locations: [ok([{ id: "l1", name: "Barra A", kind: "bar", active: true }])],
      cash_registers: [ok([CAJA]), ok({ ...CAJA, mp_external_pos_id: "CAJA1" })],
    })
    render(<CajasBarrasPage client={falso.client} clubId={CLUB} />)
    const campo = await screen.findByLabelText("Caja de Mercado Pago (Caja online)")
    await userEvent.type(campo, "CA JA")
    expect(campo).toHaveValue("CAJA")
    await userEvent.clear(campo)
    await userEvent.type(campo, "CAJA1")
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }))
    expect(await screen.findByText("Guardado.")).toBeInTheDocument()
    expect(falso.escrituras.at(-1)).toMatchObject({ tabla: "cash_registers" })
  })
})
