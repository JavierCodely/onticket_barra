// CORS con PANEL_ORIGIN (revision de seguridad B4).
import { assertEquals } from "jsr:@std/assert@1.0.13"
import { conErrorInterno, corsHeaders } from "./http.ts"

const desde = (origin?: string) =>
  new Request("https://x.supabase.co/functions/v1/barra", { method: "POST", headers: origin ? { Origin: origin } : {} })
const permitido = (o: string | undefined, req?: Request) => corsHeaders(o, req)["Access-Control-Allow-Origin"]

Deno.test("sin PANEL_ORIGIN: cualquier origen (desarrollo)", () => {
  assertEquals(permitido(undefined, desde("https://otro.com")), "*")
  assertEquals(permitido("  ", desde("https://otro.com")), "*")
})

Deno.test("un origen: siempre ese, venga de donde venga el pedido", () => {
  assertEquals(permitido("https://panel.onticket.com", desde("https://otro.com")), "https://panel.onticket.com")
  assertEquals(permitido("https://panel.onticket.com/", desde()), "https://panel.onticket.com")
})

Deno.test("varios orígenes separados por coma: devuelve el del pedido solo si está en la lista", () => {
  const lista = "https://panel.onticket.com, http://localhost:5173"
  assertEquals(permitido(lista, desde("http://localhost:5173")), "http://localhost:5173")
  assertEquals(permitido(lista, desde("https://panel.onticket.com")), "https://panel.onticket.com")
  // Otro sitio: el primero de la lista (el navegador lo bloquea), nunca "*" ni el ajeno
  assertEquals(permitido(lista, desde("https://malo.com")), "https://panel.onticket.com")
  assertEquals(permitido(lista, desde()), "https://panel.onticket.com")
  assertEquals(permitido(lista), "https://panel.onticket.com")
})

Deno.test("el 500 de un error sin manejar respeta la misma lista", async () => {
  const h = conErrorInterno("prueba", "https://a.com,http://localhost:5173", () => Promise.reject(new Error("x")))
  const res = await h(desde("http://localhost:5173"))
  assertEquals(res.status, 500)
  assertEquals(res.headers.get("Access-Control-Allow-Origin"), "http://localhost:5173")
})
