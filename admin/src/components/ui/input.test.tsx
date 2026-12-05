import { describe, expect, it } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { Input } from "./input"
import { limpiarNumero } from "@/lib/numeros"

function Campo(props: React.ComponentProps<typeof Input>) {
  const [v, setV] = useState("")
  return <Input aria-label="campo" value={v} onChange={(e) => setV(e.target.value)} {...props} />
}

describe("campos numéricos: no dejan escribir letras", () => {
  it("limpiarNumero por tipo", () => {
    expect(limpiarNumero("1a2b3", "entero")).toBe("123")
    expect(limpiarNumero("1.5", "entero")).toBe("15")
    expect(limpiarNumero("-7", "entero")).toBe("7")
    expect(limpiarNumero("2.000,50 $", "decimal")).toBe("2.000,50")
    expect(limpiarNumero("abc", "decimal")).toBe("")
    expect(limpiarNumero("-5x", "entero-con-signo")).toBe("-5")
    expect(limpiarNumero("5-3", "entero-con-signo")).toBe("53")
  })

  it("inputMode numeric: solo dígitos (también al pegar)", async () => {
    const user = userEvent.setup()
    render(<Campo inputMode="numeric" />)
    const campo = screen.getByLabelText("campo")
    await user.type(campo, "12ab3.4")
    expect(campo).toHaveValue("1234")
    await user.clear(campo)
    await user.click(campo)
    await user.paste("9x9y")
    expect(campo).toHaveValue("99")
  })

  it("inputMode decimal: dígitos, punto y coma", async () => {
    const user = userEvent.setup()
    render(<Campo inputMode="decimal" />)
    const campo = screen.getByLabelText("campo")
    await user.type(campo, "2.000,5e0")
    expect(campo).toHaveValue("2.000,50")
  })

  it("soloNumeros entero-con-signo: admite el menos al principio", async () => {
    const user = userEvent.setup()
    render(<Campo soloNumeros="entero-con-signo" />)
    const campo = screen.getByLabelText("campo")
    await user.type(campo, "-1a2")
    expect(campo).toHaveValue("-12")
  })

  it("un campo de texto común no se toca", async () => {
    const user = userEvent.setup()
    render(<Campo />)
    await user.type(screen.getByLabelText("campo"), "Hola 1")
    expect(screen.getByLabelText("campo")).toHaveValue("Hola 1")
  })
})
