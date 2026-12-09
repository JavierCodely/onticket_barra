// Caja RRPP en Personal (archivo 24, reglas 37 a 41): alta con usuario +
// PIN, edicion del rol entre Cajero, Caja RRPP y Barra, y asignacion a una
// caja, como el cajero.
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import { crearClienteFalso, SESION_DE_PRUEBA, type RespuestaFalsa } from "@/test/supabaseFalso"
import { PersonalPage } from "./PersonalPage"

const CLUB = "club-1"
const JUAN = { id: "u1", full_name: "Juan", role: "cashier", active: true, username: "juan", email: null }
const ROCIO = { id: "u4", full_name: "Rocío", role: "cashier_rrpp", active: true, username: "rocio", email: null }
const LUCIA = { id: "u2", full_name: "Lucía", role: "bartender", active: true, username: "lucia", email: null }
const CAJA1 = { id: "k1", name: "Caja 1", inventory_location_id: "l1", active: true }
const CAJA2 = { id: "k2", name: "Caja 2", inventory_location_id: "l1", active: true }
const BARRA = { id: "l1", name: "Barra principal", kind: "bar", active: true }
const ASIG_ROCIO = { id: "a4", user_id: "u4", cash_register_id: "k2", location_id: null }
const ASIG_JUAN = { id: "a1", user_id: "u1", cash_register_id: "k1", location_id: null }

function cliente(extra: Record<string, RespuestaFalsa[]> = {}) {
  return crearClienteFalso(SESION_DE_PRUEBA, {
    users: [{ data: [JUAN, LUCIA, ROCIO], error: null }],
    cash_registers: [{ data: [CAJA1, CAJA2], error: null }],
    inventory_locations: [{ data: [BARRA], error: null }],
    ...extra,
    staff_assignments: [{ data: [ASIG_JUAN, ASIG_ROCIO], error: null }, ...(extra.staff_assignments ?? [])],
  })
}

async function abrirEdicion(falso: ReturnType<typeof cliente>, nombre: string) {
  render(<PersonalPage client={falso.client} clubId={CLUB} />)
  await userEvent.click(await screen.findByRole("button", { name: `Editar ${nombre}` }))
  return screen.findByRole("dialog")
}

describe("Personal: Caja online", () => {
  const OLGA = { id: "u7", full_name: "Olga", role: "cashier_online", active: true, username: null, email: "olga@club.com" }

  it("alta: email y contrasena por admin-create-user, sin usuario ni PIN", async () => {
    const falso = cliente({ "fn:admin-create-user": [{ data: OLGA, error: null }] })
    render(<PersonalPage client={falso.client} clubId={CLUB} />)
    await userEvent.click(await screen.findByRole("button", { name: "Nuevo personal" }))
    await userEvent.type(screen.getByLabelText("Nombre"), "Olga")
    await userEvent.selectOptions(screen.getByLabelText("Rol"), "cashier_online")
    expect(screen.queryByLabelText("PIN (6 a 12 letras o números)")).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText("Email"), "olga@club.com")
    await userEvent.type(screen.getByLabelText("Contraseña inicial"), "clave-larga-1")
    await userEvent.click(screen.getByRole("button", { name: "Crear" }))
    expect(await screen.findByText("Olga")).toBeInTheDocument()
    expect(falso.invocaciones).toEqual([
      {
        nombre: "admin-create-user",
        body: { club_id: CLUB, full_name: "Olga", role: "cashier_online", email: "olga@club.com", password: "clave-larga-1" },
      },
    ])
  })

  it("alta de una Caja online RRPP: email y contrasena, sin usuario ni PIN", async () => {
    const RITA = { ...OLGA, id: "u8", full_name: "Rita", role: "cashier_online_rrpp", email: "rita@club.com" }
    const falso = cliente({ "fn:admin-create-user": [{ data: RITA, error: null }] })
    render(<PersonalPage client={falso.client} clubId={CLUB} />)
    await userEvent.click(await screen.findByRole("button", { name: "Nuevo personal" }))
    await userEvent.type(screen.getByLabelText("Nombre"), "Rita")
    await userEvent.selectOptions(screen.getByLabelText("Rol"), "cashier_online_rrpp")
    expect(screen.queryByLabelText("PIN (6 a 12 letras o números)")).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText("Email"), "rita@club.com")
    await userEvent.type(screen.getByLabelText("Contraseña inicial"), "clave-larga-1")
    await userEvent.click(screen.getByRole("button", { name: "Crear" }))
    expect(await screen.findByText("Rita")).toBeInTheDocument()
    expect(falso.invocaciones).toEqual([
      {
        nombre: "admin-create-user",
        body: {
          club_id: CLUB,
          full_name: "Rita",
          role: "cashier_online_rrpp",
          email: "rita@club.com",
          password: "clave-larga-1",
        },
      },
    ])
  })

  it("editar: el rol no se cambia, la caja si; sin Cambiar PIN", async () => {
    const falso = crearClienteFalso(SESION_DE_PRUEBA, {
      users: [{ data: [OLGA], error: null }],
      cash_registers: [{ data: [CAJA1, CAJA2], error: null }],
      inventory_locations: [{ data: [BARRA], error: null }],
      staff_assignments: [{ data: [], error: null }],
    })
    render(<PersonalPage client={falso.client} clubId={CLUB} />)
    expect(await screen.findByText("Caja online (Mercado Pago)")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Cambiar PIN de Olga" })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Editar Olga" }))
    const dialogo = await screen.findByRole("dialog")
    expect(within(dialogo).queryByLabelText("Rol")).not.toBeInTheDocument()
    expect(within(dialogo).getByText(/Este rol no se cambia/)).toBeInTheDocument()
    const caja = within(dialogo).getByLabelText("Caja asignada")
    expect(within(caja).getAllByRole("option").map((o) => o.textContent)).toContain("Caja 1")
  })
})

