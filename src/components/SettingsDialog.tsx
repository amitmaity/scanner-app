import { OCR_LANGUAGES } from '../lib/ocr'
import type { OcrLanguage, Settings } from '../lib/settings'
import { Modal } from './Modal'

interface SettingsDialogProps {
  settings: Settings
  onChange: (settings: Partial<Settings>) => void
  onClose: () => void
}

const TOGGLES: {
  key: 'autoCapture' | 'adjustEachPage' | 'autoOcr'
  label: string
  hint: string
}[] = [
  {
    key: 'autoCapture',
    label: 'Capture automatically',
    hint: 'Takes the photo once a page is held steady.',
  },
  {
    key: 'adjustEachPage',
    label: 'Adjust every page',
    hint: 'Opens crop and filters after each photo instead of scanning on.',
  },
  {
    key: 'autoOcr',
    label: 'Read text automatically',
    hint: 'Lets you search inside scans. Runs on this device.',
  },
]

export function SettingsDialog({ settings, onChange, onClose }: SettingsDialogProps) {
  return (
    <Modal title="Settings" onClose={onClose}>
      <div className="settings-list">
        {TOGGLES.map(({ key, label, hint }) => (
          <label key={key} className="setting">
            <span className="setting-text">
              <span>{label}</span>
              <span className="hint">{hint}</span>
            </span>
            <input
              type="checkbox"
              className="switch"
              checked={settings[key]}
              onChange={(e) => onChange({ [key]: e.target.checked })}
            />
          </label>
        ))}
        <label className="setting">
          <span className="setting-text">
            <span>Language of your documents</span>
            <span className="hint">Used when reading text.</span>
          </span>
          <select
            className="form-input"
            value={settings.ocrLanguage}
            onChange={(e) => onChange({ ocrLanguage: e.target.value as OcrLanguage })}
          >
            {OCR_LANGUAGES.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="modal-actions">
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Modal>
  )
}
