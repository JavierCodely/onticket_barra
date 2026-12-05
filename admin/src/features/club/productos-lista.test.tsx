// Productos: buscar, ordenar, ocultar inhabilitados, margen, stock con color,
// boton Cargar visible y tarjetas en el telefono (regla 28).
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it } from "vitest"
import { crearClienteFalso, SESION_DE_PRUEBA } from "@/test/supabaseFalso"
import { ProductosPage } from "./ProductosPage"

const CLUB = "club-1"
const VASO = { id: "cat-vaso", name: "Vaso", sort_order: 0, active: true }
const DEPOSITO = { id: "dep-1", name: "Depósito", kind: "storage", active: true }
const FERNET = { id: "p1", name: "Fernét", sku: "FER-750", category_id: "cat-vaso", cost: 1500, price: 6500, active: true, units_per_box: null }
const CERVEZA = { id: "p2", name: "Cerveza", sku: null, category_id: null, cost: 1000, price: 2000, active: true, units_per_box: 24 }
const AGUA = { id: "p3", name: "Agua", sku: null, category_id: null, cost: 300, price: 1500, active: true, units_per_box: null }
const VINO = { id: "p4", name: "Vino", sku: null, category_id: null, cost: 4000, price: 3000, active: false, units_per_box: null }

function cliente() {
  return crearClienteFalso(SESION_DE_PRUEBA, {
    products: [{ data: [AGUA, CERVEZA, FERNET, VINO], error: null }],
    product_categories: [{ data: [VASO], error: null }],
    inventory_locations: [{ data: [DEPOSITO], error: null }],
    inventory_balances: [
      {
        data: [
          { location_id: "dep-1", product_id: "p1", quantity: 100 },
          { location_id: "dep-1", product_id: "p2", quantity: 10 },
        ],
        error: null,
      },
    ],
  })
}

const nombres = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((f) => within(f).getAllByText(/./)[0].textContent)

const anchoOriginal = window.innerWidth
afterEach(() => {
  window.innerWidth = anchoOriginal
})

describe("Productos: buscar, ordenar y ocultar", () => {
  it("busca por nombre (sin tildes) o SKU; sin resultados lo dice", async () => {
    render(<ProductosPage client={cliente().client} clubId={CLUB} />)
    await screen.findByText("Fernét")
    const buscar = screen.getByRole("searchbox", { name: "Buscar producto" })
    await userEvent.type(buscar, "fernet")
    expect(nombres()).toEqual(["Fernét"])
    await userEvent.clear(buscar)
    await userEvent.type(buscar, "fer-7")
    expect(nombres()).toEqual(["Fernét"])
    await userEvent.clear(buscar)
    await userEvent.type(buscar, "whisky")
    expect(screen.getByText("Ningún producto coincide con la búsqueda.")).toBeInTheDocument()
  })

  it("ordena por nombre, stock, precio y margen; oculta los inhabilitados", async () => {
    render(<ProductosPage client={cliente().client} clubId={CLUB} />)
    await screen.findByText("Fernét")
    expect(nombres()).toEqual(["Agua", "Cerveza", "Fernét", "Vino"])
    const orden = screen.getByLabelText("Ordenar")
    await userEvent.selectOptions(orden, "stock")
    expect(nombres()).toEqual(["Agua", "Vino", "Cerveza", "Fernét"])
    await userEvent.selectOptions(orden, "precio")
    expect(nombres()).toEqual(["Fernét", "Vino", "Cerveza", "Agua"])
    await userEvent.selectOptions(orden, "margen")
    expect(nombres()).toEqual(["Fernét", "Agua", "Cerveza", "Vino"])
    await userEvent.click(screen.getByRole("switch", { name: "Ocultar inhabilitados" }))
    expect(nombres()).not.toContain("Vino")
  })
})

