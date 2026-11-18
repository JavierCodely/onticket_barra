// Cambiar PIN en Personal (admin-reset-pin): solo cajero, Caja RRPP y barra;
// el PIN se escribe dos veces, se valida como el alta y levanta el bloqueo.
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import { crearClienteFalso, errorDeFuncion, SESION_DE_PRUEBA, type RespuestaFalsa } from "@/test/supabaseFalso"
import { PersonalPage } from "./PersonalPage"

const CLUB = "club-1"
const JUAN = { id: "u1", full_name: "Juan", role: "cashier", active: true, username: "juan", email: null }
const LUCIA = { id: "u2", full_name: "Lucía", role: "bartender", active: true, username: "lucia", email: null }
const ENC = { id: "u3", full_name: "Encargada", role: "club_admin", active: true, username: null, email: "e@x.com" }

function cliente(extra: Record<string, RespuestaFalsa[]> = {}) {
  return crearClienteFalso(SESION_DE_PRUEBA, {
    users: [{ data: [ENC, JUAN, LUCIA], error: null }],
    "rpc:club_staff_status": [{ data: [{ user_id: "u2", is_locked: true }], error: null }],
    cash_registers: [{ data: [], error: null }],
    inventory_locations: [{ data: [], error: null }],
    staff_assignments: [{ data: [], error: null }],
    ...extra,
  })
}

async function abrir(falso: ReturnType<typeof cliente>, nombre: string) {
  render(<PersonalPage client={falso.client} clubId={CLUB} />)
  await userEvent.click(await screen.findByRole("button", { name: `Cambiar PIN de ${nombre}` }))
  return screen.findByRole("dialog")
}

describe("Personal: cambiar PIN", () => {
  it("solo para quien entra con PIN: el encargado no tiene el boton", async () => {
    render(<PersonalPage client={cliente().client} clubId={CLUB} />)
    await screen.findByRole("button", { name: "Cambiar PIN de Juan" })
    expect(screen.getByRole("button", { name: "Cambiar PIN de Lucía" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Cambiar PIN de Encargada" })).toBeNull()
  })

  it("va por admin-reset-pin, levanta el bloqueo en la lista y avisa del posnet sin conexion", async () => {
    const falso = cliente({ "fn:admin-reset-pin": [{ data: { ok: true, desbloqueado: true }, error: null }] })
    const filaLucia = async () => (await screen.findByText("Lucía")).closest("tr") as HTMLElement
    const dialogo = await abrir(falso, "Lucía")
    expect(within(await filaLucia()).getByText("Bloqueado por intentos")).toBeInTheDocument()
    expect(dialogo).toHaveTextContent('entra como "lucia"')
    await userEvent.type(within(dialogo).getByLabelText("PIN nuevo (6 a 12 letras o números)"), "583920")
    await userEvent.type(within(dialogo).getByLabelText("Repetir PIN"), "583920")
    await userEvent.click(within(dialogo).getByRole("button", { name: "Cambiar PIN" }))
    expect(await screen.findByText(/PIN de Lucía cambiado y bloqueo levantado/)).toHaveTextContent(/posnet sin conexión/)
    expect(falso.invocaciones).toEqual([{ nombre: "admin-reset-pin", body: { club_id: CLUB, user_id: "u2", pin: "583920" } }])
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(within(await filaLucia()).getByText("Activo")).toBeInTheDocument()
    // El PIN no queda escrito en ningun lado de la pagina
    expect(document.body.innerHTML).not.toContain("583920")
  })

  it("valida antes de llamar: largo, trivial y que los dos coincidan", async () => {
    const falso = cliente()
    const dialogo = await abrir(falso, "Juan")
    const pin = within(dialogo).getByLabelText("PIN nuevo (6 a 12 letras o números)")
    const rep = within(dialogo).getByLabelText("Repetir PIN")
    const enviar = within(dialogo).getByRole("button", { name: "Cambiar PIN" })

    await userEvent.type(pin, "1a-3 4")
    expect(pin).toHaveValue("1a34")
    await userEvent.click(enviar)
    expect(within(dialogo).getByText("El PIN debe tener entre 6 y 12 letras o números.")).toBeInTheDocument()

    await userEvent.clear(pin)
    await userEvent.type(pin, "123456")
    await userEvent.click(enviar)
    expect(within(dialogo).getByText(/demasiado fácil/)).toBeInTheDocument()

    await userEvent.clear(pin)
    await userEvent.type(pin, "583920")
    await userEvent.type(rep, "583921")
    await userEvent.click(enviar)
    expect(within(dialogo).getByText("Los dos PIN no coinciden.")).toBeInTheDocument()
    expect(falso.invocaciones).toEqual([])
  })

  it("muestra el error del servidor y, si la funcion no esta publicada, lo dice", async () => {
    const falso = cliente({
      "fn:admin-reset-pin": [
        errorDeFuncion(400, { error: "Datos invalidos.", errores: { pin: "El PIN es demasiado facil de adivinar." } }),
        errorDeFuncion(404, {}),
      ],
    })
    const dialogo = await abrir(falso, "Juan")
    const llenar = async () => {
      await userEvent.type(within(dialogo).getByLabelText("PIN nuevo (6 a 12 letras o números)"), "583920")
      await userEvent.type(within(dialogo).getByLabelText("Repetir PIN"), "583920")
      await userEvent.click(within(dialogo).getByRole("button", { name: "Cambiar PIN" }))
    }
    await llenar()
    expect(await within(dialogo).findByRole("alert")).toHaveTextContent("El PIN es demasiado facil de adivinar.")
    await llenar()
    await waitFor(() => expect(within(dialogo).getByRole("alert")).toHaveTextContent("Falta desplegarla en Supabase"))
  })
})
