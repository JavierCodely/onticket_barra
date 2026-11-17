// Pestañas Stock (recargar / devolver) e Historial de escaneos
// de la PWA de barra (archivo 28), con un motor falso: sin PowerSync.
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import {
  AGUA,
  BARRA_PISTA,
  BARRA_VIP,
  CORONA,
  DEPOSITO,
  FERNET,
  motorFalso,
  PEDRO,
  privadasBarraA,
  repoEnMemoria,
  SESION,
  type DatosRepo,
} from "@/test/barra"
import { ThemeProvider } from "@/features/theme/ThemeProvider"
import { almacenEnMemoria } from "./almacen"
import { BarraApp } from "./BarraApp"
import type { MotorBarra } from "./motor"

const DATOS: DatosRepo = {
  depositos: [{ id: DEPOSITO, name: "Depósito central" }],
  catalogo: [
    { id: CORONA, name: "Corona", units_per_box: 6 },
    { id: FERNET, name: "Fernet con coca", units_per_box: null },
  ],
  saldos: { [`${BARRA_VIP}:${CORONA}`]: 1, [`${DEPOSITO}:${CORONA}`]: 20, [`${BARRA_VIP}:${FERNET}`]: 4 },
}

async function montar(datos: DatosRepo = DATOS) {
  const repo = repoEnMemoria(datos)
  const motor = motorFalso(repo)
  render(
    <ThemeProvider>
      <BarraApp
        sesion={SESION}
        llaves={await privadasBarraA()}
        almacen={almacenEnMemoria({ sesion: SESION })}
        config={{ supabaseUrl: "https://sb.test", publishableKey: "pk" }}
        crearMotor={vi.fn(async () => motor as MotorBarra)}
        onSalir={vi.fn()}
      />
    </ThemeProvider>,
  )
  await screen.findByText(/Onticket · Barra VIP/)
  return repo
}

function fila(nombre: string) {
  const lista = screen.getByRole("list", { name: "Stock de la barra" })
  const item = within(lista).getByText(nombre).closest("li")
  if (!item) throw new Error(nombre)
  return within(item)
}

