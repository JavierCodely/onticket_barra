import { describe, expect, it } from "vitest"
// El CHECK de roles vigente es el del archivo 38 (Cajero Movil y Pedidos).
import sql from "../../../supabase/sql/38_cajero_movil_y_pedidos.sql?raw"
import sql24 from "../../../supabase/sql/24_caja_rrpp.sql?raw"
import sql33 from "../../../supabase/sql/33_caja_online_rrpp.sql?raw"
import { describirActividad, NOMBRES_VACIOS, type Actividad } from "./historial"
import {
  DESCRIPCION_ROLES,
  destinoDeRol,
  esRolDeCaja,
  esRolPosnet,
  ETIQUETA_ROL,
  ETIQUETA_ROL_HISTORIAL,
  etiquetaRol,
  ROLES_POSNET,
  rolFijo,
} from "./roles"

// Roles que acepta la base: CHECK users_role_check del archivo 38.
const enBase = (() => {
  const check = /CHECK \(role IN \(([^)]*)\)\)/.exec(sql)?.[1] ?? ""
  return [...check.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort()
})()

describe("etiquetas de rol", () => {
  it("cada rol que acepta la base tiene su etiqueta en Personal y en el Historial", () => {
    expect(enBase).toEqual([
      "bartender",
      "cashier",
      "cashier_mobile",
      "cashier_online",
      "cashier_online_rrpp",
      "cashier_rrpp",
      "club_admin",
      "orders",
    ])
    expect(Object.keys(ETIQUETA_ROL).sort()).toEqual(enBase)
    expect(Object.keys(ETIQUETA_ROL_HISTORIAL).sort()).toEqual(enBase)
  })

  it("cada rol que acepta la base tiene su explicacion para Personal, una sola vez y completa", () => {
    expect(DESCRIPCION_ROLES.map((d) => d.rol).sort()).toEqual(enBase)
    for (const d of DESCRIPCION_ROLES) {
      expect(d.que.length).toBeGreaterThan(20)
      expect(d.entra.length).toBeGreaterThan(5)
      expect(d.necesita.length).toBeGreaterThan(3)
    }
    // Como entra cada uno: PIN los del posnet y la barra, email los demas.
    for (const d of DESCRIPCION_ROLES) {
      expect(d.entra.includes("PIN")).toBe(esRolPosnet(d.rol))
    }
    // Lo que necesita asignado coincide con destinoDeRol.
    for (const d of DESCRIPCION_ROLES) {
      const destino = destinoDeRol(d.rol)
      expect(d.necesita.startsWith(destino === "caja" ? "Una caja" : destino === "barra" ? "Una barra" : "Nada")).toBe(true)
    }
  })

  it("los roles del posnet son los que la base deja entrar con usuario + PIN (users_login_check)", () => {
    const login = /role IN \(([^)]*)\) AND username IS NOT NULL AND pin_hash IS NOT NULL/.exec(sql)?.[1] ?? ""
    const posnet = [...login.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort()
    expect([...ROLES_POSNET].sort()).toEqual(posnet)
  })

  it("cashier_rrpp se muestra como 'Caja RRPP'", () => {
    expect(etiquetaRol("cashier_rrpp")).toBe("Caja RRPP")
    expect(etiquetaRol("cashier")).toBe("Cajero")
    expect(etiquetaRol("bartender")).toBe("Barra")
    expect(etiquetaRol("club_admin")).toBe("Encargado (panel web)")
    expect(etiquetaRol("cashier_online")).toBe("Caja online (Mercado Pago)")
    expect(etiquetaRol("otro")).toBe("otro")
  })

  it("en el historial: alta y cambio de rol con Caja RRPP", () => {
    const fila = (extra: Partial<Actividad>): Actividad => ({
      id: "e1",
      club_id: "c1",
      occurred_at: "2026-11-16T02:00:00Z",
      local_date: "2026-11-15",
      actor_type: "platform_admin",
      actor_id: "a1",
      actor_name: "Ana",
      action: "user.updated",
      entity_type: "user",
      entity_id: "u1",
      entity_name: "Rocío",
      details: null,
      ...extra,
    })
    expect(
      describirActividad(fila({ details: { role: { from: "cashier", to: "cashier_rrpp" } } }), NOMBRES_VACIOS).detalles,
    ).toEqual(["Rol: Cajero/a → Caja RRPP"])
    expect(
      describirActividad(fila({ action: "user.created", details: { role: "cashier_rrpp" } }), NOMBRES_VACIOS),
    ).toEqual({ titulo: "Dio de alta a «Rocío»", detalles: ["Rol: Caja RRPP"] })
  })
})

