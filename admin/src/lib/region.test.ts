import { describe, expect, it, vi } from "vitest"
import { conRegion, fetchConRegion, urlFuncion } from "./region"

const BASE = "https://abc.supabase.co"

describe("region de las Edge Functions", () => {
  it("fija la region con forceFunctionRegion solo en /functions/v1/", () => {
    expect(urlFuncion(BASE + "/", "caja-online", "us-west-2")).toBe(
      `${BASE}/functions/v1/caja-online?forceFunctionRegion=us-west-2`,
    )
    expect(conRegion(`${BASE}/functions/v1/mp-webhook?club=x`, "us-west-2")).toBe(
      `${BASE}/functions/v1/mp-webhook?club=x&forceFunctionRegion=us-west-2`,
    )
    // La Data API y Auth no se tocan
    expect(conRegion(`${BASE}/rest/v1/clubs?select=id`, "us-west-2")).toBe(`${BASE}/rest/v1/clubs?select=id`)
    // No se repite
    const una = urlFuncion(BASE, "barra", "us-west-2")
    expect(conRegion(una, "us-west-2")).toBe(una)
  })

  it("sin region, o con una region mal escrita, la URL queda igual", () => {
    expect(urlFuncion(BASE, "barra", "")).toBe(`${BASE}/functions/v1/barra`)
    expect(urlFuncion(BASE, "barra", "us-west-2&x=1")).toBe(`${BASE}/functions/v1/barra`)
    expect(urlFuncion(BASE, "barra", "EEUU")).toBe(`${BASE}/functions/v1/barra`)
  })

  it("el fetch de supabase-js agrega la region a functions.invoke", async () => {
    const f = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response("{}"))
    const conR = fetchConRegion("us-west-2", f as unknown as typeof fetch)
    await conR(`${BASE}/functions/v1/admin-create-user`, { method: "POST" })
    await conR(new URL(`${BASE}/rest/v1/clubs`))
    expect(f.mock.calls[0][0]).toBe(`${BASE}/functions/v1/admin-create-user?forceFunctionRegion=us-west-2`)
    expect(f.mock.calls[1][0]).toBe(`${BASE}/rest/v1/clubs`)
  })
})