describe("Productos: margen y stock a la vista", () => {
  it("margen en $ y %, negativo en rojo; stock Sin stock, bajo (menos de una caja) y normal", async () => {
    render(<ProductosPage client={cliente().client} clubId={CLUB} />)
    await screen.findByText("Fernét")
    const fila = (n: string) => screen.getByText(n).closest("tr") as HTMLElement
    expect(within(fila("Fernét")).getByText("$5.000,00")).toBeInTheDocument()
    expect(within(fila("Fernét")).getByText("76,9 %")).toBeInTheDocument()
    expect(within(fila("Vino")).getByText("-$1.000,00").closest("div")?.parentElement).toHaveClass("text-destructive")

    const estado = (n: string) => within(fila(n)).getByTitle(/stock/i)
    expect(estado("Agua")).toHaveAttribute("data-estado", "sin")
    expect(estado("Agua")).toHaveTextContent("Sin stock")
    // Cerveza viene por caja de 24 y hay 10: stock bajo.
    expect(estado("Cerveza")).toHaveAttribute("data-estado", "bajo")
    expect(estado("Fernét")).toHaveAttribute("data-estado", "ok")
    expect(estado("Fernét")).toHaveTextContent("100")
  })

  it("el boton Cargar abre Cargar deposito; un inhabilitado no lo tiene", async () => {
    render(<ProductosPage client={cliente().client} clubId={CLUB} />)
    await screen.findByText("Fernét")
    expect(screen.queryByRole("button", { name: "Cargar depósito de Vino" })).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "Cargar depósito de Cerveza" }))
    expect(await screen.findByRole("dialog", { name: /Cargar depósito: Cerveza/ })).toBeInTheDocument()
  })
})

describe("Productos: anchos de pantalla (regla 28)", () => {
  it.each([375, 768, 1280])("a %i px: tarjetas o tabla con scroll propio, sin salirse, botones de 44 px", async (ancho) => {
    window.innerWidth = ancho
    render(<ProductosPage client={cliente().client} clubId={CLUB} />)
    await screen.findAllByText("Fernét")
    const lista = screen.getByRole("region", { name: "Lista de productos" })
    if (ancho < 768) {
      expect(within(lista).getByTestId("productos-tarjetas")).toBeInTheDocument()
      expect(within(lista).queryByRole("table")).toBeNull()
      // Cada boton de la tarjeta tiene area tactil de 44 px.
      for (const b of within(lista).getAllByRole("button")) expect(b.className).toMatch(/min-h-11|size-11/)
    } else {
      // La tabla se desplaza dentro de su contenedor, nunca la pagina.
      expect(within(lista).getByRole("table").parentElement?.className).toContain("overflow-x-auto")
    }
    // Buscar y ordenar siguen ahi en todos los anchos (ninguna funcion desaparece).
    expect(screen.getByRole("searchbox", { name: "Buscar producto" })).toBeInTheDocument()
    expect(screen.getByLabelText("Ordenar")).toBeInTheDocument()
  })
})

describe("Productos: tarjetas en el telefono", () => {
  it("a 375 px muestra tarjetas (sin tabla) con precio, margen, stock y los mismos botones", async () => {
    window.innerWidth = 375
    render(<ProductosPage client={cliente().client} clubId={CLUB} />)
    const tarjetas = await screen.findByTestId("productos-tarjetas")
    expect(screen.queryByRole("table")).toBeNull()
    const items = within(tarjetas).getAllByRole("listitem")
    expect(items).toHaveLength(4)
    const fernet = items.find((i) => i.textContent?.includes("Fernét")) as HTMLElement
    expect(within(fernet).getByText("$6.500,00")).toBeInTheDocument()
    expect(within(fernet).getByText("76,9 %")).toBeInTheDocument()
    expect(within(fernet).getByText("Vaso")).toBeInTheDocument()
    for (const b of ["Cargar depósito de Fernét", "Editar Fernét", "Inhabilitar Fernét"]) {
      expect(within(fernet).getByRole("button", { name: b })).toBeEnabled()
    }
    await userEvent.click(within(fernet).getByRole("button", { name: "Editar Fernét" }))
    expect(await screen.findByRole("dialog", { name: /Editar producto: Fernét/ })).toBeInTheDocument()
  })
})
