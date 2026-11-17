import { assert, assertEquals } from "jsr:@std/assert@1.0.13"
import { validarPedido } from "./validar.ts"

Deno.test("normaliza club y usuario", () => {
  const r = validarPedido({ club: " Club-A ", usuario: " Juan.P ", pin: "482913" })
  assert(r.ok)
  assertEquals(r.pedido, { club: "club-a", usuario: "juan.p", pin: "482913" })
})

Deno.test("rechaza PIN de largo o forma invalida", () => {
  for (const pin of ["", "12345", "123456789", "12a456", " 482913", 482913]) {
    const r = validarPedido({ club: "club-a", usuario: "juan", pin })
    assert(!r.ok && r.errores.pin, `PIN ${pin} debia rechazarse`)
  }
})

Deno.test("rechaza club y usuario con caracteres raros", () => {
  for (const club of ["", "club a", "club_a", "-club", "a".repeat(64)]) {
    const r = validarPedido({ club, usuario: "juan", pin: "482913" })
    assert(!r.ok && r.errores.club, `club ${club} debia rechazarse`)
  }
  for (const usuario of ["", "ju", "juan perez", "juan'--", "a".repeat(33)]) {
    const r = validarPedido({ club: "club-a", usuario, pin: "482913" })
    assert(!r.ok && r.errores.usuario, `usuario ${usuario} debia rechazarse`)
  }
})

Deno.test("cuerpo que no es objeto", () => {
  for (const c of [null, [], "x", 3]) assert(!validarPedido(c).ok)
})
