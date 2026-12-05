import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { describe, expect, it } from "vitest"
import { crearClienteFalso, SESION_DE_PRUEBA } from "@/test/supabaseFalso"
import { PALETAS, aplicarPaleta, type CodigoPaleta } from "@/lib/paletas"
import { ConfiguracionPage } from "./ConfiguracionPage"

// Lo primero que lee la pagina: la fila de configuracion del club (el tope).
const LECTURA = { data: { palette: "violeta", rrpp_night_limit: null }, error: null }

// Como en el panel: la paleta vive arriba y se aplica a la pagina.
function Pagina({ client }: { client: ReturnType<typeof crearClienteFalso>["client"] }) {
  const [paleta, setPaleta] = useState<CodigoPaleta>("violeta")
  return (
    <ConfiguracionPage
      client={client}
      clubId="club-1"
      paleta={paleta}
      onCambio={(p) => {
        setPaleta(p)
        aplicarPaleta(p)
      }}
    />
  )
}

describe("Configuración: paleta de colores", () => {
  it("muestra todas las paletas con la del club elegida", () => {
    const { client } = crearClienteFalso(SESION_DE_PRUEBA)
    render(<Pagina client={client} />)
    expect(screen.getAllByRole("radio")).toHaveLength(PALETAS.length)
    expect(screen.getByRole("radio", { name: "Violeta" })).toHaveAttribute("aria-checked", "true")
  })

  it("elegir una la aplica al momento y la guarda en el club (solo la paleta)", async () => {
    const falso = crearClienteFalso(SESION_DE_PRUEBA, {
      club_settings: [LECTURA, { data: [{ palette: "azul" }], error: null }],
    })
    render(<Pagina client={falso.client} />)
    await userEvent.click(screen.getByRole("radio", { name: "Azul" }))

    expect(document.documentElement.dataset.palette).toBe("azul")
    expect(await screen.findByText("Paleta guardada para este club.")).toBeInTheDocument()
    expect(screen.getByRole("radio", { name: "Azul" })).toHaveAttribute("aria-checked", "true")
    expect(falso.escrituras).toEqual([
      expect.objectContaining({
        tabla: "club_settings",
        operacion: "update",
        fila: { palette: "azul" },
        filtros: expect.arrayContaining([{ metodo: "eq", args: ["club_id", "club-1"] }]),
      }),
    ])
  })

  it("si no se guarda (error o sin permiso), vuelve la paleta anterior y avisa", async () => {
    const falso = crearClienteFalso(SESION_DE_PRUEBA, { club_settings: [LECTURA, { data: [], error: null }] })
    render(<Pagina client={falso.client} />)
    await userEvent.click(screen.getByRole("radio", { name: "Rosa" }))

    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo guardar la paleta.")
    await waitFor(() => expect(document.documentElement.dataset.palette).toBeUndefined())
    expect(screen.getByRole("radio", { name: "Violeta" })).toHaveAttribute("aria-checked", "true")
  })
})

describe("Configuración: tope por noche de cada Caja RRPP", () => {
  const tope = () => screen.getByLabelText("Tope por noche de cada Caja RRPP ($)")

  it("muestra el tope guardado (numeric llega como número) y lo cambia con UPDATE de esa sola columna", async () => {
    const falso = crearClienteFalso(SESION_DE_PRUEBA, {
      club_settings: [
        { data: { palette: "violeta", rrpp_night_limit: 50000 }, error: null },
        { data: [{ rrpp_night_limit: "75000.50" }], error: null },
      ],
    })
    render(<Pagina client={falso.client} />)
    await waitFor(() => expect(tope()).toHaveValue("50000"))
    expect(falso.consultas).toContainEqual({ tabla: "club_settings", metodo: "eq", args: ["club_id", "club-1"] })

    await userEvent.clear(tope())
    await userEvent.type(tope(), "75000,50")
    await userEvent.click(screen.getByRole("button", { name: "Guardar tope" }))

    expect(await screen.findByText("Tope guardado: $75.000,50 por noche.")).toBeInTheDocument()
    expect(falso.escrituras).toEqual([
      expect.objectContaining({
        tabla: "club_settings",
        operacion: "update",
        fila: { rrpp_night_limit: "75000.50" },
        filtros: expect.arrayContaining([{ metodo: "eq", args: ["club_id", "club-1"] }]),
      }),
    ])
  })

  it("vacío guarda sin tope (null)", async () => {
    const falso = crearClienteFalso(SESION_DE_PRUEBA, {
      club_settings: [
        { data: { palette: "violeta", rrpp_night_limit: "20000.00" }, error: null },
        { data: [{ rrpp_night_limit: null }], error: null },
      ],
    })
    render(<Pagina client={falso.client} />)
    await waitFor(() => expect(tope()).toHaveValue("20000"))
    await userEvent.clear(tope())
    await userEvent.click(screen.getByRole("button", { name: "Guardar tope" }))
    expect(await screen.findByText("Guardado: sin tope.")).toBeInTheDocument()
    expect(falso.escrituras[0].fila).toEqual({ rrpp_night_limit: null })
  })

  it("sin tope guardado, el campo arranca vacío", async () => {
    const { client } = crearClienteFalso(SESION_DE_PRUEBA, { club_settings: [LECTURA] })
    render(<Pagina client={client} />)
    await waitFor(() => expect(tope()).toBeEnabled())
    expect(tope()).toHaveValue("")
    expect(tope()).toHaveAttribute("placeholder", "Sin tope")
  })

  it("un monto negativo o inválido no se envía", async () => {
    const falso = crearClienteFalso(SESION_DE_PRUEBA, { club_settings: [LECTURA] })
    render(<Pagina client={falso.client} />)
    await waitFor(() => expect(tope()).toBeEnabled())
    // El "-" ni se escribe (campo numerico)
    await userEvent.type(tope(), "-1a00")
    expect(tope()).toHaveValue("100")
    await userEvent.clear(tope())
    await userEvent.type(tope(), "12.345")
    await userEvent.click(screen.getByRole("button", { name: "Guardar tope" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("Monto inválido")
    expect(falso.escrituras).toEqual([])
  })

  it("sin permiso (RLS no devuelve la fila) avisa que no se guardó", async () => {
    const falso = crearClienteFalso(SESION_DE_PRUEBA, { club_settings: [LECTURA, { data: [], error: null }] })
    render(<Pagina client={falso.client} />)
    await waitFor(() => expect(tope()).toBeEnabled())
    await userEvent.type(tope(), "1000")
    await userEvent.click(screen.getByRole("button", { name: "Guardar tope" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo guardar el tope.")
  })

  it("si no se puede leer (error de permiso o de red), lo dice y no deja guardar", async () => {
    const { client } = crearClienteFalso(SESION_DE_PRUEBA, {
      club_settings: [{ data: null, error: { code: "42501", message: "permission denied for table club_settings" } }],
    })
    render(<Pagina client={client} />)
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo leer el tope actual.")
    expect(tope()).toBeDisabled()
    expect(screen.getByRole("button", { name: "Guardar tope" })).toBeDisabled()
  })
})
