import { Power, MonitorSpeaker } from 'lucide-react'
import { AURA_MODES, THEMES, type Palette, type Settings, type LevelsFrame } from '../shared/types'
import { ModePreview } from './ModePreview'
import { Section, Slider, Toggle } from './ui'

export function AuraPanel({ settings, update, palette, albumPalette, audioSource }: {
  settings: Settings
  update: (patch: Partial<Settings>) => void
  palette: Palette
  albumPalette: Palette
  audioSource: LevelsFrame['source']
}) {
  const on = settings.effectsEnabled
  return (
    <div className="aura-panel" data-nodrag>
      <button
        type="button"
        className={`master ${on ? 'on' : ''}`}
        onClick={() => update({ effectsEnabled: !on })}
        aria-pressed={on}
      >
        <span className="master-icon"><Power size={18} /></span>
        <span className="row-text">
          <span className="row-label">Screen aura</span>
          <span className="row-hint">{on ? 'Glowing around your display' : 'Off · no overlay is running'} · Ctrl+Alt+E</span>
        </span>
        <span className={`switch ${on ? 'on' : ''}`}><i /></span>
      </button>

      <Section title="Mode">
        <div className={`mode-grid ${on ? '' : 'dim'}`}>
          {AURA_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`mode-tile ${on && settings.mode === m.id ? 'selected' : ''}`}
              onClick={() => update({ mode: m.id, effectsEnabled: true })}
              title={m.hint}
              aria-pressed={on && settings.mode === m.id}
            >
              <span className="mode-screen">
                <ModePreview mode={m.id} palette={palette} intensity={settings.intensity} thickness={settings.thickness} hueCycle={settings.hueCycle} />
              </span>
              <span className="mode-name">{m.label}</span>
            </button>
          ))}
        </div>
        <p className="mode-hint">{AURA_MODES.find((m) => m.id === settings.mode)?.hint}</p>
      </Section>

      <Section title="Colour">
        <div className="swatches">
          {THEMES.map((t) => {
            const p = t.palette ?? albumPalette
            return (
              <button
                key={t.id}
                type="button"
                className={`swatch ${settings.theme === t.id ? 'selected' : ''}`}
                style={{ background: `linear-gradient(135deg, ${p.primary}, ${p.secondary} 60%, ${p.accent})` }}
                onClick={() => update({ theme: t.id })}
                title={t.label}
                aria-label={`${t.label} colours`}
                aria-pressed={settings.theme === t.id}
              />
            )
          })}
        </div>
        <Toggle label="Cycle colours" hint="Slowly rotate the hue over time" checked={settings.hueCycle} onChange={(v) => update({ hueCycle: v })} />
      </Section>

      <Section title="Feel">
        <Slider label="Intensity" value={settings.intensity} min={0.2} max={1.6} onChange={(v) => update({ intensity: v })} format={(v) => `${Math.round(v * 100)}%`} />
        <Slider label="Reach" value={settings.thickness} min={0.5} max={1.6} onChange={(v) => update({ thickness: v })} format={(v) => `${Math.round(v * 100)}%`} />
      </Section>

      <Section title="Behaviour">
        <Toggle label="Fade out when paused" hint="Aura disappears when no music plays" checked={settings.autoHideWhenPaused} onChange={(v) => update({ autoHideWhenPaused: v })} />
        <Toggle label="Peek on track change" hint="Show the island for a few seconds when the song changes" checked={settings.peekOnTrackChange} onChange={(v) => update({ peekOnTrackChange: v })} />
        <Toggle label="All displays" hint="Wrap every monitor, not just the main one" checked={settings.allDisplays} onChange={(v) => update({ allDisplays: v })} />
        <Toggle label="Launch at login" checked={settings.launchAtLogin} onChange={(v) => update({ launchAtLogin: v })} />
      </Section>

      <div className="status-line">
        <MonitorSpeaker size={14} />
        <span>
          {!on ? 'Aura is off'
            : audioSource === 'live' ? 'Reacting to live system audio'
            : audioSource === 'simulated' ? 'Audio capture unavailable · simulated motion'
            : 'Waiting for music'}
        </span>
      </div>

      <div className="shortcuts">
        <kbd>Ctrl</kbd><kbd>Alt</kbd><kbd>Space</kbd><span>show / hide</span>
        <kbd>E</kbd><span>aura</span>
        <kbd>M</kbd><span>next mode</span>
        <kbd>L</kbd><span>expand</span>
      </div>

      <button type="button" className="quit" onClick={() => window.sounaura.quit()}>Quit Sounaura</button>
    </div>
  )
}
