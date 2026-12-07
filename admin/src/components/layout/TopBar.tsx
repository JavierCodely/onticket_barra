import { Marca } from "@/components/layout/Marca"
import { ThemeToggle } from "@/features/theme/ThemeToggle"

export function TopBar() {
  return (
    <header className="flex h-14 items-center justify-between border-b border-border bg-background/50 px-4 backdrop-blur-xl">
      <Marca />
      <ThemeToggle />
    </header>
  )
}
