// Tiempo que hay que mantener apretado Cobrar (por defecto, 1 s): un toque o
// soltar antes no cobra, y se confirma una sola vez.
import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { BotonMantener } from "./BotonMantener"

describe("BotonMantener (tiempo por defecto)", () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  function preparar() {
    const onConfirmar = vi.fn()
    render(<BotonMantener onConfirmar={onConfirmar}>Cobrar</BotonMantener>)
    return { onConfirmar, boton: screen.getByRole("button") }
  }
  const pasar = (ms: number) => act(() => void vi.advanceTimersByTime(ms))

  it("confirma al segundo, una sola vez", () => {
    const { onConfirmar, boton } = preparar()
    fireEvent.pointerDown(boton)
    pasar(900)
    expect(onConfirmar).not.toHaveBeenCalled()
    pasar(150)
    expect(onConfirmar).toHaveBeenCalledTimes(1)
    pasar(3000)
    expect(onConfirmar).toHaveBeenCalledTimes(1)
  })

  it("soltar antes del segundo no confirma", () => {
    const { onConfirmar, boton } = preparar()
    fireEvent.pointerDown(boton)
    pasar(800)
    fireEvent.pointerUp(boton)
    pasar(3000)
    expect(onConfirmar).not.toHaveBeenCalled()
  })
})
