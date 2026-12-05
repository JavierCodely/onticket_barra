import { assert, assertEquals } from "jsr:@std/assert@1.0.13"
import { validarEdicion } from "./validar.ts"

const CLUB = "c0000000-0000-0000-0000-00000000000a"
const USUARIO = "30000000-0000-0000-0000-000000000001"

Deno.test("acepta los tres roles del posnet: cashier, cashier_rrpp y bartender", () => {
  for (const role of ["cashier", "cashier_rrpp", "bartender"]) {
    const r = validarEdicion({ club_id: CLUB, user_id: USUARIO, role })
    assert(r.ok, `rol ${role} debia aceptarse`)
    assertEquals(r.pedido.cambios as Record<string, unknown>, { role })
  }
})

Deno.test("rechaza club_admin, platform_admin y variantes del rol RRPP", () => {
  for (const role of ["club_admin", "platform_admin", "CASHIER_RRPP", "cashier_rrpp ", "rrpp", "", null, 1]) {
    const r = validarEdicion({ club_id: CLUB, user_id: USUARIO, role })
    assert(!r.ok, `rol ${String(role)} debia rechazarse`)
    assertEquals(r.errores.role, "Rol invalido: solo cashier, cashier_rrpp o bartender.")
  }
})

Deno.test("no acepta PIN ni usuario aunque el rol sea cashier_rrpp", () => {
  const r = validarEdicion({ club_id: CLUB, user_id: USUARIO, role: "cashier_rrpp", pin: "482913", username: "x" })
  assert(!r.ok && r.errores.body)
  assert(!r.errores.body.includes("482913"), "el error no repite el PIN")
})
