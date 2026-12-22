import { formatSpeed } from '../../lib/format'
import { buildSpeedAxis, summarizeSpeed } from './speed-history'
import type { SpeedSample } from './speed-history'

const VIEW_WIDTH = 600
const VERTICAL_PADDING = 6

function linePath(
  samples: SpeedSample[],
  value: (sample: SpeedSample) => number,
  max: number,
  height: number,
): string {
  const innerHeight = height - VERTICAL_PADDING * 2
  return samples
    .map((sample, index) => {
      const x =
        samples.length === 1 ? VIEW_WIDTH / 2 : (index / (samples.length - 1)) * VIEW_WIDTH
      const y = VERTICAL_PADDING + (1 - value(sample) / max) * innerHeight
      return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
}

interface SpeedGraphProps {
  samples: SpeedSample[]
  height?: number
  compact?: boolean
  label: string
}

function formatAxisSpeed(bytesPerSecond: number): string {
  return bytesPerSecond > 0 ? formatSpeed(bytesPerSecond) : '0'
}

export function SpeedGraph({ samples, height = 72, compact = false, label }: SpeedGraphProps) {
  const summary = summarizeSpeed(samples)
  const hasPlot = samples.length >= 2
  const axis = buildSpeedAxis(Math.max(summary.peakDownload, summary.peakUpload))
  const downloadPath = linePath(samples, (sample) => sample.download, axis.max, height)
  const uploadPath = linePath(samples, (sample) => sample.upload, axis.max, height)
  const areaPath = downloadPath
    ? `${downloadPath} L${VIEW_WIDTH},${height - VERTICAL_PADDING} L0,${height - VERTICAL_PADDING} Z`
    : ''
  const plotInsetPercent = (VERTICAL_PADDING / height) * 100
  const tickPositions = [plotInsetPercent, 50, 100 - plotInsetPercent]
  const ariaLabel = `${label}. Download now ${formatSpeed(summary.currentDownload)}, peak ${formatSpeed(summary.peakDownload)}. Upload now ${formatSpeed(summary.currentUpload)}, peak ${formatSpeed(summary.peakUpload)}.`

  return (
    <figure className={`speed-graph${compact ? ' speed-graph--compact' : ''}`}>
      <div className="speed-graph-plot">
        {!compact && hasPlot ? (
          <div className="speed-graph-y-axis" aria-hidden="true">
            {axis.ticks.map((tick, index) => (
              <span
                key={tick}
                className="speed-graph-y-tick"
                style={{ top: `${tickPositions[index] ?? 50}%` }}
              >
                <span>{formatAxisSpeed(tick)}</span>
                <span className="speed-graph-y-mark" />
              </span>
            ))}
          </div>
        ) : null}
        <div className="speed-graph-canvas" style={{ height }}>
          {!hasPlot ? (
            <p className="speed-graph-empty">Collecting speed samples…</p>
          ) : (
            <svg
              viewBox={`0 0 ${VIEW_WIDTH} ${height}`}
              preserveAspectRatio="none"
              role="img"
              aria-label={ariaLabel}
            >
              <path className="speed-graph-area" d={areaPath} />
              <path
                className="speed-graph-line speed-graph-line--download"
                d={downloadPath}
                vectorEffect="non-scaling-stroke"
              />
              <path
                className="speed-graph-line speed-graph-line--upload"
                d={uploadPath}
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          )}
        </div>
      </div>
      <figcaption className="speed-graph-legend">
        <span className="speed-graph-legend-item">
          <span className="speed-graph-dot speed-graph-dot--download" aria-hidden="true" />
          {formatSpeed(summary.currentDownload)} <small>down</small>
        </span>
        <span className="speed-graph-legend-item">
          <span className="speed-graph-dot speed-graph-dot--upload" aria-hidden="true" />
          {formatSpeed(summary.currentUpload)} <small>up</small>
        </span>
        {compact ? (
          <span className="speed-graph-legend-item speed-graph-legend-item--muted">
            peak {formatSpeed(Math.max(summary.peakDownload, summary.peakUpload))}
          </span>
        ) : (
          <>
            <span className="speed-graph-legend-item speed-graph-legend-item--muted">
              Peak {formatSpeed(summary.peakDownload)} down · {formatSpeed(summary.peakUpload)} up
            </span>
            <span className="speed-graph-legend-item speed-graph-legend-item--muted">
              Avg {formatSpeed(summary.averageDownload)} down · {formatSpeed(summary.averageUpload)} up
            </span>
          </>
        )}
      </figcaption>
    </figure>
  )
}
