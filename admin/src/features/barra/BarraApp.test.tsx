// Pantalla de la barra (CLAUDE.md, seccion 3 bis) con un motor falso: sin
// servidor ni camara. El ticket se ingresa a mano (lo mismo que hace la
// camara al leer un QR).
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import {
  AGUA,
  CORONA,
  motorFalso,
  privadasBarraA,
  repoEnMemoria,
  SESION,
  ticket,
  VENTA,
  ventaConocida,
  type MotorFalso,
} from "@/test/barra"
import { ThemeProvider } from "@/features/theme/ThemeProvider"
import { almacenEnMemoria } from "./almacen"
import { BarraApp } from "./BarraApp"
import type { MotorBarra } from "./motor"
import type { SesionBarra } from "./sesion"

const CONFIG = { supabaseUrl: "https://sb.test", publishableKey: "pk" }

async function montar(opciones: { motor?: MotorFalso; sesion?: SesionBarra; onSalir?: () => void } = {}) {
  const motor = opciones.motor ?? motorFalso(repoEnMemoria())
  const almacen = almacenEnMemoria({ sesion: opciones.sesion ?? SESION })
  const crearMotor = vi.fn(async () => motor as MotorBarra)
  const onSalir = opciones.onSalir ?? vi.fn()
  render(
    <ThemeProvider>
      <BarraApp
        sesion={opciones.sesion ?? SESION}
        llaves={await privadasBarraA()}
        almacen={almacen}
        config={CONFIG}
        crearMotor={crearMotor}
        onSalir={onSalir}
      />
    </ThemeProvider>,
  )
  await screen.findByText(/Onticket · Barra VIP/)
  return { motor, almacen, crearMotor, onSalir }
}

async function ingresar(texto: string) {
  await userEvent.click(screen.getByText("Ingresar el código a mano"))
  const campo = screen.getByLabelText("Código del ticket")
  await userEvent.clear(campo)
  // fireEvent seria mas rapido, pero el texto del QR tiene ~400 caracteres
  await userEvent.click(campo)
  await userEvent.paste(texto)
  await userEvent.click(screen.getByRole("button", { name: "Verificar" }))
}

