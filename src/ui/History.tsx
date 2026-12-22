import type { Reading } from '../storage/readings.ts'

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

interface Props {
  readings: Reading[]
  onDelete: (id: string) => void
}

export function History({ readings, onDelete }: Props) {
  return (
    <section className="history">
      <h2>Past readings</h2>
      {readings.length === 0 ? (
        <p className="muted">Finished readings are kept here, on this device only.</p>
      ) : (
        <ul>
          {readings.map((r) => (
            <li key={r.id}>
              <strong>{Math.round(r.bpm)}</strong>
              <span>
                {when.format(r.at)}
                <small>
                  {r.mode === 'timed' ? '30 s reading' : 'Live'}, {r.quality} signal
                </small>
              </span>
              <button type="button" className="quiet" onClick={() => onDelete(r.id)} aria-label={`Delete reading from ${when.format(r.at)}`}>
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
