// Cambiar contrasena en Personal (admin-reset-password): solo quien entra con
// email (encargado, Caja online, Cajero Movil, Pedidos); se escribe dos veces
// y la contrasena no queda en el panel.
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import { crearClienteFalso, errorDeFuncion, SESION_DE_PRUEBA, type RespuestaFalsa } from "@/test/supabaseFalso"
import { PersonalPage } from "./PersonalPage"

const CLUB = "club-1"
const JUAN = { id: "u1", full_name: "Juan", role: "cashier", active: true, username: "juan", email: null }
const PEDIDOS = { id: "u5", full_name: "Pedidos 1", role: "orders", active: true, username: null, email: "p@club.com" }
const ENC = { id: "u3", full_name: "Encargada", role: "club_admin", active: true, username: null, email: "e@x.com" }

function cliente(extra: Record<string, RespuestaFalsa[]> = {}) {
  return crearClienteFalso(SESION_DE_PRUEBA, {
    users: [{ data: [ENC, JUAN, PEDIDOS], error: null }],
    cash_registers: [{ data: [], error: null }],
    inventory_locations: [{ data: [], error: null }],
    staff_assignments: [{ data: [], error: null }],
    ...extra,
  })
}

async function abrir(falso: ReturnType<typeof cliente>, nombre: string) {
  render(<PersonalPage client={falso.client} clubId={CLUB} />)
  await userEvent.click(await screen.findByRole("button", { name: `Cambiar contraseña de ${nombre}` }))
  return screen.findByRole("dialog")
}

describe("Personal: cambiar contraseña", () => {
  it("solo para quien entra con email: el cajero no tiene el boton", async () => {
    render(<PersonalPage client={cliente().client} clubId={CLUB} />)
    await screen.findByRole("button", { name: "Cambiar contraseña de Pedidos 1" })
    expect(screen.getByRole("button", { name: "Cambiar contraseña de Encargada" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Cambiar contraseña de Juan" })).toBeNull()
  })

  it("la cambia por admin-reset-password y avisa", async () => {
    const falso = cliente({ "fn:admin-reset-password": [{ data: { ok: true }, error: null }] })
    const dialogo = await abrir(falso, "Pedidos 1")
    await userEvent.type(within(dialogo).getByLabelText(/Contraseña nueva/), "Noche-2026!")
    await userEvent.type(within(dialogo).getByLabelText("Repetir contraseña"), "Noche-2026!")
    await userEvent.click(within(dialogo).getByRole("button", { name: "Cambiar contraseña" }))
    expect(await screen.findByText("Contraseña de Pedidos 1 cambiada. Tiene que volver a entrar con la nueva.")).toBeInTheDocument()
    expect(falso.invocaciones).toEqual([
      { nombre: "admin-reset-password", body: { club_id: CLUB, user_id: "u5", password: "Noche-2026!" } },
    ])
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("corta o distinta: no llama a la funcion", async () => {
    const falso = cliente()
    const dialogo = await abrir(falso, "Pedidos 1")
    await userEvent.type(within(dialogo).getByLabelText(/Contraseña nueva/), "corta")
    await userEvent.click(within(dialogo).getByRole("button", { name: "Cambiar contraseña" }))
    expect(await within(dialogo).findByText("La contraseña debe tener al menos 8 caracteres.")).toBeInTheDocument()
    await userEvent.type(within(dialogo).getByLabelText(/Contraseña nueva/), "Noche-2026!")
    await userEvent.type(within(dialogo).getByLabelText("Repetir contraseña"), "Otra-2026!")
    await userEvent.click(within(dialogo).getByRole("button", { name: "Cambiar contraseña" }))
    expect(await within(dialogo).findByText("Las dos contraseñas no coinciden.")).toBeInTheDocument()
    expect(falso.invocaciones).toEqual([])
  })

  it("muestra el error del servidor (encargado sobre otro encargado)", async () => {
    const falso = cliente({
      "fn:admin-reset-password": [
        errorDeFuncion(403, { error: "La contrasena de un encargado la cambia el administrador del club.", code: "prohibido" }),
      ],
    })
    const dialogo = await abrir(falso, "Encargada")
    await userEvent.type(within(dialogo).getByLabelText(/Contraseña nueva/), "Noche-2026!")
    await userEvent.type(within(dialogo).getByLabelText("Repetir contraseña"), "Noche-2026!")
    await userEvent.click(within(dialogo).getByRole("button", { name: "Cambiar contraseña" }))
    expect(await within(dialogo).findByRole("alert")).toHaveTextContent("la cambia el administrador del club")
  })
})
