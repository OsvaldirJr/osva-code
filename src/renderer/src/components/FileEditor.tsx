import { useEffect, useRef } from 'react'
import '../monacoEnvironment'
import * as monaco from 'monaco-editor'
import { effectiveTheme, THEME_EVENT } from '../appearance'

let osvaMonacoThemeReady = false
function ensureOsvaMonacoTheme(): void {
  if (osvaMonacoThemeReady) return
  osvaMonacoThemeReady = true
  monaco.editor.defineTheme('osva-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#090b12',
      'editor.foreground': '#eef1f6',
      'editorLineNumber.foreground': '#5a6687',
      'editorLineNumber.activeForeground': '#a4b3ff',
      'editorCursor.foreground': '#3dd68c',
      'editor.selectionBackground': '#5d6ef255',
      'editor.lineHighlightBackground': '#13192c99',
      'editorWidget.background': '#151b2e',
      'editorWidget.border': '#aebcff2e'
    }
  })
  monaco.editor.defineTheme('osva-light', {
    base: 'vs',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#ffffff',
      'editorLineNumber.foreground': '#9aa3bb',
      'editor.lineHighlightBackground': '#eef0f699'
    }
  })
  // acompanha a troca de tema feita em Configurações → Aparência
  window.addEventListener(THEME_EVENT, () => monaco.editor.setTheme(monacoTheme()))
}

const monacoTheme = (): string => (effectiveTheme() === 'light' ? 'osva-light' : 'osva-dark')

export function FileEditor({
  path,
  value,
  readOnly,
  saveRef,
  onDirty,
  onSave
}: {
  path: string
  value: string
  readOnly: boolean
  saveRef: { current: (() => Promise<void>) | null }
  onDirty: (dirty: boolean) => void
  onSave: (text: string) => Promise<void>
}): JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)
  const onDirtyRef = useRef(onDirty)
  const onSaveRef = useRef(onSave)
  onDirtyRef.current = onDirty
  onSaveRef.current = onSave

  useEffect(() => {
    const node = hostRef.current
    if (!node) return
    ensureOsvaMonacoTheme()
    const uri = monaco.Uri.parse(`file:///${path.replace(/\\/g, '/')}`)
    monaco.editor.getModel(uri)?.dispose()
    const model = monaco.editor.createModel(value, undefined, uri)
    const editor = monaco.editor.create(node, {
      model,
      theme: monacoTheme(),
      readOnly,
      automaticLayout: true,
      fontSize: 14,
      fontFamily: "Consolas, 'Courier New', monospace",
      minimap: { enabled: true },
      wordWrap: 'off',
      tabSize: 4,
      insertSpaces: true,
      detectIndentation: true,
      renderWhitespace: 'selection',
      cursorBlinking: 'blink',
      scrollBeyondLastLine: true,
      folding: true,
      bracketPairColorization: { enabled: true },
      guides: { bracketPairs: true, indentation: true },
      matchBrackets: 'always',
      renderLineHighlight: 'line',
      roundedSelection: true,
      smoothScrolling: false,
      mouseWheelZoom: false,
      padding: { top: 8 },
      stickyScroll: { enabled: true },
      scrollbar: { verticalScrollbarSize: 14, horizontalScrollbarSize: 12 },
      unicodeHighlight: { ambiguousCharacters: false }
    })
    const saved = { text: value }
    const publishDirty = (): void => {
      onDirtyRef.current(!readOnly && editor.getValue() !== saved.text)
    }
    const save = async (): Promise<void> => {
      if (readOnly) return
      const text = editor.getValue()
      if (text === saved.text) return
      try {
        await onSaveRef.current(text)
      } catch {
        return
      }
      saved.text = text
      publishDirty()
    }
    saveRef.current = save
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      void save()
    })
    const subscription = editor.onDidChangeModelContent(publishDirty)
    return () => {
      if (saveRef.current === save) saveRef.current = null
      subscription.dispose()
      editor.dispose()
      model.dispose()
    }
  }, [path, readOnly, saveRef, value])

  return <div className="file-editor" ref={hostRef} />
}
