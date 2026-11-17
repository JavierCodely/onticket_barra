// Genera la llave con la que pos-login firma los JWT del posnet.
//
//   (desde la carpeta raiz del repo, en PowerShell)
//   npx --yes deno@2.5.6 run supabase/functions/pos-login/generar-llave-jwt.ts | ForEach-Object { "POS_JWT_PRIVATE_JWK=$_" } | Out-File -Encoding ascii llave.env
//   npx supabase secrets set --remote=<ref> --env-file llave.env
//   Remove-Item llave.env   (es la llave privada; nunca al repositorio)
//
// En PowerSync se configura como JWKS la URL GET de pos-login:
//   https://<ref>.supabase.co/functions/v1/pos-login
import { generarJwkPrivado } from "../_shared/jwt_pos.ts"

const kid = `pos-${new Date().toISOString().slice(0, 10)}`
console.log(JSON.stringify(await generarJwkPrivado(kid, "RS256")))
