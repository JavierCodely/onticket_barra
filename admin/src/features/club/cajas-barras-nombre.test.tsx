// Cajas/Barras: cambiar el nombre de una barra o de una caja (el panel puede
// modificar `name` en inventory_locations y cash_registers; queda auditado).
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import { crearClienteFalso, SESION_DE_PRUEBA, type RespuestaFalsa } from "@/test/supabaseFalso"
import { CajasBarrasPage } from "./CajasBarrasPage"

const CLUB = "club-1"
const ok = (data: unknown) => ({ data, error: null })
const BARRA = { id: "b1", name: "Barra 1", kind: "bar", active: true }
const VIP = { id: "b2", name: "VIP", kind: "bar", active: true }
const CAJA = { id: "c1", name: "Caja 1", inventory_location_id: "b1", active: true, mp_external_pos_id: null }

function cliente(extra: Record<string, RespuestaFalsa[]> = {}) {
  return crearClienteFalso(SESION_DE_PRUEBA, {
    inventory_locations: [ok([BARRA, VIP])],
    cash_registers: [ok([CAJA])],
    ...extra,
  })
}

describe("Cajas y barras: cambiar el nombre", () => {
  it("barra: Editar, escribir y Guardar actualiza solo el nombre; la caja muestra el nombre nuevo", async () => {
    const falso = cliente({ inventory_locations: [ok([BARRA, VIP]), ok({ ...BARRA, name: "Barra Principal" })] })
    render(<CajasBarrasPage client={falso.client} clubId={CLUB} />)
    await userEvent.click(await screen.findByRole("button", { name: "Editar nombre de Barra 1" }))
    const campo = screen.getByLabelText("Nombre de Barra 1")
    expect(campo).toHaveValue("Barra 1")
    await userEvent.clear(campo)
    await userEvent.type(campo, "  Barra Principal ")
    await userEvent.click(screen.getByRole("button", { name: "Guardar nombre" }))

    expect(await screen.findByText("Barra Principal", { selector: "span" })).toBeInTheDocument()
    expect(screen.getByText(/Vende desde: Barra Principal/)).toBeInTheDocument()
    const escritura = falso.escrituras.find((e) => e.tabla === "inventory_locations" && e.operacion === "update")
    expect(escritura?.fila).toEqual({ name: "Barra Principal" })
    expect(escritura?.filtros).toContainEqual({ metodo: "eq", args: ["id", "b1"] })
  })

  it("caja: cambia el nombre en cash_registers", async () => {
    const falso = cliente({ cash_registers: [ok([CAJA]), ok({ ...CAJA, name: "Caja Entrada" })] })
    render(<CajasBarrasPage client={falso.client} clubId={CLUB} />)
    await userEvent.click(await screen.findByRole("button", { name: "Editar nombre de Caja 1" }))
    const campo = screen.getByLabelText("Nombre de Caja 1")
    await userEvent.clear(campo)
    await userEvent.type(campo, "Caja Entrada{Enter}")
    expect(await screen.findByText("Caja Entrada")).toBeInTheDocument()
    const escritura = falso.escrituras.find((e) => e.tabla === "cash_registers" && e.operacion === "update")
    expect(escritura?.fila).toEqual({ name: "Caja Entrada" })
    expect(escritura?.filtros).toContainEqual({ metodo: "eq", args: ["id", "c1"] })
  })

  it("nombre vacío o repetido: avisa y no cambia", async () => {
    const falso = cliente({
      inventory_locations: [
        ok([BARRA, VIP]),
        {
          data: null,
          error: { code: "23505", message: 'duplicate key value violates unique constraint "uq_inventory_locations_club_name"' },
        },
      ],
    })
    render(<CajasBarrasPage client={falso.client} clubId={CLUB} />)
    await userEvent.click(await screen.findByRole("button", { name: "Editar nombre de Barra 1" }))
    const campo = screen.getByLabelText("Nombre de Barra 1")
    await userEvent.clear(campo)
    await userEvent.click(screen.getByRole("button", { name: "Guardar nombre" }))
    expect(await screen.findByText("Ingresá el nombre.")).toBeInTheDocument()
    expect(falso.escrituras.filter((e) => e.operacion === "update")).toEqual([])

    await userEvent.type(campo, "vip")
    await userEvent.click(screen.getByRole("button", { name: "Guardar nombre" }))
    expect(await screen.findByText("Ya hay una barra con ese nombre en este club.")).toBeInTheDocument()
    expect(screen.getByLabelText("Nombre de Barra 1")).toBeInTheDocument()
  })

  it("Cancelar vuelve al nombre de antes sin guardar; sin cambios no escribe", async () => {
    const falso = cliente()
    render(<CajasBarrasPage client={falso.client} clubId={CLUB} />)
    await userEvent.click(await screen.findByRole("button", { name: "Editar nombre de VIP" }))
    await userEvent.type(screen.getByLabelText("Nombre de VIP"), " Gold")
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }))
    const lista = screen.getByRole("list", { name: "Barras" })
    expect(within(lista).getByText("VIP")).toBeInTheDocument()

    await userEvent.click(screen.getByRole("button", { name: "Editar nombre de VIP" }))
    await userEvent.click(screen.getByRole("button", { name: "Guardar nombre" }))
    expect(screen.queryByLabelText("Nombre de VIP")).not.toBeInTheDocument()
    expect(falso.escrituras.filter((e) => e.operacion === "update")).toEqual([])
  })
})
