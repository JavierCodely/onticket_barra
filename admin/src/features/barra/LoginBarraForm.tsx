import { useState, type FormEvent } from "react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { limpiarPin, limpiarUsuario } from "@/lib/validaciones"
import { validarPedidoBarra, type PedidoLoginBarra } from "./sesion"

type Props = {
  // Valores conocidos (al renovar una sesion vencida: club y usuario fijos).
  inicial?: Partial<PedidoLoginBarra>
  fijos?: boolean
  textoBoton?: string
  onEntrar: (pedido: PedidoLoginBarra) => Promise<string | null>
}

// Club + usuario + PIN (CLAUDE.md, seccion 3 bis). El PIN no se guarda en
// ningun lado: se borra del formulario despues de cada intento.
export function LoginBarraForm({ inicial, fijos = false, textoBoton = "Entrar a la barra", onEntrar }: Props) {
  const [club, setClub] = useState(inicial?.club ?? "")
  const [usuario, setUsuario] = useState(inicial?.usuario ?? "")
  const [pin, setPin] = useState("")
  const [errores, setErrores] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [cargando, setCargando] = useState(false)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)
    const pedido = { club, usuario, pin }
    const v = validarPedidoBarra(pedido)
    setErrores(v)
    if (Object.keys(v).length > 0) return
    setCargando(true)
    try {
      const r = await onEntrar(pedido)
      if (r) setError(r)
    } finally {
      setPin("")
      setCargando(false)
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate aria-label="Entrar a la barra">
      <div className="flex flex-col gap-2">
        <Label htmlFor="barra-club">Club</Label>
        <Input
          id="barra-club"
          value={club}
          disabled={fijos}
          autoCapitalize="none"
          spellCheck={false}
          placeholder="club-demo"
          aria-invalid={Boolean(errores.club)}
          onChange={(e) => setClub(e.target.value)}
          className="h-11"
        />
        {errores.club && <p className="text-sm text-destructive">{errores.club}</p>}
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="barra-usuario">Usuario</Label>
        <Input
          id="barra-usuario"
          value={usuario}
          disabled={fijos}
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={Boolean(errores.usuario)}
          autoCorrect="off"
          onChange={(e) => setUsuario(limpiarUsuario(e.target.value))}
          className="h-11"
        />
        {errores.usuario && <p className="text-sm text-destructive">{errores.usuario}</p>}
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="barra-pin">PIN</Label>
        <Input
          id="barra-pin"
          type="password"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={12}
          value={pin}
          aria-invalid={Boolean(errores.pin)}
          onChange={(e) => setPin(limpiarPin(e.target.value))}
          className="h-11 tracking-widest"
        />
        {errores.pin && <p className="text-sm text-destructive">{errores.pin}</p>}
      </div>
      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Button type="submit" disabled={cargando} className="h-11">
        {cargando ? "Entrando..." : textoBoton}
      </Button>
    </form>
  )
}
