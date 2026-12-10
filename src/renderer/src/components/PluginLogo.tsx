import { Plug } from 'lucide-react'

/** Logo do aplicativo que o plugin conecta, ou uma tomada quando ele não tem logo. */
export function PluginLogo({ logo }: { logo?: string }): JSX.Element {
  return (
    <span className={`plugin-logo ${logo ? 'has-image' : ''}`} aria-hidden="true">
      {logo ? <img src={logo} alt="" draggable={false} /> : <Plug size={18} />}
    </span>
  )
}