describe("Personal: Cajero Movil y Pedidos (archivo 38)", () => {
  it("alta con email y contrasena; el Cajero Movil se asigna a una caja y Pedidos a una barra", async () => {
    for (const [role, nombre] of [
      ["cashier_mobile", "Marta"],
      ["orders", "Paula"],
    ] as const) {
      const fila = { id: `u-${role}`, full_name: nombre, role, active: true, username: null, email: `${role}@club.com` }
      const falso = cliente({ "fn:admin-create-user": [{ data: fila, error: null }] })
      const { unmount } = render(<PersonalPage client={falso.client} clubId={CLUB} />)
      await userEvent.click(await screen.findByRole("button", { name: "Nuevo personal" }))
      await userEvent.type(screen.getByLabelText("Nombre"), nombre)
      await userEvent.selectOptions(screen.getByLabelText("Rol"), role)
      expect(screen.queryByLabelText("PIN (6 a 12 letras o números)")).not.toBeInTheDocument()
      await userEvent.type(screen.getByLabelText("Email"), `${role}@club.com`)
      await userEvent.type(screen.getByLabelText("Contraseña inicial"), "clave-larga-1")
      await userEvent.click(screen.getByRole("button", { name: "Crear" }))
      expect(await screen.findByText(nombre)).toBeInTheDocument()
      expect(falso.invocaciones[0]).toEqual({
        nombre: "admin-create-user",
        body: { club_id: CLUB, full_name: nombre, role, email: `${role}@club.com`, password: "clave-larga-1" },
      })
      unmount()
    }
  })

  it("editar: rol fijo; Cajero Movil elige caja y Pedidos elige barra", async () => {
    const MARTA = { id: "u9", full_name: "Marta", role: "cashier_mobile", active: true, username: null, email: "m@club.com" }
    const PAULA = { id: "u10", full_name: "Paula", role: "orders", active: true, username: null, email: "p@club.com" }
    const falso = crearClienteFalso(SESION_DE_PRUEBA, {
      users: [{ data: [MARTA, PAULA], error: null }],
      cash_registers: [{ data: [CAJA1, CAJA2], error: null }],
      inventory_locations: [{ data: [BARRA], error: null }],
      staff_assignments: [{ data: [], error: null }],
    })
    render(<PersonalPage client={falso.client} clubId={CLUB} />)
    const filaMarta = (await screen.findByText("Marta")).closest("tr") as HTMLElement
    expect(within(filaMarta).getByText("Cajero Móvil (mesas)")).toBeInTheDocument()
    expect(within(screen.getByText("Paula").closest("tr") as HTMLElement).getByText("Pedidos (mesas)")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Editar Marta" }))
    let dialogo = await screen.findByRole("dialog")
    expect(within(dialogo).queryByLabelText("Rol")).not.toBeInTheDocument()
    expect(within(within(dialogo).getByLabelText("Caja asignada")).getAllByRole("option").map((o) => o.textContent)).toContain(
      "Caja 2",
    )
    await userEvent.keyboard("{Escape}")
    await userEvent.click(screen.getByRole("button", { name: "Editar Paula" }))
    dialogo = await screen.findByRole("dialog")
    expect(
      within(within(dialogo).getByLabelText("Barra asignada")).getAllByRole("option").map((o) => o.textContent),
    ).toContain("Barra principal")
  })
})

describe("Personal: Caja RRPP", () => {
  it("la lista muestra el rol como 'Caja RRPP' y su caja asignada", async () => {
    const falso = cliente()
    render(<PersonalPage client={falso.client} clubId={CLUB} />)
    const fila = (await screen.findByText("Rocío")).closest("tr") as HTMLElement
    expect(within(fila).getByText("Caja RRPP")).toBeInTheDocument()
    expect(screen.getByLabelText("Rocío asignado a: Caja 2")).toHaveTextContent("Caja 2")
  })

  it("alta: se elige 'Caja RRPP' y va por admin-create-user con usuario + PIN", async () => {
    const creado = { ...ROCIO, id: "u9", full_name: "Mica", username: "mica" }
    const falso = cliente({ "fn:admin-create-user": [{ data: creado, error: null }] })
    render(<PersonalPage client={falso.client} clubId={CLUB} />)
    await userEvent.click(await screen.findByRole("button", { name: "Nuevo personal" }))

    const opciones = within(screen.getByLabelText("Rol"))
      .getAllByRole("option")
      .map((o) => o.textContent)
    expect(opciones).toEqual([
      "Cajero",
      "Caja RRPP",
      "Barra",
      "Caja online (Mercado Pago)",
      "Caja online RRPP (Mercado Pago)",
      "Cajero Móvil (mesas)",
      "Pedidos (mesas)",
      "Encargado (panel web)",
    ])

    await userEvent.type(screen.getByLabelText("Nombre"), "Mica")
    await userEvent.selectOptions(screen.getByLabelText("Rol"), "cashier_rrpp")
    // Entra al posnet: usuario + PIN, no email
    expect(screen.queryByLabelText("Email")).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText("Usuario"), "mica")
    await userEvent.type(screen.getByLabelText("PIN (6 a 12 letras o números)"), "482913")
    await userEvent.click(screen.getByRole("button", { name: "Crear" }))

    expect(await screen.findByText("Mica")).toBeInTheDocument()
    expect(falso.invocaciones).toEqual([
      {
        nombre: "admin-create-user",
        body: { club_id: CLUB, full_name: "Mica", role: "cashier_rrpp", username: "mica", pin: "482913" },
      },
    ])
    // users nunca se escribe directo desde el panel
    expect(falso.escrituras).toEqual([])
  })

  it("editar: el rol se elige entre Cajero, Caja RRPP y Barra", async () => {
    const falso = cliente()
    const dialogo = await abrirEdicion(falso, "Rocío")
    const rol = within(dialogo).getByLabelText("Rol")
    expect(rol).toHaveValue("cashier_rrpp")
    expect(
      within(rol)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Cajero", "Caja RRPP", "Barra"])
    // Se asigna a una caja, como el cajero
    expect(within(dialogo).getByLabelText("Caja asignada")).toHaveValue("k2")
  })

  it("Cajero -> Caja RRPP conserva la caja: manda solo el rol y no toca la asignación", async () => {
    const falso = cliente({ "fn:admin-update-user": [{ data: { ...JUAN, role: "cashier_rrpp" }, error: null }] })
    const dialogo = await abrirEdicion(falso, "Juan")
    await userEvent.selectOptions(within(dialogo).getByLabelText("Rol"), "cashier_rrpp")
    // sigue en su caja
    expect(within(dialogo).getByLabelText("Caja asignada")).toHaveValue("k1")
    await userEvent.click(within(dialogo).getByRole("button", { name: "Guardar cambios" }))

    const fila = (await screen.findByLabelText("Juan asignado a: Caja 1")).closest("tr") as HTMLElement
    expect(within(fila).getByText("Caja RRPP")).toBeInTheDocument()
    expect(falso.invocaciones).toEqual([
      { nombre: "admin-update-user", body: { club_id: CLUB, user_id: "u1", role: "cashier_rrpp" } },
    ])
    expect(falso.escrituras).toEqual([])
  })

  it("Caja RRPP -> Cajero cambiando de caja: actualiza la asignación que la base conservó", async () => {
    const falso = cliente({
      "fn:admin-update-user": [{ data: { ...ROCIO, role: "cashier" }, error: null }],
      staff_assignments: [{ data: { ...ASIG_ROCIO, cash_register_id: "k1" }, error: null }],
    })
    const dialogo = await abrirEdicion(falso, "Rocío")
    await userEvent.selectOptions(within(dialogo).getByLabelText("Rol"), "cashier")
    await userEvent.selectOptions(within(dialogo).getByLabelText("Caja asignada"), "k1")
    await userEvent.click(within(dialogo).getByRole("button", { name: "Guardar cambios" }))

    expect(await screen.findByLabelText("Rocío asignado a: Caja 1")).toBeInTheDocument()
    expect(falso.escrituras).toHaveLength(1)
    expect(falso.escrituras[0]).toMatchObject({ tabla: "staff_assignments", operacion: "update" })
    expect(falso.escrituras[0].filtros).toContainEqual({ metodo: "eq", args: ["id", "a4"] })
    expect(falso.escrituras[0].fila).toEqual({ cash_register_id: "k1", location_id: null })
  })

  it("Caja RRPP -> Barra: la base quitó la caja; la lista pasa a barras y se inserta la nueva", async () => {
    const falso = cliente({
      "fn:admin-update-user": [{ data: { ...ROCIO, role: "bartender" }, error: null }],
      staff_assignments: [{ data: { id: "a5", user_id: "u4", cash_register_id: null, location_id: "l1" }, error: null }],
    })
    const dialogo = await abrirEdicion(falso, "Rocío")
    await userEvent.selectOptions(within(dialogo).getByLabelText("Rol"), "bartender")
    const barra = within(dialogo).getByLabelText("Barra asignada")
    expect(barra).toHaveValue("")
    await userEvent.selectOptions(barra, "l1")
    await userEvent.click(within(dialogo).getByRole("button", { name: "Guardar cambios" }))

    expect(await screen.findByLabelText("Rocío asignado a: Barra principal")).toBeInTheDocument()
    expect(falso.escrituras).toHaveLength(1)
    expect(falso.escrituras[0]).toMatchObject({ tabla: "staff_assignments", operacion: "insert" })
    expect(falso.escrituras[0].fila).toEqual({ club_id: CLUB, user_id: "u4", cash_register_id: null, location_id: "l1" })
  })

  it("Barra -> Caja RRPP: ofrece cajas activas y asigna una caja", async () => {
    const falso = cliente({
      "fn:admin-update-user": [{ data: { ...LUCIA, role: "cashier_rrpp" }, error: null }],
      staff_assignments: [{ data: { id: "a6", user_id: "u2", cash_register_id: "k1", location_id: null }, error: null }],
    })
    const dialogo = await abrirEdicion(falso, "Lucía")
    await userEvent.selectOptions(within(dialogo).getByLabelText("Rol"), "cashier_rrpp")
    const caja = within(dialogo).getByLabelText("Caja asignada")
    expect(
      within(caja)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Sin asignar", "Caja 1", "Caja 2"])
    await userEvent.selectOptions(caja, "k1")
    await userEvent.click(within(dialogo).getByRole("button", { name: "Guardar cambios" }))

    expect(await screen.findByLabelText("Lucía asignado a: Caja 1")).toBeInTheDocument()
    expect(falso.invocaciones[0].body).toEqual({ club_id: CLUB, user_id: "u2", role: "cashier_rrpp" })
    expect(falso.escrituras[0].fila).toEqual({ club_id: CLUB, user_id: "u2", cash_register_id: "k1", location_id: null })
  })
})
