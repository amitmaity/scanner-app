import { useEffect, useRef, useState } from 'react'
import { CameraCapture } from './components/CameraCapture'
import { ContactDialog } from './components/ContactDialog'
import { CropEditor } from './components/CropEditor'
import { ExportDialog } from './components/ExportDialog'
import { FilterControls } from './components/FilterControls'
import { Icon } from './components/Icon'
import { InstallPrompt } from './components/InstallPrompt'
import { Library } from './components/Library'
import { MarkupEditor } from './components/MarkupEditor'
import { OfflineStatus } from './components/OfflineStatus'
import { PageList } from './components/PageList'
import { PageViewer } from './components/PageViewer'
import { SettingsDialog } from './components/SettingsDialog'
import { TextDialog } from './components/TextDialog'
import { Toolbar } from './components/Toolbar'
import {
  MAX_NAME_LENGTH,
  removeDocument,
  selectCurrentDocument,
  useScannerStore,
} from './state/store'
import type { Page, ScanDocument } from './types'

interface AppProps {
  offlineReady: boolean
}

/** What an open dialog is about. Pages are looked up by id so they stay current. */
type Dialog =
  | { kind: 'settings' }
  | { kind: 'export' | 'text'; documentId: string; pageIds: string[] }
  | { kind: 'contact'; documentId: string; pageIds: [string] }

