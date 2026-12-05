import { describe, expect, it } from "vitest"
import {
  aCentavos,
  desdeCentavos,
  diferenciaCantidad,
  diferenciaMonto,
  etiquetaJornada,
  etiquetaMinutos,
  formatearDiferenciaMonto,
  horaDeMinutoJornada,
  nocheSemanaAnterior,
  proyeccionCierre,
  resolverCriterio,
  unirDesgloses,
  unirSeries,
  type FilaDesglose,
  type NocheDashboard,
  type PuntoSerie,
} from "./dashboard"

function noche(id: string, dia: string, semana: number, inicio: string, cerrada = true): NocheDashboard {
  return {
    night_id: id,
    started_at: inicio,
    ended_at: cerrada ? inicio : null,
    business_day: dia,
    business_weekday: semana,
    duration_minutes: 300,
    tickets: 0,
    gross_total: "0",
    tax_total: "0",
    net_total: "0",
  }
}

function punto(minuto: number, acumulado: string): PuntoSerie {
  return {
    bucket_minute: minuto,
    bucket_start: "",
    tickets: 0,
    units: 0,
    gross_total: "0",
    net_total: "0",
    cumulative_tickets: 0,
    cumulative_gross: acumulado,
    cumulative_net: acumulado,
  }
}

describe("diferencias exactas en centavos", () => {
  it("convierte montos de texto y numero sin float", () => {
    expect(aCentavos("1500.5")).toBe(150050n)
    expect(aCentavos(0.1)).toBe(10n)
    expect(aCentavos("-20.05")).toBe(-2005n)
    expect(desdeCentavos(-2005n)).toBe("-20.05")
    expect(desdeCentavos(7n)).toBe("0.07")
  })

  it("diferencia en $ y % (un decimal, redondeado), verde arriba y rojo abajo", () => {
    const sube = diferenciaMonto("14000.00", "12000.00")
    expect(sube).toEqual({ valor: "2000.00", porcentaje: "+16,7 %", signo: 1 })
    expect(formatearDiferenciaMonto(sube)).toBe("+$2.000,00")
    const baja = diferenciaMonto(9000, "12000")
    expect(baja).toEqual({ valor: "-3000.00", porcentaje: "-25,0 %", signo: -1 })
    expect(formatearDiferenciaMonto(baja)).toBe("-$3.000,00")
    // 0,1 + 0,2 sin errores de float
    expect(diferenciaMonto(0.3, 0.1).valor).toBe("0.20")
    // Contra cero no hay porcentaje
    expect(diferenciaMonto("100", "0").porcentaje).toBeNull()
    expect(diferenciaCantidad(3, 2)).toEqual({ valor: "1", porcentaje: "+50,0 %", signo: 1 })
    expect(diferenciaCantidad(2, 2).signo).toBe(0)
  })

  it("proyeccion: lo vendido + lo que la comparada vendio desde esta altura hasta su cierre", () => {
    expect(proyeccionCierre("15000.00", "30000.00", "12000.00")).toBe("33000.00")
    expect(proyeccionCierre("0.10", "0.20", "0.10")).toBe("0.20")
  })
})

describe("noche para comparar", () => {
  const hoy = noche("hoy", "2026-11-19", 4, "2026-11-20T02:00:00Z", false)
  const semana = noche("semana", "2026-11-12", 4, "2026-11-13T02:00:00Z")
  const ayer = noche("ayer", "2026-11-18", 3, "2026-11-19T02:00:00Z")
  const mejor = noche("mejor", "2026-11-07", 6, "2026-11-08T02:00:00Z")

  it("por defecto, la misma noche de la semana anterior (jornada - 7)", () => {
    expect(nocheSemanaAnterior([hoy, ayer, semana, mejor], hoy)?.night_id).toBe("semana")
  })

  it("sin noche hace 7 dias: la ultima del mismo dia; si no, la anterior", () => {
    const hace14 = noche("hace14", "2026-11-05", 4, "2026-11-06T02:00:00Z")
    expect(nocheSemanaAnterior([hoy, ayer, hace14], hoy)?.night_id).toBe("hace14")
    expect(nocheSemanaAnterior([hoy, ayer], hoy)?.night_id).toBe("ayer")
    expect(nocheSemanaAnterior([hoy], hoy)).toBeNull()
  })

  it("la mejor noche no es la que se mira; una fecha elegida", () => {
    expect(resolverCriterio("mejor", [hoy, mejor], [hoy, mejor], hoy)?.night_id).toBe("mejor")
    expect(resolverCriterio("mejor", [hoy, mejor], [mejor, hoy], hoy)?.night_id).toBe("mejor")
    expect(resolverCriterio("noche:ayer", [hoy, ayer], [], hoy)?.night_id).toBe("ayer")
    expect(resolverCriterio("noche:hoy", [hoy], [], hoy)).toBeNull()
    expect(resolverCriterio("semana", [hoy], [], null)).toBeNull()
  })
})

describe("series alineadas por minuto desde el inicio", () => {
  it("une por minuto: la comparada completa y esta noche hasta ahora", () => {
    const esta = [punto(0, "1000"), punto(15, "2500.5")]
    const otra = [punto(0, "800"), punto(15, "2000"), punto(30, "4000")]
    const puntos = unirSeries(esta, otra, "cumulative_gross")
    expect(puntos.map((p) => p.minuto)).toEqual([0, 15, 30])
    expect(puntos[1]).toEqual({
      minuto: 15,
      actual: 2500.5,
      comparada: 2000,
      actualTexto: "2500.5",
      comparadaTexto: "2000",
    })
    expect(puntos[2].actual).toBeNull()
    expect(puntos[2].comparadaTexto).toBe("4000")
    expect(unirSeries(esta, null, "cumulative_gross").every((p) => p.comparada === null)).toBe(true)
  })

  it("une desgloses por clave (la comparada puede tener filas que hoy no estan)", () => {
    const fila = (clave: string, neto: string): FilaDesglose => ({
      item_key: clave,
      item_label: clave.toUpperCase(),
      item_kind: null,
      tickets: 1,
      units: null,
      gross_total: neto,
      tax_total: "0",
      net_total: neto,
      cost_total: null,
      net_margin: null,
    })
    const filas = unirDesgloses([fila("cash", "100")], [fila("pix", "50"), fila("cash", "80")])
    expect(filas.map((f) => [f.clave, f.actual?.net_total ?? null, f.comparada?.net_total ?? null])).toEqual([
      ["cash", "100", "80"],
      ["pix", null, "50"],
    ])
  })

  it("etiquetas del eje: tiempo desde el inicio o la hora de la jornada", () => {
    expect(etiquetaMinutos(45)).toBe("45 min")
    expect(etiquetaMinutos(60)).toBe("1 h")
    expect(etiquetaMinutos(90)).toBe("1 h 30 min")
    expect(horaDeMinutoJornada(660, 12)).toBe("23:00")
    expect(horaDeMinutoJornada(780, 12)).toBe("01:00")
    expect(etiquetaJornada({ business_day: "2026-11-13", business_weekday: 5 })).toBe("vie 13/11")
  })
})
