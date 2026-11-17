// Campos numericos: no se pueden escribir ni pegar letras.
//   entero            solo digitos (cantidades, PIN, horas)
//   decimal           digitos, punto y coma (montos: "2.000,50")
//   entero-con-signo  digitos y un "-" al principio (ajustes de stock)
export type SoloNumeros = "entero" | "decimal" | "entero-con-signo"

export function limpiarNumero(valor: string, tipo: SoloNumeros): string {
  if (tipo === "decimal") return valor.replace(/[^\d.,]/g, "")
  const digitos = valor.replace(/\D/g, "")
  return tipo === "entero-con-signo" && valor.trimStart().startsWith("-") ? `-${digitos}` : digitos
}
