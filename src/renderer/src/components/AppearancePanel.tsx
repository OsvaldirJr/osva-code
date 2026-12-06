import { Check, Monitor, Moon, Sun } from 'lucide-react'
import {
  ACCENT_PRESETS,
  DEFAULT_APPEARANCE,
  SCALE_OPTIONS,
  THEME_LABEL,
  type AppearanceSettings,
  type ThemeMode
} from '../../../shared/appearance'

const THEMES: { id: ThemeMode; Icon: typeof Sun; hint: string }[] = [
  { id: 'dark', Icon: Moon, hint: 'Fundo escuro, o visual original.' },
  { id: 'light', Icon: Sun, hint: 'Fundo claro, bom em ambientes iluminados.' },
  { id: 'system', Icon: Monitor, hint: 'Segue o modo claro ou escuro do computador.' }
]

/** Aba Configurações → Aparência. As mudanças aparecem na hora e só ficam ao salvar. */
export function AppearancePanel({
  value,
  onChange
}: {
  value: AppearanceSettings
  onChange: (next: AppearanceSettings) => void
}): JSX.Element {
  const set = (patch: Partial<AppearanceSettings>): void => onChange({ ...value, ...patch })
  const isDefault = JSON.stringify(value) === JSON.stringify(DEFAULT_APPEARANCE)

  return (
    <div className="appearance-panel">
      <p className="help">
        As mudanças aparecem na hora para você ver como fica. Clique em Salvar para manter; se fechar sem salvar, volta
        ao que estava.
      </p>

      <section className="card">
        <h3 className="appearance-title">Tema</h3>
        <div className="appearance-themes" role="radiogroup" aria-label="Tema">
          {THEMES.map(({ id, Icon, hint }) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={value.theme === id}
              className={`appearance-theme ${value.theme === id ? 'active' : ''}`}
              onClick={() => set({ theme: id })}
            >
              <span className={`appearance-theme-preview preview-${id}`} aria-hidden="true">
                <span className="pv-side" />
                <span className="pv-main">
                  <span className="pv-line" />
                  <span className="pv-line short" />
                  <span className="pv-bubble" />
                </span>
              </span>
              <span className="appearance-theme-label">
                <Icon size={14} /> {THEME_LABEL[id]}
              </span>
              <span className="appearance-theme-hint">{hint}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="card">
        <h3 className="appearance-title">Cor de destaque</h3>
        <p className="help">Usada nos botões, links, seleção e itens ativos.</p>
        <div className="appearance-accents" role="radiogroup" aria-label="Cor de destaque">
          {ACCENT_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              role="radio"
              aria-checked={value.accent === preset.id}
              className={`appearance-accent ${value.accent === preset.id ? 'active' : ''}`}
              onClick={() => set({ accent: preset.id })}
              title={preset.label}
            >
              <span
                className="appearance-swatch"
                style={{ background: `linear-gradient(135deg, ${preset.light}, ${preset.deep})` }}
              >
                {value.accent === preset.id && <Check size={14} />}
              </span>
              <span>{preset.label}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="card">
        <h3 className="appearance-title">Tamanho da interface</h3>
        <p className="help">Aumenta ou diminui textos, botões e espaços de todas as telas.</p>
        <div className="appearance-segmented" role="radiogroup" aria-label="Tamanho da interface">
          {SCALE_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={value.scale === option.value}
              className={value.scale === option.value ? 'active' : ''}
              onClick={() => set({ scale: option.value })}
            >
              {option.label}
              <small>{Math.round(option.value * 100)}%</small>
            </button>
          ))}
        </div>
      </section>

      <section className="card">
        <h3 className="appearance-title">Efeitos</h3>
        <label className="appearance-toggle">
          <input
            type="checkbox"
            checked={value.backgroundGlow}
            onChange={(e) => set({ backgroundGlow: e.target.checked })}
          />
          <span>
            <strong>Brilho colorido no fundo</strong>
            <small>Os degradês suaves atrás das telas. Desligue para um fundo liso.</small>
          </span>
        </label>
        <label className="appearance-toggle">
          <input
            type="checkbox"
            checked={value.reduceMotion}
            onChange={(e) => set({ reduceMotion: e.target.checked })}
          />
          <span>
            <strong>Reduzir animações</strong>
            <small>Tira transições e movimentos da interface.</small>
          </span>
        </label>
      </section>

      <div className="appearance-reset">
        <button type="button" className="ghost" disabled={isDefault} onClick={() => onChange({ ...DEFAULT_APPEARANCE })}>
          Voltar ao padrão
        </button>
      </div>
    </div>
  )
}