describe("barra: stock, recargas y devoluciones", () => {
  it("muestra una grilla de tarjetas con foto, stock en barra y en depósito", async () => {
    await montar({
      ...DATOS,
      catalogo: [
        { id: CORONA, name: "Corona", units_per_box: 6, image_url: "https://sb.test/storage/corona.webp" },
        { id: FERNET, name: "Fernet con coca", units_per_box: null },
      ],
    })
    await userEvent.click(screen.getByRole("tab", { name: "Stock" }))
    const lista = await screen.findByRole("list", { name: "Stock de la barra" })
    expect(lista.className).toContain("grid-cols-2")
    expect(await screen.findByText("Corona")).toBeInTheDocument()
    expect(fila("Corona").getByText("1")).toBeInTheDocument()
    expect(fila("Corona").getByText("20")).toBeInTheDocument()
    const tarjeta = (n: string) => within(lista).getByText(n).closest("li") as HTMLElement
    expect(tarjeta("Corona").querySelector("img")).toHaveAttribute("src", "https://sb.test/storage/corona.webp")
    // Sin foto: un ícono en su lugar
    expect(tarjeta("Fernet con coca").querySelector("img")).toBeNull()
    expect(screen.getByRole("button", { name: "Corona: 1 en la barra" })).toBeInTheDocument()
  })

  it("recarga por cajas: el stock se mueve al instante, firmada por quien está en la barra", async () => {
    const repo = await montar()
    await userEvent.click(screen.getByRole("tab", { name: "Stock" }))
    await userEvent.click(await screen.findByRole("button", { name: "Corona: 1 en la barra" }))
    const dialogo = await screen.findByRole("dialog")
    // Al tocar la tarjeta se abre en Recargar
    expect(within(dialogo).getByRole("button", { name: "Recargar" })).toHaveAttribute("aria-pressed", "true")
    await userEvent.selectOptions(within(dialogo).getByLabelText("Cargar por"), "cajas")
    await userEvent.type(within(dialogo).getByLabelText("Cantidad"), "2")
    await userEvent.click(within(dialogo).getByRole("button", { name: "Confirmar recarga" }))

    expect(await screen.findByText("Recarga registrada: Corona x 12 a la barra.")).toBeInTheDocument()
    expect(repo.recargasGuardadas).toHaveLength(1)
    expect(repo.recargasGuardadas[0]).toMatchObject({
      location_id: BARRA_VIP,
      storage_location_id: DEPOSITO,
      product_id: CORONA,
      direction: "to_bar",
      quantity: 12,
      user_id: PEDRO,
    })
    // El servidor ya movio el stock
    expect(fila("Corona").getByText("13")).toBeInTheDocument()
    expect(fila("Corona").getByText("8")).toBeInTheDocument()
    const recargas = screen.getByRole("region", { name: "Recargas de esta barra" })
    expect(within(recargas).getByText("Recarga · Corona x 12")).toBeInTheDocument()
    expect(within(recargas).queryByText("Por subir")).toBeNull()
  })

  it("no recarga más de lo que hay en el depósito ni devuelve más de lo que hay en la barra", async () => {
    const repo = await montar()
    await userEvent.click(screen.getByRole("tab", { name: "Stock" }))
    await userEvent.click(await screen.findByRole("button", { name: "Corona: 1 en la barra" }))
    let dialogo = await screen.findByRole("dialog")
    await userEvent.type(within(dialogo).getByLabelText("Cantidad"), "21")
    await userEvent.click(within(dialogo).getByRole("button", { name: "Confirmar recarga" }))
    expect(await within(dialogo).findByText("En el depósito hay 20.")).toBeInTheDocument()
    await userEvent.click(within(dialogo).getByRole("button", { name: "Cancelar" }))

    await userEvent.click(screen.getByRole("button", { name: "Fernet con coca: 4 en la barra" }))
    dialogo = await screen.findByRole("dialog")
    await userEvent.click(within(dialogo).getByRole("button", { name: "Devolver" }))
    expect(within(dialogo).getByRole("button", { name: "Devolver" })).toHaveAttribute("aria-pressed", "true")
    await userEvent.type(within(dialogo).getByLabelText("Cantidad"), "5")
    await userEvent.click(within(dialogo).getByRole("button", { name: "Confirmar devolución" }))
    expect(await within(dialogo).findByText("En la barra hay 4.")).toBeInTheDocument()
    await userEvent.clear(within(dialogo).getByLabelText("Cantidad"))
    await userEvent.type(within(dialogo).getByLabelText("Cantidad"), "4")
    await userEvent.click(within(dialogo).getByRole("button", { name: "Confirmar devolución" }))
    expect(await screen.findByText("Devolución registrada: Fernet con coca x 4 al depósito.")).toBeInTheDocument()
    expect(repo.recargasGuardadas.map((r) => [r.direction, r.quantity])).toEqual([["to_storage", 4]])
  })

  it("filtra el stock por categoría (también los productos sin categoría) y busca por nombre", async () => {
    await montar({
      ...DATOS,
      categorias: [
        { id: "cat-cerveza", name: "Cervezas" },
        { id: "cat-trago", name: "Tragos" },
        { id: "cat-vaso", name: "Vaso" },
      ],
      catalogo: [
        { id: CORONA, name: "Corona", units_per_box: 6, category_id: "cat-cerveza" },
        { id: FERNET, name: "Fernet con coca", units_per_box: null, category_id: "cat-trago" },
        { id: AGUA, name: "Agua", units_per_box: null, category_id: null },
      ],
    })
    await userEvent.click(screen.getByRole("tab", { name: "Stock" }))
    const lista = await screen.findByRole("list", { name: "Stock de la barra" })
    expect(await within(lista).findByText("Agua")).toBeInTheDocument()
    expect(within(lista).getByText("Cervezas")).toBeInTheDocument()
    const filtros = screen.getByRole("group", { name: "Filtrar por categoría" })
    // Solo las categorías que tienen productos ("Vaso" no tiene)
    expect(
      within(filtros)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Todas", "Cervezas", "Tragos", "Sin categoría"])

    await userEvent.click(within(filtros).getByRole("button", { name: "Tragos" }))
    expect(within(filtros).getByRole("button", { name: "Tragos" })).toHaveAttribute("aria-pressed", "true")
    expect(within(lista).getByText("Fernet con coca")).toBeInTheDocument()
    expect(within(lista).queryByText("Corona")).not.toBeInTheDocument()
    expect(within(lista).queryByText("Agua")).not.toBeInTheDocument()

    await userEvent.click(within(filtros).getByRole("button", { name: "Sin categoría" }))
    expect(within(lista).getByText("Agua")).toBeInTheDocument()
    expect(within(lista).queryByText("Fernet con coca")).not.toBeInTheDocument()

    await userEvent.click(within(filtros).getByRole("button", { name: "Todas" }))
    await userEvent.type(screen.getByLabelText("Buscar producto"), "cor")
    expect(within(lista).getByText("Corona")).toBeInTheDocument()
    expect(within(lista).queryByText("Agua")).not.toBeInTheDocument()
  })

  it("avisa cuando los productos tienen categoría pero las categorías no bajaron", async () => {
    await montar({ ...DATOS, catalogo: [{ id: CORONA, name: "Corona", units_per_box: 6, category_id: "cat-x" }] })
    await userEvent.click(screen.getByRole("tab", { name: "Stock" }))
    expect(await screen.findByText(/Las categorías todavía no llegaron a esta barra/)).toBeInTheDocument()
  })

  it("el filtro se ve siempre, aunque la barra todavía no tenga categorías", async () => {
    await montar()
    await userEvent.click(screen.getByRole("tab", { name: "Stock" }))
    await screen.findByText("Corona")
    const filtros = screen.getByRole("group", { name: "Filtrar por categoría" })
    expect(
      within(filtros)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Todas", "Sin categoría"])
  })

  it("sin depósito se ve la barra pero no se puede recargar", async () => {
    await montar({ ...DATOS, depositos: [] })
    await userEvent.click(screen.getByRole("tab", { name: "Stock" }))
    expect(await screen.findByText(/no tiene un depósito activo/)).toBeInTheDocument()
    expect(await screen.findByRole("button", { name: "Corona: 1 en la barra" })).toBeDisabled()
  })
})

describe("barra: historial de escaneos de la noche", () => {
  it("muestra los escaneos de todas las barras con su estado y busca por ticket", async () => {
    await montar({
      ...DATOS,
      escaneosNoche: [
        {
          id: "e1",
          ticket_number: "C1-000010",
          location_id: BARRA_VIP,
          barra: "Barra VIP",
          persona: "Pedro",
          occurred_at: "2026-11-17T02:00:00Z",
          estado: "retirado",
        },
        {
          id: "e2",
          ticket_number: "C2-000005",
          location_id: BARRA_PISTA,
          barra: "Barra Pista",
          persona: "Lola",
          occurred_at: "2026-11-17T01:50:00Z",
          estado: "duplicado",
        },
        {
          id: "e3",
          ticket_number: "C2-000007",
          location_id: BARRA_PISTA,
          barra: "Barra Pista",
          persona: "Lola",
          occurred_at: "2026-11-17T01:40:00Z",
          estado: "esperando_venta",
        },
      ],
    })
    await userEvent.click(screen.getByRole("tab", { name: "Historial" }))
    const lista = await screen.findByRole("list", { name: "Historial de escaneos" })
    expect(await within(lista).findByText("C1-000010")).toBeInTheDocument()
    expect(within(lista).getByText("Esta barra · Pedro")).toBeInTheDocument()
    expect(within(lista).getAllByText("Barra Pista · Lola")).toHaveLength(2)
    expect(within(lista).getByText("Duplicado")).toBeInTheDocument()
    expect(within(lista).getByText("Sin conexión")).toBeInTheDocument()

    await userEvent.type(screen.getByLabelText("Buscar ticket o barra"), "c2-000007")
    expect(within(lista).queryByText("C1-000010")).not.toBeInTheDocument()
    expect(within(lista).getByText("C2-000007")).toBeInTheDocument()
  })
})
