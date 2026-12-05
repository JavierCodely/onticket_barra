// Configuracion > Mercado Pago (archivo 29): el Access Token y la clave del
// webhook van SOLO a la Edge Function mp-cuenta (a Vault) y no se vuelven a
// mostrar. Cajas: el codigo de la caja de Mercado Pago.
import { render, screen, waitFor } from "@testing-library/react"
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
      "fn:mp-cuenta": [ok({ ok: true, webhook_url: "x" }), ok({ ok: true, sucursales: [], usada: null })],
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
    // Despues de conectar busca el local en Mercado Pago (sin token: lo usa el servidor).
    expect(await screen.findByLabelText("Nombre del local")).toBeInTheDocument()
    expect(falso.invocaciones).toEqual([
      {
        nombre: "mp-cuenta",
        body: { club_id: CLUB, accion: "conectar", access_token: TOKEN, webhook_secret: SECRETO, prueba: true },
      },
      { nombre: "mp-cuenta", body: { club_id: CLUB, accion: "sucursales" } },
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
    expect(screen.queryByTestId("mp-guia")).toBeNull()
    // El encargado si ve y carga el local (no cambia a que cuenta va la plata).
    expect(await screen.findByTestId("mp-local")).toBeInTheDocument()
    expect(falso.invocaciones).toEqual([{ nombre: "mp-cuenta", body: { club_id: CLUB, accion: "sucursales" } }])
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

const CUENTA = { nickname: "CLUBA", collector_id: "123456", live_mode: true, connected_at: "2026-11-17T03:00:00Z" }
const errorMp = (status: number, cuerpo: unknown) => ({
  data: null,
  error: { name: "FunctionsHttpError", context: new Response(JSON.stringify(cuerpo), { status }) },
})

describe("Configuración: guía y Public Key", () => {
  it("sin cuenta muestra la guía abierta y avisa si pegan la Public Key (sin llamar a mp-cuenta)", async () => {
    const falso = crearClienteFalso(SESION_DE_PRUEBA, { mp_accounts: [ok(null)] })
    render(<MercadoPagoConfig client={falso.client} clubId={CLUB} supabaseUrl="https://abc.supabase.co" puedeConectar />)
    await screen.findByText("Sin conectar")
    expect(screen.getByTestId("mp-guia")).toHaveAttribute("open")
    await userEvent.type(screen.getByLabelText(/Access Token/), "APP_USR-0a1b2c3d-1111-2222-3333-444455556666")
    await userEvent.type(screen.getByLabelText("Clave secreta del webhook"), SECRETO)
    await userEvent.click(screen.getByRole("button", { name: "Conectar cuenta" }))
    expect(await screen.findByText(/Eso es la Public Key/)).toBeInTheDocument()
    expect(falso.invocaciones).toEqual([])
  })
})

describe("Configuración: local en Mercado Pago", () => {
  it("si el local ya existe lo muestra listo, sin formulario", async () => {
    const falso = crearClienteFalso(SESION_DE_PRUEBA, {
      mp_accounts: [ok(CUENTA)],
      "fn:mp-cuenta": [
        ok({
          ok: true,
          sucursales: [{ id: "9", nombre: "Club A", direccion: "Av. 1 742, Iguazú", del_club: true }],
          usada: "9",
        }),
      ],
    })
    render(<MercadoPagoConfig client={falso.client} clubId={CLUB} supabaseUrl="https://abc.supabase.co" puedeConectar />)
    expect(await screen.findByTestId("mp-local-listo")).toHaveTextContent("Club A")
    expect(screen.getByTestId("mp-local-listo")).toHaveTextContent("Av. 1 742, Iguazú")
    expect(screen.queryByLabelText("Nombre del local")).toBeNull()
    // Con la cuenta conectada la guia queda cerrada.
    expect(screen.getByTestId("mp-guia")).not.toHaveAttribute("open")
  })

  it("crea el local con la dirección y las coordenadas pegadas de Google Maps", async () => {
    const falso = crearClienteFalso(SESION_DE_PRUEBA, {
      mp_accounts: [ok(CUENTA)],
      "fn:mp-cuenta": [
        ok({ ok: true, sucursales: [], usada: null }),
        ok({ ok: true, sucursal: { id: "9", nombre: "Club A", direccion: "Av. 1 742", del_club: true } }),
      ],
    })
    render(<MercadoPagoConfig client={falso.client} clubId={CLUB} supabaseUrl="https://abc.supabase.co" />)
    await userEvent.type(await screen.findByLabelText("Nombre del local"), "Club A")
    await userEvent.type(screen.getByLabelText("Calle"), "Av. 1")
    await userEvent.type(screen.getByLabelText("Número"), "742")
    await userEvent.type(screen.getByLabelText("Ciudad"), "Iguazú")
    await userEvent.type(screen.getByLabelText("Provincia"), "Misiones")
    // Coordenadas invertidas: no es Argentina y no se llama a Mercado Pago.
    await userEvent.type(screen.getByLabelText("Ubicación en el mapa"), "-54.6, -26.02")
    await userEvent.click(screen.getByRole("button", { name: "Crear el local en Mercado Pago" }))
    expect(await screen.findByText(/no está en Argentina/)).toBeInTheDocument()
    expect(falso.invocaciones).toHaveLength(1)

    await userEvent.clear(screen.getByLabelText("Ubicación en el mapa"))
    await userEvent.type(screen.getByLabelText("Ubicación en el mapa"), "-26.021917, -54.606702")
    await userEvent.click(screen.getByRole("button", { name: "Crear el local en Mercado Pago" }))
    expect(await screen.findByTestId("mp-local-listo")).toHaveTextContent("Club A")
    expect(falso.invocaciones[1]).toEqual({
      nombre: "mp-cuenta",
      body: {
        club_id: CLUB,
        accion: "crear_sucursal",
        nombre: "Club A",
        calle: "Av. 1",
        numero: "742",
        ciudad: "Iguazú",
        provincia: "Misiones",
        latitud: -26.021917,
        longitud: -54.606702,
      },
    })
    expect(falso.escrituras).toEqual([])
  })

  it("corrige el local que ya existe: abre con sus datos, no mueve la ubicación sola y la cambia con «Usar mi ubicación»", async () => {
    let pedidos = 0
    const original = Object.getOwnPropertyDescriptor(navigator, "geolocation")
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition: (ok: PositionCallback) => {
          pedidos++
          ok({ coords: { latitude: -25.597, longitude: -54.578, accuracy: 8 } } as GeolocationPosition)
        },
      },
    })
    try {
      const lugarMal = { calle: "Av. 1", numero: "742", ciudad: "Iguazú", provincia: "Misiones", latitud: -34.6, longitud: -58.38 }
      const falso = crearClienteFalso(SESION_DE_PRUEBA, {
        mp_accounts: [ok(CUENTA)],
        "fn:mp-cuenta": [
          ok({
            ok: true,
            sucursales: [{ id: "9", nombre: "Club Centro", direccion: "Av. 1 742, Iguazú", del_club: true, lugar: lugarMal }],
            usada: "9",
          }),
          ok({
            ok: true,
            sucursal: {
              id: "9",
              nombre: "Club Centro",
              direccion: "Av. 1 742, Iguazú, Misiones",
              del_club: true,
              lugar: { ...lugarMal, latitud: -25.597, longitud: -54.578 },
            },
          }),
        ],
      })
      render(<MercadoPagoConfig client={falso.client} clubId={CLUB} supabaseUrl="https://abc.supabase.co" />)
      await screen.findByTestId("mp-local-listo")
      await userEvent.click(screen.getByRole("button", { name: "Corregir datos del local" }))
      expect(screen.getByTestId("mp-local-corregir")).toBeInTheDocument()
      // Abre con lo que hay en Mercado Pago y no pide la ubicación sin un toque.
      expect(screen.getByLabelText("Nombre del local")).toHaveValue("Club Centro")
      expect(screen.getByLabelText("Ciudad")).toHaveValue("Iguazú")
      expect(screen.getByLabelText("Ubicación en el mapa")).toHaveValue("-34.600000, -58.380000")
      expect(pedidos).toBe(0)

      // Cancelar vuelve a la vista del local sin llamar a Mercado Pago.
      await userEvent.click(screen.getByRole("button", { name: "Cancelar" }))
      expect(screen.getByTestId("mp-local-listo")).toBeInTheDocument()
      expect(falso.invocaciones).toHaveLength(1)

      await userEvent.click(screen.getByRole("button", { name: "Corregir datos del local" }))
      await userEvent.click(screen.getByRole("button", { name: /Usar mi ubicación/ }))
      expect(screen.getByLabelText("Ubicación en el mapa")).toHaveValue("-25.597000, -54.578000")
      expect(pedidos).toBe(1)
      await userEvent.click(screen.getByRole("button", { name: "Guardar los cambios en Mercado Pago" }))
      expect(await screen.findByTestId("mp-local-listo")).toHaveTextContent("Datos del local corregidos")
      expect(falso.invocaciones[1]).toEqual({
        nombre: "mp-cuenta",
        body: {
          club_id: CLUB,
          accion: "editar_sucursal",
          nombre: "Club Centro",
          calle: "Av. 1",
          numero: "742",
          ciudad: "Iguazú",
          provincia: "Misiones",
          latitud: -25.597,
          longitud: -54.578,
        },
      })
      expect(falso.escrituras).toEqual([])
    } finally {
      if (original) Object.defineProperty(navigator, "geolocation", original)
      else delete (navigator as { geolocation?: unknown }).geolocation
    }
  })

  it("al abrir el formulario pide permiso y toma la ubicación actual del aparato", async () => {
    const pedidos: PositionOptions[] = []
    const original = Object.getOwnPropertyDescriptor(navigator, "geolocation")
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition: (ok: PositionCallback, _mal: PositionErrorCallback, op: PositionOptions) => {
          pedidos.push(op)
          ok({ coords: { latitude: -31.416668, longitude: -64.183334, accuracy: 12 } } as GeolocationPosition)
        },
      },
    })
    try {
      const falso = crearClienteFalso(SESION_DE_PRUEBA, {
        mp_accounts: [ok(CUENTA)],
        "fn:mp-cuenta": [
          ok({ ok: true, sucursales: [], usada: null }),
          ok({ ok: true, sucursal: { id: "9", nombre: "Club A", direccion: null, del_club: true } }),
        ],
      })
      render(<MercadoPagoConfig client={falso.client} clubId={CLUB} supabaseUrl="https://abc.supabase.co" />)
      // Sin tocar nada: el navegador pide permiso y llena la ubicación.
      const campo = await screen.findByLabelText("Ubicación en el mapa")
      await waitFor(() => expect(campo).toHaveValue("-31.416668, -64.183334"))
      expect(pedidos).toHaveLength(1)
      expect(pedidos[0].enableHighAccuracy).toBe(true)
      expect(screen.getByTestId("mp-ubicacion-estado")).toHaveTextContent(/Ubicación actual tomada.*12 m/)
      await userEvent.type(screen.getByLabelText("Nombre del local"), "Club A")
      await userEvent.type(screen.getByLabelText("Calle"), "Av. 1")
      await userEvent.type(screen.getByLabelText("Número"), "742")
      await userEvent.type(screen.getByLabelText("Ciudad"), "Córdoba")
      await userEvent.type(screen.getByLabelText("Provincia"), "Córdoba")
      await userEvent.click(screen.getByRole("button", { name: "Crear el local en Mercado Pago" }))
      expect(await screen.findByTestId("mp-local-listo")).toBeInTheDocument()
      const body = falso.invocaciones[1].body as { latitud: number; longitud: number }
      expect([body.latitud, body.longitud]).toEqual([-31.416668, -64.183334])
    } finally {
      if (original) Object.defineProperty(navigator, "geolocation", original)
      else delete (navigator as { geolocation?: unknown }).geolocation
    }
  })

  it("si se niega el permiso lo dice y deja pegar las coordenadas", async () => {
    const original = Object.getOwnPropertyDescriptor(navigator, "geolocation")
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition: (_ok: PositionCallback, mal: PositionErrorCallback) =>
          mal({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError),
      },
    })
    try {
      const falso = crearClienteFalso(SESION_DE_PRUEBA, {
        mp_accounts: [ok(CUENTA)],
        "fn:mp-cuenta": [ok({ ok: true, sucursales: [], usada: null })],
      })
      render(<MercadoPagoConfig client={falso.client} clubId={CLUB} supabaseUrl="https://abc.supabase.co" />)
      expect(await screen.findByTestId("mp-ubicacion-estado")).toHaveTextContent(/permiso/)
      expect(screen.getByLabelText("Ubicación en el mapa")).toHaveValue("")
      expect(screen.getByRole("button", { name: /Usar mi ubicación/ })).toBeEnabled()
    } finally {
      if (original) Object.defineProperty(navigator, "geolocation", original)
      else delete (navigator as { geolocation?: unknown }).geolocation
    }
  })

  it("si Mercado Pago rechaza la ciudad, ofrece su lista y se elige de ahí", async () => {
    const falso = crearClienteFalso(SESION_DE_PRUEBA, {
      mp_accounts: [ok(CUENTA)],
      "fn:mp-cuenta": [
        ok({ ok: true, sucursales: [], usada: null }),
        errorMp(422, {
          error: "Mercado Pago no aceptó los datos del local. location.city_name was invalid",
          code: "rechazado",
          campo: "ciudad",
          opciones: ["Eldorado", "Iguazú"],
        }),
        ok({ ok: true, sucursal: { id: "9", nombre: "Club A", direccion: null, del_club: true } }),
      ],
    })
    render(<MercadoPagoConfig client={falso.client} clubId={CLUB} supabaseUrl="https://abc.supabase.co" />)
    await userEvent.type(await screen.findByLabelText("Nombre del local"), "Club A")
    await userEvent.type(screen.getByLabelText("Calle"), "Ruta 12")
    await userEvent.type(screen.getByLabelText("Número"), "S/N")
    await userEvent.type(screen.getByLabelText("Ciudad"), "Puerto Esperanza")
    await userEvent.type(screen.getByLabelText("Provincia"), "Misiones")
    await userEvent.type(screen.getByLabelText("Ubicación en el mapa"), "-26,02 -54,61")
    await userEvent.click(screen.getByRole("button", { name: "Crear el local en Mercado Pago" }))
    expect(await screen.findByText(/no aceptó los datos del local/)).toBeInTheDocument()
    expect(screen.getByLabelText("Ciudad")).toHaveAttribute("aria-invalid", "true")
    await userEvent.selectOptions(screen.getByLabelText(/Mercado Pago acepta estas opciones/), "Iguazú")
    expect(screen.getByLabelText("Ciudad")).toHaveValue("Iguazú")
    await userEvent.click(screen.getByRole("button", { name: "Crear el local en Mercado Pago" }))
    expect(await screen.findByTestId("mp-local-listo")).toBeInTheDocument()
    expect((falso.invocaciones[2].body as { ciudad: string; latitud: number }).ciudad).toBe("Iguazú")
    expect((falso.invocaciones[2].body as { latitud: number }).latitud).toBe(-26.02)
  })
})

