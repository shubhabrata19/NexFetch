import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AppInfo,
  CreateJobRequest,
  DependencyStatus,
  DownloadJob,
  EngineInfo,
  Settings,
  SettingsPatch,
  TorrentSetupUpdateRequest,
} from '@shared/ipc/contracts'
import type { TorrentFilePriority } from '@shared/domain/torrent'
import { resolveLightSkin, resolveTheme } from '@shared/theme'
import brandIcon from './assets/nexfetch-icon.png'
import { ErrorPanel } from './components/ErrorPanel'
import { RemoveDownloadDialog } from './components/RemoveDownloadDialog'
import type { RemovalAction } from './components/RemoveDownloadDialog'
import { Sidebar } from './components/Sidebar'
import { Toast } from './components/Toast'
import type { ToastState } from './components/Toast'
import type { View } from './components/Sidebar'
import { DownloadsPage } from './features/downloads/DownloadsPage'
import type { SourceTab } from './features/downloads/DownloadsPage'
import { HistoryPage } from './features/history/HistoryPage'
import { SettingsPage } from './features/settings/SettingsPage'
import { TorrentsPage } from './features/torrent/TorrentsPage'

interface RemovalRequest {
  jobId: string
  action: RemovalAction
}

function BootScreen() {
  return (
    <div className="boot-screen">
      <div className="boot-mark">
        <img src={brandIcon} alt="" />
      </div>
      <p className="eyebrow">NexFetch</p>
      <p className="boot-message">Preparing your download workspace…</p>
      <div className="spinner" aria-hidden="true" />
    </div>
  )
}