describe("a qué se asigna cada rol", () => {
  it("cajero y Caja RRPP a una caja; barra a una barra; encargado a nada", () => {
    expect(destinoDeRol("cashier")).toBe("caja")
    expect(destinoDeRol("cashier_rrpp")).toBe("caja")
    expect(destinoDeRol("bartender")).toBe("barra")
    expect(destinoDeRol("club_admin")).toBeNull()
    expect(esRolDeCaja("cashier_rrpp")).toBe(true)
    expect(esRolDeCaja("bartender")).toBe(false)
    expect(esRolPosnet("cashier_rrpp")).toBe(true)
    expect(esRolPosnet("club_admin")).toBe(false)
  })

  it("coincide con la base: cajero y Caja RRPP comparten caja (staff_assignment_check)", () => {
    expect(sql24).toMatch(/WHEN NEW\.role IN \('cashier', 'cashier_rrpp'\) THEN 'register'/)
    // El archivo 38 reemplaza la funcion: Cajero Movil a una caja y Pedidos a una barra.
    expect(sql).toContain(
      "IF v_role IN ('cashier', 'cashier_rrpp', 'cashier_online', 'cashier_online_rrpp', 'cashier_mobile') THEN",
    )
    expect(sql).toContain("ELSIF v_role IN ('bartender', 'orders') THEN")
  })
})

describe("Cajero Movil y Pedidos", () => {
  it("Cajero Movil a una caja, Pedidos a una barra; email, sin PIN, rol fijo", () => {
    expect(destinoDeRol("cashier_mobile")).toBe("caja")
    expect(destinoDeRol("orders")).toBe("barra")
    for (const r of ["cashier_mobile", "orders"]) {
      expect(esRolPosnet(r)).toBe(false)
      expect(rolFijo(r)).toBe(true)
    }
    expect(etiquetaRol("cashier_mobile")).toBe("Cajero Móvil (mesas)")
    expect(etiquetaRol("orders")).toBe("Pedidos (mesas)")
  })
})

describe("Caja online", () => {
  it("se asigna a una caja, no entra con PIN y su rol no cambia", () => {
    expect(destinoDeRol("cashier_online")).toBe("caja")
    expect(esRolDeCaja("cashier_online")).toBe(true)
    expect(esRolPosnet("cashier_online")).toBe(false)
    expect(rolFijo("cashier_online")).toBe(true)
    expect(rolFijo("club_admin")).toBe(true)
    expect(rolFijo("cashier")).toBe(false)
  })

  it("Caja online RRPP: igual que la Caja online (caja, email, rol fijo)", () => {
    expect(etiquetaRol("cashier_online_rrpp")).toBe("Caja online RRPP (Mercado Pago)")
    expect(destinoDeRol("cashier_online_rrpp")).toBe("caja")
    expect(esRolDeCaja("cashier_online_rrpp")).toBe(true)
    expect(esRolPosnet("cashier_online_rrpp")).toBe(false)
    expect(rolFijo("cashier_online_rrpp")).toBe(true)
    // La base: email sin usuario ni PIN, y sus ventas quedan RRPP
    expect(sql).toContain(
      "(role IN ('cashier_online', 'cashier_online_rrpp') AND email IS NOT NULL AND username IS NULL AND pin_hash IS NULL)",
    )
    // is_rrpp lo sella el archivo 33 (el 38 no lo cambia: el Cajero Movil no es RRPP).
    expect(sql33).toContain("u.role IN ('cashier_rrpp', 'cashier_online_rrpp')")
  })
})