describe("Cajas: activar cobro con QR", () => {
  const CAJA = { id: "k1", name: "Caja 1", inventory_location_id: "l1", active: true, mp_external_pos_id: null }
  const BARRAS = ok([{ id: "l1", name: "Barra A", kind: "bar", active: true }])

  it("crea la caja en Mercado Pago y guarda su código sin escribir nada", async () => {
    const CODIGO = "OTK1000000000000000000000000000000"
    const falso = crearClienteFalso(SESION_DE_PRUEBA, {
      inventory_locations: [BARRAS],
      cash_registers: [ok([CAJA]), ok({ ...CAJA, mp_external_pos_id: CODIGO })],
      "fn:mp-cuenta": [ok({ ok: true, external_pos_id: CODIGO, ya_existia: false })],
    })
    render(<CajasBarrasPage client={falso.client} clubId={CLUB} />)
    await userEvent.click(await screen.findByRole("button", { name: "Activar cobro con QR" }))
    expect(await screen.findByText(/ya cobra con QR/)).toBeInTheDocument()
    expect(falso.invocaciones).toEqual([
      { nombre: "mp-cuenta", body: { club_id: CLUB, accion: "crear_caja", cash_register_id: "k1" } },
    ])
    expect(falso.escrituras.at(-1)).toMatchObject({ tabla: "cash_registers" })
    expect(screen.getByLabelText("Caja de Mercado Pago (Caja online)")).toHaveValue(CODIGO)
    // Con el codigo guardado el boton ya no se ofrece.
    expect(screen.queryByRole("button", { name: "Activar cobro con QR" })).toBeNull()
  })

  it("sin local en Mercado Pago dice qué hacer y no guarda nada", async () => {
    const falso = crearClienteFalso(SESION_DE_PRUEBA, {
      inventory_locations: [BARRAS],
      cash_registers: [ok([CAJA])],
      "fn:mp-cuenta": [
        errorMp(422, {
          error: "Primero cargá los datos del local en Configuración → Mercado Pago.",
          code: "sin_sucursal",
        }),
      ],
    })
    render(<CajasBarrasPage client={falso.client} clubId={CLUB} />)
    await userEvent.click(await screen.findByRole("button", { name: "Activar cobro con QR" }))
    expect(await screen.findByText(/Primero cargá los datos del local/)).toBeInTheDocument()
    expect(falso.escrituras).toEqual([])
  })
})