describe("PWA de barra", () => {
  // Un motor que arma el estado en cada lectura dejaba la pantalla en negro
  // ("Maximum update depth exceeded") porque React veia un cambio infinito.
  it("un motor que devuelve un estado nuevo en cada lectura no traba la pantalla", async () => {
    const base = motorFalso(repoEnMemoria())
    const motor = { ...base, estado: () => ({ ...base.estado() }) } as MotorFalso
    await montar({ motor })
    expect(screen.getByText("En línea")).toBeInTheDocument()
  })

  it("si una lectura falla (sin conexion), las listas no rompen nada (sin promesas sin atender)", async () => {
    const repo = repoEnMemoria()
    const falla = () => Promise.reject(new Error("Failed to fetch"))
    const motor = motorFalso({ ...repo, hayNocheAbierta: falla, escaneosDeLaNoche: falla })
    await montar({ motor })
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.getByText("En línea")).toBeInTheDocument()
  })

  it("se conecta a Supabase con la clave publicable y el token de la sesion", async () => {
    const { crearMotor } = await montar()
    const opciones = crearMotor.mock.calls[0] as unknown as [
      { config: { supabaseUrl: string; publishableKey: string }; token: () => string | null },
    ]
    expect(opciones[0].config).toMatchObject(CONFIG)
    expect(opciones[0].token()).toBe("token-de-prueba")
    expect(screen.getByText(/Pedro · Club A/)).toBeInTheDocument()
    expect(screen.getByText("En línea")).toBeInTheDocument()
  })

  it("Retirado (verde) con los productos del ticket, y ofrece sustituir", async () => {
    const motor = motorFalso(repoEnMemoria({ ventas: [ventaConocida()] }))
    await montar({ motor })
    await ingresar(await ticket())
    const r = await screen.findByRole("status", { name: "Resultado del escaneo" })
    expect(r).toHaveAttribute("data-resultado", "retirado")
    expect(within(r).getByRole("heading")).toHaveTextContent("Retirado")
    expect(within(r).getByText("Corona")).toBeInTheDocument()
    expect(within(r).getByText("x 2")).toBeInTheDocument()
    expect(within(r).getByRole("button", { name: "Sustituir un producto" })).toBeInTheDocument()
    // Queda en la lista de este aparato
    expect(await screen.findByRole("region", { name: "Últimos retiros en esta barra" })).toHaveTextContent("C1-000042")
  })

  it("Sin conexión (ambar) si la caja vendio sin internet y la venta no llego, y no ofrece sustituir", async () => {
    const motor = motorFalso(repoEnMemoria())
    await montar({ motor })
    await ingresar(await ticket())
    const r = await screen.findByRole("status", { name: "Resultado del escaneo" })
    expect(r).toHaveAttribute("data-resultado", "sin_conexion")
    expect(r).toHaveTextContent("Retirado · Sin conexión")
    expect(r).toHaveTextContent(/cuando la caja sincronice/)
    // Queda registrado en el servidor con el UUID de la venta
    expect((motor.repo as ReturnType<typeof repoEnMemoria>).retirosGuardados[0]).toMatchObject({ sale_id: VENTA })
    expect(within(r).queryByRole("button", { name: "Sustituir un producto" })).toBeNull()
    expect(screen.getByText(/Sustituir no está disponible/)).toBeInTheDocument()
  })

  it("la barra sin internet: avisa, no registra nada y dice que no entregue", async () => {
    const repo = repoEnMemoria({ ventas: [ventaConocida()], sinConexion: true })
    const motor = motorFalso(repo, { conectado: false, conectando: false })
    await montar({ motor })
    expect(screen.getByText("La barra necesita internet", { exact: false })).toBeInTheDocument()
    await ingresar(await ticket())
    expect(await screen.findByText(/no se registró el retiro/)).toBeInTheDocument()
    expect(screen.queryByRole("status", { name: "Resultado del escaneo" })).toBeNull()
    expect(repo.retirosGuardados).toHaveLength(0)
  })

  it("el mismo ticket dos veces: Ya retirado, con la barra y quien", async () => {
    const motor = motorFalso(repoEnMemoria({ ventas: [ventaConocida()] }))
    await montar({ motor })
    const qr = await ticket()
    await ingresar(qr)
    await screen.findByRole("status", { name: "Resultado del escaneo" })
    await userEvent.click(screen.getByRole("button", { name: "Escanear otro" }))
    await ingresar(qr)
    await waitFor(() =>
      expect(screen.getByRole("status", { name: "Resultado del escaneo" })).toHaveAttribute(
        "data-resultado",
        "ya_retirado",
      ),
    )
    expect(screen.getByRole("status", { name: "Resultado del escaneo" })).toHaveTextContent(/en Barra VIP por Pedro/)
    expect((motor.repo as ReturnType<typeof repoEnMemoria>).retirosGuardados).toHaveLength(1)
  })

  it("Ticket invalido (rojo): dice que no entregue nada", async () => {
    await montar()
    await ingresar("OT1.NOESUNTICKET")
    const r = await screen.findByRole("status", { name: "Resultado del escaneo" })
    expect(r).toHaveAttribute("data-resultado", "invalido")
    expect(r).toHaveTextContent("No entregues nada")
  })

  it("sustituir: guarda lo vendido y lo entregado, sin precios (los pone la base)", async () => {
    const repo = repoEnMemoria({
      ventas: [ventaConocida()],
      items: {
        [VENTA]: [
          {
            id: "item-1",
            product_id: CORONA,
            product_name: "Corona",
            quantity: 2,
            es_combo: false,
            sustituidas: 0,
            sustituidas_por_componente: {},
            componentes: [],
          },
        ],
      },
      productos: [
        { id: CORONA, name: "Corona", kind: "product", price: "5000.00", active: 1 },
        { id: AGUA, name: "Agua", kind: "product", price: "2000.00", active: 1 },
      ],
    })
    await montar({ motor: motorFalso(repo) })
    await ingresar(await ticket())
    await userEvent.click(await screen.findByRole("button", { name: "Sustituir un producto" }))
    const dialogo = await screen.findByRole("dialog")
    await within(dialogo).findByText(/hasta 2 unidades de Corona/)
    // El producto vendido no se ofrece como reemplazo
    const lista = within(dialogo).getByRole("list", { name: "Productos para entregar" })
    expect(within(lista).queryByText("Corona")).toBeNull()
    await userEvent.click(within(lista).getByRole("button", { name: /Agua/ }))
    await userEvent.click(within(dialogo).getByRole("button", { name: "Confirmar sustitución" }))
    expect(await screen.findByText("Se entrega Agua x 1 en lugar de Corona.")).toBeInTheDocument()
    expect(repo.sustitucionesGuardadas).toHaveLength(1)
    expect(repo.sustitucionesGuardadas[0]).toMatchObject({
      sale_id: VENTA,
      sale_item_id: "item-1",
      original_product_id: CORONA,
      substitute_product_id: AGUA,
      quantity: 1,
      reason: "out_of_stock",
      location_id: SESION.barraId,
      authorized_by_user_id: SESION.persona.id,
    })
    expect(Object.keys(repo.sustitucionesGuardadas[0]).join()).not.toMatch(/price|cost/)
  })

  it("token vencido: pide el PIN, con club y usuario fijos", async () => {
    await montar({ sesion: { ...SESION, expira: "2020-01-01T00:00:00.000Z" } })
    expect(screen.getByText("Tu sesión venció")).toBeInTheDocument()
    expect(screen.getByLabelText("Club")).toBeDisabled()
    expect(screen.getByLabelText("Club")).toHaveValue("club-a")
    expect(screen.getByLabelText("Usuario")).toHaveValue("pedro")
    expect(screen.getByLabelText("Código del ticket")).toBeInTheDocument()
  })

  it("primera lectura y noche sin iniciar se avisan", async () => {
    const motor = motorFalso(repoEnMemoria({ noche: false }), { sincronizado: false })
    await montar({ motor })
    expect(screen.getByText("Conectando…")).toBeInTheDocument()
    motor.cambiarEstado({ sincronizado: true })
    expect(await screen.findByText("No hay una noche iniciada")).toBeInTheDocument()
  })

  it("salir borra la sesion y las llaves", async () => {
    const motor = motorFalso(repoEnMemoria())
    const { almacen, onSalir } = await montar({ motor })
    await userEvent.click(screen.getByRole("button", { name: "Salir" }))
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Salir" }))
    await waitFor(() => expect(onSalir).toHaveBeenCalled())
    expect(motor.cerrado).toBe(true)
    expect(await almacen.leerSesion()).toBeNull()
    expect((await almacen.leerLlaves()).size).toBe(0)
  })

  it("responsive (regla 28): ancho de celular, pestañas abajo, textos que se cortan y botones de 44 px o mas", async () => {
    const motor = motorFalso(repoEnMemoria({ ventas: [ventaConocida()] }))
    await montar({ motor })
    const raiz = screen.getByRole("main").parentElement as HTMLElement
    expect(raiz.className).toContain("w-full")
    expect(raiz.className).toContain("max-w-md")
    const pestanas = screen.getByRole("tablist", { name: "Secciones de la barra" })
    expect(pestanas.className).toMatch(/fixed.*bottom-0/)
    const botones = within(pestanas).getAllByRole("tab")
    expect(botones.map((b) => b.textContent)).toEqual(["Escanear", "Stock", "Historial"])
    for (const b of botones) expect(b.className).toContain("min-h-16")
    expect(botones[0]).toHaveAttribute("aria-selected", "true")
    await ingresar(await ticket())
    const r = await screen.findByRole("status", { name: "Resultado del escaneo" })
    expect(within(r).getByText("Corona").className).toContain("break-words")
    for (const b of within(r).getAllByRole("button")) expect(b.className).toMatch(/\bh-1[12]\b/)
  })
})