export default function App() {
  const [view, setView] = useState<View>('downloads')
  const [downloadSource, setDownloadSource] = useState<SourceTab>('youtube')
  const [selectedTorrentId, setSelectedTorrentId] = useState<string | null>(null)
  const [lastTorrentLookupId, setLastTorrentLookupId] = useState<string | null>(null)
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>(() =>
    resolveTheme('system', window.matchMedia('(prefers-color-scheme: dark)').matches),
  )
  const [dependencies, setDependencies] = useState<DependencyStatus | null>(null)
  const [engines, setEngines] = useState<EngineInfo[]>([])
  const [jobs, setJobs] = useState<DownloadJob[]>([])
  const [loading, setLoading] = useState(true)
  const [fatalError, setFatalError] = useState<string | null>(null)
  const [rechecking, setRechecking] = useState(false)
  const [toast, setToast] = useState<ToastState | null>(null)
  const [removal, setRemoval] = useState<RemovalRequest | null>(null)
  const [removalBusy, setRemovalBusy] = useState(false)
  const [removingJobId, setRemovingJobId] = useState<string | null>(null)

  const showToast = useCallback((kind: ToastState['kind'], message: string): void => {
    setToast({ id: Date.now(), kind, message })
  }, [])

  const upsertJob = useCallback((job: DownloadJob): void => {
    setJobs((previous) => {
      const index = previous.findIndex((existing) => existing.id === job.id)
      if (index === -1) return [job, ...previous]
      const next = [...previous]
      next[index] = job
      return next
    })
  }, [])

  const load = useCallback(async (): Promise<void> => {
    if (!window.nexfetch) {
      setFatalError('The desktop bridge is unavailable. Restart the application.')
      setLoading(false)
      return
    }

    setLoading(true)
    setFatalError(null)

    const [infoResult, settingsResult, dependencyResult, engineResult, jobsResult] =
      await Promise.all([
        window.nexfetch.app.getInfo(),
        window.nexfetch.settings.get(),
        window.nexfetch.dependencies.getStatus(),
        window.nexfetch.engines.list(),
        window.nexfetch.jobs.list(),
      ])

    if (!infoResult.ok) {
      setFatalError(infoResult.error.message)
      setLoading(false)
      return
    }
    if (!settingsResult.ok) {
      setFatalError(settingsResult.error.message)
      setLoading(false)
      return
    }

    setInfo(infoResult.data)
    setSettings(settingsResult.data)
    if (dependencyResult.ok) {
      setDependencies(dependencyResult.data)
    } else {
      showToast('error', dependencyResult.error.message)
    }
    if (engineResult.ok) {
      setEngines(engineResult.data)
    }
    if (jobsResult.ok) {
      setJobs(jobsResult.data)
      const activeLookup = jobsResult.data
        .filter(
          (job) =>
            job.engineId === 'torrent' &&
            job.details?.engineId === 'torrent' &&
            job.details.lookup !== undefined &&
            job.status === 'metadata',
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
      if (activeLookup) setLastTorrentLookupId(activeLookup.id)
    } else {
      showToast('error', jobsResult.error.message)
    }
    setLoading(false)
  }, [showToast])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!window.nexfetch) return
    const unsubscribeSettings = window.nexfetch.settings.onChanged(setSettings)
    const unsubscribeDependencies = window.nexfetch.dependencies.onChanged(setDependencies)
    const unsubscribeJobs = window.nexfetch.jobs.onChanged(upsertJob)
    const unsubscribeRemoved = window.nexfetch.jobs.onRemoved((jobId) => {
      setJobs((previous) => previous.filter((job) => job.id !== jobId))
      setLastTorrentLookupId((current) => (current === jobId ? null : current))
    })
    return () => {
      unsubscribeSettings()
      unsubscribeDependencies()
      unsubscribeJobs()
      unsubscribeRemoved()
    }
  }, [upsertJob])

  const lastLookupStatusRef = useRef<string | null>(null)
  const lastLookupIdRef = useRef<string | null>(null)
  useEffect(() => {
    const lookup = jobs.find((job) => job.id === lastTorrentLookupId)
    if (!lookup) {
      lastLookupIdRef.current = null
      lastLookupStatusRef.current = null
      return
    }
    if (lastLookupIdRef.current !== lookup.id) {
      lastLookupIdRef.current = lookup.id
      lastLookupStatusRef.current = lookup.status
      if (lookup.status === 'setup') {
        showToast('success', `Metadata ready for ${lookup.title}. Review the setup in Torrents.`)
      } else if (lookup.status === 'failed') {
        showToast('error', lookup.error?.message ?? 'The torrent metadata could not be found.')
      }
      return
    }

    const previous = lastLookupStatusRef.current
    lastLookupStatusRef.current = lookup.status
    if (previous === 'metadata' && lookup.status === 'setup') {
      showToast('success', `Metadata ready for ${lookup.title}. Review the setup in Torrents.`)
    }
    if (previous === 'metadata' && lookup.status === 'failed') {
      showToast('error', lookup.error?.message ?? 'The torrent metadata could not be found.')
    }
  }, [jobs, lastTorrentLookupId, showToast])

  const theme = settings?.theme
  const lightSkin = resolveLightSkin(settings?.lightSkin)
  useEffect(() => {
    if (!theme) return
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = (): void => {
      const resolved = resolveTheme(theme, query.matches)
      document.documentElement.dataset.theme = resolved
      document.documentElement.dataset.skin = lightSkin
      setResolvedTheme(resolved)
    }
    apply()
    if (theme !== 'system') return

    query.addEventListener('change', apply)
    return () => query.removeEventListener('change', apply)
  }, [theme, lightSkin])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 5000)
    return () => window.clearTimeout(timer)
  }, [toast])

  // Development-only screenshot harness used by scripts/capture-screenshots.ps1.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const handler = (event: Event): void => {
      const detail = (event as CustomEvent<string>).detail
      if (typeof detail !== 'string') return
      const [nextView, source] = detail.split(':')
      if (
        nextView !== 'downloads' &&
        nextView !== 'torrents' &&
        nextView !== 'history' &&
        nextView !== 'settings'
      ) {
        return
      }
      setView(nextView)
      if (
        nextView === 'downloads' &&
        (source === 'youtube' || source === 'http' || source === 'torrent')
      ) {
        setDownloadSource(source)
      }
      if (nextView === 'settings' && source === 'appearance') {
        window.setTimeout(() => {
          document
            .querySelector('.settings-card[aria-labelledby="settings-appearance-title"]')
            ?.scrollIntoView({ block: 'center' })
        }, 120)
      }
    }
    window.addEventListener('nexfetch:capture-view', handler)
    return () => window.removeEventListener('nexfetch:capture-view', handler)
  }, [])

  const updateSettings = useCallback(
    async (patch: SettingsPatch): Promise<Settings | null> => {
      const result = await window.nexfetch.settings.update(patch)
      if (!result.ok) {
        showToast('error', result.error.message)
        return null
      }
      setSettings(result.data)
      return result.data
    },
    [showToast],
  )

  const toggleTheme = useCallback((): void => {
    void updateSettings({ theme: resolvedTheme === 'dark' ? 'light' : 'dark' })
  }, [resolvedTheme, updateSettings])

  const chooseDirectory = useCallback(async (): Promise<void> => {
    const result = await window.nexfetch.system.chooseDirectory()
    if (!result.ok) {
      showToast('error', result.error.message)
      return
    }
    if (result.data) {
      const updated = await updateSettings({ downloadDirectory: result.data })
      if (updated) showToast('success', 'Download folder updated.')
    }
  }, [showToast, updateSettings])

  const openDestination = useCallback(async (): Promise<void> => {
    const result = await window.nexfetch.system.openDestination()
    if (!result.ok) showToast('error', result.error.message)
  }, [showToast])

  const openLogs = useCallback(async (): Promise<void> => {
    const result = await window.nexfetch.system.openLogs()
    if (!result.ok) showToast('error', result.error.message)
  }, [showToast])

  const openReleases = useCallback(async (): Promise<void> => {
    const result = await window.nexfetch.system.openReleases()
    if (!result.ok) showToast('error', result.error.message)
  }, [showToast])

  const recheckDependencies = useCallback(async (): Promise<void> => {
    setRechecking(true)
    try {
      const result = await window.nexfetch.dependencies.recheck()
      if (!result.ok) {
        showToast('error', result.error.message)
        return
      }
      setDependencies(result.data)
      const allReady = [
        result.data.ytDlp,
        result.data.ffmpeg,
        result.data.ffprobe,
        result.data.torrentHelper,
      ].every((dependency) => dependency.state === 'ready')
      showToast(
        allReady ? 'success' : 'info',
        allReady
          ? 'All runtime dependencies are ready.'
          : 'Dependency check complete — setup is still required.',
      )
    } finally {
      setRechecking(false)
    }
  }, [showToast])

  const createJob = useCallback(
    async (request: CreateJobRequest): Promise<DownloadJob | null> => {
      const result = await window.nexfetch.jobs.create(request)
      if (!result.ok) {
        showToast('error', result.error.message)
        return null
      }
      upsertJob(result.data)
      showToast('success', 'Added to the download queue.')
      return result.data
    },
    [showToast, upsertJob],
  )

  const createTorrentSetup = useCallback(
    async (request: CreateJobRequest): Promise<DownloadJob | null> => {
      const result = await window.nexfetch.jobs.create(request)
      if (!result.ok) {
        showToast('error', result.error.message)
        return null
      }
      upsertJob(result.data)
      showToast('success', 'Torrent ready to set up.')
      return result.data
    },
    [showToast, upsertJob],
  )

  const lookupTorrent = useCallback(
    async (source: string): Promise<DownloadJob | null> => {
      const result = await window.nexfetch.torrent.lookup(source)
      if (!result.ok) {
        showToast('error', result.error.message)
        return null
      }
      upsertJob(result.data)
      setLastTorrentLookupId(result.data.id)
      showToast('info', 'Searching the DHT for torrent metadata…')
      return result.data
    },
    [showToast, upsertJob],
  )

  const openTorrent = useCallback((jobId: string): void => {
    setSelectedTorrentId(jobId)
    setView('torrents')
  }, [])

  const startTorrentSetup = useCallback(
    async (request: TorrentSetupUpdateRequest): Promise<DownloadJob | null> => {
      const result = await window.nexfetch.jobs.startSetup(request)
      if (!result.ok) {
        showToast('error', result.error.message)
        return null
      }
      upsertJob(result.data)
      showToast('success', 'Torrent added to the download queue.')
      return result.data
    },
    [showToast, upsertJob],
  )

  const startSeeding = useCallback(
    (jobId: string): void => {
      void (async () => {
        const result = await window.nexfetch.jobs.startSeeding({ jobId })
        if (!result.ok) {
          showToast('error', result.error.message)
          return
        }
        upsertJob(result.data)
        showToast('info', 'Seeding started.')
      })()
    },
    [showToast, upsertJob],
  )

  const stopSeeding = useCallback(
    (jobId: string): void => {
      void (async () => {
        const result = await window.nexfetch.jobs.stopSeeding({ jobId })
        if (!result.ok) {
          showToast('error', result.error.message)
          return
        }
        upsertJob(result.data)
        showToast('info', 'Seeding stopped.')
      })()
    },
    [showToast, upsertJob],
  )

  const setTorrentLimits = useCallback(
    async (
      jobId: string,
      downloadLimitBytesPerSecond: number | null,
      uploadLimitBytesPerSecond: number | null,
      maxConnections: number | null,
    ): Promise<DownloadJob | null> => {
      const result = await window.nexfetch.jobs.setTorrentLimits({
        jobId,
        downloadLimitBytesPerSecond,
        uploadLimitBytesPerSecond,
        maxConnections,
      })
      if (!result.ok) {
        showToast('error', result.error.message)
        return null
      }
      upsertJob(result.data)
      showToast('success', 'Transfer limits updated.')
      return result.data
    },
    [showToast, upsertJob],
  )

  const setTorrentFilePriorities = useCallback(
    async (jobId: string, filePriorities: TorrentFilePriority[]): Promise<DownloadJob | null> => {
      const result = await window.nexfetch.jobs.setTorrentFilePriorities({ jobId, filePriorities })
      if (!result.ok) {
        showToast('error', result.error.message)
        return null
      }
      upsertJob(result.data)
      showToast('success', 'File priorities updated.')
      return result.data
    },
    [showToast, upsertJob],
  )

  const findMorePeers = useCallback(
    (jobId: string): void => {
      void (async () => {
        const result = await window.nexfetch.jobs.findMorePeers({ jobId })
        if (!result.ok) {
          showToast('error', result.error.message)
          return
        }
        upsertJob(result.data)
        showToast('info', 'Asking trackers and DHT for more peers.')
      })()
    },
    [showToast, upsertJob],
  )

  const verifyTorrent = useCallback(
    (jobId: string): void => {
      void (async () => {
        const result = await window.nexfetch.jobs.verifyTorrent({ jobId })
        if (!result.ok) {
          showToast('error', result.error.message)
          return
        }
        upsertJob(result.data)
        showToast('info', 'Checking torrent pieces.')
      })()
    },
    [showToast, upsertJob],
  )

  const cancelJob = useCallback(
    (jobId: string): void => {
      void (async () => {
        const result = await window.nexfetch.jobs.cancel({ jobId })
        if (!result.ok) {
          showToast('error', result.error.message)
          return
        }
        upsertJob(result.data)
      })()
    },
    [showToast, upsertJob],
  )

  const pauseJob = useCallback(
    (jobId: string): void => {
      void (async () => {
        const result = await window.nexfetch.jobs.pause({ jobId })
        if (!result.ok) {
          showToast('error', result.error.message)
          return
        }
        upsertJob(result.data)
      })()
    },
    [showToast, upsertJob],
  )

  const resumeJob = useCallback(
    (jobId: string): void => {
      void (async () => {
        const result = await window.nexfetch.jobs.resume({ jobId })
        if (!result.ok) {
          showToast('error', result.error.message)
          return
        }
        upsertJob(result.data)
        showToast('info', 'Download resumed.')
      })()
    },
    [showToast, upsertJob],
  )

  const retryJob = useCallback(
    (jobId: string): void => {
      void (async () => {
        const previous = jobs.find((job) => job.id === jobId)
        const result = await window.nexfetch.jobs.retry({ jobId })
        if (!result.ok) {
          showToast('error', result.error.message)
          return
        }
        upsertJob(result.data)
        if (previous?.details?.engineId === 'torrent' && previous.details.lookup !== undefined) {
          setLastTorrentLookupId(jobId)
          showToast('info', 'Retrying the metadata lookup.')
        } else {
          showToast('info', 'Download queued again.')
        }
      })()
    },
    [jobs, showToast, upsertJob],
  )

  const requestRemoveJob = useCallback((jobId: string): void => {
    setRemoval({ jobId, action: 'remove' })
  }, [])

  const requestCloseTorrent = useCallback((jobId: string): void => {
    setRemoval({ jobId, action: 'close' })
  }, [])

  const dismissRemoval = useCallback((): void => {
    if (removalBusy) return
    setRemoval(null)
  }, [removalBusy])

  const confirmRemoval = useCallback(
    (deleteFiles: boolean): void => {
      void (async () => {
        const request = removal
        if (!request) return
        const job = jobs.find((candidate) => candidate.id === request.jobId)
        if (!job) {
          setRemoval(null)
          return
        }

        setRemovalBusy(true)
        try {
          const terminal =
            job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled'
          if (
            request.action === 'close' &&
            !terminal &&
            job.status !== 'setup' &&
            job.status !== 'paused'
          ) {
            const cancelled = await window.nexfetch.jobs.cancel({ jobId: job.id })
            if (!cancelled.ok) {
              showToast('error', cancelled.error.message)
              return
            }
            upsertJob(cancelled.data)
          }

          const removed = await window.nexfetch.jobs.remove({ jobId: job.id, deleteFiles })
          if (!removed.ok) {
            // Keep the dialog open so the user can retry, or remove the entry without
            // deleting files, when the payload is locked by another program.
            showToast('error', removed.error.message)
            return
          }

          setRemoval(null)
          const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
          setRemovingJobId(job.id)
          if (!reducedMotion) {
            await new Promise<void>((done) => window.setTimeout(done, 220))
          }
          setJobs((previous) => previous.filter((candidate) => candidate.id !== job.id))
          setSelectedTorrentId((current) => (current === job.id ? null : current))
          setLastTorrentLookupId((current) => (current === job.id ? null : current))
        } catch {
          showToast('error', 'The download could not be removed.')
        } finally {
          setRemovalBusy(false)
          setRemovingJobId(null)
        }
      })()
    },
    [jobs, removal, showToast, upsertJob],
  )

  const openJobLocation = useCallback(
    (jobId: string, revealFile: boolean): void => {
      void (async () => {
        const result = await window.nexfetch.jobs.openLocation({ jobId, revealFile })
        if (!result.ok) showToast('error', result.error.message)
      })()
    },
    [showToast],
  )

  const removalJob = removal ? (jobs.find((job) => job.id === removal.jobId) ?? null) : null

  if (loading) return <BootScreen />

  if (fatalError || !settings || !info) {
    return (
      <ErrorPanel
        message={fatalError ?? 'The application state could not be loaded.'}
        onRetry={() => {
          void load()
        }}
      />
    )
  }

  return (
    <div className="app-shell">
      <Sidebar
        view={view}
        version={info.version}
        dependencies={dependencies}
        jobs={jobs}
        engines={engines}
        resolvedTheme={resolvedTheme}
        lightSkin={lightSkin}
        onNavigate={setView}
        onStopJob={cancelJob}
        onPauseJob={pauseJob}
        onResumeJob={resumeJob}
        onToggleTheme={toggleTheme}
      />

      <main className="main-scroll">
        {view === 'downloads' ? (
          <DownloadsPage
            settings={settings}
            dependencies={dependencies}
            engines={engines}
            jobs={jobs}
            source={downloadSource}
            lastTorrentLookupId={lastTorrentLookupId}
            onSourceChange={setDownloadSource}
            onCreateJob={createJob}
            onCreateTorrent={createTorrentSetup}
            onLookupTorrent={lookupTorrent}
            onOpenTorrent={openTorrent}
            onCancelJob={cancelJob}
            onPauseJob={pauseJob}
            onResumeJob={resumeJob}
            onStopSeeding={stopSeeding}
            onRetryJob={retryJob}
            onRequestRemoveJob={requestRemoveJob}
            onOpenJobLocation={openJobLocation}
            removingJobId={removingJobId}
            onOpenDestination={() => {
              void openDestination()
            }}
            onOpenSettings={() => setView('settings')}
            onViewHistory={() => setView('history')}
          />
        ) : null}

        {view === 'torrents' ? (
          <TorrentsPage
            settings={settings}
            jobs={jobs}
            selectedJobId={selectedTorrentId}
            onSelectJob={setSelectedTorrentId}
            onStartSetup={startTorrentSetup}
            onCancelJob={cancelJob}
            onPauseJob={pauseJob}
            onResumeJob={resumeJob}
            onRetryJob={retryJob}
            onStartSeeding={startSeeding}
            onStopSeeding={stopSeeding}
            onRequestRemoveJob={requestRemoveJob}
            onRequestCloseTorrent={requestCloseTorrent}
            onOpenLocation={openJobLocation}
            onFindMorePeers={findMorePeers}
            onVerifyTorrent={verifyTorrent}
            onSetTorrentLimits={setTorrentLimits}
            onSetTorrentFilePriorities={setTorrentFilePriorities}
            onAddTorrent={() => {
              setDownloadSource('torrent')
              setView('downloads')
            }}
            onOpenSettings={() => setView('settings')}
          />
        ) : null}

        {view === 'history' ? (
          <HistoryPage
            jobs={jobs}
            onCancelJob={cancelJob}
            onRetryJob={retryJob}
            onStopSeeding={stopSeeding}
            onRequestRemoveJob={requestRemoveJob}
            onOpenJobLocation={openJobLocation}
            removingJobId={removingJobId}
          />
        ) : null}

        {view === 'settings' ? (
          <SettingsPage
            settings={settings}
            appInfo={info}
            dependencies={dependencies}
            resolvedTheme={resolvedTheme}
            rechecking={rechecking}
            onUpdate={updateSettings}
            onChooseDirectory={chooseDirectory}
            onRecheck={recheckDependencies}
            onOpenLogs={openLogs}
            onOpenReleases={openReleases}
          />
        ) : null}
      </main>

      {removal && removalJob ? (
        <RemoveDownloadDialog
          key={`${removal.action}-${removalJob.id}`}
          job={removalJob}
          action={removal.action}
          busy={removalBusy}
          onCancel={dismissRemoval}
          onConfirm={confirmRemoval}
        />
      ) : null}

      <Toast toast={toast} />
    </div>
  )
}
