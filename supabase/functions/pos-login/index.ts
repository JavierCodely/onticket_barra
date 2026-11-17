// Punto de entrada de pos-login. Conecta el handler con Postgres
// (SUPABASE_DB_URL, como service_role), bcrypt, las llaves del QR y el JWT.
//
// Secretos (supabase secrets set ...; nunca en el repo):
//   POS_JWT_PRIVATE_JWK  JWK privado con kid y alg (generar con
//                        generar-llave-jwt.ts)
//   POS_JWT_AUDIENCE     audiencia que espera PowerSync (opcional)
//   POWERSYNC_URL        URL de la instancia de PowerSync (opcional)
//   PANEL_ORIGIN         origen permitido por CORS (opcional)
import bcrypt from "npm:bcryptjs@2.4.3"
import { conectar, variable } from "../_shared/db.ts"
import { cargarLlaveJwt, firmarToken } from "../_shared/jwt_pos.ts"
import { generarParDeLlaves } from "../_shared/llaves_qr.ts"
import { asegurarLlave, buscarPersona, llavesPrivadas, registrarIntento, reservarIntento } from "./consultas.ts"
import { crearHandler } from "./handler.ts"

const base = conectar(variable("SUPABASE_DB_URL"))
const llaveJwt = await cargarLlaveJwt(variable("POS_JWT_PRIVATE_JWK"))
const AUDIENCIA = Deno.env.get("POS_JWT_AUDIENCE") ?? "onticket-powersync"

const handler = crearHandler({
  buscarPersona: (club, usuario) => buscarPersona(base, club, usuario),
  compararPin: (pin, hash) => bcrypt.compare(pin, hash),
  reservarIntento: (userId) => reservarIntento(base, userId),
  registrarIntento: (userId, acierto) => registrarIntento(base, userId, acierto),
  asegurarLlave: (clubId, proposito, cajaId, actor) =>
    asegurarLlave(base, generarParDeLlaves, clubId, proposito, cajaId, actor),
  llavesPrivadas: (clubId, userId) => llavesPrivadas(base, clubId, userId),
  firmarToken: (claims) => firmarToken(llaveJwt, claims, AUDIENCIA, new Date()),
  jwks: () => Promise.resolve(llaveJwt.jwks),
  hashSenuelo: bcrypt.hashSync(crypto.randomUUID(), 10),
  ahora: () => new Date(),
  origen: Deno.env.get("PANEL_ORIGIN"),
  powersyncUrl: Deno.env.get("POWERSYNC_URL"),
})

Deno.serve(handler)
