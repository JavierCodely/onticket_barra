import { assert } from "jsr:@std/assert@1.0.13"
import { validarCambioPin } from "./validar.ts"

const CLUB = "a0000000-0000-0000-0000-000000000001"
const USUARIO = "b0000000-0000-0000-0000-000000000001"

Deno.test("cambio de PIN: mismas reglas que el alta (6 a 12 letras o numeros, no trivial)", () => {
  for (const pin of ["Barra7", "zx81Kq", "Ab3dE9fG1hJ2", "482913"]) {
    assert(validarCambioPin({ club_id: CLUB, user_id: USUARIO, pin }).ok, `PIN ${pin} debia aceptarse`)
  }
  for (const pin of ["12345", "1234567890123", "aaaaaa", "abcdef", "ab-123", "clave1ñ", ""]) {
    const r = validarCambioPin({ club_id: CLUB, user_id: USUARIO, pin })
    assert(!r.ok && r.errores.pin, `PIN ${pin} debia rechazarse`)
  }
})
