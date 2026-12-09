import { assert, assertEquals, assertFalse } from "jsr:@std/assert@1.0.13"
import { esPasswordTrivial, validarCambioPassword } from "./validar.ts"

const CLUB = "c0000000-0000-0000-0000-00000000000a"
const PERSONA = "30000000-0000-0000-0000-000000000001"

Deno.test("acepta una contrasena valida y normaliza los ids", () => {
  const r = validarCambioPassword({ club_id: CLUB.toUpperCase(), user_id: PERSONA, password: "Noche-2026!" })
  assert(r.ok)
  if (r.ok) assertEquals(r.pedido, { club_id: CLUB, user_id: PERSONA, password: "Noche-2026!" })
})

Deno.test("rechaza corta, larga, con espacios en los bordes, trivial y campos de mas", () => {
  const casos: [unknown, string][] = [
    [{ club_id: CLUB, user_id: PERSONA, password: "corta1" }, "password"],
    [{ club_id: CLUB, user_id: PERSONA, password: "x".repeat(40) + "y".repeat(33) }, "password"],
    [{ club_id: CLUB, user_id: PERSONA, password: " Noche-2026" }, "password"],
    [{ club_id: CLUB, user_id: PERSONA, password: "12345678" }, "password"],
    [{ club_id: CLUB, user_id: PERSONA, password: "aaaaaaaa" }, "password"],
    [{ club_id: "x", user_id: PERSONA, password: "Noche-2026" }, "club_id"],
    [{ club_id: CLUB, user_id: "x", password: "Noche-2026" }, "user_id"],
    [{ club_id: CLUB, user_id: PERSONA, password: "Noche-2026", email: "a@b.com" }, "body"],
  ]
  for (const [cuerpo, campo] of casos) {
    const r = validarCambioPassword(cuerpo)
    assertFalse(r.ok, JSON.stringify(cuerpo))
    if (!r.ok) assert(campo in r.errores, `${campo} en ${JSON.stringify(r.errores)}`)
  }
  assertFalse(validarCambioPassword(null).ok)
  assertFalse(validarCambioPassword([]).ok)
})

Deno.test("trivial: repetidas y escaleras, en cualquier sentido", () => {
  assert(esPasswordTrivial("abcdefgh"))
  assert(esPasswordTrivial("87654321"))
  assert(esPasswordTrivial("zzzzzzzz"))
  assertFalse(esPasswordTrivial("Noche-2026"))
})