export default function App({ offlineReady }: AppProps) {
  const state = useScannerStore()
  const {
    step,
    settings,
    documents,
    draftDocument,
    pendingCapture,
    editingPageId,
    reviewPageId,
    markup,
    previewBlob,
    workingFilter,
    processingCount,
    isImporting,
    captureFailure,
    bulk,
    isProcessing,
    isPreviewing,
    error,
    hydrate,
    preloadOpenCV,
    updateSettings,
    newDocument,
    openDocument,
    goHome,
    startCapture,
    showPages,
    reviewPage,
    retake,
    retakePage,
    cancelEdit,
    backToCrop,
    editPage,
    setPendingCapture,
    addCaptures,
    retryFailedCaptures,
    discardFailedCaptures,
    importFiles,
    updateCorners,
    confirmCrop,
    setFilter,
    applyEnhancement,
    savePage,
    openMarkup,
    saveMarkup,
    rotatePages,
    filterPages,
    recognizePages,
    deletePages,
    reorderPages,
    renameDocument,
    copyDocuments,
    setError,
  } = state

  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [selection, setSelection] = useState<ReadonlySet<string> | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const prevStepRef = useRef(step)

  const currentDocument = selectCurrentDocument(state)
  const isDraft = draftDocument !== null && currentDocument === draftDocument
  const pages = currentDocument?.pages ?? []

  useEffect(() => {
    void hydrate()
  }, [hydrate])

  useEffect(() => {
    if (!navigator.onLine) return
    void preloadOpenCV()
  }, [preloadOpenCV])

  useEffect(() => {
    if (!previewBlob) {
      setPreviewUrl(null)
      return
    }
    const url = URL.createObjectURL(previewBlob)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [previewBlob])

  useEffect(() => {
    if (step === 'enhance' && prevStepRef.current !== 'enhance') {
      void applyEnhancement()
    }
    if (step !== 'pages') setSelection(null)
    prevStepRef.current = step
  }, [step, applyEnhancement])

  const handleDeleteDocuments = async (ids: string[]) => {
    const question = ids.length === 1 ? 'Delete this scan?' : `Delete these ${ids.length} scans?`
    if (!confirm(`${question} This can’t be undone.`)) return
    for (const id of ids) await removeDocument(id)
  }

  const handleDeletePage = (pageId: string) => {
    const index = pages.findIndex((p) => p.id === pageId)
    const neighbour = pages[index + 1] ?? pages[index - 1]
    if (neighbour) reviewPage(neighbour.id)
    else showPages()
    void deletePages([pageId])
  }

  const openPageDialog = (kind: 'export' | 'text', doc: ScanDocument, pageIds: string[]) =>
    setDialog({ kind, documentId: doc.id, pageIds })

  const dialogDocument =
    dialog && dialog.kind !== 'settings'
      ? documents.find((d) => d.id === dialog.documentId)
      : undefined
  const dialogPages: Page[] =
    dialog && dialog.kind !== 'settings' && dialogDocument
      ? dialogDocument.pages.filter((p) => dialog.pageIds.includes(p.id))
      : []
  const closeDialog = () => setDialog(null)

  return (
    <div className="app" data-step={step}>
      <InstallPrompt />
      <OfflineStatus offlineReady={offlineReady} />
      {step === 'home' && (
        <>
          <Toolbar
            title="Scanner"
            rightAction={
              <button
                type="button"
                className="btn btn-icon btn-clear"
                onClick={() => setDialog({ kind: 'settings' })}
                aria-label="Settings"
              >
                <Icon name="settings" />
              </button>
            }
          />
          <Library
            documents={documents}
            sortOrder={settings.sortOrder}
            processingCount={processingCount}
            maxNameLength={MAX_NAME_LENGTH}
            onSortChange={(sortOrder) => updateSettings({ sortOrder })}
            onNewScan={newDocument}
            onImport={(files) => void importFiles(files)}
            onOpen={openDocument}
            onRename={(id, name) => void renameDocument(id, name)}
            onExport={(id) => {
              const doc = documents.find((d) => d.id === id)
              if (doc)
                openPageDialog(
                  'export',
                  doc,
                  doc.pages.map((p) => p.id),
                )
            }}
            onDuplicate={(doc) => void copyDocuments([doc.id], `${doc.name} copy`)}
            onCombine={(docs) =>
              void copyDocuments(
                docs.map((d) => d.id),
                `${docs[0].name} (combined)`,
              )
            }
            onDelete={(ids) => void handleDeleteDocuments(ids)}
          />
        </>
      )}

      {step === 'capture' && (
        <CameraCapture
          settings={settings}
          onSettingsChange={updateSettings}
          isRetake={editingPageId !== null}
          pageCount={pages.length + processingCount}
          lastThumbnailUrl={pages.at(-1)?.thumbnailUrl ?? null}
          onCapture={setPendingCapture}
          onScan={(captures) => void addCaptures(captures)}
          onImport={(files, mode) => void importFiles(files, mode)}
          onDone={showPages}
          onCancel={() => {
            if (editingPageId) cancelEdit()
            else if (isDraft && processingCount === 0) goHome()
            else showPages()
          }}
        />
      )}

      {step === 'crop' && pendingCapture && (
        <CropEditor
          capture={pendingCapture}
          onCornersChange={updateCorners}
          onConfirm={() => void confirmCrop()}
          onCancel={editingPageId ? cancelEdit : retake}
          isProcessing={isProcessing}
        />
      )}

      {step === 'enhance' && (
        <FilterControls
          filter={workingFilter}
          previewUrl={previewUrl}
          onChange={setFilter}
          onApply={() => void applyEnhancement()}
          onSave={() => void savePage()}
          onRetake={retake}
          onCancel={cancelEdit}
          onBackToCrop={backToCrop}
          isEditing={editingPageId !== null}
          isProcessing={isProcessing}
          isPreviewing={isPreviewing}
        />
      )}

      {step === 'markup' && markup && (
        <MarkupEditor
          session={markup}
          isProcessing={isProcessing}
          onSave={(strokes) => void saveMarkup(strokes)}
          onCancel={cancelEdit}
        />
      )}

      {step === 'review' && currentDocument && reviewPageId && (
        <PageViewer
          pages={pages}
          pageId={reviewPageId}
          isBusy={isProcessing || bulk !== null}
          onBack={showPages}
          onOpenPage={reviewPage}
          onCrop={(id) => void editPage(id)}
          onFilter={(id) => void editPage(id, 'enhance')}
          onRotate={(id) => void rotatePages([id])}
          onMarkup={(id) => void openMarkup(id)}
          onShowText={(id) => openPageDialog('text', currentDocument, [id])}
          onSaveContact={(id) =>
            setDialog({ kind: 'contact', documentId: currentDocument.id, pageIds: [id] })
          }
          onRetake={retakePage}
          onDelete={handleDeletePage}
        />
      )}

      {step === 'pages' && currentDocument && (
        <>
          <Toolbar
            title={currentDocument.name}
            onBack={goHome}
            onRename={(name) => void renameDocument(currentDocument.id, name)}
            maxTitleLength={MAX_NAME_LENGTH}
            rightAction={
              pages.length > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setSelection(selection ? null : new Set())}
                >
                  {selection ? 'Done' : 'Select'}
                </button>
              )
            }
          />
          <PageList
            pages={pages}
            processingCount={processingCount}
            isImporting={isImporting}
            isBusy={bulk !== null}
            selection={selection}
            onSelectionChange={setSelection}
            onAddPage={startCapture}
            onOpenPage={reviewPage}
            onDeletePages={(ids) => void deletePages(ids)}
            onMovePage={(from, to) => void reorderPages(from, to)}
            onRotatePages={(ids) => void rotatePages(ids)}
            onFilterPages={(ids, mode) => void filterPages(ids, mode)}
            onShowText={(ids) => openPageDialog('text', currentDocument, ids)}
            onExport={(ids) => openPageDialog('export', currentDocument, ids)}
          />
        </>
      )}

      {dialog?.kind === 'settings' && (
        <SettingsDialog settings={settings} onChange={updateSettings} onClose={closeDialog} />
      )}
      {dialog?.kind === 'export' && dialogDocument && dialogPages.length > 0 && (
        <ExportDialog
          pages={dialogPages}
          documentName={dialogDocument.name}
          settings={settings}
          onSettingsChange={updateSettings}
          onRecognize={recognizePages}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === 'text' && dialogDocument && dialogPages.length > 0 && (
        <TextDialog
          pages={dialogPages}
          documentName={dialogDocument.name}
          language={settings.ocrLanguage}
          onLanguageChange={(ocrLanguage) => updateSettings({ ocrLanguage })}
          onRecognize={recognizePages}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === 'contact' && dialogPages[0] && (
        <ContactDialog page={dialogPages[0]} onRecognize={recognizePages} onClose={closeDialog} />
      )}

      {bulk && step === 'pages' && (
        <div className="toast toast-info" role="status">
          <span className="spinner spinner-small" />
          <span className="toast-grow">
            {bulk.label} {bulk.current} of {bulk.total}…
          </span>
        </div>
      )}

      {captureFailure && (
        <div className="toast" role="alert">
          <span>
            {captureFailure.count === 1
              ? 'A page wasn’t saved.'
              : `${captureFailure.count} pages weren’t saved.`}{' '}
            {captureFailure.message}
          </span>
          <div className="toast-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void retryFailedCaptures()}
            >
              Retry
            </button>
            <button type="button" className="btn btn-ghost" onClick={discardFailedCaptures}>
              Discard
            </button>
          </div>
        </div>
      )}

      {error && !captureFailure && (
        <div
          className={`toast${error.tone === 'info' ? ' toast-info' : ''}`}
          role={error.tone === 'info' ? 'status' : 'alert'}
        >
          <span>{error.message}</span>
          <div className="toast-actions">
            {error.retry && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  const retry = error.retry
                  setError(null)
                  retry?.()
                }}
              >
                {error.actionLabel ?? 'Retry'}
              </button>
            )}
            <button type="button" className="btn btn-ghost" onClick={() => setError(null)}>
              Dismiss
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
