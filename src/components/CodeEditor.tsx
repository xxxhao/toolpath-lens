import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { HighlightStyle, StreamLanguage, bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  placeholder,
} from '@codemirror/view';
import { tags as t } from '@lezer/highlight';

export interface CodeEditorHandle {
  goToLine(line: number, focus?: boolean): void;
  focus(): void;
}

interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
}

type TokenName =
  | 'keyword'
  | 'atom'
  | 'number'
  | 'lineNumber'
  | 'variableName'
  | 'propertyName'
  | 'className'
  | 'meta'
  | 'comment'
  | 'invalid';

const NUMBER = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)';
const GCODE_RULES: Array<[RegExp, TokenName]> = [
  [/^\([^)\n]*\)?/, 'comment'],
  [/^;.*/, 'comment'],
  [/^%.*/, 'meta'],
  [/^\$[A-Za-z0-9_.-]+/, 'meta'],
  [new RegExp(`^[Gg]${NUMBER}`), 'keyword'],
  [new RegExp(`^[Mm]${NUMBER}`), 'atom'],
  [new RegExp(`^[Nn]${NUMBER}`), 'lineNumber'],
  [new RegExp(`^[XxYyZzIiJjKkRrAaBbCcUuVvWw]${NUMBER}`), 'variableName'],
  [new RegExp(`^[FfSs]${NUMBER}`), 'propertyName'],
  [new RegExp(`^[Tt]${NUMBER}`), 'className'],
  [new RegExp(`^[PpQqLlHhDdEe]${NUMBER}`), 'number'],
  [/^[Oo]\d+/, 'meta'],
  [/^[A-Za-z]/, 'invalid'],
  [new RegExp(`^${NUMBER}`), 'number'],
  [/^[^\s]+/, 'invalid'],
];

const gcodeLanguage = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) return null;
    for (const [pattern, token] of GCODE_RULES) {
      if (stream.match(pattern)) return token;
    }
    stream.next();
    return 'invalid';
  },
  languageData: {
    commentTokens: { line: ';', block: { open: '(', close: ')' } },
  },
  tokenTable: { lineNumber: t.tagName },
});

const gcodeHighlight = HighlightStyle.define([
  { tag: t.keyword, color: '#3fe2c5', fontWeight: '600' },
  { tag: t.atom, color: '#ffb454', fontWeight: '600' },
  { tag: t.number, color: '#e8cc8b' },
  { tag: t.tagName, color: '#586d82' },
  { tag: t.variableName, color: '#b9d6e8' },
  { tag: t.propertyName, color: '#ff9a76' },
  { tag: t.className, color: '#b9a1ff' },
  { tag: t.meta, color: '#ffd166' },
  { tag: t.comment, color: '#64798c', fontStyle: 'italic' },
  { tag: t.invalid, color: '#ff7b7b' },
]);

const editorTheme = EditorView.theme(
  {
    '&': {
      backgroundColor: 'transparent',
      color: '#d7e5ef',
      height: '100%',
      fontSize: 'var(--editor-font-size, 15px)',
    },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': {
      fontFamily: '"JetBrains Mono Variable", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      lineHeight: '1.7',
      overflow: 'auto',
      WebkitOverflowScrolling: 'touch',
    },
    '.cm-content': {
      padding: '14px 0 28px',
      caretColor: '#3fe2c5',
      minWidth: 'min-content',
    },
    '.cm-line': { padding: '0 16px 0 8px' },
    '.cm-gutters': {
      backgroundColor: 'transparent',
      border: 'none',
      color: '#4c6074',
      paddingLeft: '6px',
    },
    '.cm-lineNumbers .cm-gutterElement': {
      padding: '0 12px 0 8px',
      minWidth: '38px',
      fontSize: '0.82em',
      letterSpacing: '-0.02em',
    },
    '.cm-activeLine': { backgroundColor: 'rgba(63,226,197,.055)' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: '#7ee3d2' },
    '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
      backgroundColor: 'rgba(63,226,197,.2) !important',
    },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#3fe2c5', borderLeftWidth: '1.5px' },
    '.cm-matchingBracket': { backgroundColor: 'rgba(255,180,84,.18)', outline: '1px solid rgba(255,180,84,.4)' },
    '.cm-placeholder': { color: '#526578', fontStyle: 'normal' },
    '.cm-panels': { backgroundColor: '#101a24', color: '#d7e5ef', borderColor: 'rgba(123,157,180,.18)' },
    '.cm-tooltip': { backgroundColor: '#14212d', borderColor: 'rgba(123,157,180,.22)', color: '#d7e5ef' },
  },
  { dark: true },
);

const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor({ value, onChange, readOnly = false }, ref) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (!hostRef.current) return undefined;
    const view = new EditorView({
      parent: hostRef.current,
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        indentOnInput(),
        bracketMatching(),
        EditorView.lineWrapping,
        highlightActiveLine(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        gcodeLanguage,
        syntaxHighlighting(gcodeHighlight),
        editorTheme,
        EditorView.contentAttributes.of({
          spellcheck: 'false',
          autocapitalize: 'characters',
          autocorrect: 'off',
          'aria-label': 'G 代码编辑器',
        }),
        placeholder('在此输入或粘贴 G 代码…'),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) onChangeRef.current(update.state.doc.toString());
        }),
        EditorState.readOnly.of(readOnly),
      ],
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // The editor instance is created once; external values are synchronized below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({ changes: { from: 0, to: current.length, insert: value } });
    }
  }, [value]);

  useImperativeHandle(
    ref,
    () => ({
      goToLine(line: number, focus = true) {
        const view = viewRef.current;
        if (!view) return;
        const total = view.state.doc.lines;
        const n = Math.max(1, Math.min(total, Math.floor(line) || 1));
        const info = view.state.doc.line(n);
        view.dispatch({
          selection: { anchor: info.from, head: info.to },
          effects: EditorView.scrollIntoView(info.from, { y: 'center' }),
        });
        if (focus) view.focus();
      },
      focus() {
        viewRef.current?.focus();
      },
    }),
    [],
  );

  return <div ref={hostRef} className="code-editor-host" />;
});

export default CodeEditor;
