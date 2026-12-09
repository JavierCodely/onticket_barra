import { describe, expect, it } from "vitest"
import { crearPersonal, ErrorDeAlta } from "@/lib/datos"
import { crearClienteFalso, SESION_DE_PRUEBA } from "@/test/supabaseFalso"

const CLUB = "c0000000-0000-0000-0000-00000000000a"

// Error HTTP como lo arma supabase-js: la respuesta va en error.context.
function errorHttp(status: number, cuerpo: unknown) {
  return Object.assign(new Error("Edge Function returned a non-2xx status code"), {
    name: "FunctionsHttpError",
    context: new Response(JSON.stringify(cuerpo), { status }),
  })
}

const PEDIDO = { full_name: "Pedidos 1", role: "orders" as const, email: "p@club.com", password: "clave-segura-1" }

describe("Edge Functions del panel con la sesion revocada (401)", () => {
  it("renueva la sesion y reintenta una vez", async () => {
    const falso = crearClienteFalso(SESION_DE_PRUEBA, {
      "fn:admin-create-user": [
        { data: null, error: errorHttp(401, { error: "Sesion invalida.", code: "sin_sesion" }) },
        { data: { id: "u1", full_name: "Pedidos 1" }, error: null },
      ],
    })
    const persona = await crearPersonal(falso.client, CLUB, PEDIDO)
    expect(persona).toMatchObject({ id: "u1" })
    expect(falso.client.auth.refreshSession).toHaveBeenCalledTimes(1)
    expect(falso.invocaciones.filter((i) => i.nombre === "admin-create-user")).toHaveLength(2)
  })

  it("si no se puede renovar, pide volver a entrar y no reintenta", async () => {
    const falso = crearClienteFalso(SESION_DE_PRUEBA, {
      "fn:admin-create-user": [{ data: null, error: errorHttp(401, { error: "Sesion invalida.", code: "sin_sesion" }) }],
    })
    ;(falso.client.auth.refreshSession as unknown as { mockResolvedValueOnce: (v: unknown) => void }).mockResolvedValueOnce({
      data: { session: null },
      error: new Error("Invalid Refresh Token"),
    })
    const error = await crearPersonal(falso.client, CLUB, PEDIDO).catch((e) => e)
    expect(error).toBeInstanceOf(ErrorDeAlta)
    expect((error as Error).message).toMatch(/Cerrá sesión y volvé a entrar/)
    expect(falso.invocaciones.filter((i) => i.nombre === "admin-create-user")).toHaveLength(1)
  })

  it("otros errores no renuevan la sesion", async () => {
    const falso = crearClienteFalso(SESION_DE_PRUEBA, {
      "fn:admin-create-user": [{ data: null, error: errorHttp(403, { error: "No gestionas este club." }) }],
    })
    await expect(crearPersonal(falso.client, CLUB, PEDIDO)).rejects.toThrow("No gestionas este club.")
    expect(falso.client.auth.refreshSession).not.toHaveBeenCalled()
  })
})
